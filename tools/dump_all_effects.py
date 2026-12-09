#!/usr/bin/env python3
"""Dump every effect of every servant (EN + TH paired) to a plain-text audit file.

Default output path is `.cache/tmp/all_effects_en_th.txt` (gitignored).

Examples (Fish / Bash):
  python3 dump_all_effects.py
  python3 dump_all_effects.py -o .cache/tmp/audit.txt --strip-icons
  python3 dump_all_effects.py --only 413,437,296
  python3 dump_all_effects.py --search "กระสุนเวท"
  python3 dump_all_effects.py --mismatch-only
  python3 dump_all_effects.py --split
"""

from __future__ import annotations

import argparse
import datetime as dt
import json
import re
import sys
from pathlib import Path
from typing import Any, Dict, List, Optional, Sequence, Tuple

ICON_RE = re.compile(r"\s*\{\{icon:[^}]+\}\}")


def _clean(text: str, strip_icons: bool) -> str:
    if not strip_icons:
        return text
    cleaned = ICON_RE.sub("", text)
    return re.sub(r" {2,}", " ", cleaned).strip()


def _tier_sort_key(tier_key: str) -> Tuple[int, str]:
    if tier_key.isdigit():
        return (0, f"{int(tier_key):06d}")
    order = {"base": 0, "default": 0, "initial": 0}
    if tier_key.lower() in order:
        return (0, f"{order[tier_key.lower()]:06d}")
    return (1, tier_key)


def _load_json(path: Path) -> Dict[str, Any]:
    return json.loads(path.read_text(encoding="utf-8"))


def _pair_lines(
    en_lines: Sequence[str],
    th_lines: Sequence[str],
    *,
    indent: str,
    strip_icons: bool,
) -> Tuple[List[str], bool]:
    out: List[str] = []
    max_len = max(len(en_lines), len(th_lines))
    mismatch = len(en_lines) != len(th_lines)
    if mismatch:
        out.append(f"{indent}[!] LINE COUNT MISMATCH: EN={len(en_lines)}, TH={len(th_lines)}")
    for idx in range(max_len):
        en_raw = en_lines[idx] if idx < len(en_lines) else "<MISSING>"
        th_raw = th_lines[idx] if idx < len(th_lines) else "<MISSING>"
        en_txt = _clean(str(en_raw), strip_icons)
        th_txt = _clean(str(th_raw), strip_icons)
        num = f"[{idx + 1}]"
        pad = " " * (len(num) + 1)
        out.append(f"{indent}{num} EN: {en_txt}")
        out.append(f"{indent}{pad}TH: {th_txt}")
    return out, mismatch


def _format_name_pair(en_name: str, th_name: str) -> str:
    en_s = (en_name or "").strip()
    th_s = (th_name or "").strip()
    if en_s and th_s and en_s != th_s:
        return f"{en_s} / {th_s}"
    return th_s or en_s or "(unnamed)"


def _collect_servant_block(
    en_data: Dict[str, Any],
    th_data: Optional[Dict[str, Any]],
    *,
    strip_icons: bool,
    search: Optional[str],
    mismatch_only: bool,
) -> Tuple[List[str], List[str], List[str], List[str], Dict[str, int]]:
    """Return (paired_lines, en_only_lines, th_only_lines, mismatches, stats)."""
    stats = {"slots": 0, "en_lines": 0, "th_lines": 0, "bond_ces": 0}
    mismatches: List[str] = []

    sid = str(en_data.get("id", "?"))
    cno = en_data.get("collectionNo", 0)
    rarity = en_data.get("rarity", "?")
    cls_name = en_data.get("className", "?")
    en_name = (en_data.get("formatted", {}).get("profile", {}) or {}).get("name") or en_data.get("name", "")
    th_name = ""
    if th_data:
        th_name = (th_data.get("formatted", {}).get("profile", {}) or {}).get("name") or th_data.get("name", "")
    orig_name = en_data.get("originalName", "")

    header_title = f"No.{cno} | ID: {sid} | ★{rarity} {cls_name} | {_format_name_pair(en_name, th_name)}"
    if orig_name:
        header_title += f" ({orig_name})"

    en_slots = (en_data.get("formatted") or {}).get("slots") or []
    th_slots = ((th_data or {}).get("formatted") or {}).get("slots") or []
    th_slot_map = {s.get("slotKey"): s for s in th_slots if isinstance(s, dict) and s.get("slotKey")}

    body_paired: List[str] = []
    body_en: List[str] = []
    body_th: List[str] = []

    seen_slot_keys = set()
    ordered_slot_keys: List[str] = []
    for s in en_slots:
        k = s.get("slotKey")
        if k and k not in seen_slot_keys:
            seen_slot_keys.add(k)
            ordered_slot_keys.append(k)
    for s in th_slots:
        k = s.get("slotKey")
        if k and k not in seen_slot_keys:
            seen_slot_keys.add(k)
            ordered_slot_keys.append(k)

    en_slot_map = {s.get("slotKey"): s for s in en_slots if isinstance(s, dict) and s.get("slotKey")}
    search_low = search.lower() if search else None

    for slot_key in ordered_slot_keys:
        es = en_slot_map.get(slot_key) or {}
        ts = th_slot_map.get(slot_key) or {}
        en_vbt = es.get("variantsByTier") or {}
        th_vbt = ts.get("variantsByTier") or {}
        tier_keys = sorted(set(en_vbt.keys()) | set(th_vbt.keys()), key=_tier_sort_key)

        slot_paired: List[str] = []
        slot_en: List[str] = []
        slot_th: List[str] = []
        slot_has_mismatch = False

        for tkey in tier_keys:
            ev = en_vbt.get(tkey) or {}
            tv = th_vbt.get(tkey) or {}
            v_title = _format_name_pair(str(ev.get("name") or ""), str(tv.get("name") or ""))
            tier_header = f"  [{slot_key} | tier={tkey}] {v_title}"

            tier_paired: List[str] = []
            tier_en: List[str] = []
            tier_th: List[str] = []

            en_effs = ev.get("effects") or []
            th_effs = tv.get("effects") or []
            if en_effs or th_effs:
                stats["en_lines"] += len(en_effs)
                stats["th_lines"] += len(th_effs)
                p_lines, is_mis = _pair_lines(en_effs, th_effs, indent="    ", strip_icons=strip_icons)
                tier_paired.extend(p_lines)
                tier_en.extend(f"    [{i + 1}] {_clean(str(x), strip_icons)}" for i, x in enumerate(en_effs))
                tier_th.extend(f"    [{i + 1}] {_clean(str(x), strip_icons)}" for i, x in enumerate(th_effs))
                if is_mis:
                    slot_has_mismatch = True
                    mismatches.append(f"No.{cno} ({sid}) {slot_key} tier={tkey}: EN={len(en_effs)} vs TH={len(th_effs)}")

            en_forms = ev.get("forms") or []
            th_forms = tv.get("forms") or []
            max_forms = max(len(en_forms), len(th_forms))
            if max_forms > 0:
                if len(en_forms) != len(th_forms):
                    slot_has_mismatch = True
                    mismatches.append(
                        f"No.{cno} ({sid}) {slot_key} tier={tkey} forms: EN={len(en_forms)} vs TH={len(th_forms)}"
                    )
                for f_idx in range(max_forms):
                    ef = en_forms[f_idx] if f_idx < len(en_forms) else {}
                    tf = th_forms[f_idx] if f_idx < len(th_forms) else {}
                    f_label = _format_name_pair(str(ef.get("label") or ""), str(tf.get("label") or ""))
                    f_name = _format_name_pair(str(ef.get("name") or ""), str(tf.get("name") or ""))
                    form_hdr = f"    -- Form {f_idx + 1}: {f_label}"
                    if ef.get("name") or tf.get("name"):
                        form_hdr += f" ({f_name})"
                    form_hdr += " --"
                    f_en_effs = ef.get("effects") or []
                    f_th_effs = tf.get("effects") or []
                    stats["en_lines"] += len(f_en_effs)
                    stats["th_lines"] += len(f_th_effs)
                    p_lines, is_mis = _pair_lines(f_en_effs, f_th_effs, indent="      ", strip_icons=strip_icons)
                    tier_paired.append(form_hdr)
                    tier_paired.extend(p_lines)
                    tier_en.append(form_hdr)
                    tier_en.extend(f"      [{i + 1}] {_clean(str(x), strip_icons)}" for i, x in enumerate(f_en_effs))
                    tier_th.append(form_hdr)
                    tier_th.extend(f"      [{i + 1}] {_clean(str(x), strip_icons)}" for i, x in enumerate(f_th_effs))
                    if is_mis:
                        slot_has_mismatch = True
                        mismatches.append(
                            f"No.{cno} ({sid}) {slot_key} tier={tkey} form#{f_idx + 1}: EN={len(f_en_effs)} vs TH={len(f_th_effs)}"
                        )

            if tier_paired:
                slot_paired.append(tier_header)
                slot_paired.extend(tier_paired)
                slot_en.append(tier_header)
                slot_en.extend(tier_en)
                slot_th.append(tier_header)
                slot_th.extend(tier_th)

        if slot_paired:
            stats["slots"] += 1
            include = True
            if mismatch_only and not slot_has_mismatch:
                include = False
            if include and search_low:
                blob = "\n".join(slot_paired).lower()
                if search_low not in blob and search_low not in header_title.lower():
                    include = False
            if include:
                body_paired.extend(slot_paired)
                body_en.extend(slot_en)
                body_th.extend(slot_th)

    # Bond Craft Essences
    en_ces = en_data.get("bondCEs") or []
    th_ces = (th_data or {}).get("bondCEs") or []
    max_ces = max(len(en_ces), len(th_ces))
    for ce_idx in range(max_ces):
        ece = en_ces[ce_idx] if ce_idx < len(en_ces) else {}
        tce = th_ces[ce_idx] if ce_idx < len(th_ces) else {}
        ce_id = ece.get("id") or tce.get("id") or "?"
        ce_name = _format_name_pair(str(ece.get("name") or ""), str(tce.get("name") or ""))
        ce_hdr = f"  [bondCE | id={ce_id}] {ce_name}"
        ce_en_effs = ece.get("effects") or []
        ce_th_effs = tce.get("effects") or []
        stats["bond_ces"] += 1
        stats["en_lines"] += len(ce_en_effs)
        stats["th_lines"] += len(ce_th_effs)

        ce_paired = [ce_hdr]
        if ece.get("equipLine") or tce.get("equipLine"):
            ce_paired.append(f"    [Equip] EN: {ece.get('equipLine', '')}")
            ce_paired.append(f"            TH: {tce.get('equipLine', '')}")
        p_lines, is_mis = _pair_lines(ce_en_effs, ce_th_effs, indent="    ", strip_icons=strip_icons)
        ce_paired.extend(p_lines)
        if is_mis:
            mismatches.append(f"No.{cno} ({sid}) bondCE id={ce_id}: EN={len(ce_en_effs)} vs TH={len(ce_th_effs)}")

        ce_en = [ce_hdr] + [f"    [{i + 1}] {_clean(str(x), strip_icons)}" for i, x in enumerate(ce_en_effs)]
        ce_th = [ce_hdr] + [f"    [{i + 1}] {_clean(str(x), strip_icons)}" for i, x in enumerate(ce_th_effs)]

        include = True
        if mismatch_only and not is_mis:
            include = False
        if include and search_low:
            blob = "\n".join(ce_paired).lower()
            if search_low not in blob and search_low not in header_title.lower():
                include = False
        if include:
            body_paired.extend(ce_paired)
            body_en.extend(ce_en)
            body_th.extend(ce_th)

    if not body_paired:
        return [], [], [], mismatches, stats

    sep = "=" * 90
    paired_block = [sep, header_title, sep, *body_paired, ""]
    en_block = [sep, header_title, sep, *body_en, ""]
    th_block = [sep, header_title, sep, *body_th, ""]
    return paired_block, en_block, th_block, mismatches, stats


def parse_args(argv: Optional[Sequence[str]] = None) -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        description="Dump all servant effects (EN + TH paired) from public/servant_info* into a .txt file for review."
    )
    parser.add_argument(
        "--en-dir",
        type=Path,
        default=Path("public/servant_info"),
        help="Directory containing EN servant JSON files (default: public/servant_info)",
    )
    parser.add_argument(
        "--th-dir",
        type=Path,
        default=Path("public/servant_info_th"),
        help="Directory containing TH servant JSON files (default: public/servant_info_th)",
    )
    parser.add_argument(
        "-o",
        "--output",
        type=Path,
        default=Path(".cache/tmp/all_effects_en_th.txt"),
        help="Output .txt path (default: .cache/tmp/all_effects_en_th.txt)",
    )
    parser.add_argument(
        "--strip-icons",
        action="store_true",
        help="Strip {{icon:...}} tokens for plain-text reading",
    )
    parser.add_argument(
        "--only",
        type=str,
        default=None,
        help="Comma-separated collectionNo or servant ID filter (e.g. 413,437,2501400)",
    )
    parser.add_argument(
        "--search",
        type=str,
        default=None,
        help="Only include slots/bondCEs containing this text (case-insensitive)",
    )
    parser.add_argument(
        "--mismatch-only",
        action="store_true",
        help="Only output slots/bondCEs where EN and TH effect line counts differ",
    )
    parser.add_argument(
        "--split",
        action="store_true",
        help="Also write separate *_en.txt and *_th.txt files next to --output",
    )
    return parser.parse_args(argv)


def main(argv: Optional[Sequence[str]] = None) -> int:
    args = parse_args(argv)
    if not args.en_dir.is_dir():
        print(f"Error: EN directory not found: {args.en_dir}", file=sys.stderr)
        return 1

    only_set = (
        {tok.strip() for tok in args.only.split(",") if tok.strip()}
        if args.only
        else None
    )

    servants: List[Tuple[int, str, Path]] = []
    for p in sorted(args.en_dir.glob("*.json")):
        try:
            d = _load_json(p)
        except Exception as exc:
            print(f"Warning: failed to read {p}: {exc}", file=sys.stderr)
            continue
        cno = int(d.get("collectionNo") or 0)
        sid = str(d.get("id") or p.stem)
        if only_set is not None and str(cno) not in only_set and sid not in only_set:
            continue
        servants.append((cno, sid, p))

    servants.sort(key=lambda item: (item[0], item[1]))

    all_paired: List[str] = []
    all_en: List[str] = []
    all_th: List[str] = []
    all_mismatches: List[str] = []
    totals = {"servants": 0, "written_servants": 0, "slots": 0, "en_lines": 0, "th_lines": 0, "bond_ces": 0}
    missing_th_files: List[str] = []

    for _cno, sid, en_path in servants:
        en_data = _load_json(en_path)
        th_path = args.th_dir / en_path.name
        th_data = _load_json(th_path) if th_path.is_file() else None
        if th_data is None:
            missing_th_files.append(en_path.name)

        totals["servants"] += 1
        p_blk, e_blk, t_blk, mis, st = _collect_servant_block(
            en_data,
            th_data,
            strip_icons=args.strip_icons,
            search=args.search,
            mismatch_only=args.mismatch_only,
        )
        totals["slots"] += st["slots"]
        totals["en_lines"] += st["en_lines"]
        totals["th_lines"] += st["th_lines"]
        totals["bond_ces"] += st["bond_ces"]
        all_mismatches.extend(mis)
        if p_blk:
            totals["written_servants"] += 1
            all_paired.extend(p_blk)
            all_en.extend(e_blk)
            all_th.extend(t_blk)

    now_str = dt.datetime.now().strftime("%Y-%m-%d %H:%M:%S")
    summary_header = [
        "FGO SERVANT EFFECTS FULL AUDIT (EN / TH)",
        f"Generated : {now_str}",
        f"EN Source : {args.en_dir}",
        f"TH Source : {args.th_dir}",
        f"Servants  : {totals['written_servants']}/{totals['servants']} shown | Slots: {totals['slots']} | Bond CEs: {totals['bond_ces']}",
        f"Lines     : EN={totals['en_lines']} | TH={totals['th_lines']} | Line-count mismatches={len(all_mismatches)}",
        f"Options   : strip_icons={args.strip_icons}, only={args.only}, search={args.search}, mismatch_only={args.mismatch_only}",
    ]
    if missing_th_files:
        summary_header.append(f"Missing TH files ({len(missing_th_files)}): {', '.join(missing_th_files[:20])}")
    if all_mismatches:
        summary_header.append("")
        summary_header.append("--- LINE COUNT MISMATCH INDEX ---")
        summary_header.extend(f"  - {m}" for m in all_mismatches)
    summary_header.extend(["", ""])

    args.output.parent.mkdir(parents=True, exist_ok=True)
    args.output.write_text("\n".join(summary_header + all_paired), encoding="utf-8")
    print(f"Wrote paired EN/TH dump: {args.output} ({totals['written_servants']} servants, {totals['en_lines']} EN / {totals['th_lines']} TH lines, {len(all_mismatches)} mismatches)")

    if args.split:
        stem = args.output.stem
        suffix = args.output.suffix or ".txt"
        en_out = args.output.with_name(f"{stem}_en{suffix}")
        th_out = args.output.with_name(f"{stem}_th{suffix}")
        en_out.write_text("\n".join(summary_header + all_en), encoding="utf-8")
        th_out.write_text("\n".join(summary_header + all_th), encoding="utf-8")
        print(f"Wrote EN-only dump:      {en_out}")
        print(f"Wrote TH-only dump:      {th_out}")

    return 0


if __name__ == "__main__":
    raise SystemExit(main())
