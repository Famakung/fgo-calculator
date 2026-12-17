"""Self-check for revalidate_servant_traits (drift detection) in sync_atlas_data.py.

Run: python3 scripts/test_drift.py

Pins the behavior the incremental CI path depends on: a change to an
EXISTING servant's data must be flagged for in-place update, including the
hard-coded 467 (Francois/Francesca) split that used to be skipped.
"""

import os
import sys
import tempfile
import types

# sync_atlas_data imports PIL at module top; the drift path never uses it, so
# stub it out so this test runs without Pillow installed.
if "PIL" not in sys.modules:
    _pil = types.ModuleType("PIL")
    _pil.Image = types.ModuleType("PIL.Image")
    sys.modules["PIL"] = _pil
    sys.modules["PIL.Image"] = _pil.Image

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import sync_atlas_data as m  # noqa: E402


def make_nice(cno, rarity, trait_ids, name=None):
    """Minimal nice_servant detail payload enough for extract_servant_traits.
    trait_ids are ints (the API returns ints; normalize_trait_id compares to int bounds)."""
    return {
        "collectionNo": cno,
        "id": 100000 + cno,
        "name": name or f"S{cno}",
        "rarity": rarity,
        "traits": [{"id": int(t)} for t in trait_ids],
    }


def write_servants_file(tmpdir, entries):
    path = os.path.join(tmpdir, "servants.js")
    body = "\n".join(entries.values())
    with open(path, "w", encoding="utf-8") as f:
        f.write("export const SERVANT_DATA = {\n" + body + "\n};\n")
    return path


def normal_entry(cno, svt):
    key = str(svt.get("id")) if svt.get("id") else (f"{cno:03d}" if cno < 100 else str(cno))
    base, diffs, ol, on, cb, _orig_on = m.extract_servant_traits(svt)
    opt_cids = {k: v for k, v in cb.items() if k in ol}
    return key, m.format_servant_js_entry(
        key, svt.get("name") or "", base, diffs, ol, on, collection_no=cno, option_costume_ids=opt_cids
    )


def trait_add_entry(cno, traits, adds):
    """Base traits + traitAdd entries -> normalized base list."""
    svt = make_nice(cno, 5, traits)
    svt["traitAdd"] = adds
    base, _d, _ol, _on, _cb, _orig_on = m.extract_servant_traits(svt)
    return base


def make_np(card, funcs=("damageNp",), flags=("attackEnemyAll",)):
    """Minimal NP payload enough for extract_servant_np_tags."""
    return {"card": card, "functions": [{"funcType": f} for f in funcs], "effectFlags": list(flags)}


def main():
    tmp = tempfile.mkdtemp()
    n = 0

    # A. existing normal servant whose data changed -> flagged
    stored_key, stored_entry = normal_entry(1, make_nice(1, 4, ["0100"]))  # was rarity 4
    m.SERVANTS_JS = write_servants_file(tmp, {stored_key: stored_entry})
    changed = m.revalidate_servant_traits({1: {}}, [make_nice(1, 5, ["0100"])])
    assert 1 in changed, f"normal-servant trait change not detected: {changed}"
    n += 1

    # B. existing normal servant, no change -> NOT flagged (control)
    stored_key, stored_entry = normal_entry(1, make_nice(1, 5, ["0100"]))
    m.SERVANTS_JS = write_servants_file(tmp, {stored_key: stored_entry})
    changed = m.revalidate_servant_traits({1: {}}, [make_nice(1, 5, ["0100"])])
    assert 1 not in changed, f"unchanged servant wrongly flagged: {changed}"
    n += 1

    # C. the 467 split whose data changed -> flagged (was the stale-entry wedge)
    stored = m.format_467_split(make_nice(467, 4, ["0100"]))  # stored at rarity 4
    m.SERVANTS_JS = write_servants_file(tmp, stored)
    changed = m.revalidate_servant_traits({467: {}}, [make_nice(467, 5, ["0100"])])
    assert 467 in changed, f"467 drift not detected: {changed}"
    n += 1

    # D. the 467 split, no change -> NOT flagged
    stored = m.format_467_split(make_nice(467, 5, ["0100"]))
    m.SERVANTS_JS = write_servants_file(tmp, stored)
    changed = m.revalidate_servant_traits({467: {}}, [make_nice(467, 5, ["0100"])])
    assert 467 not in changed, f"unchanged 467 wrongly flagged: {changed}"
    n += 1

    # E. permanent traitAdd (condType "none", no eventId) merges into the base set.
    # 2821 = Beast Servants; Atlas keeps it out of the servant's own trait list.
    perm_2821 = [{"idx": 1, "condType": "none", "eventId": 0, "limitCount": -1, "trait": [{"id": 2821}]}]
    base = trait_add_entry(314, ["0002", "0105", "0204", "0300", "0304", "2780"], perm_2821)
    assert "2821" in base, f"permanent traitAdd 2821 dropped for 314: {base}"
    assert "2821" in trait_add_entry(238, ["0002", "0109", "0201", "0300", "0303"], perm_2821), \
        "238 needs traitAdd now that the hard-coded 2821 is gone"
    n += 1

    # F. event- and quest-gated traitAdd entries are not always-on -> ignored
    for gated in ({"idx": 1, "condType": "none", "eventId": 80432, "trait": [{"id": 2821}]},
                  {"idx": 1, "condType": "questClear", "eventId": 0, "trait": [{"id": 2821}]}):
        assert "2821" not in trait_add_entry(314, ["0002", "0105"], [gated]), f"gated entry merged: {gated}"
    n += 1

    # G. class-form entries (Mash, idx = classId) must not leak another form's rarity
    form_adds = [{"idx": 100, "condType": "none", "eventId": 0, "trait": [{"id": 403}, {"id": 2008}, {"id": 2795}]},
                 {"idx": 117, "condType": "none", "eventId": 0, "trait": [{"id": 405}]}]
    base = trait_add_entry(1, ["0002", "0107", "0200", "0301", "0303"], form_adds)
    assert "0403" not in base and "0405" in base, f"form rarity leaked: {base}"
    n += 1

    # H. a servant stored before its permanent traitAdd was read is flagged, so
    # the scheduled run rewrites it (this is what fixes 314/334 in place).
    stale_key, stale_entry = normal_entry(334, make_nice(334, 5, ["0002", "0117", "0204", "0301", "0304"]))
    m.SERVANTS_JS = write_servants_file(tmp, {stale_key: stale_entry})
    fixed = make_nice(334, 5, ["0002", "0117", "0204", "0301", "0304"])
    fixed["traitAdd"] = perm_2821
    changed = m.revalidate_servant_traits({334: {}}, [fixed])
    assert 334 in changed, f"missing traitAdd trait not flagged: {changed}"
    n += 1

    # I. raw Atlas names (EN overrides now live in src/scripts/i18n/en-overrides.js) stay stable on revalidation
    stored_key, stored_entry = normal_entry(483, make_nice(483, 5, ["0103"], name="タマモアリア"))
    m.SERVANTS_JS = write_servants_file(tmp, {stored_key: stored_entry})
    changed = m.revalidate_servant_traits({483: {}}, [make_nice(483, 5, ["0103"], name="タマモアリア")])
    assert 483 not in changed, f"unchanged JP-named servant wrongly flagged as drifted: {changed}"
    changed_renamed = m.revalidate_servant_traits({483: {}}, [make_nice(483, 5, ["0103"], name="Tamamo Aria")])
    assert 483 in changed_renamed, f"Atlas name change not flagged as drifted: {changed_renamed}"
    n += 1

    # J. costumes store raw Atlas labels plus optionCostumeIds (frontend resolves localized names by costume ID)
    svt_81 = make_nice(81, 3, ["0105", "2780"], name="Henry Jekyll & Hyde")
    svt_81["ascensionAdd"] = {"individuality": {"costume": {600730: [{"id": 2821}]}}}
    svt_81["profile"] = {"costume": {"600730": {"name": "レッドフード＆ビッグバッドウルフ", "battleCharaId": 600730}}}
    stored_key, stored_entry = normal_entry(81, svt_81)
    assert "レッドフード＆ビッグバッドウルフ" in stored_entry, f"raw costume label missing: {stored_entry}"
    assert 'optionCostumeIds: { 300: "600730" }' in stored_entry, f"optionCostumeIds missing: {stored_entry}"
    m.SERVANTS_JS = write_servants_file(tmp, {stored_key: stored_entry})
    changed = m.revalidate_servant_traits({81: {}}, [svt_81])
    assert 81 not in changed, f"costume servant wrongly flagged as drifted: {changed}"
    n += 1

    # K. NP tag extraction: card type (int or string) + AOE/ST/Support scope
    svt = make_nice(1, 5, ["0100"])
    svt["noblePhantasms"] = [make_np(3)]  # Quick, AOE damage
    assert m.extract_servant_np_tags(svt) == ["quick", "aoe"], m.extract_servant_np_tags(svt)
    svt["noblePhantasms"] = [make_np("arts", flags=("attackEnemy",))]
    assert m.extract_servant_np_tags(svt) == ["arts", "st"], m.extract_servant_np_tags(svt)
    svt["noblePhantasms"] = [make_np(2, funcs=("addState",), flags=())]
    assert m.extract_servant_np_tags(svt) == ["buster", "support"], m.extract_servant_np_tags(svt)
    svt["noblePhantasms"] = [make_np(1, flags=())]  # damage without enemy flags falls back to support
    assert m.extract_servant_np_tags(svt) == ["arts", "support"], m.extract_servant_np_tags(svt)
    svt["noblePhantasms"] = [{"card": 1}]  # NP with no functions is skipped
    assert m.extract_servant_np_tags(svt) == [], m.extract_servant_np_tags(svt)
    n += 1

    # L. transform partner NPs merge into the tag set (Jekyll/Hyde style)
    main = make_nice(81, 3, ["0105"])
    main["noblePhantasms"] = [make_np(1, funcs=("addState",), flags=())]  # Arts support
    main["relateId"] = {"transform": [100082]}
    partner = {"id": 100082, "noblePhantasms": [make_np(2, flags=("attackEnemy",))]}  # Buster ST
    tags = m.extract_servant_np_tags(main, {100081: main, 100082: partner})
    assert tags == ["arts", "buster", "st", "support"], tags
    n += 1

    # M. missing or changed np tags on an existing entry -> flagged for re-sync
    svt = make_nice(1, 5, ["0100"])
    svt["noblePhantasms"] = [make_np(3)]
    key = str(svt["id"])
    base, diffs, ol, on, _cb, _orig_on = m.extract_servant_traits(svt)
    stored = m.format_servant_js_entry(key, svt["name"], base, diffs, ol, on, collection_no=1)
    assert ", np: " not in stored, f"np emitted for empty tag list: {stored}"
    m.SERVANTS_JS = write_servants_file(tmp, {key: stored})
    assert 1 in m.revalidate_servant_traits({1: {}}, [svt]), "missing np tags not flagged"
    stored = m.format_servant_js_entry(key, svt["name"], base, diffs, ol, on, collection_no=1,
                                       np_tags=m.extract_servant_np_tags(svt))
    assert 'np: ["quick", "aoe"]' in stored, f"np tags not emitted: {stored}"
    m.SERVANTS_JS = write_servants_file(tmp, {key: stored})
    assert 1 not in m.revalidate_servant_traits({1: {}}, [svt]), "matching np tags wrongly flagged"
    changed_svt = make_nice(1, 5, ["0100"])
    changed_svt["noblePhantasms"] = [make_np(1)]  # Quick AOE became Arts AOE
    assert 1 in m.revalidate_servant_traits({1: {}}, [changed_svt]), "changed np tags not flagged"
    n += 1

    # N. originalName is emitted cleanly in both the compact single-line and multi-line formats
    compact = m.format_servant_js_entry("999900", "Jeanne d'Arc", ["0100"], {}, collection_no=1,
                                        original_name="ジャンヌ・ダルク")
    assert 'originalName: "ジャンヌ・ダルク"' in compact and "\n" not in compact, compact
    multi = m.format_servant_js_entry("999901", "Emiya (Alter)", ["0100"], {"1": ["0002"]},
                                      collection_no=2, original_name="エミヤ〔オルタ〕")
    assert 'originalName: "エミヤ〔オルタ〕",' in multi and multi.count("\n") > 1, multi
    # No originalName -> the key is omitted entirely (no empty-string placeholder)
    plain = m.format_servant_js_entry("999902", "Nemo", ["0100"], {}, collection_no=3)
    assert "originalName" not in plain, plain
    n += 1

    # O. originalOptionNames mirrors the optionNames stage keys and emits the JP originals
    svt_o = make_nice(1, 5, ["0100"], name="Aesc the Rain Witch")
    svt_o["ascensionAdd"] = {
        "overWriteServantName": {"ascension": {"1": "Aesc the Savior", "3": "Beach Queen Morgan"}},
        "originalOverWriteServantName": {"ascension": {"1": "救世主トネリコ", "3": "水妃モルガン"}},
    }
    _b, _d, _ol, _on, _cb, orig_o = m.extract_servant_traits(svt_o)
    assert _on == {"001": "Aesc the Savior", "002": "Beach Queen Morgan"}, _on
    assert orig_o == {"001": "救世主トネリコ", "002": "水妃モルガン"}, orig_o
    entry_o = m.format_servant_js_entry("999903", "Aesc the Rain Witch", ["0100"], {}, {}, _on,
                                        collection_no=1, original_option_names=orig_o)
    assert 'originalOptionNames: { "001": "救世主トネリコ", "002": "水妃モルガン" }' in entry_o, entry_o
    # Falls back to the servant's own originalName when Atlas carries no per-stage JP override
    svt_fb = make_nice(1, 5, ["0100"], name="Base EN")
    svt_fb["originalName"] = "ベース"
    svt_fb["ascensionAdd"] = {"overWriteServantName": {"ascension": {"2": "Form EN"}}}
    _b, _d, _ol, _on, _cb, orig_fb = m.extract_servant_traits(svt_fb)
    assert orig_fb == {"001": "ベース"}, orig_fb
    # A null originalOverWriteServantName must not raise (Atlas omits the map for some servants)
    svt_null = make_nice(1, 5, ["0100"], name="Null Override")
    svt_null["ascensionAdd"] = {"originalOverWriteServantName": None}
    _b, _d, _ol, _on, _cb, orig_null = m.extract_servant_traits(svt_null)
    assert orig_null == {}, orig_null
    # The 467 split carries Francesca's JP original for its single optionName
    split = m.format_467_split(make_nice(467, 5, ["0100"]))
    assert 'originalOptionNames: { "001": "フランチェスカ・プレラーティ" }' in split["505600"], split["505600"]
    n += 1

    # P. Beast / UnBeast servants derive 0124 from className (not a hard-coded cno list)
    for cls in ("beast", "beastEresh", "unBeastOlgaMarie", "unBeastFuture"):
        svt_b = make_nice(999, 5, ["0002"])
        svt_b["className"] = cls
        base_b, _d, _ol, _on, _cb, _orig_b = m.extract_servant_traits(svt_b)
        assert "0124" in base_b, f"Beast class {cls!r} missing 0124: {base_b}"
    svt_s = make_nice(999, 5, ["0002", "0100"])
    svt_s["className"] = "saber"
    base_s, _d, _ol, _on, _cb, _orig_s = m.extract_servant_traits(svt_s)
    assert "0124" not in base_s, f"Non-beast class wrongly got 0124: {base_s}"
    n += 1

    print(f"{n} tests passed")


if __name__ == "__main__":
    main()
