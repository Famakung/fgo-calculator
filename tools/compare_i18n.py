#!/usr/bin/env python3
"""Compare JP originalDetail, optional NA detail, EN, and TH servant skill/NP effects.

Usage:
    python3 tools/compare_i18n.py --svt 309          # by collectionNo or Atlas ID
    python3 tools/compare_i18n.py --name Morgan      # substring match on name
    python3 tools/compare_i18n.py --fetch-na         # opt-in ETag-cached NA export
"""

import argparse
import json
import sys
import urllib.error
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
CACHE_DIR = ROOT / ".cache" / "atlas"
JP_CACHE = CACHE_DIR / "nice_servant_lore_lang_en.json"
NA_CACHE = CACHE_DIR / "na_nice_servant.json"
NA_ETAG = CACHE_DIR / "na_nice_servant.json.etag"
NA_URL = "https://api.atlasacademy.io/export/NA/nice_servant.json"
EN_DIR = ROOT / "public" / "servant_info"
TH_DIR = ROOT / "public" / "servant_info_th"


def fetch_na() -> None:
    CACHE_DIR.mkdir(parents=True, exist_ok=True)
    headers = {"User-Agent": "fgo-calculator-dev/1.0"}
    if NA_CACHE.exists() and NA_ETAG.exists():
        etag = NA_ETAG.read_text(encoding="utf-8").strip()
        if etag:
            headers["If-None-Match"] = etag
    req = urllib.request.Request(NA_URL, headers=headers)
    try:
        with urllib.request.urlopen(req, timeout=120) as resp:
            data = resp.read()
            NA_CACHE.write_bytes(data)
            etag = resp.headers.get("ETag", "").strip()
            if etag:
                NA_ETAG.write_text(etag, encoding="utf-8")
            print(f"Saved {len(data) / (1024 * 1024):.1f} MB to {NA_CACHE}")
    except urllib.error.HTTPError as exc:
        if exc.code == 304:
            print(f"Up to date (304 Not Modified): {NA_CACHE}")
        else:
            raise


def _load_json(path: Path):
    if not path.exists():
        return None
    return json.loads(path.read_text(encoding="utf-8"))


def _match_servants(lore: list, svt_arg: str | None, name_arg: str | None) -> list:
    out = []
    for s in lore:
        if svt_arg is not None:
            if str(s.get("collectionNo")) == svt_arg or str(s.get("id")) == svt_arg:
                out.append(s)
        elif name_arg is not None:
            if name_arg.lower() in (s.get("name") or "").lower():
                out.append(s)
    return sorted(out, key=lambda x: x.get("collectionNo", 9999))


def _latest_slot_effects(payload: dict | None, slot_type: str) -> list[tuple[str, list[str]]]:
    if not payload:
        return []
    res = []
    for slot in payload.get("formatted", {}).get("slots", []):
        if slot.get("type") != slot_type:
            continue
        tiers = slot.get("variantsByTier") or {}
        if not tiers:
            continue
        last_key = list(tiers.keys())[-1]
        v = tiers[last_key]
        effs = v.get("effects") or []
        if not effs and v.get("forms"):
            effs = [e for f in v["forms"] for e in (f.get("effects") or [])]
        res.append((v.get("name") or slot.get("slotKey", ""), effs))
    return res


def compare_servant(jp_svt: dict, na_by_id: dict) -> None:
    sid = jp_svt["id"]
    cno = jp_svt.get("collectionNo", 0)
    na_svt = na_by_id.get(sid)
    en_data = _load_json(EN_DIR / f"{sid}.json")
    th_data = _load_json(TH_DIR / f"{sid}.json")

    print(f"================ No.{cno:03d} ({sid}) {jp_svt.get('name', '')} ================")

    # Skills (latest rank per num 1..3)
    jp_skills = {}
    for sk in jp_svt.get("skills", []):
        num = sk.get("num")
        if num in (1, 2, 3):
            jp_skills[num] = sk
    na_skills = {}
    if na_svt:
        for sk in na_svt.get("skills", []):
            num = sk.get("num")
            if num in (1, 2, 3):
                na_skills[num] = sk
    en_skills = _latest_slot_effects(en_data, "skill")
    th_skills = _latest_slot_effects(th_data, "skill")

    for idx, num in enumerate((1, 2, 3)):
        sk = jp_skills.get(num)
        if not sk:
            continue
        print(f"\n[Skill {num}] {sk.get('name', '')}")
        print(f"  JP: {sk.get('originalDetail') or sk.get('detail', '')}")
        if num in na_skills:
            print(f"  NA: {na_skills[num].get('detail', '')}")
        if idx < len(en_skills):
            for e in en_skills[idx][1]:
                print(f"  EN: {e}")
        if idx < len(th_skills):
            for e in th_skills[idx][1]:
                print(f"  TH: {e}")

    # Noble Phantasm (latest)
    jp_nps = jp_svt.get("noblePhantasms") or []
    na_nps = (na_svt.get("noblePhantasms") or []) if na_svt else []
    en_nps = _latest_slot_effects(en_data, "np")
    th_nps = _latest_slot_effects(th_data, "np")
    if jp_nps:
        np = jp_nps[-1]
        print(f"\n[NP] {np.get('name', '')}")
        print(f"  JP: {np.get('originalDetail') or np.get('detail', '')}")
        if na_nps:
            print(f"  NA: {na_nps[-1].get('detail', '')}")
        for _, effs in en_nps:
            for e in effs:
                print(f"  EN: {e}")
        for _, effs in th_nps:
            for e in effs:
                print(f"  TH: {e}")


def main() -> int:
    ap = argparse.ArgumentParser(description="Compare JP/NA/EN/TH servant skill & NP text.")
    ap.add_argument("--svt", help="Servant collectionNo or Atlas ID (e.g. 309 or 704000)")
    ap.add_argument("--name", help="Case-insensitive substring match on servant name")
    ap.add_argument("--fetch-na", action="store_true", help="Fetch/update .cache/atlas/na_nice_servant.json via ETag")
    args = ap.parse_args()

    if args.fetch_na:
        fetch_na()
        if not args.svt and not args.name:
            return 0

    if not args.svt and not args.name:
        ap.print_help()
        return 1

    lore = _load_json(JP_CACHE)
    if not lore:
        print(f"Missing JP cache: {JP_CACHE}. Run npm run data:sync first.", file=sys.stderr)
        return 1

    na_list = _load_json(NA_CACHE) or []
    na_by_id = {s["id"]: s for s in na_list if "id" in s}

    matches = _match_servants(lore, args.svt, args.name)
    if not matches:
        print("No matching servant found.", file=sys.stderr)
        return 1

    for svt in matches:
        compare_servant(svt, na_by_id)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
