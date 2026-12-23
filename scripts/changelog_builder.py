#!/usr/bin/env python3
"""Game Updates changelog builder for the zero-commit Atlas sync pipeline.

Turns the Atlas exports the sync already cached into the 90-day "Game Updates"
changelog the site's modal reads. The model is a snapshot diff of the current
servant/CE/event catalog against the previous run, plus a one-off 90-day backfill
on the first run (no previous state anywhere): that backfill dates servants, rank
ups and Bond Gain CEs from Atlas's own change log, the JP events from the local
snapshot list, and every Spiritron Dress from ``mstSvtCostume.openedAt`` in the
servant's own raw export, which neither the log nor the shop carries.

Offline by default: only ``load_previous_state``'s cold-cache fallback, the
first-run change-log fetch (and, when that is unavailable, the first-run rank-up
quest probes and shop fetch it falls back to) touch the network, and each takes an
injectable fetch function so tests never do. Writes
``public/data/changelog.json``, ``public/data/changelog-state.json`` and the
``.ci-baselines/changelog.json`` / ``.ci-baselines/changelog_state.json`` copies CI
restores — all gitignored, so this module never publishes data to Git.
"""

import json
import os
import re
import sys
import time
from typing import Callable, Dict, List, Optional, Tuple

try:
    from atlas_http import fetch_url
except ImportError:  # package context (e.g. python3 -m scripts.changelog_builder)
    from scripts.atlas_http import fetch_url

RETENTION_SECONDS = 90 * 86400
LIVE_BASE_URL = "https://famakung.github.io/fgo-calculator/data"

# The regions the Event Select serves; every one gets its own "new_event" rows, so a player on any
# server sees that region's own event debut. Order matches sync_atlas_data's EVENT_SERVERS.
EVENT_SERVERS = ("JP", "NA", "CN", "TW", "KR")

# Rank Up quests are 8-digit 94xxxxxx; Interludes are 9-digit 91xxxxxxx. Probed separately so the
# (numerically larger, far more numerous) Interlude ids cannot starve the Rank Up scan.
QUEST_URL = "https://api.atlasacademy.io/basic/JP/quest/{qid}/{phase}"
RANKUP_PROBE_LIMIT = 50
INTERLUDE_PROBE_LIMIT = 20
STALE_STREAK_STOP = 5

# A servant's own raw export carries ``mstSvtCostume[*].openedAt``: the one source that dates a
# Spiritron Dress exactly, whether it came free from a mission or unlocked later in a shop.
RAW_SVT_URL = "https://api.atlasacademy.io/raw/JP/svt/{svt_id}"
COSTUME_PROBE_LIMIT = 40

# Shop releases (the Bond Gain CEs the change log does not cover) carry only ``openedAt``, so this
# export is the fallback that dates a CE to its release day.
NICE_SHOP_URL = "https://api.atlasacademy.io/export/JP/nice_shop.json"

# Atlas DB's own changelog: an NDJSON log of every export change since 2020-12. Undocumented (only
# its SPA reads it) and unmarked (each record re-lists every id that changed), but the only source
# that dates a servant's debut. Cold-start backfill only, behind the shop/probe fallback.
CHANGES_LOG_URL = "https://api.atlasacademy.io/changes/JP.log"


# --------------------------------------------------------------------------- #
# Snapshot extraction
# --------------------------------------------------------------------------- #

_CE_KEY_RE = re.compile(r'^ {2}"(\d+)": \{', re.M)


def _is_playable(svt: dict) -> bool:
    """A servant the app lists: a real playable class member, matching sync_atlas_data."""
    if svt.get("type") not in ("normal", "heroine"):
        return False
    return int(svt.get("collectionNo") or 0) > 0


def _costume_ids(svt: dict) -> List[int]:
    """Spiritron Dress ids owned by a servant (profile.costume keys with a real collectionNo)."""
    costumes = (svt.get("profile") or {}).get("costume") or {}
    ids = set()
    if isinstance(costumes, dict):
        for key, info in costumes.items():
            if isinstance(info, dict) and int(info.get("costumeCollectionNo") or 0) == 0:
                continue
            if str(key).isdigit():
                ids.add(int(key))
    return sorted(ids)


def build_current_state(servants_raw, ce_ids, events, now_ts: Optional[int] = None) -> dict:
    """Reduce the raw Atlas exports to the diffable snapshot shape.

    ``servants_raw`` is the nice servant lore export, ``ce_ids`` the Bond Gain CE
    ids, ``events`` the synced event dicts (server/id/name/startedAt). Events are keyed
    ``"{server}:{eventId}"`` so the same id on two regions is two entries; an event whose own
    start is in the future (announced but not begun) is not recorded when ``now_ts`` is given.
    """
    servants = {}
    for svt in servants_raw or []:
        if not _is_playable(svt):
            continue
        sid = svt.get("id")
        if sid is None:
            continue
        skills: Dict[str, set] = {}
        for sk in svt.get("skills") or []:
            num, skid = sk.get("num"), sk.get("id")
            if num is None or skid is None:
                continue
            skills.setdefault(str(num), set()).add(int(skid))
        nps = sorted(int(np["id"]) for np in (svt.get("noblePhantasms") or []) if np.get("id") is not None)
        servants[str(sid)] = {
            "collectionNo": int(svt.get("collectionNo") or 0),
            "rarity": int(svt.get("rarity") or 0),
            "className": svt.get("className") or "",
            "skills": {num: sorted(ids) for num, ids in skills.items()},
            "nps": nps,
            "costumes": _costume_ids(svt),
        }

    events_map = {}
    for ev in events or []:
        eid = ev.get("id")
        if eid is None:
            continue
        server = (ev.get("server") or "JP").upper()
        started = int(ev.get("startedAt") or 0)
        if now_ts is not None and started > now_ts:
            continue  # announced for a future date: not a game update yet, so not in the snapshot
        # Game event names embed raw newlines ("...\n～subtitle～"); the modal renders one line, and
        # this map is the single source both the diff and the first-run backfill copy the name from.
        events_map[f"{server}:{eid}"] = {
            "server": server,
            "eventId": int(eid),
            "name": " ".join((ev.get("name") or "").split()),
            "startedAt": started,
            "icon": ev.get("icon") or "",
        }

    return {
        "servants": servants,
        "ces": sorted(str(c) for c in (ce_ids or [])),
        "events": events_map,
    }


# --------------------------------------------------------------------------- #
# State loading
# --------------------------------------------------------------------------- #

def _read_json(path: str):
    try:
        with open(path, encoding="utf-8") as fh:
            return json.load(fh)
    except (OSError, ValueError):
        return None


def _default_fetch(url: str, timeout: int = 10):
    payload, _etag = fetch_url(url, timeout=timeout, retries=1)
    return payload


def _http_json(url: str, fetch_fn: Optional[Callable] = None):
    try:
        raw = (fetch_fn or _default_fetch)(url)
    except Exception:
        return None
    if not raw:
        return None
    try:
        return json.loads(raw)
    except (ValueError, TypeError):
        return None


def load_previous_state(
    baseline_path: str,
    baseline_log_path: str,
    public_state_path: str,
    public_log_path: str,
    fetch_fn: Optional[Callable] = None,
) -> Tuple[Optional[dict], List[dict]]:
    """Previous snapshot + entry log.

    A CI cold build has neither the public files nor a checkout copy, so the entry log falls back to
    the ``.ci-baselines`` copy before the live site, and the snapshot only to the live site.
    """
    prev_state = _read_json(baseline_path)
    if prev_state is None:
        prev_state = _read_json(public_state_path)

    log = _read_json(public_log_path)
    if not isinstance(log, dict):
        log = _read_json(baseline_log_path)
    entries = list(log.get("entries") or []) if isinstance(log, dict) else []

    if prev_state is None:
        remote = _http_json(f"{LIVE_BASE_URL}/changelog-state.json", fetch_fn)
        if isinstance(remote, dict):
            prev_state = remote
    if not entries:
        remote_log = _http_json(f"{LIVE_BASE_URL}/changelog.json", fetch_fn)
        if isinstance(remote_log, dict):
            entries = list(remote_log.get("entries") or [])

    return prev_state, entries


# --------------------------------------------------------------------------- #
# Snapshot diff
# --------------------------------------------------------------------------- #

_LEGACY_EVENT_ID_RE = re.compile(r"^new_event:(\d+):$")


def _normalize_event_key(key: str) -> str:
    """A pre-server-scoping state keyed events by bare id; those were all JP, so scope them."""
    return key if ":" in str(key) else f"JP:{key}"


def _normalize_entry(entry: dict) -> dict:
    """Fold a legacy JP-only ``new_event:{eid}:`` entry onto the server-scoped id."""
    match = _LEGACY_EVENT_ID_RE.match(str(entry.get("id") or ""))
    if not match:
        return entry
    normalized = dict(entry)
    normalized["id"] = f"new_event:JP:{match.group(1)}:"
    normalized.setdefault("server", "JP")
    return normalized


def diff_states(prev_state: dict, curr_state: dict, now_ts: int) -> List[dict]:
    """Entries for anything present in curr_state but missing from prev_state."""
    entries: List[dict] = []
    prev_svts = prev_state.get("servants") or {}

    for sid, cur in (curr_state.get("servants") or {}).items():
        prev = prev_svts.get(sid)
        if prev is None:
            entries.append(
                {
                    "id": f"new_servant:{sid}:",
                    "type": "new_servant",
                    "ts": now_ts,
                    "svtId": int(sid),
                    "rarity": cur.get("rarity", 0),
                    "className": cur.get("className", ""),
                }
            )
        else:
            for num, ids in (cur.get("skills") or {}).items():
                prev_ids = set((prev.get("skills") or {}).get(num) or [])
                for skid in ids:
                    if skid not in prev_ids:
                        entries.append(
                            {
                                "id": f"skill_upgrade:{sid}:{skid}",
                                "type": "skill_upgrade",
                                "ts": now_ts,
                                "svtId": int(sid),
                                "slot": int(num),
                                "skillId": int(skid),
                            }
                        )
            prev_nps = set(prev.get("nps") or [])
            for npid in cur.get("nps") or []:
                if npid not in prev_nps:
                    entries.append(
                        {"id": f"np_upgrade:{sid}:{npid}", "type": "np_upgrade", "ts": now_ts, "svtId": int(sid), "npId": int(npid)}
                    )
        prev_cos = set((prev.get("costumes") or []) if prev is not None else [])
        for cid in cur.get("costumes") or []:
            if cid not in prev_cos:
                entries.append(
                    {
                        "id": f"new_costume:{sid}:{cid}",
                        "type": "new_costume",
                        "ts": now_ts,
                        "svtId": int(sid),
                        "costumeId": int(cid),
                    }
                )

    prev_ces = set(prev_state.get("ces") or [])
    for cid in curr_state.get("ces") or []:
        if cid not in prev_ces:
            entries.append({"id": f"new_ce:{cid}:", "type": "new_ce", "ts": now_ts, "ceId": str(cid)})

    cutoff = now_ts - RETENTION_SECONDS
    prev_events = {_normalize_event_key(k): v for k, v in (prev_state.get("events") or {}).items()}
    for ekey, ev in (curr_state.get("events") or {}).items():
        if ekey in prev_events:
            continue
        server = ev.get("server") or "JP"
        eid = ev.get("eventId")
        if eid is None:
            continue
        started = int(ev.get("startedAt") or 0)
        if started > 0:
            # A rerun is re-listed long after it ran; dating it "today" would be a lie, so an event
            # whose own start is older than the window is not an update at all. An announced future
            # event (start after now) is not an update yet either.
            if started < cutoff or started > now_ts:
                continue
            ts = started
        else:
            ts = now_ts
        entry = {
            "id": f"new_event:{server}:{eid}:",
            "type": "new_event",
            "ts": ts,
            "server": server,
            "eventId": int(eid),
            "eventName": ev.get("name", ""),
        }
        if ev.get("icon"):
            entry["eventIcon"] = ev["icon"]
        entries.append(entry)

    return entries


# --------------------------------------------------------------------------- #
# Day-1 backfill
# --------------------------------------------------------------------------- #

def _default_fetch_quest(qid: int, phase: int, timeout: int = 10):
    payload, _etag = fetch_url(QUEST_URL.format(qid=qid, phase=phase), timeout=timeout, retries=1)
    if not payload:
        return None
    return json.loads(payload)


def _default_fetch_shop(url: str, etag: Optional[str], timeout: int = 30):
    """``(payload, etag)``; ``(None, None)`` means 304, so the caller keeps the cached copy."""
    return fetch_url(url, timeout=timeout, retries=2, if_none_match=etag)


def _default_fetch_changes(url: str, etag: Optional[str], timeout: int = 20):
    """``(payload, etag)``; ``(None, None)`` means 304, so the caller keeps the cached copy."""
    return fetch_url(url, timeout=timeout, retries=2, if_none_match=etag)


def _parse_changes_log(raw) -> Optional[list]:
    """NDJSON -> records; ``None`` when any line is unparseable (a truncated download)."""
    text = raw.decode("utf-8", "replace") if isinstance(raw, (bytes, bytearray)) else str(raw)
    records = []
    for line in text.splitlines():
        if not line.strip():
            continue
        try:
            records.append(json.loads(line))
        except ValueError:
            return None
    return records or None


def _read_changes_log(path: str) -> Optional[list]:
    try:
        with open(path, "rb") as fh:
            raw = fh.read()
    except OSError:
        return None
    return _parse_changes_log(raw)


def load_changes_log(
    cache_dir: str,
    fetch_changes_fn: Optional[Callable] = None,
    changes_records=None,
) -> Optional[list]:
    """The Atlas change log, ETag-cached at ``{cache_dir}/changes_JP.log``.

    ``changes_records`` short-circuits everything (tests pass it to stay offline). A failed or
    unparseable fetch falls back to the cached copy, and no usable copy yields ``None``: the caller
    then degrades to the quest-probe backfill. The URL is undocumented (only Atlas DB's own SPA
    reads it), so every failure here must stay non-fatal.
    """
    if changes_records is not None:
        return changes_records
    path = os.path.join(cache_dir, "changes_JP.log")
    etag_path = f"{path}.etag"
    try:
        with open(etag_path, encoding="utf-8") as fh:
            etag = fh.read().strip() or None
    except OSError:
        etag = None
    try:
        raw, new_etag = (fetch_changes_fn or _default_fetch_changes)(CHANGES_LOG_URL, etag)
    except Exception:
        return _read_changes_log(path)
    if raw is None:
        return _read_changes_log(path)
    data = raw.encode("utf-8") if isinstance(raw, str) else raw
    parsed = _parse_changes_log(data)
    if parsed is None:
        return _read_changes_log(path)
    try:
        os.makedirs(cache_dir, exist_ok=True)
        with open(path, "wb") as fh:
            fh.write(data)
        if new_etag:
            with open(etag_path, "w", encoding="utf-8") as fh:
                fh.write(new_etag)
    except OSError:
        pass
    return parsed


def _skill_gate(servants_raw) -> Tuple[Dict[int, Tuple[int, int, int, int]], Dict[Tuple[int, int], int]]:
    """``skillId -> (svtId, slot, condQuestId, priority)`` plus each ``(svtId, slot)``'s minimum
    priority. A slot's base skill sits at the lowest priority and a strengthened one above it, so
    this is what tells a real rank up from a base skill the change log merely re-listed."""
    info: Dict[int, Tuple[int, int, int, int]] = {}
    slot_min: Dict[Tuple[int, int], int] = {}
    for svt in servants_raw or []:
        if not _is_playable(svt):
            continue
        sid = int(svt.get("id") or 0)
        for sk in svt.get("skills") or []:
            if sk.get("id") is None:
                continue
            slot = int(sk.get("num") or 0)
            prio = int(sk.get("priority") or 0)
            info[int(sk["id"])] = (sid, slot, int(sk.get("condQuestId") or 0), prio)
            key = (sid, slot)
            slot_min[key] = min(slot_min.get(key, prio), prio)
    return info, slot_min


def _np_gate(servants_raw) -> Tuple[Dict[int, Tuple[int, int, int]], Dict[int, int]]:
    """``npId -> (svtId, condQuestId, priority)`` plus each servant's minimum NP priority."""
    info: Dict[int, Tuple[int, int, int]] = {}
    svt_min: Dict[int, int] = {}
    for svt in servants_raw or []:
        if not _is_playable(svt):
            continue
        sid = int(svt.get("id") or 0)
        for np in svt.get("noblePhantasms") or []:
            if np.get("id") is None:
                continue
            prio = int(np.get("priority") or 0)
            info[int(np["id"])] = (sid, int(np.get("condQuestId") or 0), prio)
            svt_min[sid] = min(svt_min.get(sid, prio), prio)
    return info, svt_min


def dedupe_upgrades(entries: List[dict]) -> List[dict]:
    """One rank up per day: ``(svtId, slot)`` for skills, ``svtId`` for NPs, same UTC day.

    A single rank up quest can raise several skill ids in one slot at once, which would otherwise
    show as duplicate rows. The highest skillId/npId wins, its earliest ts breaking a tie.
    """
    kept: List[dict] = []
    at: Dict[Tuple, int] = {}
    for entry in entries:
        etype = entry.get("type")
        if etype not in ("skill_upgrade", "np_upgrade"):
            kept.append(entry)
            continue
        day = int(entry.get("ts") or 0) // 86400
        field = "skillId" if etype == "skill_upgrade" else "npId"
        if etype == "skill_upgrade":
            key = (etype, entry.get("svtId"), entry.get("slot"), day)
        else:
            key = (etype, entry.get("svtId"), day)
        pos = at.get(key)
        if pos is None:
            at[key] = len(kept)
            kept.append(entry)
            continue
        old = kept[pos]
        if (int(entry.get(field) or 0), -int(entry.get("ts") or 0)) > (int(old.get(field) or 0), -int(old.get("ts") or 0)):
            kept[pos] = entry
    return kept


def backfill_from_changes_log(records, curr_state: dict, now_ts: int, servants_raw=None) -> List[dict]:
    """In-window history from the Atlas change log: a servant, a rank up or a Bond Gain CE whose
    *first* appearance over the whole log falls inside the 90 days.

    The log re-lists every id in every changed export and marks nothing new, so an id counts as new
    only at its first appearance, and a skill or NP is an upgrade only when it appears strictly
    after its owner servant's own first appearance (a servant's debut record carries its initial
    kit, which is not an update). Every id is matched against the app's own lists, which drops the
    log's bulk re-exports, NPC skeletons, enemy skills and non-Bond CEs. ``servants_raw`` adds the
    second test the log cannot make: a skill/NP at its slot's minimum priority with no gating quest
    is a base entry, not an upgrade, so a re-listed debut kit (svt 105100's skill 923550) stays out.
    """
    cutoff = now_ts - RETENTION_SECONDS
    playable_svts = curr_state.get("servants") or {}

    skill_owner: Dict[int, Tuple[int, int]] = {}
    np_owner: Dict[int, int] = {}
    for sid, info in playable_svts.items():
        for num, ids in (info.get("skills") or {}).items():
            for skid in ids:
                skill_owner[int(skid)] = (int(sid), int(num))
        for npid in info.get("nps") or []:
            np_owner[int(npid)] = int(sid)
    bond_ces = set(curr_state.get("ces") or [])
    skill_gate, slot_min = _skill_gate(servants_raw)
    np_gate, svt_min = _np_gate(servants_raw)

    first_svt_ts: Dict[int, int] = {}
    first_ce_ts: Dict[int, int] = {}
    first_skill_ts: Dict[int, int] = {}
    first_np_ts: Dict[int, int] = {}
    for record in sorted(records or [], key=lambda r: int(r.get("timestamp") or 0)):
        ts = int(record.get("timestamp") or 0)
        changes = record.get("changes") or {}
        for key, first in (("svt", first_svt_ts), ("ce", first_ce_ts), ("skill", first_skill_ts), ("np", first_np_ts)):
            for item in changes.get(key) or []:
                first.setdefault(int(item.get("id") or 0), ts)

    def in_window(ts: int) -> bool:
        return cutoff <= ts <= now_ts

    entries: List[dict] = []
    for sid, ts in first_svt_ts.items():
        info = playable_svts.get(str(sid))
        if info is None or not in_window(ts):
            continue
        entries.append(
            {
                "id": f"new_servant:{sid}:",
                "type": "new_servant",
                "ts": ts,
                "svtId": sid,
                "rarity": info.get("rarity", 0),
                "className": info.get("className", ""),
            }
        )
    for skid, ts in first_skill_ts.items():
        owner = skill_owner.get(skid)
        if owner is None or not in_window(ts):
            continue
        svt_id, slot = owner
        if ts <= first_svt_ts.get(svt_id, 0):
            continue  # shipped on the debut record, so not an upgrade
        gate = skill_gate.get(skid)
        if gate is not None:
            _, _, cond, prio = gate
            if cond <= 0 and prio <= slot_min.get((svt_id, slot), prio):
                continue  # the slot's base skill, re-listed by the log rather than strengthened
        entries.append(
            {
                "id": f"skill_upgrade:{svt_id}:{skid}",
                "type": "skill_upgrade",
                "ts": ts,
                "svtId": svt_id,
                "slot": slot,
                "skillId": skid,
            }
        )
    for npid, ts in first_np_ts.items():
        svt_id = np_owner.get(npid)
        if svt_id is None or not in_window(ts) or ts <= first_svt_ts.get(svt_id, 0):
            continue
        gate = np_gate.get(npid)
        if gate is not None:
            _, cond, prio = gate
            if cond <= 0 and prio <= svt_min.get(svt_id, prio):
                continue  # the servant's base NP, re-listed rather than strengthened
        entries.append({"id": f"np_upgrade:{svt_id}:{npid}", "type": "np_upgrade", "ts": ts, "svtId": svt_id, "npId": npid})
    for cid, ts in first_ce_ts.items():
        if str(cid) not in bond_ces or not in_window(ts):
            continue
        entries.append({"id": f"new_ce:{cid}:", "type": "new_ce", "ts": ts, "ceId": str(cid)})
    entries.sort(key=lambda e: (int(e["ts"]), e["id"]))
    return dedupe_upgrades(entries)


def load_shop_items(
    cache_dir: str,
    fetch_shop_fn: Optional[Callable] = None,
    shop_data=None,
) -> Optional[list]:
    """The Atlas shop export, ETag-cached at ``{cache_dir}/nice_shop.json``.

    ``shop_data`` short-circuits everything (tests pass it to stay offline). A failed or
    unparseable fetch falls back to the cached copy, and no cache yields ``None``: the caller
    treats a missing shop as "no Bond Gain CE history", never as an error.
    """
    if shop_data is not None:
        return shop_data
    path = os.path.join(cache_dir, "nice_shop.json")
    etag_path = f"{path}.etag"
    try:
        with open(etag_path, encoding="utf-8") as fh:
            etag = fh.read().strip() or None
    except OSError:
        etag = None
    try:
        raw, new_etag = (fetch_shop_fn or _default_fetch_shop)(NICE_SHOP_URL, etag)
    except Exception:
        return _read_json(path)
    if raw is None:
        return _read_json(path)
    try:
        data = json.loads(raw)
    except (ValueError, TypeError):
        return _read_json(path)
    try:
        os.makedirs(cache_dir, exist_ok=True)
        with open(path, "wb") as fh:
            fh.write(raw)
        if new_etag:
            with open(etag_path, "w", encoding="utf-8") as fh:
                fh.write(new_etag)
    except OSError:
        pass
    return data


def _rankup_candidates(servants_raw) -> Dict[str, List[tuple]]:
    """(qid, phase, svtId, kind, slot, subId) for every gated skill/NP, grouped by id prefix."""
    groups: Dict[str, List[tuple]] = {}
    for svt in servants_raw or []:
        if not _is_playable(svt):
            continue
        sid = svt.get("id")
        if sid is None:
            continue
        for sk in svt.get("skills") or []:
            qid = sk.get("condQuestId")
            if qid:
                groups.setdefault(str(qid)[:2], []).append(
                    (int(qid), int(sk.get("condQuestPhase") or 1), int(sid), "skill", int(sk.get("num") or 0), int(sk.get("id")))
                )
        for np in svt.get("noblePhantasms") or []:
            qid = np.get("condQuestId")
            if qid and np.get("id") is not None:
                groups.setdefault(str(qid)[:2], []).append(
                    (int(qid), int(np.get("condQuestPhase") or 1), int(sid), "np", 0, int(np["id"]))
                )
    return groups


def _costume_opened_at(raw_svt, release_id: int, collection_no: int) -> int:
    """``openedAt`` of the raw ``mstSvtCostume`` matching this dress (release id, then collection)."""
    for cos in (raw_svt or {}).get("mstSvtCostume") or []:
        if not isinstance(cos, dict):
            continue
        if int(cos.get("id") or 0) == release_id or int(cos.get("costumeCollectionNo") or 0) == collection_no:
            return int(cos.get("openedAt") or 0)
    return 0


def backfill_costumes_from_raw(
    servants_raw,
    now_ts: int,
    fetch_raw_svt_fn: Optional[Callable] = None,
) -> List[dict]:
    """Every in-window Spiritron Dress, dated exactly by ``mstSvtCostume.openedAt``.

    ``profile.costume`` lists the dresses a servant owns but no release day, and the shop export
    omits free mission unlocks, so each costume's own raw servant export is the only source that
    dates them all: a free mission one (#151) and a delayed shop unlock (#152) alike. Candidates
    are walked newest-first by ``costumeCollectionNo`` and each servant is fetched at most once
    (``COSTUME_PROBE_LIMIT`` servants), stopping after ``STALE_STREAK_STOP`` consecutive costumes
    released before the window, so a cold start probes a bounded handful of servant exports.
    """
    cutoff = now_ts - RETENTION_SECONDS
    candidates = []
    for svt in servants_raw or []:
        if not _is_playable(svt):
            continue
        sid = int(svt.get("id") or 0)
        costumes = (svt.get("profile") or {}).get("costume") or {}
        if not isinstance(costumes, dict):
            continue
        for key, info in costumes.items():
            if not isinstance(info, dict) or not str(key).isdigit():
                continue
            collection_no = int(info.get("costumeCollectionNo") or 0)
            if collection_no == 0 or info.get("id") is None:
                continue
            candidates.append((collection_no, int(key), sid, int(info["id"])))
    candidates.sort(key=lambda c: -c[0])

    fetch = fetch_raw_svt_fn or (lambda svt_id: _http_json(RAW_SVT_URL.format(svt_id=svt_id)))
    raw_cache: Dict[int, Optional[dict]] = {}
    probed = 0
    stale = 0
    entries: List[dict] = []
    for collection_no, costume_id, svt_id, release_id in candidates:
        if svt_id not in raw_cache:
            if probed >= COSTUME_PROBE_LIMIT:
                break
            probed += 1
            raw_cache[svt_id] = fetch(svt_id)
        opened = _costume_opened_at(raw_cache[svt_id], release_id, collection_no)
        if opened and opened < cutoff:
            stale += 1
            if stale >= STALE_STREAK_STOP:
                break
            continue
        stale = 0
        if opened and opened <= now_ts:
            entries.append(
                {
                    "id": f"new_costume:{svt_id}:{costume_id}",
                    "type": "new_costume",
                    "ts": opened,
                    "svtId": svt_id,
                    "costumeId": costume_id,
                }
            )
    return entries


def backfill_shop_entries(shop_items, ce_ids, cutoff: int, now_ts: int) -> List[dict]:
    """Bond Gain CE releases the shop export dates inside the window."""
    entries: List[dict] = []
    known_ces = set(ce_ids or [])
    for item in shop_items or []:
        if not isinstance(item, dict):
            continue
        opened = int(item.get("openedAt") or 0)
        if not cutoff <= opened <= now_ts:
            continue
        for target in (str(t) for t in (item.get("targetIds") or [])):
            if target in known_ces:
                entries.append({"id": f"new_ce:{target}:", "type": "new_ce", "ts": opened, "ceId": target})
    return entries


def backfill_recent_entries(
    servants_raw,
    events,
    now_ts: int,
    fetch_quest_fn: Optional[Callable] = None,
    shop_items=None,
    ce_ids=None,
    curr_state: Optional[dict] = None,
    changes_records=None,
    fetch_raw_svt_fn: Optional[Callable] = None,
) -> List[dict]:
    """First-run history: JP events, their Spiritron Dresses, then either the Atlas change log
    (servants, rank ups, Bond Gain CEs) or, when that is unavailable, the shop's Bond Gain CE
    releases and the rank-up quest probes.

    ``events`` is the server-scoped snapshot map from ``build_current_state``
    (``"{server}:{eventId}"`` -> server/eventId/name/startedAt). Every costume is dated from
    ``backfill_costumes_from_raw`` instead, so a free mission unlock and a delayed shop unlock both
    carry their exact release day. A loaded ``changes_records`` dates every other type, so neither
    the shop export nor a quest probe is then needed.
    """
    cutoff = now_ts - RETENTION_SECONDS
    entries: List[dict] = []

    for ekey, ev in (events or {}).items():
        started = int(ev.get("startedAt") or 0)
        if not cutoff <= started <= now_ts:
            continue
        server = ev.get("server") or "JP"
        eid = ev.get("eventId")
        if eid is None:
            eid = int(str(ekey).split(":")[-1])
        entry = {
            "id": f"new_event:{server}:{eid}:",
            "type": "new_event",
            "ts": started,
            "server": server,
            "eventId": int(eid),
            "eventName": ev.get("name", ""),
        }
        if ev.get("icon"):
            entry["eventIcon"] = ev["icon"]
        entries.append(entry)

    entries.extend(backfill_costumes_from_raw(servants_raw, now_ts, fetch_raw_svt_fn))

    if changes_records is not None and curr_state is not None:
        entries.extend(backfill_from_changes_log(changes_records, curr_state, now_ts, servants_raw))
        return entries

    entries.extend(backfill_shop_entries(shop_items, ce_ids, cutoff, now_ts))

    fetch_quest = fetch_quest_fn or _default_fetch_quest
    groups = _rankup_candidates(servants_raw)
    for prefix, limit in (("94", RANKUP_PROBE_LIMIT), ("91", INTERLUDE_PROBE_LIMIT)):
        probes = 0
        stale = 0
        seen = set()
        for qid, phase, sid, kind, slot, sub_id in sorted(groups.get(prefix, []), key=lambda t: -t[0]):
            if (qid, phase) in seen:
                continue
            seen.add((qid, phase))
            if probes >= limit:
                break
            probes += 1
            try:
                quest = fetch_quest(qid, phase)
            except Exception:
                continue
            opened = int((quest or {}).get("openedAt") or 0)
            if not opened:
                continue
            if opened < cutoff:
                stale += 1
                if stale >= STALE_STREAK_STOP:
                    break
                continue
            stale = 0
            if opened > now_ts:
                continue
            if kind == "skill":
                entries.append(
                    {
                        "id": f"skill_upgrade:{sid}:{sub_id}",
                        "type": "skill_upgrade",
                        "ts": opened,
                        "svtId": sid,
                        "slot": slot,
                        "skillId": sub_id,
                    }
                )
            else:
                entries.append(
                    {"id": f"np_upgrade:{sid}:{sub_id}", "type": "np_upgrade", "ts": opened, "svtId": sid, "npId": sub_id}
                )

    return entries


# --------------------------------------------------------------------------- #
# Merge / write
# --------------------------------------------------------------------------- #

def merge_entries(prev_entries, new_entries, now_ts: int) -> List[dict]:
    """Dedupe by id (earliest ts wins) and by UTC day for rank ups, prune, newest first."""
    cutoff = now_ts - RETENTION_SECONDS
    by_id: Dict[str, dict] = {}
    for entry in list(prev_entries or []) + list(new_entries or []):
        entry = _normalize_entry(entry)
        eid = entry.get("id")
        if not eid:
            continue
        old = by_id.get(eid)
        if old is None or int(entry.get("ts") or 0) < int(old.get("ts") or 0):
            by_id[eid] = entry
    kept = [e for e in by_id.values() if int(e.get("ts") or 0) >= cutoff]
    kept = dedupe_upgrades(kept)
    kept.sort(key=lambda e: (-int(e.get("ts") or 0), e["id"]))
    return kept


def _read_module_json(path: str):
    """Parse a generated ``export const X = {...};`` module (its object body is valid JSON)."""
    try:
        with open(path, encoding="utf-8") as fh:
            text = fh.read()
    except OSError:
        return None
    start, end = text.find("{"), text.rfind("}")
    if start == -1 or end == -1 or end < start:
        return None
    try:
        return json.loads(text[start : end + 1])
    except ValueError:
        return None


def _read_events(path: str) -> List[dict]:
    """The event list from the generated EVENT_SHOP_DATA module, every region in ``EVENT_SERVERS``.

    Each region's own schedule is the game update its players see, so all five lists are read; a
    JP list carrying id 80639 and an NA list carrying 80506 are two different debuts. Each entry
    also carries the Gold-tier currency's icon from the matching ``events`` snapshot ("" when the
    shop has no Gold tier), so the modal can show the event's own currency art.
    """
    data = _read_module_json(path) or {}
    gold_icons = {}
    for snapshot in data.get("events") or []:
        if not isinstance(snapshot, dict):
            continue
        snapshot_event = snapshot.get("event") or {}
        if snapshot_event.get("id") is None:
            continue
        for currency in snapshot.get("currencies") or []:
            # The tier cards' one rule (EventShop.currencyForTier): first currency whose background
            # carries the tier. A shop with no Gold tier contributes no icon.
            if isinstance(currency, dict) and currency.get("background") == "gold":
                gold_icons[int(snapshot_event["id"])] = currency.get("icon") or ""
                break
    events = []
    for server in EVENT_SERVERS:
        for ev in (data.get("servers") or {}).get(server) or []:
            if ev.get("id") is None:
                continue
            eid = int(ev["id"])
            events.append(
                {
                    "id": eid,
                    "server": server,
                    "name": ev.get("name") or "",
                    "startedAt": int(ev.get("startedAt") or 0),
                    "icon": gold_icons.get(eid, ""),
                }
            )
    return events


def _read_ce_ids(path: str) -> List[str]:
    """Top-level Bond Gain CE keys from the generated CE_DATA module."""
    try:
        with open(path, encoding="utf-8") as fh:
            text = fh.read()
    except OSError:
        return []
    return sorted(set(_CE_KEY_RE.findall(text)))


def _atomic_write_json(path: str, obj) -> None:
    os.makedirs(os.path.dirname(path), exist_ok=True)
    tmp = f"{path}.tmp.{os.getpid()}"
    try:
        with open(tmp, "w", encoding="utf-8") as fh:
            json.dump(obj, fh, ensure_ascii=False, separators=(",", ":"))
            fh.write("\n")
        os.replace(tmp, path)
    except BaseException:
        try:
            os.unlink(tmp)
        except OSError:
            pass
        raise


def update_changelog(
    root_dir: Optional[str] = None,
    cache_dir: Optional[str] = None,
    now_ts: Optional[int] = None,
    fetch_quest_fn: Optional[Callable] = None,
    fetch_fn: Optional[Callable] = None,
    fetch_shop_fn: Optional[Callable] = None,
    shop_data=None,
    fetch_changes_fn: Optional[Callable] = None,
    changes_log_records=None,
    fetch_raw_svt_fn: Optional[Callable] = None,
    servants_raw=None,
) -> Optional[dict]:
    """Build and persist the changelog. Returns the written log dict, or None when unbuildable."""
    root = root_dir or os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
    cache = cache_dir or os.path.join(root, ".cache", "atlas")
    now = int(now_ts if now_ts is not None else time.time())

    if servants_raw is None:
        servants_raw = _read_json(os.path.join(cache, "nice_servant_lore_lang_en.json"))
    if not isinstance(servants_raw, list) or not servants_raw:
        return None

    event_shop_path = os.path.join(root, "src", "scripts", "data", "event_shop.js")
    curr_state = build_current_state(
        servants_raw,
        _read_ce_ids(os.path.join(root, "src", "scripts", "data", "craft_essences.js")),
        _read_events(event_shop_path),
        now_ts=now,
    )

    baseline_path = os.path.join(root, ".ci-baselines", "changelog_state.json")
    baseline_log_path = os.path.join(root, ".ci-baselines", "changelog.json")
    public_state_path = os.path.join(root, "public", "data", "changelog-state.json")
    public_log_path = os.path.join(root, "public", "data", "changelog.json")

    prev_state, prev_entries = load_previous_state(
        baseline_path, baseline_log_path, public_state_path, public_log_path, fetch_fn
    )

    if prev_state is None:
        # The change log dates servants, rank ups and Bond Gain CEs; only when it is unavailable do
        # we pay for the 6.8 MB shop export and the 70 quest probes instead. Costumes always come
        # from the servant exports, which neither the log nor the shop dates completely.
        changes_records = load_changes_log(cache, fetch_changes_fn, changes_log_records)
        new_entries = backfill_recent_entries(
            servants_raw,
            curr_state["events"],
            now,
            fetch_quest_fn,
            shop_items=None if changes_records is not None else load_shop_items(cache, fetch_shop_fn, shop_data),
            ce_ids=curr_state["ces"],
            curr_state=curr_state,
            changes_records=changes_records,
            fetch_raw_svt_fn=fetch_raw_svt_fn,
        )
    else:
        new_entries = diff_states(prev_state, curr_state, now)
        # Recover debut costumes already snapshotted before diff_states emitted costumes on new servants.
        seen_ids = {e.get("id") for e in prev_entries} | {e.get("id") for e in new_entries}
        cutoff = now - RETENTION_SECONDS
        curr_svts = curr_state.get("servants") or {}
        for entry in prev_entries:
            if entry.get("type") != "new_servant":
                continue
            svt_ts = int(entry.get("ts") or 0)
            if svt_ts < cutoff:
                continue
            sid = str(entry.get("svtId") or "")
            for cid in (curr_svts.get(sid) or {}).get("costumes") or []:
                eid = f"new_costume:{sid}:{cid}"
                if eid not in seen_ids:
                    seen_ids.add(eid)
                    new_entries.append(
                        {
                            "id": eid,
                            "type": "new_costume",
                            "ts": svt_ts,
                            "svtId": int(sid),
                            "costumeId": int(cid),
                        }
                    )

    entries = merge_entries(prev_entries, new_entries, now)
    changelog = {
        "version": 1,
        "updatedAt": now,
        "latestTs": entries[0]["ts"] if entries else 0,
        "entries": entries,
    }

    _atomic_write_json(public_log_path, changelog)
    _atomic_write_json(baseline_log_path, changelog)
    _atomic_write_json(public_state_path, curr_state)
    _atomic_write_json(baseline_path, curr_state)
    return changelog


def main() -> int:
    result = update_changelog()
    if result is None:
        print("changelog: no cached servant export, skipped", file=sys.stderr)
        return 0
    print(f"changelog: {len(result['entries'])} entries, latestTs={result['latestTs']}", file=sys.stderr)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
