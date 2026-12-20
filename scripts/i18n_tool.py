#!/usr/bin/env python3
"""Manual translation workflow CLI for FGO Calculator (Servant Info + UI).

Subcommands:
  sync     Sync locales/<lang>/*.json keys from locales/en/*.json (fills missing with "")
  status   Show translation progress & validate {placeholder} parity
  preview  Preview one servant's rendered output under a locale
  extract  Create/update per-servant manual override JSON (locales/<lang>/servants/<id>.json)
  build    Export public/servant_info_<lang>/*.json from cached Atlas data
"""

import json
import re
import string
import sys
from pathlib import Path
from typing import Any, Dict, List, Optional, Set, Tuple

ROOT = Path(__file__).resolve().parent.parent
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from scripts.cli_utils import CliArgumentParser
from scripts.servant_info_converter.export_servant_info import (
    build_equip_by_id,
    build_equip_na_names,
    build_servant_info_payload,
    build_skill_by_id,
    build_svt_by_id,
    hydrate_dynamic_registries,
    is_playable_servant,
    main as export_main,
)
from scripts.servant_info_converter.locale import load_locale_data, use_locale

LOCALES_DIR = ROOT / "scripts" / "servant_info_converter" / "locales"
DEFAULT_ATLAS_DIR = ROOT / ".cache" / "atlas"


def _merge_sync(en_val: Any, cur_val: Any) -> Any:
    if isinstance(en_val, dict):
        cur_dict = cur_val if isinstance(cur_val, dict) else {}
        merged = {k: _merge_sync(v, cur_dict.get(k)) for k, v in en_val.items()}
        for k, v in cur_dict.items():
            if k not in merged:
                merged[k] = v
        return merged
    if isinstance(en_val, bool):
        return cur_val if isinstance(cur_val, bool) else en_val
    if isinstance(en_val, list):
        if isinstance(cur_val, list) and len(cur_val) == len(en_val):
            return [x if isinstance(x, str) else "" for x in cur_val]
        return ["" for _ in en_val]
    if isinstance(cur_val, str):
        return cur_val
    return ""


def _sync_locale_object(en_data: Dict[str, Any], cur_data: Dict[str, Any], *, include_scaling_delims: bool) -> Dict[str, Any]:
    out: Dict[str, Any] = {}
    if include_scaling_delims:
        out["scaling_note_open"] = cur_data.get("scaling_note_open", "<<")
        out["scaling_note_close"] = cur_data.get("scaling_note_close", ">>")
    for sec_key, sec_val in en_data.items():
        out[sec_key] = _merge_sync(sec_val, cur_data.get(sec_key))
    for sec_key, sec_val in cur_data.items():
        if sec_key not in out:
            out[sec_key] = sec_val
    return out


def cmd_sync(lang: str) -> int:
    if lang == "en":
        print("Cannot sync 'en' onto itself.", file=sys.stderr)
        return 1

    en_dir = LOCALES_DIR / "en"
    en_files = sorted(en_dir.glob("*.json")) if en_dir.is_dir() else []
    if en_files:
        target_dir = LOCALES_DIR / lang
        target_dir.mkdir(parents=True, exist_ok=True)
        for en_file in en_files:
            en_data = json.loads(en_file.read_text(encoding="utf-8"))
            target_file = target_dir / en_file.name
            cur_data = (
                json.loads(target_file.read_text(encoding="utf-8"))
                if target_file.exists()
                else {}
            )
            out = _sync_locale_object(
                en_data,
                cur_data,
                include_scaling_delims=("phrases" in en_data),
            )
            target_file.write_text(
                json.dumps(out, indent=2, ensure_ascii=False) + "\n",
                encoding="utf-8",
            )
        print(f"Synced {len(en_files)} files in {target_dir.relative_to(ROOT)}/ from en/.")
        return 0

    en_path = LOCALES_DIR / "en.json"
    en_data = json.loads(en_path.read_text(encoding="utf-8"))
    target_path = LOCALES_DIR / f"{lang}.json"
    cur_data = (
        json.loads(target_path.read_text(encoding="utf-8"))
        if target_path.exists()
        else {}
    )
    out = _sync_locale_object(en_data, cur_data, include_scaling_delims=True)
    target_path.parent.mkdir(parents=True, exist_ok=True)
    target_path.write_text(
        json.dumps(out, indent=2, ensure_ascii=False) + "\n",
        encoding="utf-8",
    )
    print(f"Synced {target_path.relative_to(ROOT)} from en.json.")
    return 0


def _extract_placeholders(tmpl: str) -> Tuple[Optional[Set[str]], Optional[str]]:
    try:
        fields = {
            fname
            for _, fname, _, _ in string.Formatter().parse(tmpl)
            if fname is not None
        }
        return fields, None
    except (ValueError, IndexError) as exc:
        return None, str(exc)


_OPTIONAL_LAYOUT_PLACEHOLDERS = {"icon", "target"}


def _count_leaf_strings(en_val: Any, cur_val: Any, path_prefix: str, errors: List[str]) -> Tuple[int, int]:
    if isinstance(en_val, bool):
        return 0, 0
    if isinstance(en_val, dict):
        done, total = 0, 0
        cur_dict = cur_val if isinstance(cur_val, dict) else {}
        for k, v in en_val.items():
            d, t = _count_leaf_strings(v, cur_dict.get(k), f"{path_prefix}.{k}", errors)
            done += d
            total += t
        return done, total
    if isinstance(en_val, list):
        done, total = 0, 0
        cur_list = cur_val if isinstance(cur_val, list) else []
        for idx, v in enumerate(en_val):
            cv = cur_list[idx] if idx < len(cur_list) else ""
            d, t = _count_leaf_strings(v, cv, f"{path_prefix}[{idx}]", errors)
            done += d
            total += t
        return done, total
    if isinstance(en_val, str) and en_val in ("", "NONE"):
        return 0, 0
    if isinstance(cur_val, str) and cur_val.strip():
        if isinstance(en_val, str):
            en_ph, en_err = _extract_placeholders(en_val)
            cur_ph, cur_err = _extract_placeholders(cur_val)
            if cur_err:
                errors.append(f"{path_prefix}: invalid format string ({cur_err})")
            elif en_err is None and (en_ph - _OPTIONAL_LAYOUT_PLACEHOLDERS) != (cur_ph - _OPTIONAL_LAYOUT_PLACEHOLDERS):
                errors.append(
                    f"{path_prefix}: placeholder mismatch (expected {sorted(en_ph)}, got {sorted(cur_ph)})"
                )
        return 1, 1
    return 0, 1


def _count_frontend_js(lang: str) -> Optional[Tuple[int, int]]:
    js_path = ROOT / "src" / "scripts" / "i18n" / f"{lang}.js"
    if not js_path.exists():
        return None
    text = js_path.read_text(encoding="utf-8")
    # Match `"key": "value"` or `key: "value"` inside exported maps
    pairs = re.findall(r'^[\t ]*(?:"[^"]+"|[A-Za-z0-9_\u3040-\u30ff\u4e00-\u9fff]+)\s*:\s*"((?:[^"\\]|\\.)*)"\s*,?\s*$', text, re.MULTILINE)
    total = len(pairs)
    done = sum(1 for v in pairs if v.strip())
    return done, total


def cmd_status(lang: str) -> int:
    try:
        en_data = load_locale_data("en", LOCALES_DIR)
        lang_data = load_locale_data(lang, LOCALES_DIR)
    except (FileNotFoundError, ValueError) as exc:
        print(str(exc), file=sys.stderr)
        return 1

    lang_dir = LOCALES_DIR / lang
    label = (
        f"{lang_dir.relative_to(ROOT)}/*.json"
        if lang_dir.is_dir() and any(lang_dir.glob("*.json"))
        else str((LOCALES_DIR / f"{lang}.json").relative_to(ROOT))
    )

    errors: List[str] = []
    grand_done, grand_total = 0, 0
    print(f"=== Converter Locale: {label} ===")
    for sec_key, sec_val in en_data.items():
        done, total = _count_leaf_strings(sec_val, lang_data.get(sec_key), sec_key, errors)
        grand_done += done
        grand_total += total
        pct = (done * 100 / total) if total else 100.0
        print(f"  {sec_key:<24} {done:4d} / {total:4d} ({pct:5.1f}%)")
    pct_all = (grand_done * 100 / grand_total) if grand_total else 100.0
    print(f"  {'TOTAL':<24} {grand_done:4d} / {grand_total:4d} ({pct_all:5.1f}%)")

    fe = _count_frontend_js(lang)
    if fe is not None:
        fe_done, fe_total = fe
        fe_pct = (fe_done * 100 / fe_total) if fe_total else 100.0
        print(f"\n=== Frontend UI: src/scripts/i18n/{lang}.js ===")
        print(f"  {'MESSAGES + OPTIONS':<24} {fe_done:4d} / {fe_total:4d} ({fe_pct:5.1f}%)")

    svt_dir = LOCALES_DIR / lang / "servants"
    svt_count = len(list(svt_dir.glob("*.json"))) if svt_dir.exists() else 0
    print(f"\n=== Per-Servant Overrides ({lang}/servants/*.json) ===")
    print(f"  Files: {svt_count}")

    if errors:
        print("\n[ERROR] Placeholder validation failed:", file=sys.stderr)
        for err in errors:
            print(f"  - {err}", file=sys.stderr)
        return 1
    return 0


def _load_atlas_cache(atlas_dir: Path):
    servants_path = atlas_dir / "nice_servant_lore_lang_en.json"
    if not servants_path.exists():
        raise FileNotFoundError(f"Cached Atlas servants not found: {servants_path}")
    nice_servants = json.loads(servants_path.read_text(encoding="utf-8"))

    inner_path = atlas_dir / "inner_skills.json"
    nice_skills = json.loads(inner_path.read_text(encoding="utf-8")) if inner_path.exists() else None

    equips_path = atlas_dir / "nice_equip_lang_en.json"
    equip_by_id = build_equip_by_id(json.loads(equips_path.read_text(encoding="utf-8"))) if equips_path.exists() else None

    na_equips_path = atlas_dir / "na_basic_equip.json"
    equip_na_names = build_equip_na_names(json.loads(na_equips_path.read_text(encoding="utf-8"))) if na_equips_path.exists() else None

    return nice_servants, nice_skills, equip_by_id, equip_na_names


def _find_servant(nice_servants: list, query: str) -> Optional[dict]:
    q = str(query).strip()
    for svt in nice_servants:
        if not is_playable_servant(svt):
            continue
        if str(svt.get("id")) == q or str(svt.get("collectionNo")) == q:
            return svt
    return None


def cmd_preview(lang: str, svt_query: str, atlas_dir: Path) -> int:
    nice_servants, nice_skills, equip_by_id, equip_na_names = _load_atlas_cache(atlas_dir)
    svt = _find_servant(nice_servants, svt_query)
    if not svt:
        print(f"Playable servant not found for ID/No: {svt_query}", file=sys.stderr)
        return 1

    svt_by_id = build_svt_by_id(nice_servants)
    skill_by_id = build_skill_by_id(nice_servants, nice_skills=nice_skills)
    hydrate_dynamic_registries(
        nice_servants,
        skill_by_id.values(),
        equip_by_id.values() if equip_by_id else None,
    )
    with use_locale(lang):
        payload = build_servant_info_payload(
            svt,
            svt_by_id=svt_by_id,
            skill_by_id=skill_by_id,
            equip_by_id=equip_by_id,
            equip_na_names=equip_na_names,
            lang=lang,
        )

    print(f"[{lang}] {payload['name']} (ID: {payload['id']}, No.{payload['collectionNo']})")
    for ce in payload.get("bondCEs") or []:
        print(f"\nBond CE: {ce['name']} — {ce['equipLine']}")
        for e in ce.get("effects") or []:
            print(f"  - {e}")
    for slot in (payload.get("formatted") or {}).get("slots") or []:
        print(f"\n[{slot.get('slotKey')}]")
        for tk, tv in (slot.get("variantsByTier") or {}).items():
            cd = f" ({tv['cooldown']})" if tv.get("cooldown") else ""
            print(f"  Tier {tk}: {tv.get('cleanTitle')}{cd}")
            for e in tv.get("effects") or []:
                print(f"    * {e}")
            for fi, form in enumerate(tv.get("forms") or []):
                fcd = f" ({form['cooldown']})" if form.get("cooldown") else ""
                fname = form.get("name") or form.get("cleanTitle") or ""
                print(f"    Form {fi} [{form.get('label', '')}]: {fname}{fcd}")
                if form.get("metaLines"):
                    print(f"      Meta: {' | '.join(form['metaLines'])}")
                for e in form.get("effects") or []:
                    print(f"      * {e}")
                for oi, opt in enumerate(form.get("options") or []):
                    print(f"      Option {oi} [{opt.get('label', '')}]: {opt.get('name') or ''}")
                    if opt.get("metaLines"):
                        print(f"        Meta: {' | '.join(opt['metaLines'])}")
                    for e in opt.get("effects") or []:
                        print(f"        * {e}")
    return 0


def _merge_pair(en_text: str, existing: Any, lang: str) -> Dict[str, str]:
    cur = ""
    if isinstance(existing, dict):
        cur = str(existing.get(lang, "") or "")
    elif isinstance(existing, str):
        cur = existing
    return {"en": en_text, lang: cur}


def _merge_effects_list(en_effects: list, existing_list: Any, lang: str) -> List[Dict[str, str]]:
    old = existing_list if isinstance(existing_list, list) else []
    out = []
    for i, text in enumerate(en_effects or []):
        prev = old[i] if i < len(old) else None
        out.append(_merge_pair(text, prev, lang))
    return out


def _build_jp_ref(svt: dict, en_payload: dict, equip_by_id: Optional[dict]) -> Dict[str, Any]:
    costumes = {}
    for cid, c in ((svt.get("profile") or {}).get("costume") or {}).items():
        costumes[str(cid)] = {"jp": c.get("name", ""), "en": c.get("shortName", "")}

    skills = [
        {
            "id": sk.get("id"),
            "num": sk.get("num"),
            "priority": sk.get("priority"),
            "en": sk.get("name", ""),
            "jp": sk.get("originalName", ""),
            "detail": sk.get("detail", ""),
        }
        for sk in (svt.get("skills") or [])
    ]

    nps = [
        {
            "id": np.get("id"),
            "num": np.get("num"),
            "priority": np.get("priority"),
            "en": np.get("name", ""),
            "jp": np.get("originalName", ""),
            "ruby": np.get("ruby", ""),
            "detail": np.get("detail", ""),
        }
        for np in (svt.get("noblePhantasms") or [])
        if np.get("detail") != "不明"
    ]

    class_passive = [
        {"en": sk.get("name", ""), "jp": sk.get("originalName", ""), "detail": sk.get("detail", "")}
        for sk in (svt.get("classPassive") or [])
    ]

    append_passive = []
    for ap in svt.get("appendPassive") or []:
        sk = ap.get("skill") or {}
        append_passive.append({"en": sk.get("name", ""), "jp": sk.get("originalName", ""), "detail": sk.get("detail", "")})

    bond_ces = {}
    if isinstance(equip_by_id, dict):
        for ce in en_payload.get("bondCEs") or []:
            eq = equip_by_id.get(int(ce["id"]))
            if eq:
                bond_ces[str(ce["id"])] = {
                    "en": eq.get("name", ""),
                    "jp": eq.get("originalName", ""),
                    "detail": ((eq.get("skills") or [{}])[0]).get("detail", ""),
                }

    return {
        "name": svt.get("originalName", ""),
        "costumes": costumes,
        "skills": skills,
        "noblePhantasms": nps,
        "classPassive": class_passive,
        "appendPassive": append_passive,
        "bondCEs": bond_ces,
    }


def cmd_extract(lang: str, svt_query: str, atlas_dir: Path) -> int:
    if lang == "en":
        print("Cannot extract overrides for 'en'.", file=sys.stderr)
        return 1
    nice_servants, nice_skills, equip_by_id, equip_na_names = _load_atlas_cache(atlas_dir)
    svt = _find_servant(nice_servants, svt_query)
    if not svt:
        print(f"Playable servant not found for ID/No: {svt_query}", file=sys.stderr)
        return 1

    svt_by_id = build_svt_by_id(nice_servants)
    skill_by_id = build_skill_by_id(nice_servants, nice_skills=nice_skills)
    hydrate_dynamic_registries(
        nice_servants,
        skill_by_id.values(),
        equip_by_id.values() if equip_by_id else None,
    )
    with use_locale("en"):
        en_payload = build_servant_info_payload(
            svt,
            svt_by_id=svt_by_id,
            skill_by_id=skill_by_id,
            equip_by_id=equip_by_id,
            equip_na_names=equip_na_names,
        )

    out_path = LOCALES_DIR / lang / "servants" / f"{en_payload['id']}.json"
    existing = json.loads(out_path.read_text(encoding="utf-8")) if out_path.exists() else {}

    out: Dict[str, Any] = {
        "id": en_payload["id"],
        "collectionNo": en_payload["collectionNo"],
        "name": _merge_pair(en_payload["name"], existing.get("name"), lang),
    }

    en_p_forms = ((en_payload.get("formatted") or {}).get("profile") or {}).get("forms") or []
    if en_p_forms:
        ex_prof = existing.get("profile") if isinstance(existing.get("profile"), dict) else {}
        ex_p_forms = ex_prof.get("forms") if isinstance(ex_prof.get("forms"), dict) else {}
        p_forms_obj: Dict[str, Any] = {}
        for pfi, pf in enumerate(en_p_forms):
            ex_pf = ex_p_forms.get(str(pfi)) if isinstance(ex_p_forms.get(str(pfi)), dict) else {}
            pf_obj: Dict[str, Any] = {
                "alignment": _merge_pair(pf.get("alignment") or "", ex_pf.get("alignment"), lang),
                "subAttr": _merge_pair(pf.get("subAttr") or "", ex_pf.get("subAttr"), lang),
                "gender": _merge_pair(pf.get("gender") or "", ex_pf.get("gender"), lang),
            }
            if pf.get("hits"):
                pf_obj["hits"] = _merge_effects_list(pf["hits"], ex_pf.get("hits"), lang)
            p_forms_obj[str(pfi)] = pf_obj
        out["profile"] = {"forms": p_forms_obj}

    out["slots"] = {}

    ex_slots = existing.get("slots") if isinstance(existing.get("slots"), dict) else {}
    for slot in (en_payload.get("formatted") or {}).get("slots") or []:
        skey = slot.get("slotKey")
        is_skill_or_np = str(skey or "").startswith(("skill_", "np_"))
        ex_slot = ex_slots.get(skey) if isinstance(ex_slots.get(skey), dict) else {}
        slot_obj: Dict[str, Any] = {}
        for tk, tv in (slot.get("variantsByTier") or {}).items():
            ex_tier = ex_slot.get(str(tk)) if isinstance(ex_slot.get(str(tk)), dict) else {}
            tier_obj: Dict[str, Any] = {}
            if not is_skill_or_np:
                tier_obj["title"] = _merge_pair(tv.get("cleanTitle") or "", ex_tier.get("title"), lang)
            if tv.get("cooldown"):
                tier_obj["cooldown"] = _merge_pair(tv["cooldown"], ex_tier.get("cooldown"), lang)
            if tv.get("metaLines"):
                tier_obj["metaLines"] = _merge_effects_list(tv["metaLines"], ex_tier.get("metaLines"), lang)
            if tv.get("effects"):
                tier_obj["effects"] = _merge_effects_list(tv["effects"], ex_tier.get("effects"), lang)
            if tv.get("forms"):
                ex_forms = ex_tier.get("forms") if isinstance(ex_tier.get("forms"), dict) else {}
                forms_obj: Dict[str, Any] = {}
                for fi, form in enumerate(tv["forms"]):
                    ex_form = ex_forms.get(str(fi)) if isinstance(ex_forms.get(str(fi)), dict) else {}
                    f_obj: Dict[str, Any] = {}
                    if not is_skill_or_np:
                        if form.get("name"):
                            f_obj["name"] = _merge_pair(form["name"], ex_form.get("name"), lang)
                        if form.get("cleanTitle"):
                            f_obj["title"] = _merge_pair(form["cleanTitle"], ex_form.get("title"), lang)
                    if form.get("cooldown"):
                        f_obj["cooldown"] = _merge_pair(form["cooldown"], ex_form.get("cooldown"), lang)
                    if form.get("metaLines"):
                        f_obj["metaLines"] = _merge_effects_list(form["metaLines"], ex_form.get("metaLines"), lang)
                    if form.get("effects"):
                        f_obj["effects"] = _merge_effects_list(form["effects"], ex_form.get("effects"), lang)
                    if form.get("options"):
                        ex_opts = ex_form.get("options") if isinstance(ex_form.get("options"), dict) else {}
                        opts_obj: Dict[str, Any] = {}
                        for oi, opt in enumerate(form["options"]):
                            ex_opt = ex_opts.get(str(oi)) if isinstance(ex_opts.get(str(oi)), dict) else {}
                            o_obj: Dict[str, Any] = {}
                            if not is_skill_or_np and opt.get("name"):
                                o_obj["name"] = _merge_pair(opt["name"], ex_opt.get("name"), lang)
                            if opt.get("metaLines"):
                                o_obj["metaLines"] = _merge_effects_list(
                                    opt["metaLines"], ex_opt.get("metaLines"), lang
                                )
                            if opt.get("effects"):
                                o_obj["effects"] = _merge_effects_list(opt["effects"], ex_opt.get("effects"), lang)
                            opts_obj[str(oi)] = o_obj
                        f_obj["options"] = opts_obj
                    forms_obj[str(fi)] = f_obj
                tier_obj["forms"] = forms_obj
            slot_obj[str(tk)] = tier_obj
        out["slots"][skey] = slot_obj

    if en_payload.get("bondCEs"):
        ex_ces = existing.get("bondCEs") if isinstance(existing.get("bondCEs"), dict) else {}
        ces_obj: Dict[str, Any] = {}
        for ce in en_payload["bondCEs"]:
            ce_id = str(ce["id"])
            ex_ce = ex_ces.get(ce_id) if isinstance(ex_ces.get(ce_id), dict) else {}
            ces_obj[ce_id] = {
                "equipLine": _merge_pair(ce.get("equipLine") or "", ex_ce.get("equipLine"), lang),
                "effects": _merge_effects_list(ce.get("effects") or [], ex_ce.get("effects"), lang),
            }
        out["bondCEs"] = ces_obj

    out_path.parent.mkdir(parents=True, exist_ok=True)
    out["jpRef"] = _build_jp_ref(svt, en_payload, equip_by_id)
    out_path.write_text(json.dumps(out, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    print(f"Extracted {out_path.relative_to(ROOT)}")
    return 0


def cmd_build(lang: str, atlas_dir: Path, svt_ids: Optional[List[str]]) -> int:
    argv = [
        "--lang",
        lang,
        "--nice-servants",
        str(atlas_dir / "nice_servant_lore_lang_en.json"),
    ]
    na_equips = atlas_dir / "na_basic_equip.json"
    if na_equips.exists():
        argv.extend(["--na-equips", str(na_equips)])
    if svt_ids:
        argv.extend(["--svt", *svt_ids])
    export_main(argv)
    return 0


def main(argv=None) -> int:
    parser = CliArgumentParser(description="Manual translation helper for FGO Calculator.")
    sub = parser.add_subparsers(dest="command", required=True)

    p_sync = sub.add_parser("sync", help="Sync locales/<lang>/*.json keys from locales/en/*.json")
    p_sync.add_argument("--lang", required=True)

    p_status = sub.add_parser("status", help="Show translation progress and validate placeholders")
    p_status.add_argument("--lang", required=True)

    p_prev = sub.add_parser("preview", help="Preview one servant under a locale")
    p_prev.add_argument("--lang", required=True)
    p_prev.add_argument("--svt", required=True, help="Servant ID or collectionNo")
    p_prev.add_argument("--atlas-dir", default=str(DEFAULT_ATLAS_DIR))

    p_ext = sub.add_parser("extract", help="Create/update per-servant manual override JSON")
    p_ext.add_argument("--lang", required=True)
    p_ext.add_argument("--svt", required=True, help="Servant ID or collectionNo")
    p_ext.add_argument("--atlas-dir", default=str(DEFAULT_ATLAS_DIR))

    p_bld = sub.add_parser("build", help="Export public/servant_info_<lang>/*.json")
    p_bld.add_argument("--lang", required=True)
    p_bld.add_argument("--svt", nargs="+", default=None)
    p_bld.add_argument("--atlas-dir", default=str(DEFAULT_ATLAS_DIR))

    args = parser.parse_args(argv)
    if args.command == "sync":
        return cmd_sync(args.lang)
    if args.command == "status":
        return cmd_status(args.lang)
    if args.command == "preview":
        return cmd_preview(args.lang, args.svt, Path(args.atlas_dir))
    if args.command == "extract":
        return cmd_extract(args.lang, args.svt, Path(args.atlas_dir))
    if args.command == "build":
        return cmd_build(args.lang, Path(args.atlas_dir), args.svt)
    return 1


if __name__ == "__main__":
    raise SystemExit(main())
