"""Batch static exporter generating public/servant_info/<id>.json files.

Consumes already-downloaded nice_servant_lore_lang_en.json (and optionally
nice_skill_lang_en.json) purely in memory with zero per-servant HTTP calls.
"""

import hashlib
import json
import os
import sys
from pathlib import Path
from typing import Dict, Iterable, List, Optional, Set, Tuple

from .context import FetchContext
from .locale import (
    LocaleMap,
    apply_servant_override,
    get_active_locale,
    load_servant_override,
    use_locale,
)
from .servant_formatter import _make_lookup, build_formatted_servant
from .skill_formatter import _fmt_passive_skill_list
from .utils import (
    atomic_write_text,
    classify_costume_forms,
    find_transform_svt_id,
    has_separate_saint_graph,
    hydrate_dynamic_registries,
    url_file_stem,
)

try:
    from cli_utils import CliArgumentParser
except ImportError:
    from scripts.cli_utils import CliArgumentParser

_FORBIDDEN_KEYS = {"convertedText", "charaGraphs", "faceUrl", "borderedFaceUrl"}


def _sanitize_no_forbidden(obj):
    """Defense-in-depth strip of forbidden keys/URLs from nested dict/list structures."""
    if isinstance(obj, dict):
        return {
            k: _sanitize_no_forbidden(v)
            for k, v in obj.items()
            if k not in _FORBIDDEN_KEYS
        }
    if isinstance(obj, list):
        return [_sanitize_no_forbidden(item) for item in obj]
    return obj


def build_svt_by_id(nice_servants: Iterable[dict]) -> Dict[int, dict]:
    """Index all servant objects (including transform partners with collectionNo=0) by ID."""
    svt_by_id: Dict[int, dict] = {}
    for svt in nice_servants or []:
        sid = svt.get("id")
        if sid is not None:
            svt_by_id[sid] = svt
    return svt_by_id


def build_skill_by_id(
    nice_servants: Iterable[dict],
    nice_skills: Optional[Iterable[dict] | dict] = None,
) -> Dict[int, dict]:
    """Build in-memory skill lookup dict from servant-embedded skills and optional bulk skills."""
    skill_by_id: Dict[int, dict] = {}
    if isinstance(nice_skills, dict):
        for raw_id, sk in nice_skills.items():
            if not isinstance(sk, dict):
                continue
            sk_id = sk.get("id")
            if isinstance(raw_id, str) and ":" in raw_id:
                skill_by_id[raw_id] = sk
                continue
            if sk_id is None:
                try:
                    sk_id = int(raw_id)
                except (TypeError, ValueError):
                    continue
            skill_by_id[sk_id] = sk
    else:
        for sk in nice_skills or []:
            if not isinstance(sk, dict):
                continue
            sk_id = sk.get("id")
            if sk_id is not None:
                skill_by_id[sk_id] = sk
    for svt in nice_servants or []:
        for group_key in ("skills", "classPassive", "appendPassive"):
            for sk in svt.get(group_key, []) or []:
                sk_id = sk.get("id")
                if sk_id is not None:
                    skill_by_id[sk_id] = sk
    return skill_by_id


def _sg_sorted_keys(d: dict) -> List[str]:
    return sorted(d, key=lambda k: (0, int(k)) if str(k).lstrip("-").isdigit() else (1, 0))


def _sg_file(url: str) -> str:
    return url_file_stem(url) + ".webp"


def _bordered_face_url(url: str) -> str:
    if isinstance(url, str) and url.endswith(".png") and not url.endswith("_bordered.png"):
        return url[:-4] + "_bordered.png"
    return url


_ASC_FACE = {"1": "000.webp", "2": "001.webp", "3": "002.webp", "4": "003.webp"}
_ASC_LIMIT_KEYS = {"1": ("0",), "2": ("1", "2"), "3": ("3",), "4": ("4",)}
_ASC_KEYWORDS = (
    (("First Ascension", "1st Ascension", "第一再臨"), "1"),
    (("Second Ascension", "2nd Ascension", "第二再臨"), "2"),
    (("Third Ascension", "3rd Ascension", "第三再臨"), "3"),
)


def _costume_id(k, info: dict) -> int:
    cid = info.get("id")
    return cid if isinstance(cid, int) else int(k) % 100


def _stage_from_label(info: dict) -> Optional[str]:
    text = f"{info.get('shortName', '')} {info.get('name', '')}"
    for words, stage in _ASC_KEYWORDS:
        if any(w in text for w in words):
            return stage
    return None


def _item_conds(item: dict) -> Tuple[List[dict], List[dict]]:
    direct = item.get("releaseConditions") or []
    all_c = list(direct)
    for sv in item.get("skillSvts") or []:
        all_c.extend(sv.get("releaseConditions") or [])
    return direct, all_c


def _stage_from_skills(svt: dict, cid: int) -> Optional[str]:
    """Resolve costume -> ascension stage from skill/NP releaseConditions."""
    for group in ("skills", "noblePhantasms"):
        items = svt.get(group) or []
        for it in items:
            direct_conds, all_conds = _item_conds(it)
            if not any(c.get("condType") == "equipWithTargetCostume" and c.get("condNum") == cid for c in all_conds):
                continue
            for c in all_conds:
                cn = c.get("condNum")
                if c.get("condType") in ("svtLimit", "equipWithTargetCostume") and cn != cid and isinstance(cn, int) and 1 <= cn <= 4:
                    return str(cn)
            num = it.get("num")
            if num is not None:
                for sib in items:
                    if sib is it or sib.get("num") != num:
                        continue
                    _, sib_conds = _item_conds(sib)
                    for c in sib_conds:
                        cn = c.get("condNum")
                        if c.get("condType") == "svtLimit" and isinstance(cn, int) and 1 <= cn <= 4:
                            return str(cn)
            if any(c.get("condType") == "equipWithTargetCostume" and c.get("condNum") == cid for c in direct_conds):
                lim = it.get("condLimitCount")
                if isinstance(lim, int) and 1 <= lim <= 4:
                    return str(lim)
    return None


def _overwrite_name(svt: dict, field: str, kind: str, k) -> Optional[str]:
    maps = (svt.get("ascensionAdd") or {}).get(field) or {}
    if kind == "costume":
        m = maps.get("costume") or {}
        return m.get(str(k))
    m = maps.get("ascension") or {}
    for lk in _ASC_LIMIT_KEYS.get(str(k), (str(k),)):
        if lk in m:
            return m[lk]
    return None


def _overwrite_skill_names(
    svt: dict,
    skill_id_to_slot: Dict[int, str],
    skill_id_to_name: Dict[int, str],
    kind: str,
    k,
) -> Dict[str, str]:
    maps = (svt.get("ascensionAdd") or {}).get("overwriteSkillName") or {}
    if kind == "costume":
        items = (maps.get("costume") or {}).get(str(k)) or []
    else:
        asc_map = maps.get("ascension") or {}
        items = []
        for lk in _ASC_LIMIT_KEYS.get(str(k), (str(k),)):
            if lk in asc_map:
                items = asc_map[lk] or []
                break

    result: Dict[str, str] = {}
    for item in items:
        if not isinstance(item, dict):
            continue
        sid = item.get("id")
        val = item.get("value")
        val_clean = val.strip() if isinstance(val, str) else ""
        if sid in skill_id_to_slot and val_clean and val_clean != skill_id_to_name.get(sid):
            result[skill_id_to_slot[sid]] = val_clean
    return result


_ASC_LABELS = LocaleMap("asc_labels")


def _asc_label(k) -> str:
    sk = str(k)
    return _ASC_LABELS.get(sk) or get_active_locale().phrase("stage_fallback", k=k)


def extract_saint_graphs(
    svt: dict,
    svt_by_id: Optional[Dict[int, dict]] = None,
    *,
    include_faces: bool = False,
):
    """Return (saintGraphs entries, {webp filename: source url}), or 4-tuple with face maps when include_faces=True."""
    entries: List[dict] = []
    url_by_filename: Dict[str, str] = {}
    face_urls: Dict[str, str] = {}
    partner_faces: Dict[str, str] = {}
    svt_id = svt.get("id")
    costume_info = classify_costume_forms(svt)
    skipped_keys = costume_info["skipped_keys"] if costume_info else set()
    form_index_by_costume_id = costume_info["index_by_costume_id"] if costume_info else {}

    base_np_names = {
        (np.get("name") or "").strip()
        for np in (svt.get("noblePhantasms") or [])
        if (np.get("name") or "").strip() and (np.get("name") or "").strip() != "???"
    }
    skill_id_to_slot = {
        sk["id"]: f"skill_{sk['num']}"
        for sk in (svt.get("skills") or [])
        if sk.get("id") and sk.get("num")
    }
    skill_id_to_name = {
        sk["id"]: (sk.get("name") or "").strip()
        for sk in (svt.get("skills") or [])
        if sk.get("id")
    }

    def add(key, label, url, kind, extra=None):
        if not isinstance(url, str) or not url:
            return
        fname = _sg_file(url)
        if fname in url_by_filename:
            return
        url_by_filename[fname] = url
        entry = {"key": str(key), "label": label, "file": fname, "kind": kind}
        entry.update(extra or {})
        entries.append(entry)

    def names(extra, kind, k):
        name = _overwrite_name(svt, "overWriteServantName", kind, k)
        if name and name != svt.get("name"):
            extra["name"] = name
            orig = _overwrite_name(svt, "originalOverWriteServantName", kind, k)
            if orig and orig != svt.get("originalName"):
                extra["originalName"] = orig
        td_name = _overwrite_name(svt, "overWriteTDName", kind, k)
        td_name_clean = td_name.strip() if isinstance(td_name, str) else ""
        if td_name_clean and not (len(base_np_names) == 1 and td_name_clean in base_np_names):
            extra["npName"] = td_name_clean
        sk_names = _overwrite_skill_names(svt, skill_id_to_slot, skill_id_to_name, kind, k)
        if sk_names:
            extra["skillNames"] = sk_names

    extra_assets = svt.get("extraAssets") or {}
    faces = extra_assets.get("faces") or {}
    asc_faces = faces.get("ascension") or {}
    cos_faces = faces.get("costume") or {}

    graph = extra_assets.get("charaGraph") or {}
    asc = graph.get("ascension") or {}
    for k in _sg_sorted_keys(asc):
        extra = {"form": 0, "ascensionStage": str(k)}
        names(extra, "ascension", k)
        face_url = asc_faces.get(str(k))
        if isinstance(face_url, str) and face_url and str(k) in _ASC_FACE:
            rel = f"{svt_id}/{_ASC_FACE[str(k)]}"
            face_urls[rel] = _bordered_face_url(face_url)
            extra["face"] = rel
        add(k, _asc_label(k), asc[k], "ascension", extra)
    costumes = (svt.get("profile") or {}).get("costume") or {}
    cos = graph.get("costume") or {}
    cos_keys = [k for k in _sg_sorted_keys(cos) if str(k) not in skipped_keys]
    for k in cos_keys:
        info = costumes.get(str(k)) or {}
        cid = _costume_id(k, info)
        extra = {"form": form_index_by_costume_id.get(cid, 0)}
        stage = _stage_from_skills(svt, cid) or _stage_from_label(info)
        if stage:
            extra["ascensionStage"] = stage
        face_url = cos_faces.get(str(k))
        if isinstance(face_url, str) and face_url:
            rel = f"{svt_id}/c_{k}.webp"
            face_urls[rel] = _bordered_face_url(face_url)
            extra["face"] = rel
        names(extra, "costume", cid)
        cos_label = info.get("shortName") or info.get("name") or f"Costume {k}"
        add(k, cos_label, cos[k], "costume", extra)

    partner_id = find_transform_svt_id(svt)
    if svt_by_id and partner_id:
        partner = svt_by_id.get(partner_id)
        if partner:
            partner_assets = partner.get("extraAssets") or {}
            partner_faces_assets = partner_assets.get("faces") or {}
            partner_asc_faces = partner_faces_assets.get("ascension") or {}
            if has_separate_saint_graph(svt, partner):
                partner_name = partner.get("name")
                partner_orig = partner.get("originalName", "")
                partner_graph = partner_assets.get("charaGraph") or {}
                passets = partner_graph.get("ascension") or {}
                for k in _sg_sorted_keys(passets):
                    extra = {"form": 1, "name": partner_name, "originalName": partner_orig}
                    face_url = partner_asc_faces.get(str(k))
                    if isinstance(face_url, str) and face_url and str(k) in _ASC_FACE:
                        rel = f"{partner_id}/{_ASC_FACE[str(k)]}"
                        face_urls[rel] = _bordered_face_url(face_url)
                        extra["face"] = rel
                    add(k, _asc_label(k), passets[k], "form", extra)
                partner_costumes_cg = partner_graph.get("costume") or {}
                partner_costumes_meta = (partner.get("profile") or {}).get("costume") or {}
                partner_costume_faces = partner_faces_assets.get("costume") or {}
                for k in _sg_sorted_keys(partner_costumes_cg):
                    info = partner_costumes_meta.get(str(k)) or {}
                    extra = {"form": 1}
                    if partner_name:
                        extra["name"] = partner_name
                    if partner_orig:
                        extra["originalName"] = partner_orig
                    face_url = partner_costume_faces.get(str(k))
                    if isinstance(face_url, str) and face_url:
                        rel = f"{partner_id}/c_{k}.webp"
                        face_urls[rel] = _bordered_face_url(face_url)
                        extra["face"] = rel
                    label = info.get("shortName") or info.get("name") or f"Costume {k}"
                    add(k, label, partner_costumes_cg[k], "costume", extra)
            else:
                for k in _sg_sorted_keys(partner_asc_faces):
                    face_url = partner_asc_faces.get(str(k))
                    if isinstance(face_url, str) and face_url and str(k) in _ASC_FACE:
                        rel = f"{partner_id}/{_ASC_FACE[str(k)]}"
                        face_urls[rel] = _bordered_face_url(face_url)
                        partner_faces[str(k)] = rel

    if include_faces:
        return entries, url_by_filename, face_urls, partner_faces
    return entries, url_by_filename


def extract_skill_icons(
    svt: dict,
    svt_by_id: Optional[Dict[int, dict]] = None,
) -> Dict[str, str]:
    """Return {webp filename: source url} for active skills on svt and its transform partner."""
    url_by_filename: Dict[str, str] = {}
    skills = list(svt.get("skills") or [])
    partner_id = find_transform_svt_id(svt)
    if svt_by_id and partner_id:
        partner = svt_by_id.get(partner_id)
        if partner:
            skills.extend(partner.get("skills") or [])
    for sk in skills:
        if not isinstance(sk, dict):
            continue
        url = sk.get("icon")
        if not isinstance(url, str) or not url.startswith(("https://", "http://")):
            continue
        stem = url_file_stem(url)
        if stem:
            url_by_filename[f"{stem}.webp"] = url
    return url_by_filename


def _collect_buff_icons_from_entries(entries, url_by_filename: Dict[str, str]) -> None:
    """Collect buff icon {webp filename: source url} from skill/NP entries."""
    for entry in entries or []:
        if not isinstance(entry, dict):
            continue
        for fn in entry.get("functions") or []:
            if not isinstance(fn, dict):
                continue
            for buff in fn.get("buffs") or []:
                if not isinstance(buff, dict):
                    continue
                url = buff.get("icon")
                if not isinstance(url, str) or not url.startswith(("https://", "http://")):
                    continue
                stem = url_file_stem(url)
                if stem:
                    url_by_filename[f"{stem}.webp"] = url


def extract_buff_icons(
    svt: dict,
    svt_by_id: Optional[Dict[int, dict]] = None,
    skill_by_id: Optional[Dict[int, dict]] = None,
    equip_by_id: Optional[Dict[int, dict]] = None,
) -> Dict[str, str]:
    """Return {webp filename: source url} for buff icons on svt, transform partner, inner skills, and bond CE."""
    url_by_filename: Dict[str, str] = {}
    svts = [svt]
    partner_id = find_transform_svt_id(svt)
    if svt_by_id and partner_id:
        partner = svt_by_id.get(partner_id)
        if partner:
            svts.append(partner)
    for item in svts:
        for key in ("skills", "noblePhantasms", "classPassive", "appendPassive"):
            _collect_buff_icons_from_entries(item.get(key), url_by_filename)
    if skill_by_id:
        _collect_buff_icons_from_entries(skill_by_id.values(), url_by_filename)
    for equip in _lookup_bond_equips(svt, equip_by_id):
        _collect_buff_icons_from_entries(equip.get("skills"), url_by_filename)
    return url_by_filename


_CLASS_DISPLAY_NAMES = LocaleMap("class_display_names")


def _class_display_name(className: str) -> str:
    """Display name for an Atlas className; multi-word extras keep their space (Alter Ego)."""
    raw = str(className or "unknown")
    return _CLASS_DISPLAY_NAMES.get(raw, raw.capitalize())


def _bond_equip_ids(svt: dict) -> List[int]:
    """Ordered unique bondEquip ids from svt['bondEquips'], falling back to svt['bondEquip']."""
    raw = svt.get("bondEquips") or [svt.get("bondEquip")]
    ids: List[int] = []
    for bond_id in raw:
        if isinstance(bond_id, str) and bond_id.isdigit():
            bond_id = int(bond_id)
        if isinstance(bond_id, int) and bond_id and bond_id not in ids:
            ids.append(bond_id)
    return ids


def _male_alt_face_id(equip: Optional[dict]) -> Optional[int]:
    """Male-master alternate art id from script.maleImage.faces.equip, or None.

    The alt id is the equip-dict key (e.g. 9310450), never the 8-digit face filename.
    Only ``script`` is read, so Valentine/other-art branches (valentineScript) are excluded.
    """
    script = equip.get("script") if isinstance(equip, dict) else None
    male = script.get("maleImage") if isinstance(script, dict) else None
    faces = male.get("faces") if isinstance(male, dict) else None
    equip_faces = faces.get("equip") if isinstance(faces, dict) else None
    if not isinstance(equip_faces, dict):
        return None
    for key in equip_faces:
        if isinstance(key, bool):
            continue
        if isinstance(key, int):
            return key
        if isinstance(key, str) and key.isdigit():
            return int(key)
    return None


def _lookup_bond_equips(
    svt: dict, equip_by_id: Optional[Dict[int, dict]]
) -> List[dict]:
    """Resolve svt bond equip ids against an id-keyed equip map, preserving order."""
    if not equip_by_id:
        return []
    return [equip_by_id[bid] for bid in _bond_equip_ids(svt) if bid in equip_by_id]


def build_equip_by_id(equips: Optional[Iterable[dict]]) -> Dict[int, dict]:
    """Index Atlas equip objects by their numeric id for bondEquip lookups."""
    by_id: Dict[int, dict] = {}
    for eq in equips or []:
        eid = eq.get("id")
        if eid is not None:
            by_id[eid] = eq
    return by_id


def build_equip_na_names(na_basic_equips: Optional[Iterable[dict]]) -> Dict[str, str]:
    """NA equip names keyed by both 4-digit collectionNo and Atlas id (NA-first display names)."""
    names: Dict[str, str] = {}
    for eq in na_basic_equips or []:
        cno = eq.get("collectionNo", 0)
        eid = str(eq.get("id")) if eq.get("id") else ""
        name = (eq.get("name") or "").strip()
        if cno:
            names[f"{cno:04d}"] = name
        if eid:
            names[eid] = name
    return names


def collect_bond_equip_ids(
    nice_servants: Iterable[dict], equip_by_id: Optional[Dict[int, dict]] = None
) -> Set[str]:
    """Numeric bondEquip + male-master alt face ids of playable servants, as strings (asset filenames)."""
    ids: Set[str] = set()
    by_id = equip_by_id or {}
    for svt in nice_servants or []:
        if not is_playable_servant(svt):
            continue
        for bond_id in _bond_equip_ids(svt):
            ids.add(str(bond_id))
            alt_id = _male_alt_face_id(by_id.get(bond_id))
            if alt_id is not None:
                ids.add(str(alt_id))
    return ids


def build_bond_ces(
    svt: dict,
    equip_by_id: Optional[Dict[int, dict]],
    equip_na_names: Optional[Dict[str, str]],
    ctx,
    servant_name: str,
) -> List[dict]:
    """Resolve svt bond equips to formatted bond CE cards (empty when absent/unavailable)."""
    na_names = equip_na_names or {}
    cards: List[dict] = []
    for equip in _lookup_bond_equips(svt, equip_by_id):
        cno = equip.get("collectionNo", 0)
        name = (
            na_names.get(str(equip.get("id")))
            or (na_names.get(f"{cno:04d}") if cno else None)
            or equip.get("name")
            or equip.get("originalName", "")
        )
        equip_line = get_active_locale().phrase(
            "equip_line",
            servant_name=servant_name,
            class_name=_class_display_name(svt.get("className")),
        )
        card = {
            "id": equip.get("id"),
            "name": name,
            "originalName": equip.get("originalName", ""),
            "equipLine": equip_line,
            "effects": _fmt_passive_skill_list(equip.get("skills") or [], ctx=ctx),
        }
        alt_id = _male_alt_face_id(equip)
        # maleImage.faces.equip holds a single canonical male-master face key; skip a self-referential alt.
        if alt_id is not None and alt_id != equip.get("id"):
            card["altId"] = alt_id
        cards.append(card)
    return cards


def compute_converter_fingerprint() -> str:
    """16-hex SHA-256 prefix over converter *.py and locales/**/*.json (sorted relative paths)."""
    base = Path(__file__).resolve().parent
    files = list(base.glob("*.py"))
    locales = base / "locales"
    if locales.is_dir():
        files.extend(locales.rglob("*.json"))
    hasher = hashlib.sha256()
    for path in sorted(files, key=lambda p: p.relative_to(base).as_posix()):
        rel = path.relative_to(base).as_posix()
        hasher.update(rel.encode("utf-8") + b"\0")
        hasher.update(path.read_bytes() + b"\0")
    return hasher.hexdigest()[:16]


# Bumped whenever the fingerprinted servant projection changes so stale caches invalidate.
_FINGERPRINT_SCHEMA_VERSION = 2

# Every top-level servant field read anywhere in scripts/servant_info_converter/*
# (verified against runtime key access across all playable servants + static AST scan).
# Drops unused bulk lore/voice/material/extraPassive blobs (~72% of raw JSON size).
_FINGERPRINT_SVT_KEYS = (
    "id",
    "collectionNo",
    "type",
    "name",
    "originalName",
    "className",
    "rarity",
    "cost",
    "hpBase",
    "hpMax",
    "atkBase",
    "atkMax",
    "cards",
    "hitsDistribution",
    "attribute",
    "gender",
    "traits",
    "ascensionAdd",
    "skills",
    "classPassive",
    "appendPassive",
    "noblePhantasms",
    "bondEquip",
    "bondEquips",
    "battlePoints",
    "relateId",
    "script",
    "extraAssets",
)


def _slim_servant_for_fingerprint(svt: Optional[dict]) -> Optional[dict]:
    """Project a servant dict down to converter-relevant fields (+ profile.costume)."""
    if not isinstance(svt, dict):
        return None
    slim = {k: svt[k] for k in _FINGERPRINT_SVT_KEYS if k in svt}
    profile = svt.get("profile")
    if isinstance(profile, dict) and "costume" in profile:
        slim["profile"] = {"costume": profile["costume"]}
    return slim


def _lookup_skill_entry(skill_by_id: Dict, key):
    """Resolve an int/str/np:id key against skill_by_id without copying the dict."""
    if key in skill_by_id:
        return skill_by_id[key]
    if isinstance(key, str) and key.isdigit():
        ik = int(key)
        if ik in skill_by_id:
            return skill_by_id[ik]
    skey = str(key)
    if skey in skill_by_id:
        return skill_by_id[skey]
    return None


def collect_referenced_inner_skills(
    svt: dict,
    svt_by_id: Optional[Dict[int, dict]] = None,
    skill_by_id: Optional[Dict] = None,
    equip_by_id: Optional[Dict[int, dict]] = None,
) -> List[dict]:
    """Inner-skill entries the servant's exported payload resolves, deduped by skill id and sorted.

    Walks all structural inner-skill dispatch paths (SkillID, *Function/npattackPrevBuff Value,
    CounterId/UseTreasureDevice, SkillRankUp, condBranchSkillInfo, additionalSkillId, passive
    guts heal-skill pairs, transform partner, and bond CEs) without running full formatting."""
    if not skill_by_id:
        return []
    resolved: Dict[str, dict] = {}
    visited_objs: Set[int] = set()

    def _resolve_and_walk(raw_key) -> None:
        if raw_key is None or isinstance(raw_key, bool):
            return
        if isinstance(raw_key, int) and raw_key <= 0:
            return
        sk = _lookup_skill_entry(skill_by_id, raw_key)
        if not isinstance(sk, dict) or sk.get("id") is None:
            return
        sid = str(sk["id"])
        if sid in resolved:
            return
        resolved[sid] = sk
        _walk_skill(sk)

    def _walk_skill(sk, is_passive: bool = False) -> None:
        if not isinstance(sk, dict):
            return
        oid = id(sk)
        if oid in visited_objs:
            return
        visited_objs.add(oid)
        script = sk.get("script")
        if isinstance(script, dict):
            for branch in script.get("condBranchSkillInfo") or []:
                if isinstance(branch, dict):
                    _resolve_and_walk(branch.get("skillId"))
            for add_id in script.get("additionalSkillId") or []:
                _resolve_and_walk(add_id)
        fns = sk.get("functions") or []
        for idx, fn in enumerate(fns):
            if not isinstance(fn, dict):
                continue
            buffs = fn.get("buffs") or []
            b0 = buffs[0] if buffs and isinstance(buffs[0], dict) else None
            btype0 = str(b0.get("type") or "") if b0 else ""
            has_func_buff = any(
                isinstance(b, dict)
                and (
                    "Function" in str(b.get("type") or "")
                    or b.get("type") == "npattackPrevBuff"
                )
                for b in buffs
            )
            svals = fn.get("svals") or []
            for sv in svals:
                if not isinstance(sv, dict):
                    continue
                if "SkillID" in sv:
                    _resolve_and_walk(sv.get("SkillID"))
                if has_func_buff:
                    if btype0 == "counterFunction" and sv.get("CounterId"):
                        cid = sv.get("CounterId")
                        key = f"np:{cid}" if sv.get("UseTreasureDevice") else cid
                        _resolve_and_walk(key)
                    else:
                        _resolve_and_walk(sv.get("Value"))
            if is_passive and btype0 == "guts" and not b0.get("ckOpIndv") and idx > 0:
                prev_fn = fns[idx - 1]
                prev_buffs = (prev_fn.get("buffs") or []) if isinstance(prev_fn, dict) else []
                if prev_buffs and isinstance(prev_buffs[0], dict) and prev_buffs[0].get("type") == "guts":
                    sv0 = svals[0] if svals and isinstance(svals[0], dict) else {}
                    _resolve_and_walk(sv0.get("Value"))

    def _walk_container(container) -> None:
        if not isinstance(container, dict):
            return
        script = container.get("script")
        if isinstance(script, dict):
            rankup = script.get("SkillRankUp")
            if isinstance(rankup, dict):
                for targets in rankup.values():
                    if isinstance(targets, list):
                        for tid in targets:
                            _resolve_and_walk(tid)
        for key in ("skills", "noblePhantasms"):
            for sk in container.get(key) or []:
                _walk_skill(sk, is_passive=False)
        for ap in container.get("appendPassive") or []:
            if isinstance(ap, dict):
                _walk_skill(ap.get("skill", ap), is_passive=False)
        for sk in container.get("classPassive") or []:
            _walk_skill(sk, is_passive=True)

    _walk_container(svt)
    partner_id = find_transform_svt_id(svt)
    if svt_by_id and partner_id:
        partner = svt_by_id.get(partner_id)
        if partner:
            _walk_container(partner)
    for equip in _lookup_bond_equips(svt, equip_by_id):
        for sk in equip.get("skills") or []:
            _walk_skill(sk, is_passive=True)

    return [resolved[k] for k in sorted(resolved)]


def compute_servant_input_fingerprint(
    svt: dict,
    svt_by_id: Optional[Dict[int, dict]] = None,
    equip_by_id: Optional[Dict[int, dict]] = None,
    equip_na_names: Optional[Dict[str, str]] = None,
    skill_by_id: Optional[Dict[int, dict]] = None,
) -> str:
    """16-hex SHA-256 prefix over the converter-relevant servant inputs that shape its exported payload."""
    partner_id = find_transform_svt_id(svt)
    partner = (svt_by_id or {}).get(partner_id) if partner_id else None
    na_names = equip_na_names or {}
    bond_equips: List[dict] = []
    for equip in _lookup_bond_equips(svt, equip_by_id):
        cno = equip.get("collectionNo", 0)
        na_name = (
            na_names.get(str(equip.get("id")))
            or (na_names.get(f"{cno:04d}") if cno else None)
            or equip.get("name")
            or equip.get("originalName", "")
        )
        bond_equips.append({"equip": equip, "naName": na_name})
    referenced_skills = collect_referenced_inner_skills(
        svt, svt_by_id=svt_by_id, skill_by_id=skill_by_id, equip_by_id=equip_by_id
    )
    canonical = json.dumps(
        [
            _FINGERPRINT_SCHEMA_VERSION,
            _slim_servant_for_fingerprint(svt),
            _slim_servant_for_fingerprint(partner),
            bond_equips,
            referenced_skills,
        ],
        sort_keys=True,
        separators=(",", ":"),
        ensure_ascii=False,
    )
    return hashlib.sha256(canonical.encode("utf-8")).hexdigest()[:16]


def build_servant_info_payload(
    data: dict,
    svt_by_id: Optional[Dict[int, dict]] = None,
    skill_by_id: Optional[Dict[int, dict]] = None,
    name_overrides: Optional[Dict[str, str]] = None,
    equip_by_id: Optional[Dict[int, dict]] = None,
    equip_na_names: Optional[Dict[str, str]] = None,
    lang: Optional[str] = None,
) -> dict:
    """Build the static per-servant JSON payload without external URLs or raw markdown."""
    if lang is None:
        return _build_servant_info_payload_impl(
            data,
            svt_by_id=svt_by_id,
            skill_by_id=skill_by_id,
            name_overrides=name_overrides,
            equip_by_id=equip_by_id,
            equip_na_names=equip_na_names,
        )
    with use_locale(lang):
        return _build_servant_info_payload_impl(
            data,
            svt_by_id=svt_by_id,
            skill_by_id=skill_by_id,
            name_overrides=name_overrides,
            equip_by_id=equip_by_id,
            equip_na_names=equip_na_names,
        )


def _build_servant_info_payload_impl(
    data: dict,
    *,
    svt_by_id: Optional[Dict[int, dict]] = None,
    skill_by_id: Optional[Dict[int, dict]] = None,
    name_overrides: Optional[Dict[str, str]] = None,
    equip_by_id: Optional[Dict[int, dict]] = None,
    equip_na_names: Optional[Dict[str, str]] = None,
    _precomputed_sg=None,
) -> dict:
    svt_id = data["id"]
    cno = data.get("collectionNo", 0)
    overrides = name_overrides or {}
    name = (
        overrides.get(str(svt_id))
        or overrides.get(str(cno))
        or data.get("name", "Unknown")
    )

    ctx = FetchContext(
        fetch=_make_lookup(svt_by_id),
        fetch_inner_skill=_make_lookup(skill_by_id),
    )
    formatted_data = build_formatted_servant(data, ctx=ctx)
    if formatted_data.get("profile"):
        formatted_data["profile"]["name"] = name

    if _precomputed_sg is not None:
        saint_graphs, _, _, partner_faces = _precomputed_sg
    else:
        saint_graphs, _, _, partner_faces = extract_saint_graphs(
            data, svt_by_id, include_faces=True
        )
    if (
        partner_faces
        and isinstance(formatted_data.get("formConfig"), dict)
        and "1" in formatted_data["formConfig"]
    ):
        formatted_data["formConfig"]["1"]["faces"] = partner_faces

    # Strip top-level arrays duplicated in formatted["slots"]; exported JSON only needs profile, slots, formConfig.
    for dup_key in ("skills", "noblePhantasms", "passives", "appendSkills"):
        formatted_data.pop(dup_key, None)

    payload = {
        "id": svt_id,
        "collectionNo": cno,
        "name": name,
        "originalName": data.get("originalName", ""),
        "className": str(data.get("className", "unknown")).capitalize(),
        "rarity": data.get("rarity", 0),
        "cost": data.get("cost", 0),
        "hpBase": data.get("hpBase"),
        "hpMax": data.get("hpMax"),
        "atkBase": data.get("atkBase"),
        "atkMax": data.get("atkMax"),
        "formatted": formatted_data,
        "saintGraphs": saint_graphs,
    }
    bond_ces = build_bond_ces(data, equip_by_id, equip_na_names, ctx, name)
    if bond_ces:
        payload["bondCEs"] = bond_ces
    loc = get_active_locale()
    override = load_servant_override(loc.lang, svt_id)
    if override:
        apply_servant_override(payload, override, lang=loc.lang)
    return _sanitize_no_forbidden(payload)


def is_playable_servant(svt: dict) -> bool:
    """Match the playable servant filter used by sync_atlas_data.py."""
    return (
        svt.get("type") in ("normal", "heroine")
        and isinstance(svt.get("collectionNo"), int)
        and svt["collectionNo"] > 0
    )


def collect_missing_inner_skill_ids(
    nice_servants: List[dict],
    svt_by_id: Optional[Dict[int, dict]] = None,
    skill_by_id: Optional[Dict] = None,
    target_ids: Optional[Iterable[str | int]] = None,
    equip_by_id: Optional[Dict[int, dict]] = None,
) -> Set[str]:
    """Dry-scan playable servants to discover inner skill IDs absent from skill_by_id."""
    if svt_by_id is None:
        svt_by_id = build_svt_by_id(nice_servants)
    base_skills = skill_by_id if skill_by_id is not None else build_skill_by_id(nice_servants)
    missing: Set[str] = set()

    class _TrackingSkills(dict):
        def get(self, key, default=None):
            if key in self:
                return self[key]
            skey = str(key)
            if skey in self:
                return self[skey]
            if skey.isdigit() and int(skey) in self:
                return self[int(skey)]
            missing.add(skey)
            return default

    tracked = _TrackingSkills(base_skills)
    target_set: Optional[Set[str]] = (
        {str(tid) for tid in target_ids} if target_ids is not None else None
    )

    for svt in nice_servants:
        if not is_playable_servant(svt):
            continue
        if target_set is not None and str(svt["id"]) not in target_set:
            continue
        try:
            build_formatted_servant(svt, svt_by_id=svt_by_id, skill_by_id=tracked)
        except Exception:
            pass
        for equip in _lookup_bond_equips(svt, equip_by_id):
            try:
                _fmt_passive_skill_list(
                    equip.get("skills") or [],
                    ctx=FetchContext(fetch_inner_skill=tracked.get),
                )
            except Exception:
                pass

    return missing


def export_all_servant_info(
    nice_servants: List[dict],
    output_dir: str | Path,
    nice_skills: Optional[List[dict]] = None,
    skill_by_id: Optional[Dict[int, dict]] = None,
    target_ids: Optional[Iterable[str | int]] = None,
    name_overrides: Optional[Dict[str, str]] = None,
    equip_by_id: Optional[Dict[int, dict]] = None,
    equip_na_names: Optional[Dict[str, str]] = None,
    dry_run: bool = False,
    lang: str = "en",
    svt_by_id: Optional[Dict[int, dict]] = None,
    collect_assets: bool = True,
    hydrate: bool = True,
) -> dict:
    """Export per-servant formatted JSON files into output_dir/<id>.json."""
    with use_locale(lang):
        return _export_all_servant_info_impl(
            nice_servants,
            output_dir=output_dir,
            nice_skills=nice_skills,
            skill_by_id=skill_by_id,
            target_ids=target_ids,
            name_overrides=name_overrides,
            equip_by_id=equip_by_id,
            equip_na_names=equip_na_names,
            dry_run=dry_run,
            svt_by_id=svt_by_id,
            collect_assets=collect_assets,
            hydrate=hydrate,
        )


def _export_all_servant_info_impl(
    nice_servants: Iterable[dict],
    *,
    output_dir: str = os.path.join("public", "servant_info"),
    nice_skills: Optional[Iterable[dict] | Dict[str, dict]] = None,
    skill_by_id: Optional[Dict[int, dict]] = None,
    target_ids: Optional[Iterable[str | int]] = None,
    name_overrides: Optional[Dict[str, str]] = None,
    equip_by_id: Optional[Dict[int, dict]] = None,
    equip_na_names: Optional[Dict[str, str]] = None,
    dry_run: bool = False,
    svt_by_id: Optional[Dict[int, dict]] = None,
    collect_assets: bool = True,
    hydrate: bool = True,
) -> dict:
    if svt_by_id is None:
        svt_by_id = build_svt_by_id(nice_servants)
    if skill_by_id is None:
        skill_by_id = build_skill_by_id(nice_servants, nice_skills=nice_skills)
    if hydrate:
        hydrate_dynamic_registries(
            nice_servants,
            skill_by_id.values(),
            equip_by_id.values() if equip_by_id else None,
        )

    target_set: Optional[Set[str]] = (
        {str(tid) for tid in target_ids} if target_ids is not None else None
    )

    out_path = Path(output_dir)
    if not dry_run:
        out_path.mkdir(parents=True, exist_ok=True)

    exported = 0
    exported_ids: List[str] = []
    errors: List[str] = []
    saint_graph_urls: Dict[str, str] = {}
    face_urls: Dict[str, str] = {}
    skill_icon_urls: Dict[str, str] = {}
    buff_icon_urls: Dict[str, str] = {}
    if collect_assets and skill_by_id:
        _collect_buff_icons_from_entries(skill_by_id.values(), buff_icon_urls)

    for svt in nice_servants:
        if not is_playable_servant(svt):
            continue
        svt_id_str = str(svt.get("id", "?"))
        if target_set is not None and svt_id_str not in target_set:
            continue

        try:
            sg_tuple = extract_saint_graphs(svt, svt_by_id, include_faces=True)
            payload = _build_servant_info_payload_impl(
                svt,
                svt_by_id=svt_by_id,
                skill_by_id=skill_by_id,
                name_overrides=name_overrides,
                equip_by_id=equip_by_id,
                equip_na_names=equip_na_names,
                _precomputed_sg=sg_tuple,
            )
            if collect_assets:
                _, sg_urls, svt_face_urls, _ = sg_tuple
                saint_graph_urls.update(sg_urls)
                face_urls.update(svt_face_urls)
                skill_icon_urls.update(extract_skill_icons(svt, svt_by_id))
                buff_icon_urls.update(extract_buff_icons(svt, svt_by_id, equip_by_id=equip_by_id))
            if not dry_run:
                dest = out_path / f"{svt_id_str}.json"
                serialized = json.dumps(payload, ensure_ascii=False, separators=(",", ":"))
                atomic_write_text(dest, serialized)
            exported += 1
            exported_ids.append(svt_id_str)
        except Exception as exc:
            errors.append(f"Servant {svt_id_str} (No.{svt.get('collectionNo')}): {exc}")

    return {
        "exported": exported,
        "ids": exported_ids,
        "errors": errors,
        "saint_graph_urls": saint_graph_urls,
        "face_urls": face_urls,
        "skill_icon_urls": skill_icon_urls,
        "buff_icon_urls": buff_icon_urls,
        "output_dir": str(out_path),
    }


def main(argv=None):
    parser = CliArgumentParser(
        description="Export static per-servant info JSON files from cached Atlas exports."
    )
    parser.add_argument(
        "--nice-servants",
        required=True,
        help="Path to nice_servant_lore_lang_en.json",
    )
    parser.add_argument(
        "--nice-skills",
        default=None,
        help="Optional path to nice_skill_lang_en.json",
    )
    parser.add_argument(
        "--nice-equips",
        default=None,
        help="Optional path to nice_equip_lang_en.json (enables bond CE in output)",
    )
    parser.add_argument(
        "--na-equips",
        default=None,
        help="Optional path to na_basic_equip.json for NA-first bond CE names",
    )
    parser.add_argument(
        "--output-dir",
        default=None,
        help="Destination directory for <id>.json files (default: public/servant_info or public/servant_info_<lang>)",
    )
    parser.add_argument(
        "--lang",
        default="en",
        help="Converter locale code (default: en)",
    )
    parser.add_argument(
        "--svt",
        nargs="+",
        default=None,
        help="Optional servant ID(s) to export (default: all playable servants)",
    )
    parser.add_argument("--dry-run", action="store_true", help="Do not write output files")
    args = parser.parse_args(argv)
    output_dir = args.output_dir or (
        os.path.join("public", "servant_info")
        if args.lang == "en"
        else os.path.join("public", f"servant_info_{args.lang}")
    )

    with open(args.nice_servants, "r", encoding="utf-8") as f:
        nice_servants = json.load(f)

    nice_skills = None
    skills_path = args.nice_skills
    if not skills_path:
        default_inner = os.path.join(os.path.dirname(args.nice_servants) or ".", "inner_skills.json")
        if os.path.exists(default_inner):
            skills_path = default_inner
    if skills_path and os.path.exists(skills_path):
        with open(skills_path, "r", encoding="utf-8") as f:
            nice_skills = json.load(f)

    equip_by_id = None
    equip_na_names = None
    equips_path = args.nice_equips
    if not equips_path:
        default_equips = os.path.join(os.path.dirname(args.nice_servants) or ".", "nice_equip_lang_en.json")
        if os.path.exists(default_equips):
            equips_path = default_equips
    if equips_path and os.path.exists(equips_path):
        with open(equips_path, "r", encoding="utf-8") as f:
            equip_by_id = build_equip_by_id(json.load(f))
    if args.na_equips and os.path.exists(args.na_equips):
        with open(args.na_equips, "r", encoding="utf-8") as f:
            equip_na_names = build_equip_na_names(json.load(f))

    result = export_all_servant_info(
        nice_servants,
        output_dir=output_dir,
        nice_skills=nice_skills,
        target_ids=args.svt,
        equip_by_id=equip_by_id,
        equip_na_names=equip_na_names,
        dry_run=args.dry_run,
        lang=args.lang,
    )
    print(f"Exported {result['exported']} servant info file(s) to {result['output_dir']}.")
    if result["errors"]:
        for err in result["errors"]:
            print(f"  [ERROR] {err}", file=sys.stderr)
        raise SystemExit(1)


if __name__ == "__main__":
    main()
