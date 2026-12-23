"""Self-checks for changelog_builder.py. Run: python3 scripts/test_changelog_builder.py

Fully offline: every network path takes an injected fetch function, so no request leaves the
process. Covers the six diff types, 90-day retention + dedupe (by id and by UTC day for rank ups),
the CI-baseline then live-URL cold-cache fallback, the JP-only event list, the shop's Bond Gain CE
backfill, the Spiritron Dress backfill from each servant's raw ``mstSvtCostume.openedAt``, the
first-run backfill's id-prefix grouping (8-digit 94xxxxxx Rank Ups must not be starved by the
9-digit 91xxxxxxx Interludes), and the Atlas change log it prefers (first-appearance scan, debut-day
skills/NPs suppressed, base skills at their slot's minimum priority never treated as upgrades).
"""

import json
import os
import sys
import tempfile
import unittest

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import changelog_builder as m  # noqa: E402

DAY = 86400
NOW = 1797000000
CUTOFF = NOW - m.RETENTION_SECONDS
OLD = NOW - 400 * DAY


def servant(sid, **over):
    base = {
        "id": sid,
        "type": "normal",
        "collectionNo": 100,
        "rarity": 5,
        "className": "saber",
        "skills": [{"num": 1, "id": 1001}, {"num": 2, "id": 1002}],
        "noblePhantasms": [{"id": 2001}],
        "profile": {"costume": {"9001": {"costumeCollectionNo": 5}}},
    }
    base.update(over)
    return base


class BuildCurrentStateTests(unittest.TestCase):
    def test_filters_npcs_and_extracts_every_field(self):
        raw = [
            servant(100100),
            servant(900000, type="enemy"),  # not playable
            servant(900100, collectionNo=0),  # not playable
        ]
        state = m.build_current_state(raw, ["9400970", "9308100"], [{"id": 5, "name": "E", "startedAt": 111}])
        self.assertEqual(list(state["servants"]), ["100100"])
        s = state["servants"]["100100"]
        self.assertEqual(s["skills"], {"1": [1001], "2": [1002]})
        self.assertEqual(s["nps"], [2001])
        self.assertEqual(s["costumes"], [9001])
        self.assertEqual(s["rarity"], 5)
        self.assertEqual(state["ces"], ["9308100", "9400970"])
        self.assertEqual(state["events"], {"JP:5": {"server": "JP", "eventId": 5, "name": "E", "startedAt": 111, "icon": ""}})

    def test_event_name_newlines_collapse_to_one_space(self):
        # Atlas event names embed a raw "\n～subtitle～"; the modal renders one line.
        state = m.build_current_state([], [], [{"id": 7, "name": "真冬\n～sub～", "startedAt": 5}])
        self.assertEqual(state["events"]["JP:7"]["name"], "真冬 ～sub～")

    def test_events_are_keyed_by_server_and_event_id(self):
        state = m.build_current_state(
            [],
            [],
            [
                {"server": "JP", "id": 5, "name": "JP Five", "startedAt": 111, "icon": "event_shop/jp.webp"},
                {"server": "NA", "id": 5, "name": "NA Five", "startedAt": 222, "icon": "event_shop/na.webp"},
            ],
        )
        self.assertEqual(
            state["events"],
            {
                "JP:5": {"server": "JP", "eventId": 5, "name": "JP Five", "startedAt": 111, "icon": "event_shop/jp.webp"},
                "NA:5": {"server": "NA", "eventId": 5, "name": "NA Five", "startedAt": 222, "icon": "event_shop/na.webp"},
            },
        )

    def test_a_pre_started_future_event_is_not_recorded(self):
        state = m.build_current_state(
            [], [], [{"server": "JP", "id": 9, "name": "Soon", "startedAt": 100, "icon": ""}], now_ts=50
        )
        self.assertEqual(state["events"], {})


class DiffTests(unittest.TestCase):
    def _prev(self):
        return m.build_current_state(
            [
                servant(
                    100100,
                    skills=[{"num": 1, "id": 1001}],
                    noblePhantasms=[{"id": 2001}],
                    profile={"costume": {"9001": {"costumeCollectionNo": 5}}},
                )
            ],
            ["9400970"],
            [{"id": 5, "name": "Old", "startedAt": NOW - 2 * DAY, "icon": "event_shop/item_5.webp", "server": "JP"}],
        )

    def _curr(self):
        return m.build_current_state(
            [
                servant(
                    100100,
                    skills=[{"num": 1, "id": 1001}, {"num": 2, "id": 1002}],
                    noblePhantasms=[{"id": 2001}, {"id": 2002}],
                    profile={"costume": {"9001": {"costumeCollectionNo": 5}, "9002": {"costumeCollectionNo": 6}}},
                ),
                servant(200200),
            ],
            ["9400970", "9401970"],
            [
                {"id": 5, "name": "Old", "startedAt": NOW - 2 * DAY, "icon": "event_shop/item_5.webp", "server": "JP"},
                {"id": 6, "name": "New", "startedAt": NOW - DAY, "icon": "event_shop/item_6.webp", "server": "JP"},
            ],
        )

    def test_emits_all_six_types_with_deterministic_ids(self):
        entries = m.diff_states(self._prev(), self._curr(), NOW)
        by_id = {e["id"]: e for e in entries}
        self.assertEqual(
            set(e["type"] for e in entries),
            {"new_servant", "skill_upgrade", "np_upgrade", "new_costume", "new_ce", "new_event"},
        )
        self.assertIn("new_servant:200200:", by_id)
        self.assertEqual(by_id["new_servant:200200:"]["svtId"], 200200)
        self.assertEqual(by_id["new_costume:200200:9001"]["costumeId"], 9001)
        self.assertEqual(by_id["skill_upgrade:100100:1002"]["slot"], 2)
        self.assertEqual(by_id["np_upgrade:100100:2002"]["npId"], 2002)
        self.assertEqual(by_id["new_costume:100100:9002"]["costumeId"], 9002)
        self.assertEqual(by_id["new_ce:9401970:"]["ceId"], "9401970")
        self.assertEqual(by_id["new_event:JP:6:"]["eventName"], "New")
        self.assertEqual(by_id["new_event:JP:6:"]["server"], "JP")
        self.assertEqual(by_id["new_event:JP:6:"]["eventId"], 6)
        self.assertEqual(by_id["new_event:JP:6:"]["ts"], NOW - DAY)  # dated to the event's own start
        self.assertEqual(by_id["new_event:JP:6:"]["eventIcon"], "event_shop/item_6.webp")
        for entry in entries:
            if entry["type"] != "new_event":
                self.assertEqual(entry["ts"], NOW)

    def test_same_event_id_on_two_servers_is_two_updates(self):
        prev = m.build_current_state([], [], [])
        curr = m.build_current_state(
            [],
            [],
            [
                {"server": "JP", "id": 9, "name": "JP Nine", "startedAt": NOW - DAY, "icon": "event_shop/gold.webp"},
                {"server": "NA", "id": 9, "name": "NA Nine", "startedAt": NOW - 2 * DAY, "icon": "event_shop/gold.webp"},
            ],
        )
        by_id = {e["id"]: e for e in m.diff_states(prev, curr, NOW)}
        self.assertEqual(set(by_id), {"new_event:JP:9:", "new_event:NA:9:"})
        self.assertEqual(by_id["new_event:JP:9:"]["eventName"], "JP Nine")
        self.assertEqual(by_id["new_event:NA:9:"]["server"], "NA")
        self.assertEqual(by_id["new_event:NA:9:"]["ts"], NOW - 2 * DAY)
        self.assertEqual(by_id["new_event:JP:9:"]["eventIcon"], "event_shop/gold.webp")

    def test_legacy_bare_event_keys_in_previous_state_read_as_jp(self):
        # A pre-server-scoping changelog-state.json keys events by bare id; it must not re-emit them.
        prev = {
            "servants": {},
            "ces": [],
            "events": {
                "5": {"name": "Old", "startedAt": NOW - 2 * DAY, "icon": ""},
                "6": {"name": "New", "startedAt": NOW - DAY, "icon": ""},
            },
        }
        entries = m.diff_states(prev, self._curr(), NOW)
        self.assertEqual([e["type"] for e in entries if e["type"] == "new_event"], [])

    def test_event_without_a_gold_currency_omits_event_icon(self):
        prev = m.build_current_state([], [], [])
        curr = m.build_current_state(
            [], [], [{"id": 9, "name": "NoGold", "startedAt": NOW - DAY, "icon": "", "server": "NA"}]
        )
        entries = m.diff_states(prev, curr, NOW)
        self.assertEqual(entries[0]["id"], "new_event:NA:9:")
        self.assertNotIn("eventIcon", entries[0])

    def test_skips_an_event_that_started_before_the_window(self):
        prev = m.build_current_state([], [], [])
        curr = m.build_current_state([], [], [{"id": 9, "name": "Rerun", "startedAt": NOW - m.RETENTION_SECONDS - DAY}])
        self.assertEqual(m.diff_states(prev, curr, NOW), [])

    def test_a_pre_started_future_event_is_never_emitted(self):
        prev = m.build_current_state([], [], [])
        curr = m.build_current_state([], [], [{"id": 9, "name": "Soon", "startedAt": NOW + DAY}])
        self.assertEqual(m.diff_states(prev, curr, NOW), [])

    def test_event_without_a_start_dates_to_run_day(self):
        prev = m.build_current_state([], [], [])
        curr = m.build_current_state([], [], [{"id": 9, "name": "NoStart", "startedAt": 0}])
        entries = m.diff_states(prev, curr, NOW)
        self.assertEqual(entries[0]["id"], "new_event:JP:9:")
        self.assertEqual(entries[0]["ts"], NOW)

    def test_new_servant_with_debut_costume_emits_both_without_rankups(self):
        prev = m.build_current_state([], [], [])
        curr = m.build_current_state(
            [
                servant(306500, profile={"costume": {"306530": {"costumeCollectionNo": 153}}}),
                servant(506100, profile={"costume": {}}),
            ],
            [],
            [],
        )
        entries = m.diff_states(prev, curr, NOW)
        self.assertEqual(
            sorted(e["id"] for e in entries),
            ["new_costume:306500:306530", "new_servant:306500:", "new_servant:506100:"],
        )

    def test_no_changes_no_entries(self):
        self.assertEqual(m.diff_states(self._prev(), self._prev(), NOW), [])


class MergeTests(unittest.TestCase):
    def test_dedupes_by_id_keeping_earliest_and_prunes(self):
        old = {"id": "new_ce:1:", "type": "new_ce", "ts": NOW - DAY, "ceId": "1"}
        duplicate_later = {"id": "new_ce:1:", "type": "new_ce", "ts": NOW, "ceId": "1"}
        expired = {"id": "new_ce:2:", "type": "new_ce", "ts": CUTOFF - 1, "ceId": "2"}
        fresh = {"id": "new_ce:3:", "type": "new_ce", "ts": NOW - 2 * DAY, "ceId": "3"}

        merged = m.merge_entries([old, expired], [duplicate_later, fresh], NOW)
        self.assertEqual([e["id"] for e in merged], ["new_ce:1:", "new_ce:3:"])
        self.assertEqual(merged[0]["ts"], NOW - DAY)  # earliest ts wins the dedupe

    def test_sorted_newest_first_with_id_tiebreak(self):
        a = {"id": "new_ce:a:", "type": "new_ce", "ts": NOW, "ceId": "a"}
        b = {"id": "new_ce:b:", "type": "new_ce", "ts": NOW, "ceId": "b"}
        self.assertEqual([e["id"] for e in m.merge_entries([], [b, a], NOW)], ["new_ce:a:", "new_ce:b:"])

    def test_retains_ninety_days(self):
        inside = {"id": "new_ce:1:", "type": "new_ce", "ts": NOW - 89 * DAY, "ceId": "1"}
        outside = {"id": "new_ce:2:", "type": "new_ce", "ts": NOW - 91 * DAY, "ceId": "2"}
        self.assertEqual(m.RETENTION_SECONDS, 90 * DAY)
        self.assertEqual([e["id"] for e in m.merge_entries([], [inside, outside], NOW)], ["new_ce:1:"])

    def test_same_day_rankups_collapse_in_merge(self):
        a = {"id": "skill_upgrade:1:100", "type": "skill_upgrade", "ts": NOW, "svtId": 1, "slot": 1, "skillId": 100}
        b = {"id": "skill_upgrade:1:101", "type": "skill_upgrade", "ts": NOW, "svtId": 1, "slot": 1, "skillId": 101}
        self.assertEqual([e["id"] for e in m.merge_entries([], [a, b], NOW)], ["skill_upgrade:1:101"])

    def test_normalizes_legacy_event_ids_to_jp(self):
        # A pre-server-scoping log stores "new_event:{eid}:": folding it onto the JP-scoped id keeps
        # the retained JP event from duplicating once the builder emits server-scoped ids.
        legacy = {"id": "new_event:80639:", "type": "new_event", "ts": NOW - DAY, "eventId": 80639, "eventName": "Old"}
        scoped = {"id": "new_event:JP:80639:", "type": "new_event", "ts": NOW, "server": "JP", "eventId": 80639, "eventName": "Old"}
        merged = m.merge_entries([legacy], [scoped], NOW)
        self.assertEqual([e["id"] for e in merged], ["new_event:JP:80639:"])
        self.assertEqual(merged[0]["server"], "JP")
        self.assertEqual(merged[0]["ts"], NOW - DAY)  # earliest ts wins


class DedupeUpgradesTests(unittest.TestCase):
    """One rank up per (svtId, slot) / svtId per UTC day: a rank-up quest can raise several ids at once."""

    def test_same_day_slot_rankups_fold_to_the_highest_skill(self):
        entries = [
            {"id": "skill_upgrade:1:100", "type": "skill_upgrade", "ts": NOW, "svtId": 1, "slot": 3, "skillId": 100},
            {"id": "skill_upgrade:1:101", "type": "skill_upgrade", "ts": NOW, "svtId": 1, "slot": 3, "skillId": 101},
            {"id": "skill_upgrade:1:90", "type": "skill_upgrade", "ts": NOW - 2 * DAY, "svtId": 1, "slot": 3, "skillId": 90},
        ]
        self.assertEqual([e["skillId"] for e in m.dedupe_upgrades(entries)], [101, 90])

    def test_np_upgrades_fold_per_servant_and_day(self):
        a = {"id": "np_upgrade:1:200", "type": "np_upgrade", "ts": NOW, "svtId": 1, "npId": 200}
        b = {"id": "np_upgrade:1:201", "type": "np_upgrade", "ts": NOW, "svtId": 1, "npId": 201}
        self.assertEqual([e["npId"] for e in m.dedupe_upgrades([a, b])], [201])

    def test_earliest_ts_breaks_a_tie_on_the_same_sub_id(self):
        early = {"id": "np_upgrade:1:200", "type": "np_upgrade", "ts": NOW - 3600, "svtId": 1, "npId": 200}
        late = {"id": "np_upgrade:1:200", "type": "np_upgrade", "ts": NOW, "svtId": 1, "npId": 200}
        self.assertEqual(m.dedupe_upgrades([late, early])[0]["ts"], NOW - 3600)  # same UTC day only

    def test_non_rankup_entries_pass_through(self):
        ce = {"id": "new_ce:1:", "type": "new_ce", "ts": NOW, "ceId": "1"}
        self.assertEqual(m.dedupe_upgrades([ce]), [ce])


class LoadPreviousStateTests(unittest.TestCase):
    def test_reads_local_files_first(self):
        with tempfile.TemporaryDirectory() as d:
            baseline = os.path.join(d, "state.json")
            log = os.path.join(d, "log.json")
            with open(baseline, "w") as fh:
                json.dump({"servants": {"1": {}}}, fh)
            with open(log, "w") as fh:
                json.dump({"entries": [{"id": "new_ce:1:"}]}, fh)
            fetched = []

            state, entries = m.load_previous_state(
                baseline, os.path.join(d, "baseline-log.json"), os.path.join(d, "missing.json"), log, fetched.append
            )
            self.assertEqual(state, {"servants": {"1": {}}})
            self.assertEqual(entries, [{"id": "new_ce:1:"}])
            self.assertEqual(fetched, [])  # local hit -> no network

    def test_falls_back_to_the_ci_baseline_log_before_the_live_url(self):
        with tempfile.TemporaryDirectory() as d:
            baseline = os.path.join(d, "state.json")
            baseline_log = os.path.join(d, "baseline-log.json")
            with open(baseline, "w") as fh:
                json.dump({"servants": {"1": {}}}, fh)
            with open(baseline_log, "w") as fh:
                json.dump({"entries": [{"id": "new_ce:7:"}]}, fh)
            fetched = []

            _state, entries = m.load_previous_state(
                baseline, baseline_log, os.path.join(d, "s.json"), os.path.join(d, "l.json"), fetched.append
            )
            self.assertEqual(entries, [{"id": "new_ce:7:"}])
            self.assertEqual(fetched, [])

    def test_cold_cache_falls_back_to_live_urls(self):
        calls = []

        def fake_fetch(url):
            calls.append(url)
            if url.endswith("changelog-state.json"):
                return json.dumps({"servants": {"9": {}}, "ces": [], "events": {}}).encode()
            if url.endswith("changelog.json"):
                return json.dumps({"entries": [{"id": "new_ce:9:"}]}).encode()
            return None

        with tempfile.TemporaryDirectory() as d:
            state, entries = m.load_previous_state(
                os.path.join(d, "a.json"),
                os.path.join(d, "b.json"),
                os.path.join(d, "c.json"),
                os.path.join(d, "e.json"),
                fake_fetch,
            )
        self.assertEqual(state, {"servants": {"9": {}}, "ces": [], "events": {}})
        self.assertEqual(entries, [{"id": "new_ce:9:"}])
        self.assertEqual(len(calls), 2)

    def test_network_failure_is_swallowed(self):
        def boom(url):
            raise OSError("offline")

        with tempfile.TemporaryDirectory() as d:
            state, entries = m.load_previous_state(
                os.path.join(d, "a.json"),
                os.path.join(d, "b.json"),
                os.path.join(d, "c.json"),
                os.path.join(d, "e.json"),
                boom,
            )
        self.assertIsNone(state)
        self.assertEqual(entries, [])


class LoadShopItemsTests(unittest.TestCase):
    def test_fetches_writes_cache_and_reuses_it_on_304(self):
        with tempfile.TemporaryDirectory() as d:
            payload = json.dumps([{"purchaseType": "servant", "targetIds": [1]}]).encode()
            calls = []

            def fetch(_url, etag, **_kw):
                calls.append(etag)
                return (payload, 'W/"abc"') if etag is None else (None, None)  # 304 on the second call

            items = m.load_shop_items(d, fetch)
            self.assertEqual(items[0]["targetIds"], [1])
            self.assertTrue(os.path.exists(os.path.join(d, "nice_shop.json")))
            self.assertEqual(m.load_shop_items(d, fetch)[0]["targetIds"], [1])
            self.assertEqual(calls, [None, 'W/"abc"'])

    def test_shop_data_short_circuits_the_network(self):
        calls = []
        items = m.load_shop_items("/nonexistent-dir", lambda *_a: calls.append(1), shop_data=[{"id": 1}])
        self.assertEqual(items, [{"id": 1}])
        self.assertEqual(calls, [])

    def test_a_failed_fetch_falls_back_to_the_cache(self):
        with tempfile.TemporaryDirectory() as d:
            with open(os.path.join(d, "nice_shop.json"), "w") as fh:
                json.dump([{"id": 2}], fh)

            def boom(*_a, **_k):
                raise OSError("offline")

            self.assertEqual(m.load_shop_items(d, boom), [{"id": 2}])


class LoadChangesLogTests(unittest.TestCase):
    def test_fetches_writes_cache_and_reuses_it_on_304(self):
        with tempfile.TemporaryDirectory() as d:
            payload = b'{"commit": "a", "timestamp": 1, "changes": {}}\n'
            calls = []

            def fetch(_url, etag, **_kw):
                calls.append(etag)
                return (payload, '"abc"') if etag is None else (None, None)  # 304 on the second call

            records = m.load_changes_log(d, fetch)
            self.assertEqual(records, [{"commit": "a", "timestamp": 1, "changes": {}}])
            self.assertTrue(os.path.exists(os.path.join(d, "changes_JP.log")))
            self.assertEqual(m.load_changes_log(d, fetch), records)
            self.assertEqual(calls, [None, '"abc"'])

    def test_changes_records_short_circuits_the_network(self):
        calls = []
        records = [{"timestamp": 5, "changes": {}}]
        self.assertEqual(m.load_changes_log("/nonexistent-dir", lambda *_a: calls.append(1), records), records)
        self.assertEqual(calls, [])

    def test_a_failed_fetch_falls_back_to_the_cache(self):
        with tempfile.TemporaryDirectory() as d:
            with open(os.path.join(d, "changes_JP.log"), "wb") as fh:
                fh.write(b'{"timestamp": 9, "changes": {}}\n')

            def boom(*_a, **_k):
                raise OSError("offline")

            self.assertEqual(m.load_changes_log(d, boom), [{"timestamp": 9, "changes": {}}])

    def test_no_usable_copy_is_none(self):
        with tempfile.TemporaryDirectory() as d:
            self.assertIsNone(m.load_changes_log(d, lambda *_a, **_k: (b"<html>down</html>\n", '"e"')))
            self.assertIsNone(m.load_changes_log(d, lambda *_a, **_k: (None, None)))  # 304 with no cache


class BackfillTests(unittest.TestCase):
    def test_events_inside_window_only(self):
        events = {
            "JP:5": {"server": "JP", "eventId": 5, "name": "Inside", "startedAt": NOW - DAY, "icon": "event_shop/item_5.webp"},
            "JP:6": {"server": "JP", "eventId": 6, "name": "TooOld", "startedAt": CUTOFF - 10, "icon": ""},
            "JP:7": {"server": "JP", "eventId": 7, "name": "Future", "startedAt": NOW + DAY, "icon": ""},
        }
        entries = m.backfill_recent_entries([], events, NOW, fetch_quest_fn=lambda *_: None)
        self.assertEqual([e["id"] for e in entries], ["new_event:JP:5:"])
        self.assertEqual(entries[0]["ts"], NOW - DAY)
        self.assertEqual(entries[0]["server"], "JP")
        self.assertEqual(entries[0]["eventId"], 5)
        self.assertEqual(entries[0]["eventIcon"], "event_shop/item_5.webp")

    def test_backfill_event_without_a_gold_currency_omits_event_icon(self):
        events = {"JP:5": {"server": "JP", "eventId": 5, "name": "NoGold", "startedAt": NOW - DAY, "icon": ""}}
        entries = m.backfill_recent_entries([], events, NOW, fetch_quest_fn=lambda *_: None)
        self.assertNotIn("eventIcon", entries[0])

    def test_costumes_come_from_the_raw_exports_not_the_events(self):
        raw = [servant(204700, profile={"costume": {"204730": {"id": 11, "costumeCollectionNo": 150}}})]
        events = {"JP:80639": {"server": "JP", "eventId": 80639, "name": "Water", "startedAt": NOW - DAY, "icon": ""}}
        entries = m.backfill_recent_entries(
            raw,
            events,
            NOW,
            fetch_quest_fn=lambda *_: None,
            fetch_raw_svt_fn=lambda _sid: {"mstSvtCostume": [{"id": 11, "openedAt": NOW - 2 * DAY}]},
        )
        by_id = {e["id"]: e for e in entries}
        # the dress is dated to its own openedAt, not to the event that came with it
        self.assertEqual(by_id["new_costume:204700:204730"]["ts"], NOW - 2 * DAY)
        self.assertEqual(by_id["new_costume:204700:204730"]["costumeId"], 204730)
        self.assertEqual(by_id["new_event:JP:80639:"]["ts"], NOW - DAY)

    def test_shop_backfill_dates_a_bond_gain_ce_release(self):
        shop = [
            {"purchaseType": "servant", "targetIds": [9409790], "openedAt": NOW - DAY},
            {"purchaseType": "servant", "targetIds": [9999999], "openedAt": NOW - DAY},  # not a Bond Gain CE
            {"purchaseType": "servant", "targetIds": [9308100], "openedAt": CUTOFF - DAY},  # outside window
        ]
        entries = m.backfill_shop_entries(shop, ["9409790", "9308100"], CUTOFF, NOW)
        self.assertEqual([e["id"] for e in entries], ["new_ce:9409790:"])
        self.assertEqual(entries[0]["ts"], NOW - DAY)

    def test_8digit_rankups_not_starved_by_9digit_interludes(self):
        # 30 interludes (91...) with an in-window openedAt, plus one Rank Up (94...) in window. The
        # interlude probe cap is 10; the Rank Up group is probed on its own, so it must survive.
        raw = []
        for i in range(30):
            raw.append(
                servant(
                    910000 + i,
                    skills=[{"num": 1, "id": 5000 + i, "condQuestId": 911100000 + i, "condQuestPhase": 1}],
                    noblePhantasms=[],
                )
            )
        raw.append(
            servant(
                505500,
                skills=[{"num": 1, "id": 2352451, "condQuestId": 94165301, "condQuestPhase": 1}],
                noblePhantasms=[],
            )
        )

        def fake_quest(qid, phase):
            return {"openedAt": NOW - 2 * DAY}

        entries = m.backfill_recent_entries(raw, {}, NOW, fetch_quest_fn=fake_quest)
        ids = {e["id"] for e in entries}
        self.assertIn("skill_upgrade:505500:2352451", ids)  # the 94 rank up fired
        self.assertTrue(any(i.startswith("skill_upgrade:91") for i in ids))
        self.assertLessEqual(len([i for i in ids if i.startswith("skill_upgrade:91")]), m.INTERLUDE_PROBE_LIMIT)

    def test_stale_streak_stops_probing_a_group(self):
        raw = [
            servant(
                920000 + i,
                skills=[{"num": 1, "id": 6000 + i, "condQuestId": 94160000 + i, "condQuestPhase": 1}],
                noblePhantasms=[],
            )
            for i in range(20)
        ]
        probed = []

        def fake_quest(qid, phase):
            probed.append(qid)
            return {"openedAt": CUTOFF - 5 * DAY}

        entries = m.backfill_recent_entries(raw, {}, NOW, fetch_quest_fn=fake_quest)
        self.assertEqual(entries, [])
        self.assertEqual(len(probed), m.STALE_STREAK_STOP)  # early stop after 5 consecutive stale

    def test_np_rankup_uses_quest_openedat(self):
        raw = [
            servant(
                505500,
                skills=[],
                noblePhantasms=[{"id": 505502, "condQuestId": 94165300, "condQuestPhase": 1}],
            )
        ]
        entries = m.backfill_recent_entries(raw, {}, NOW, fetch_quest_fn=lambda *_: {"openedAt": NOW - DAY})
        self.assertEqual(entries[0]["id"], "np_upgrade:505500:505502")
        self.assertEqual(entries[0]["ts"], NOW - DAY)

    def test_the_change_log_replaces_the_quest_probes(self):
        raw = [servant(505500, skills=[{"num": 1, "id": 2352451, "condQuestId": 94165301}], noblePhantasms=[])]
        state = m.build_current_state(raw, [], [])
        records = [
            {"timestamp": OLD, "changes": {"svt": [{"id": 505500}], "ce": [], "skill": [], "np": []}},
            {"timestamp": NOW - DAY, "changes": {"svt": [], "ce": [], "skill": [{"id": 2352451}], "np": []}},
        ]
        probed = []
        entries = m.backfill_recent_entries(
            raw, {}, NOW, fetch_quest_fn=lambda *a: probed.append(a), curr_state=state, changes_records=records
        )
        self.assertEqual([e["id"] for e in entries], ["skill_upgrade:505500:2352451"])
        self.assertEqual(probed, [])  # the log path never probes


class CostumeBackfillTests(unittest.TestCase):
    """Spiritron Dresses dated from each servant's raw ``mstSvtCostume.openedAt``."""

    def test_walks_newest_collection_no_first_and_dates_each_dress(self):
        raw = [
            servant(705500, profile={"costume": {"705530": {"id": 11, "costumeCollectionNo": 151}}}),
            servant(2501700, profile={"costume": {"2501730": {"id": 12, "costumeCollectionNo": 152}}}),
            servant(204700, profile={"costume": {"204730": {"id": 11, "costumeCollectionNo": 150}}}),
        ]
        raws = {
            705500: {"mstSvtCostume": [{"id": 11, "costumeCollectionNo": 151, "openedAt": NOW - 20 * DAY}]},
            # a delayed shop unlock: id 12 opened later than the other servant's free id 11
            2501700: {
                "mstSvtCostume": [
                    {"id": 11, "costumeCollectionNo": 150, "openedAt": NOW - 60 * DAY},
                    {"id": 12, "costumeCollectionNo": 152, "openedAt": NOW - 5 * DAY},
                ]
            },
            204700: {"mstSvtCostume": [{"id": 11, "costumeCollectionNo": 150, "openedAt": NOW - 40 * DAY}]},
        }
        probes = []
        entries = m.backfill_costumes_from_raw(raw, NOW, lambda sid: probes.append(sid) or raws[sid])

        self.assertEqual(probes, [2501700, 705500, 204700])  # descending costumeCollectionNo
        by_id = {e["id"]: e for e in entries}
        self.assertEqual(by_id["new_costume:2501700:2501730"]["ts"], NOW - 5 * DAY)
        self.assertEqual(by_id["new_costume:705500:705530"]["ts"], NOW - 20 * DAY)
        self.assertEqual(by_id["new_costume:204700:204730"]["ts"], NOW - 40 * DAY)

    def test_stale_streak_stops_probing(self):
        raw = [
            servant(100000 + i, profile={"costume": {f"{100000 + i}30": {"id": 11, "costumeCollectionNo": 300 - i}}})
            for i in range(10)
        ]
        probes = []

        def fetch(sid):
            probes.append(sid)
            return {"mstSvtCostume": [{"id": 11, "openedAt": CUTOFF - DAY}]}

        self.assertEqual(m.backfill_costumes_from_raw(raw, NOW, fetch), [])
        self.assertEqual(len(probes), m.STALE_STREAK_STOP)

    def test_a_future_opened_at_is_excluded(self):
        raw = [servant(705500, profile={"costume": {"705530": {"id": 11, "costumeCollectionNo": 151}}})]
        entries = m.backfill_costumes_from_raw(
            raw, NOW, lambda _sid: {"mstSvtCostume": [{"id": 11, "openedAt": NOW + DAY}]}
        )
        self.assertEqual(entries, [])

    def test_probe_limit_bounds_the_cold_start(self):
        raw = [
            servant(100000 + i, profile={"costume": {f"{100000 + i}30": {"id": 11, "costumeCollectionNo": 400 - i}}})
            for i in range(m.COSTUME_PROBE_LIMIT + 5)
        ]
        probes = []

        def fetch(sid):
            probes.append(sid)
            return {"mstSvtCostume": [{"id": 11, "openedAt": NOW - 5 * DAY}]}

        entries = m.backfill_costumes_from_raw(raw, NOW, fetch)
        self.assertEqual(len(probes), m.COSTUME_PROBE_LIMIT)  # bounded even when everything is in window
        self.assertEqual(len(entries), m.COSTUME_PROBE_LIMIT)

    def test_a_servant_export_is_fetched_once_for_all_its_dresses(self):
        raw = [
            servant(
                900100,
                profile={"costume": {"900130": {"id": 11, "costumeCollectionNo": 200}, "900140": {"id": 12, "costumeCollectionNo": 201}}},
            )
        ]
        probes = []
        raws = {"mstSvtCostume": [{"id": 11, "openedAt": NOW - 10 * DAY}, {"id": 12, "openedAt": NOW - 9 * DAY}]}
        entries = m.backfill_costumes_from_raw(raw, NOW, lambda sid: probes.append(sid) or raws)
        self.assertEqual(probes, [900100])
        self.assertEqual(sorted(e["id"] for e in entries), ["new_costume:900100:900130", "new_costume:900100:900140"])

    def test_a_servant_without_a_dress_is_not_probed(self):
        probes = []
        m.backfill_costumes_from_raw([servant(100100)], NOW, lambda sid: probes.append(sid) or None)
        self.assertEqual(probes, [])  # the default fixture carries no release-id dress


class ChangesLogBackfillTests(unittest.TestCase):
    """The change log's first-appearance scan: everything the cold-start backfill derives from it."""

    def _state(self):
        return m.build_current_state(
            [
                servant(100100, skills=[{"num": 1, "id": 1001}, {"num": 2, "id": 1002}], noblePhantasms=[{"id": 2001}]),
                servant(200200, rarity=4, className="caster", skills=[{"num": 1, "id": 3001}], noblePhantasms=[{"id": 4001}]),
                servant(900100, type="enemy"),  # an NPC skeleton the log lists: not playable
            ],
            ["9400970", "9401970"],
            [],
        )

    def _records(self):
        return [
            # Long before the window: 100100's debut (initial kit included) and the first Bond CE.
            {
                "timestamp": OLD,
                "changes": {"svt": [{"id": 100100}], "ce": [{"id": 9400970}], "skill": [{"id": 1001}], "np": [{"id": 2001}]},
            },
            # In the window: a rank up on that old servant and the second Bond Gain CE.
            {"timestamp": NOW - 3 * DAY, "changes": {"svt": [], "ce": [{"id": 9401970}], "skill": [{"id": 1002}], "np": []}},
            # Noise in the window: an NPC skeleton, a non-Bond CE, an enemy skill and an enemy NP,
            # plus the debut skill re-listed (a re-list is not a new first appearance).
            {
                "timestamp": NOW - 2 * DAY,
                "changes": {
                    "svt": [{"id": 900100}],
                    "ce": [{"id": 9308100}],
                    "skill": [{"id": 9001}, {"id": 1001}],
                    "np": [{"id": 9002}],
                },
            },
            # Out of order on purpose: a whole new servant whose debut record also carries its kit.
            {
                "timestamp": NOW - DAY,
                "changes": {"svt": [{"id": 200200}], "ce": [], "skill": [{"id": 3001}], "np": [{"id": 4001}]},
            },
        ]

    def test_first_appearance_scan_yields_only_genuine_in_window_changes(self):
        entries = m.backfill_from_changes_log(self._records(), self._state(), NOW)
        self.assertEqual(
            [(e["type"], e["id"]) for e in entries],
            [
                ("new_ce", "new_ce:9401970:"),
                ("skill_upgrade", "skill_upgrade:100100:1002"),
                ("new_servant", "new_servant:200200:"),
            ],
        )

    def test_a_new_servant_carries_rarity_and_class(self):
        entries = m.backfill_from_changes_log(self._records(), self._state(), NOW)
        svt = next(e for e in entries if e["type"] == "new_servant")
        self.assertEqual((svt["svtId"], svt["rarity"], svt["className"]), (200200, 4, "caster"))

    def test_the_rank_up_keeps_its_skill_slot(self):
        entries = m.backfill_from_changes_log(self._records(), self._state(), NOW)
        rank = next(e for e in entries if e["type"] == "skill_upgrade")
        self.assertEqual((rank["svtId"], rank["slot"], rank["skillId"]), (100100, 2, 1002))

    def test_a_debut_days_skills_and_np_are_not_upgrades(self):
        records = [
            {"timestamp": NOW - DAY, "changes": {"svt": [{"id": 200200}], "ce": [], "skill": [{"id": 3001}], "np": [{"id": 4001}]}}
        ]
        self.assertEqual(
            [e["id"] for e in m.backfill_from_changes_log(records, self._state(), NOW)], ["new_servant:200200:"]
        )

    def test_a_first_appearance_outside_the_window_is_dropped(self):
        records = [{"timestamp": CUTOFF - 1, "changes": {"svt": [{"id": 200200}], "ce": [], "skill": [], "np": []}}]
        self.assertEqual(m.backfill_from_changes_log(records, self._state(), NOW), [])

    def test_a_future_timestamp_is_dropped(self):
        records = [{"timestamp": NOW + 1, "changes": {"svt": [{"id": 200200}], "ce": [], "skill": [], "np": []}}]
        self.assertEqual(m.backfill_from_changes_log(records, self._state(), NOW), [])

    def test_a_base_skill_relisted_by_the_log_is_not_a_rank_up(self):
        # svt 105100: skill 923550 is the slot-3 base entry (priority 1, no gating quest); 923551 is
        # the rank up (priority 2, quest-gated). The log re-lists both, but only 923551 is an update.
        raw = [
            servant(
                105100,
                skills=[
                    {"num": 3, "id": 923550, "priority": 1, "condQuestId": 0},
                    {"num": 3, "id": 923551, "priority": 2, "condQuestId": 94164500},
                ],
                noblePhantasms=[],
            )
        ]
        state = m.build_current_state(raw, [], [])
        records = [
            {"timestamp": OLD, "changes": {"svt": [{"id": 105100}], "ce": [], "skill": [], "np": []}},
            {"timestamp": NOW - DAY, "changes": {"svt": [], "ce": [], "skill": [{"id": 923550}, {"id": 923551}], "np": []}},
        ]
        entries = m.backfill_from_changes_log(records, state, NOW, raw)
        self.assertEqual([e["id"] for e in entries], ["skill_upgrade:105100:923551"])

    def test_the_log_path_dedupes_same_day_slot_rankups(self):
        raw = [
            servant(
                105100,
                skills=[
                    {"num": 3, "id": 923550, "priority": 1, "condQuestId": 94164500},
                    {"num": 3, "id": 923551, "priority": 2, "condQuestId": 94164500},
                ],
                noblePhantasms=[],
            )
        ]
        state = m.build_current_state(raw, [], [])
        records = [
            {"timestamp": NOW - DAY, "changes": {"svt": [], "ce": [], "skill": [{"id": 923550}], "np": []}},
            {"timestamp": NOW - DAY, "changes": {"svt": [], "ce": [], "skill": [{"id": 923551}], "np": []}},
        ]
        entries = m.backfill_from_changes_log(records, state, NOW, raw)
        self.assertEqual([e["id"] for e in entries], ["skill_upgrade:105100:923551"])

    def test_a_base_np_relisted_by_the_log_is_not_a_rank_up(self):
        raw = [
            servant(
                105100,
                skills=[],
                noblePhantasms=[{"id": 2001, "priority": 1, "condQuestId": 0}, {"id": 2002, "priority": 2, "condQuestId": 94164500}],
            )
        ]
        state = m.build_current_state(raw, [], [])
        records = [
            {"timestamp": NOW - DAY, "changes": {"svt": [], "ce": [], "skill": [], "np": [{"id": 2001}, {"id": 2002}]}}
        ]
        entries = m.backfill_from_changes_log(records, state, NOW, raw)
        self.assertEqual([e["id"] for e in entries], ["np_upgrade:105100:2002"])


class ParsersTests(unittest.TestCase):
    def test_read_ce_ids_from_generated_module(self):
        with tempfile.TemporaryDirectory() as d:
            path = os.path.join(d, "craft_essences.js")
            with open(path, "w", encoding="utf-8") as fh:
                fh.write(
                    'export const CE_DATA = {\n'
                    '  "9400970": {\n'
                    '    name: "Heroic Portrait",\n'
                    "    options: {\n"
                    '      "9400980": { name: "Variant" },\n'
                    "    },\n"
                    "  },\n"
                    '  "9308100": { name: "A" },\n'
                    "};\n"
                )
            self.assertEqual(m._read_ce_ids(path), ["9308100", "9400970"])

    def test_read_events_reads_every_server_list(self):
        with tempfile.TemporaryDirectory() as d:
            path = os.path.join(d, "event_shop.js")
            with open(path, "w", encoding="utf-8") as fh:
                fh.write(
                    'export const EVENT_SHOP_DATA = {\n'
                    '  "servers": {\n'
                    '    "JP": [{ "id": 80639, "name": "Water", "startedAt": 1794394800 }],\n'
                    '    "NA": [{ "id": 80506, "name": "Xmas", "startedAt": 1796961600 }],\n'
                    '    "KR": [{ "id": 80534, "name": "New Year", "startedAt": 1793847600 }]\n'
                    "  },\n"
                    '  "events": [{ "event": { "id": 1, "name": "snapshot", "startedAt": 1 } }]\n'
                    "};\n"
                )
            # Every region's own schedule is a debut for its own players, so all three lists read.
            self.assertEqual(
                m._read_events(path),
                [
                    {"id": 80639, "server": "JP", "name": "Water", "startedAt": 1794394800, "icon": ""},
                    {"id": 80506, "server": "NA", "name": "Xmas", "startedAt": 1796961600, "icon": ""},
                    {"id": 80534, "server": "KR", "name": "New Year", "startedAt": 1793847600, "icon": ""},
                ],
            )

    def test_read_events_takes_the_gold_tier_currency_icon(self):
        with tempfile.TemporaryDirectory() as d:
            path = os.path.join(d, "event_shop.js")
            with open(path, "w", encoding="utf-8") as fh:
                fh.write(
                    'export const EVENT_SHOP_DATA = {\n'
                    '  "servers": { "JP": ['
                    '{"id": 80639, "name": "Water", "startedAt": 1794394800},'
                    '{"id": 80494, "name": "Plain", "startedAt": 1794394800}] },\n'
                    '  "events": [\n'
                    '    { "event": { "id": 80639 }, "currencies": ['
                    '{"id": 1, "background": "bronze", "icon": "event_shop/item_1.webp"},'
                    '{"id": 2, "background": "silver", "icon": "event_shop/item_2.webp"},'
                    '{"id": 3, "background": "gold", "icon": "event_shop/item_3.webp"}] },\n'
                    '    { "event": { "id": 80494 }, "currencies": ['
                    '{"id": 4, "background": "bronze", "icon": "event_shop/item_4.webp"}] }\n'
                    "  ]\n"
                    "};\n"
                )
            # The tier cards' rule: the first currency whose background is "gold"; no Gold tier -> "".
            self.assertEqual(
                m._read_events(path),
                [
                    {"id": 80639, "server": "JP", "name": "Water", "startedAt": 1794394800, "icon": "event_shop/item_3.webp"},
                    {"id": 80494, "server": "JP", "name": "Plain", "startedAt": 1794394800, "icon": ""},
                ],
            )


class UpdateChangelogTests(unittest.TestCase):
    def test_first_run_backfills_then_second_run_diffs(self):
        with tempfile.TemporaryDirectory() as d:
            os.makedirs(os.path.join(d, ".cache", "atlas"))
            os.makedirs(os.path.join(d, "src", "scripts", "data"))
            raw = [servant(100100)]
            with open(os.path.join(d, ".cache", "atlas", "nice_servant_lore_lang_en.json"), "w") as fh:
                json.dump(raw, fh)
            with open(os.path.join(d, "src", "scripts", "data", "craft_essences.js"), "w") as fh:
                fh.write('export const CE_DATA = {\n  "9400970": { name: "A" },\n};\n')
            with open(os.path.join(d, "src", "scripts", "data", "event_shop.js"), "w") as fh:
                fh.write(
                    'export const EVENT_SHOP_DATA = {"servers": {"JP": ['
                    '{"id": 5, "name": "E", "startedAt": %d}]}, "events": []};\n' % (NOW - DAY)
                )

            offline = lambda _url: None  # no live fallback inside the test
            no_shop = lambda _url, _etag: (None, None)  # 304 -> no cached copy -> no shop history
            no_log = lambda _url, _etag: (None, None)  # 304 with no cached log -> the fallback path
            first = m.update_changelog(
                root_dir=d,
                cache_dir=os.path.join(d, ".cache", "atlas"),
                now_ts=NOW,
                fetch_fn=offline,
                fetch_shop_fn=no_shop,
                fetch_changes_fn=no_log,
            )
            self.assertEqual([e["type"] for e in first["entries"]], ["new_event"])
            self.assertTrue(os.path.exists(os.path.join(d, ".ci-baselines", "changelog_state.json")))
            self.assertTrue(os.path.exists(os.path.join(d, ".ci-baselines", "changelog.json")))
            self.assertTrue(os.path.exists(os.path.join(d, "public", "data", "changelog-state.json")))

            # Second run: new CE added, no previous diff of the servant -> a new_ce entry only.
            with open(os.path.join(d, "src", "scripts", "data", "craft_essences.js"), "w") as fh:
                fh.write('export const CE_DATA = {\n  "9400970": { name: "A" },\n  "9401970": { name: "B" },\n};\n')
            second = m.update_changelog(
                root_dir=d,
                cache_dir=os.path.join(d, ".cache", "atlas"),
                now_ts=NOW + DAY,
                fetch_fn=offline,
                fetch_shop_fn=no_shop,
            )
            types = {e["type"] for e in second["entries"]}
            self.assertIn("new_ce", types)
            self.assertIn("new_event", types)  # retained from the first run's log

    def test_first_run_dates_a_shop_ce_release(self):
        with tempfile.TemporaryDirectory() as d:
            os.makedirs(os.path.join(d, ".cache", "atlas"))
            os.makedirs(os.path.join(d, "src", "scripts", "data"))
            with open(os.path.join(d, ".cache", "atlas", "nice_servant_lore_lang_en.json"), "w") as fh:
                json.dump([servant(100100)], fh)
            with open(os.path.join(d, "src", "scripts", "data", "craft_essences.js"), "w") as fh:
                fh.write('export const CE_DATA = {\n  "9409790": { name: "A" },\n};\n')
            with open(os.path.join(d, "src", "scripts", "data", "event_shop.js"), "w") as fh:
                fh.write('export const EVENT_SHOP_DATA = {"servers": {"JP": []}, "events": []};\n')

            result = m.update_changelog(
                root_dir=d,
                cache_dir=os.path.join(d, ".cache", "atlas"),
                now_ts=NOW,
                fetch_fn=lambda _url: None,
                fetch_changes_fn=lambda *_a: (None, None),  # no log -> fall back to the shop export
                shop_data=[{"purchaseType": "servant", "targetIds": [9409790], "openedAt": NOW - DAY}],
            )
            ces = [e for e in result["entries"] if e["type"] == "new_ce"]
            self.assertEqual([e["id"] for e in ces], ["new_ce:9409790:"])
            self.assertEqual(ces[0]["ts"], NOW - DAY)  # the shop's release day, not the sync day

    def test_first_run_uses_the_change_log_and_never_fetches_the_shop(self):
        with tempfile.TemporaryDirectory() as d:
            os.makedirs(os.path.join(d, ".cache", "atlas"))
            os.makedirs(os.path.join(d, "src", "scripts", "data"))
            raw = [servant(100100, skills=[{"num": 1, "id": 1001}], noblePhantasms=[{"id": 2001}])]
            with open(os.path.join(d, ".cache", "atlas", "nice_servant_lore_lang_en.json"), "w") as fh:
                json.dump(raw, fh)
            with open(os.path.join(d, "src", "scripts", "data", "craft_essences.js"), "w") as fh:
                fh.write('export const CE_DATA = {\n  "9400970": { name: "A" },\n};\n')
            with open(os.path.join(d, "src", "scripts", "data", "event_shop.js"), "w") as fh:
                fh.write('export const EVENT_SHOP_DATA = {"servers": {"JP": []}, "events": []};\n')

            def boom(*_a, **_k):
                raise AssertionError("the shop export must not be fetched when the log loads")

            result = m.update_changelog(
                root_dir=d,
                cache_dir=os.path.join(d, ".cache", "atlas"),
                now_ts=NOW,
                fetch_fn=lambda _url: None,
                fetch_shop_fn=boom,
                changes_log_records=[
                    {
                        "timestamp": NOW - DAY,
                        "changes": {"svt": [{"id": 100100}], "ce": [], "skill": [{"id": 1001}], "np": [{"id": 2001}]},
                    }
                ],
            )
            # The servant's debut is the only update: its own initial skill and NP are not upgrades.
            self.assertEqual([e["id"] for e in result["entries"]], ["new_servant:100100:"])

    def test_first_run_dates_a_costume_from_its_raw_export(self):
        with tempfile.TemporaryDirectory() as d:
            os.makedirs(os.path.join(d, ".cache", "atlas"))
            os.makedirs(os.path.join(d, "src", "scripts", "data"))
            raw = [servant(705500, profile={"costume": {"705530": {"id": 11, "costumeCollectionNo": 151}}})]
            with open(os.path.join(d, ".cache", "atlas", "nice_servant_lore_lang_en.json"), "w") as fh:
                json.dump(raw, fh)
            with open(os.path.join(d, "src", "scripts", "data", "craft_essences.js"), "w") as fh:
                fh.write("export const CE_DATA = {};\n")
            with open(os.path.join(d, "src", "scripts", "data", "event_shop.js"), "w") as fh:
                fh.write('export const EVENT_SHOP_DATA = {"servers": {"JP": []}, "events": []};\n')

            result = m.update_changelog(
                root_dir=d,
                cache_dir=os.path.join(d, ".cache", "atlas"),
                now_ts=NOW,
                fetch_fn=lambda _url: None,
                fetch_changes_fn=lambda *_a: (None, None),  # no change log -> the shop fallback
                shop_data=[],  # and no shop rows
                fetch_raw_svt_fn=lambda _sid: {"mstSvtCostume": [{"id": 11, "openedAt": NOW - 3 * DAY}]},
            )
            costumes = [e for e in result["entries"] if e["type"] == "new_costume"]
            self.assertEqual([e["id"] for e in costumes], ["new_costume:705500:705530"])
            self.assertEqual(costumes[0]["ts"], NOW - 3 * DAY)

    def test_accepts_in_memory_servants_raw_without_disk_export(self):
        with tempfile.TemporaryDirectory() as d:
            os.makedirs(os.path.join(d, ".cache", "atlas"))
            os.makedirs(os.path.join(d, "src", "scripts", "data"))
            with open(os.path.join(d, "src", "scripts", "data", "craft_essences.js"), "w") as fh:
                fh.write("export const CE_DATA = {};\n")
            with open(os.path.join(d, "src", "scripts", "data", "event_shop.js"), "w") as fh:
                fh.write('export const EVENT_SHOP_DATA = {"servers": {"JP": []}, "events": []};\n')

            raw = [servant(100100, skills=[{"num": 1, "id": 1001}], noblePhantasms=[{"id": 2001}])]
            result = m.update_changelog(
                root_dir=d,
                cache_dir=os.path.join(d, ".cache", "atlas"),
                now_ts=NOW,
                fetch_fn=lambda _url: None,
                changes_log_records=[
                    {
                        "timestamp": NOW - DAY,
                        "changes": {"svt": [{"id": 100100}], "ce": [], "skill": [{"id": 1001}], "np": [{"id": 2001}]},
                    }
                ],
                servants_raw=raw,
            )
            self.assertIsNotNone(result)
            self.assertEqual([e["id"] for e in result["entries"]], ["new_servant:100100:"])

    def test_incremental_run_recovers_missed_debut_costume_on_in_window_servant(self):
        with tempfile.TemporaryDirectory() as d:
            os.makedirs(os.path.join(d, ".cache", "atlas"))
            os.makedirs(os.path.join(d, "src", "scripts", "data"))
            os.makedirs(os.path.join(d, ".ci-baselines"))
            debut_ts = NOW - 2 * DAY
            raw = [
                servant(306500, profile={"costume": {"306530": {"costumeCollectionNo": 153}}}),
                servant(2501700, profile={"costume": {"2501730": {"costumeCollectionNo": 152}}}),
                servant(506100, profile={"costume": {"506130": {"costumeCollectionNo": 154}}}),
            ]
            with open(os.path.join(d, "src", "scripts", "data", "craft_essences.js"), "w") as fh:
                fh.write("export const CE_DATA = {};\n")
            with open(os.path.join(d, "src", "scripts", "data", "event_shop.js"), "w") as fh:
                fh.write('export const EVENT_SHOP_DATA = {"servers": {"JP": []}, "events": []};\n')

            # Prev state already includes 306500+306530 (missed on debut) and 2501700+2501730 (already logged),
            # while 506100 existed without 506130 (brand-new costume today).
            prev_state = m.build_current_state(
                [
                    servant(306500, profile={"costume": {"306530": {"costumeCollectionNo": 153}}}),
                    servant(2501700, profile={"costume": {"2501730": {"costumeCollectionNo": 152}}}),
                    servant(506100, profile={"costume": {}}),
                ],
                [],
                [],
            )
            prev_log = {
                "version": 1,
                "entries": [
                    {"id": "new_servant:306500:", "type": "new_servant", "ts": debut_ts, "svtId": 306500, "rarity": 5, "className": "saber"},
                    {"id": "new_servant:506100:", "type": "new_servant", "ts": debut_ts, "svtId": 506100, "rarity": 5, "className": "saber"},
                    {"id": "new_servant:2501700:", "type": "new_servant", "ts": debut_ts - DAY, "svtId": 2501700, "rarity": 5, "className": "saber"},
                    {"id": "new_costume:2501700:2501730", "type": "new_costume", "ts": debut_ts - DAY - 72, "svtId": 2501700, "costumeId": 2501730},
                ],
            }
            with open(os.path.join(d, ".ci-baselines", "changelog_state.json"), "w") as fh:
                json.dump(prev_state, fh)
            with open(os.path.join(d, ".ci-baselines", "changelog.json"), "w") as fh:
                json.dump(prev_log, fh)

            result = m.update_changelog(
                root_dir=d,
                cache_dir=os.path.join(d, ".cache", "atlas"),
                now_ts=NOW,
                fetch_fn=lambda _url: None,
                servants_raw=raw,
            )
            by_id = {e["id"]: e for e in result["entries"]}
            # 306530 recovered at 306500's debut ts; 2501730 keeps its earlier ts; 506130 gets today's now ts.
            self.assertEqual(by_id["new_costume:306500:306530"]["ts"], debut_ts)
            self.assertEqual(by_id["new_costume:2501700:2501730"]["ts"], debut_ts - DAY - 72)
            self.assertEqual(by_id["new_costume:506100:506130"]["ts"], NOW)


if __name__ == "__main__":
    unittest.main()
