"""Locale loader and dynamic Mapping proxies for the Servant Info converter."""

from collections.abc import Mapping
from contextlib import contextmanager
from contextvars import ContextVar
import json
import re
from pathlib import Path
from typing import Any, Dict, Optional

_LOCALES_DIR = Path(__file__).resolve().parent / "locales"
_LOCALE_CACHE: Dict[str, "ConverterLocale"] = {}
_REGISTERED_DATA: Dict[str, Dict[str, Any]] = {}
_ACTIVE_LOCALE: ContextVar[Optional["ConverterLocale"]] = ContextVar("_active_locale", default=None)


class ConverterLocale:
    """Holds one locale's string tables with automatic EN fallback."""

    def __init__(self, lang: str, data: Dict[str, Any], fallback: Optional["ConverterLocale"] = None):
        self.lang = lang
        self.data = data or {}
        self.fallback = fallback
        self._sections: Dict[str, Dict[str, Any]] = {}

    def section(self, name: str) -> Dict[str, Any]:
        if name not in self._sections:
            base = dict(self.fallback.section(name)) if self.fallback else {}
            overlay = self.data.get(name)
            if isinstance(overlay, dict):
                if self.fallback is None:
                    base.update(overlay)
                else:
                    for k, v in overlay.items():
                        if isinstance(v, dict) and isinstance(base.get(k), dict):
                            sub = dict(base[k])
                            for sk, sv in v.items():
                                if sv != "" and sv is not None:
                                    sub[sk] = sv
                            base[k] = sub
                        elif isinstance(v, list) and isinstance(base.get(k), list) and len(v) == len(base[k]):
                            base[k] = [
                                (v[i] if v[i] != "" and v[i] is not None else base[k][i])
                                for i in range(len(v))
                            ]
                        elif v != "" and v is not None:
                            base[k] = v
            self._sections[name] = base
        return self._sections[name]

    def has_override(self, section: str, key: str) -> bool:
        sec = self.data.get(section)
        if not isinstance(sec, dict):
            return False
        val = sec.get(key)
        return val != "" and val is not None

    def phrase(self, key: str, **kwargs) -> str:
        phrases = self.section("phrases")
        tmpl = phrases.get(key, key)
        return tmpl.format(**kwargs) if kwargs else tmpl

    def scaling_note(self, key: str, **kwargs) -> str:
        text = self.phrase(key, **kwargs)
        if self.has_override("phrases", key):
            open_delim = self.data.get("scaling_note_open", "<")
            close_delim = self.data.get("scaling_note_close", ">")
        else:
            open_delim, close_delim = "<", ">"
        return f"{open_delim}{text}{close_delim}"


def register_locale_data(lang: str, data: Dict[str, Any]) -> ConverterLocale:
    """Register an in-memory locale overlay (primarily for tests)."""
    en = load_locale("en") if lang != "en" else None
    loc = ConverterLocale(lang, data, fallback=en)
    _REGISTERED_DATA[lang] = data
    _LOCALE_CACHE[lang] = loc
    return loc


def load_locale(lang: str = "en", locales_dir: Optional[Path] = None) -> ConverterLocale:
    """Load and cache a converter locale JSON, overlaying onto EN when lang != 'en'."""
    key = (lang or "en").strip() or "en"
    if locales_dir is None and key in _LOCALE_CACHE:
        return _LOCALE_CACHE[key]

    base_dir = Path(locales_dir) if locales_dir is not None else _LOCALES_DIR
    if key in _REGISTERED_DATA and locales_dir is None:
        return register_locale_data(key, _REGISTERED_DATA[key])

    path = base_dir / f"{key}.json"
    if not path.exists():
        raise FileNotFoundError(f"Converter locale file not found: {path}")

    with open(path, "r", encoding="utf-8") as f:
        data = json.load(f)

    fallback = load_locale("en", locales_dir=base_dir) if key != "en" else None
    loc = ConverterLocale(key, data, fallback=fallback)
    if locales_dir is None:
        _LOCALE_CACHE[key] = loc
    return loc


def get_active_locale() -> ConverterLocale:
    loc = _ACTIVE_LOCALE.get()
    return loc if loc is not None else load_locale("en")


@contextmanager
def use_locale(lang_or_locale: Any):
    """Temporarily activate a locale ('en', 'th', or ConverterLocale) in the current context."""
    loc = lang_or_locale if isinstance(lang_or_locale, ConverterLocale) else load_locale(str(lang_or_locale or "en"))
    token = _ACTIVE_LOCALE.set(loc)
    try:
        yield loc
    finally:
        _ACTIVE_LOCALE.reset(token)


class LocaleMap(Mapping):
    """Dynamic read-only Mapping backed by a section of the active ConverterLocale."""

    def __init__(self, section_name: str, *, int_keys: bool = False):
        self._section_name = section_name
        self._int_keys = int_keys

    def _raw(self) -> Dict[str, Any]:
        return get_active_locale().section(self._section_name)

    def _to_json_key(self, key: Any) -> str:
        return str(key)

    def _from_json_key(self, key: str) -> Any:
        return int(key) if self._int_keys and key.lstrip("-").isdigit() else key

    def __getitem__(self, key: Any) -> Any:
        return self._raw()[self._to_json_key(key)]

    def __contains__(self, key: object) -> bool:
        return self._to_json_key(key) in self._raw()

    def __iter__(self):
        for k in self._raw():
            yield self._from_json_key(k)

    def __len__(self) -> int:
        return len(self._raw())


class LocaleFuncMap(Mapping):
    """Dynamic Mapping returning FuncTypeEntry instances from language-neutral specs + active locale."""

    def __init__(self, specs: Dict[str, tuple], entry_cls: Any, section_name: str = "func_no_buff"):
        self._specs = specs
        self._entry_cls = entry_cls
        self._section_name = section_name

    def __getitem__(self, key: str) -> Any:
        divisor, is_pct, use_rate = self._specs[key]
        tmpl = get_active_locale().section(self._section_name).get(key, key)
        return self._entry_cls(tmpl, divisor, is_pct, use_rate)

    def __contains__(self, key: object) -> bool:
        return key in self._specs

    def __iter__(self):
        return iter(self._specs)

    def __len__(self) -> int:
        return len(self._specs)


class LocaleBuffMap(Mapping):
    """Dynamic Mapping returning BuffTypeEntry instances from language-neutral specs + active locale."""

    def __init__(
        self,
        specs: Dict[str, tuple],
        entry_cls: Any,
        template_section: str = "buff_templates",
        trait_section: str = "buff_trait_templates",
    ):
        self._specs = specs
        self._entry_cls = entry_cls
        self._template_section = template_section
        self._trait_section = trait_section

    def __getitem__(self, key: str) -> Any:
        divisor, is_pct, base_cfg = self._specs[key]
        loc = get_active_locale()
        tmpl = loc.section(self._template_section).get(key, key)
        trait_tmpl = loc.section(self._trait_section).get(key)
        if trait_tmpl is not None:
            cfg = {**base_cfg, "trait_template": trait_tmpl}
        else:
            cfg = dict(base_cfg) if base_cfg else {}
        return self._entry_cls(tmpl, divisor, is_pct, cfg)

    def __contains__(self, key: object) -> bool:
        return key in self._specs

    def __iter__(self):
        return iter(self._specs)

    def __len__(self) -> int:
        return len(self._specs)


class LocaleNpMap(Mapping):
    """Dynamic Mapping for NP_TYPE_MAP, restoring integer subkeys ('0'/'1' -> 0/1)."""

    def __init__(self, section_name: str = "np_types"):
        self._section_name = section_name

    def _raw(self) -> Dict[str, Any]:
        return get_active_locale().section(self._section_name)

    def __getitem__(self, key: str) -> Any:
        val = self._raw()[key]
        if isinstance(val, dict):
            return {(int(sk) if sk.isdigit() else sk): sv for sk, sv in val.items()}
        return val

    def __contains__(self, key: object) -> bool:
        return key in self._raw()

    def __iter__(self):
        return iter(self._raw())

    def __len__(self) -> int:
        return len(self._raw())


class LocaleTriggerMap(Mapping):
    """Dynamic Mapping returning (verb, timing, is_command) tuples from active locale."""

    def __init__(self, command_flags: Dict[str, bool], section_name: str = "trigger_info"):
        self._flags = command_flags
        self._section_name = section_name

    def __getitem__(self, key: str) -> tuple:
        is_cmd = self._flags[key]
        verb, timing = get_active_locale().section(self._section_name)[key]
        return (verb, timing, is_cmd)

    def __contains__(self, key: object) -> bool:
        return key in self._flags

    def __iter__(self):
        return iter(self._flags)

    def __len__(self) -> int:
        return len(self._flags)


def load_servant_override(
    lang: str,
    svt_id: Any,
    locales_dir: Optional[Path] = None,
) -> Optional[Dict[str, Any]]:
    """Load optional per-servant manual override JSON from locales/<lang>/servants/<id>.json."""
    if not lang or lang == "en" or svt_id is None:
        return None
    base_dir = Path(locales_dir) if locales_dir is not None else _LOCALES_DIR
    path = base_dir / lang / "servants" / f"{svt_id}.json"
    if not path.exists():
        return None
    with open(path, "r", encoding="utf-8") as f:
        data = json.load(f)
    return data if isinstance(data, dict) else None


def _pick_override_text(val: Any, lang: str) -> Optional[str]:
    if isinstance(val, str):
        return val if val.strip() else None
    if isinstance(val, dict):
        chosen = val.get(lang)
        if isinstance(chosen, str) and chosen.strip():
            return chosen
        fallback_val = val.get("value")
        if isinstance(fallback_val, str) and fallback_val.strip():
            return fallback_val
    return None


def _apply_effects_override(effects: list, eff_ov: Any, lang: str) -> None:
    if not isinstance(effects, list) or not isinstance(eff_ov, list):
        return
    for i in range(min(len(effects), len(eff_ov))):
        txt = _pick_override_text(eff_ov[i], lang)
        if txt is not None:
            effects[i] = txt


def apply_servant_override(
    payload: Dict[str, Any],
    override: Optional[Dict[str, Any]],
    lang: str = "th",
) -> Dict[str, Any]:
    """Apply optional Layer-2 per-servant manual translations onto a built servant payload."""
    if not override or not isinstance(payload, dict):
        return payload

    name_ov = _pick_override_text(override.get("name"), lang)
    if name_ov is not None:
        payload["name"] = name_ov
        profile = (payload.get("formatted") or {}).get("profile")
        if isinstance(profile, dict):
            profile["name"] = name_ov

    profile_ov = override.get("profile")
    if isinstance(profile_ov, dict):
        p_forms_ov = profile_ov.get("forms")
        p_forms = ((payload.get("formatted") or {}).get("profile") or {}).get("forms")
        if isinstance(p_forms_ov, dict) and isinstance(p_forms, list):
            for f_idx_str, f_ov in p_forms_ov.items():
                if not isinstance(f_ov, dict) or not str(f_idx_str).isdigit():
                    continue
                f_idx = int(f_idx_str)
                if not (0 <= f_idx < len(p_forms)):
                    continue
                pf = p_forms[f_idx]
                for field in ("alignment", "subAttr", "gender"):
                    val = _pick_override_text(f_ov.get(field), lang)
                    if val is not None:
                        pf[field] = val
                _apply_effects_override(pf.get("hits"), f_ov.get("hits"), lang)

    slots_ov = override.get("slots")
    if isinstance(slots_ov, dict):
        for slot in (payload.get("formatted") or {}).get("slots") or []:
            slot_ov = slots_ov.get(slot.get("slotKey"))
            if not isinstance(slot_ov, dict):
                continue
            for tier_key, variant in (slot.get("variantsByTier") or {}).items():
                tier_ov = slot_ov.get(str(tier_key))
                if not isinstance(tier_ov, dict):
                    continue
                title_ov = _pick_override_text(tier_ov.get("title"), lang)
                if title_ov is not None:
                    variant["cleanTitle"] = title_ov
                    variant["rawTitle"] = title_ov
                cd_ov = _pick_override_text(tier_ov.get("cooldown"), lang)
                if cd_ov is not None:
                    variant["cooldown"] = cd_ov
                _apply_effects_override(variant.get("metaLines"), tier_ov.get("metaLines"), lang)
                _apply_effects_override(variant.get("effects"), tier_ov.get("effects"), lang)

                forms_ov = tier_ov.get("forms")
                forms = variant.get("forms")
                if isinstance(forms_ov, dict) and isinstance(forms, list):
                    for f_idx_str, f_ov in forms_ov.items():
                        if not isinstance(f_ov, dict) or not str(f_idx_str).isdigit():
                            continue
                        f_idx = int(f_idx_str)
                        if not (0 <= f_idx < len(forms)):
                            continue
                        form_obj = forms[f_idx]
                        f_name = _pick_override_text(f_ov.get("name"), lang)
                        if f_name is not None:
                            form_obj["name"] = f_name
                        f_title = _pick_override_text(f_ov.get("title"), lang)
                        if f_title is not None:
                            form_obj["cleanTitle"] = f_title
                            form_obj["rawTitle"] = f_title
                        f_cd = _pick_override_text(f_ov.get("cooldown"), lang)
                        if f_cd is not None:
                            form_obj["cooldown"] = f_cd
                        _apply_effects_override(form_obj.get("metaLines"), f_ov.get("metaLines"), lang)
                        _apply_effects_override(form_obj.get("effects"), f_ov.get("effects"), lang)
                        opts_ov = f_ov.get("options")
                        opts = form_obj.get("options")
                        if isinstance(opts_ov, dict) and isinstance(opts, list):
                            for o_idx_str, o_ov in opts_ov.items():
                                if not isinstance(o_ov, dict) or not str(o_idx_str).isdigit():
                                    continue
                                o_idx = int(o_idx_str)
                                if 0 <= o_idx < len(opts):
                                    opt_obj = opts[o_idx]
                                    o_name = _pick_override_text(o_ov.get("name"), lang)
                                    if o_name is not None:
                                        opt_obj["name"] = o_name
                                    _apply_effects_override(opt_obj.get("metaLines"), o_ov.get("metaLines"), lang)
                                    _apply_effects_override(
                                        opt_obj.get("effects"),
                                        o_ov.get("effects"),
                                        lang,
                                    )

    ces_ov = override.get("bondCEs")
    if isinstance(ces_ov, dict):
        for ce in payload.get("bondCEs") or []:
            ce_ov = ces_ov.get(str(ce.get("id")))
            if not isinstance(ce_ov, dict):
                continue
            ce_name = _pick_override_text(ce_ov.get("name"), lang)
            if ce_name is not None:
                ce["name"] = ce_name
            ce_equip = _pick_override_text(ce_ov.get("equipLine"), lang)
            if ce_equip is not None:
                ce["equipLine"] = ce_equip
            _apply_effects_override(ce.get("effects"), ce_ov.get("effects"), lang)

    return payload


_TH_CHANCE_RE = re.compile(r"(\d+(?:-\d+)?)% [Cc]hance to ")
_TH_EN_TIMES_RE = re.compile(r"(\d+(?:-\d+)?)\s+times?\b")
_TH_EN_TURNS_RE = re.compile(r"(\d+(?:-\d+)?)\s+turns?\b")
_TH_CARD_PREFIX_RE = re.compile(
    r"\b(Buster|Arts|Quick|Extra)\s+(เพิ่มประสิทธิภาพการ์ด|ลดความต้านทานการ์ด|เพิ่มความต้านทานการ์ด|เพิ่มความแรงการ์ด|ลดความแรงการ์ด)"
)
_TH_WHEN_CARD_RE = re.compile(r"when\s+(Buster|Arts|Quick|Extra)\s+เมื่อโจมตี")
_TH_TIMING_ORDER_RE = re.compile(
    r"(เมื่อโจมตี(?:ด้วยการ์ด (?:Buster|Arts|Quick|Extra)|ด้วยโฮกุ)?)\s+(ก่อนสร้างความเสียหาย|หลังสร้างความเสียหาย)"
)
_TH_GUTS_EN_RE = re.compile(r"Apply Guts (\{\{icon:[^}]+\}\}) by (\d+(?:-\d+)?%?)")
_TH_GAIN_STAR_EN_RE = re.compile(r"Gain Critical Stars by (\d+(?:-\d+)?)")
_TH_SKILL_RELOAD_EN_RE = re.compile(
    r"Reduce used skill's cooldown by (\d+) after Skill Use(.*?)\(([^)]+), max (\d+) ครั้ง per skill\)"
)
_TH_CONSUME_STAR_NP_RE = re.compile(
    r"Consume up to (\d+) Critical Stars to (?:Increase NP Gauge by|เพิ่ม NP) (\d+(?:-\d+)?%) per Critical Star consumed"
)
_TH_GAIN_STACK_RE = re.compile(r"Gain (\d+) \[([^\]]+)\]")
_TH_AGAINST_ENEMIES_RE = re.compile(r"against \[([^\]]+)\] enemies by ")
_TH_QUOTED_INNER_RE = re.compile(r'"([^"]+)"')
_TH_MID_TARGET_RE = re.compile(r"(เพิ่ม NP|ฟื้นฟู HP|ลดคูลดาวน์สกิล(?:\s+สกิล\s+\d+)?)\s+ให้(ตนเอง|พันธมิตร)")
_TH_TARGET_RE = re.compile(
    r"((?:\s+<<[^>]+>>)*)\s+("
    r"(?:ให้|ของ)(?:พันธมิตรที่มีสัดส่วน HP ต่ำที่สุด|พันธมิตรที่อยู่ด้านหลังสุดหนึ่งคนยกเว้นตนเอง|พันธมิตรแถวหน้าสุดหนึ่งคนยกเว้นตนเอง|พันธมิตรทั้งหมด \(รวม(?:แนวหลัง|สมาชิกสำรอง)\) ยกเว้นตนเอง|พันธมิตรและศัตรูทั้งหมดยกเว้นตนเอง|(?:ตนเอง|พันธมิตร[^\s<(]*)(?:\s+(?:(?:และ|หรือ|ยกเว้น)\s+)?\[(?!Demerit\])[^\]]+\][^\s<(]*|\s+\([^)]+\)[^\s<(]*)*)"
    r"|ใส่ศัตรู[^\s<(]*(?:\s+(?:(?:และ|หรือ|ยกเว้น)\s+)?\[(?!Demerit\])[^\]]+\][^\s<(]*|\s+\([^)]+\)[^\s<(]*)*"
    r")"
    r"((?:\s+<<[^>]+>>|\s+\[Demerit\]|\s+ระหว่างที่ตนเองอยู่ในสนาม|\s+\d+\s*ขั้น|\s+<ทำงานซ้ำ[^>]+>|\s+<ไม่สนความต้านทาน[^>]+>|\s+เฉพาะเมื่ออยู่ในสนาม\s+\[[^\]]+\](?:\s*(?:,|หรือ|และ)\s*\[[^\]]+\])*|\s+เฉพาะเมื่อมี\s+\[[^\]]+\]\s+อยู่ในสนามเท่านั้น|\s+ขณะที่ HP\s+(?:เท่ากับ|ไม่เกิน|ตั้งแต่)\s+\d+(?:-\d+)?%(?:\s+ขึ้นไป)?)*)$"
)
_TH_VAL_OR_DUR_RE = re.compile(
    r"\s+(?=\d+(?:\.\d+)?(?:-\d+(?:\.\d+)?)?(?:%|\s+ถึง\s+\d+(?:\.\d+)?(?:-\d+(?:\.\d+)?)?%?|\s*หน่วย|\s*ดวง|\s*เทิร์น|\s*ครั้ง|\s*ขั้น|x)|\([^)]*(?:เทิร์น|ครั้ง)[^)]*\)|ด้วย\s+\d|ลง\s+\d)"
)
_TH_DUR_RE = re.compile(r"\s+(?=\([^)]*(?:เทิร์น|ครั้ง)[^)]*\))")
_TH_COND_PREFIX_RE = re.compile(
    r"^(?:"
    r"โอกาส\s+\d+(?:-\d+)?%\s+"
    r"|เมื่อมีดาวคริติคอล(?:\s+ไม่เกิน)?\s+\d+(?:-\d+)?\s+ดวง(?:ขึ้นไป)?\s+"
    r"|เมื่อ HP ต่ำกว่า\s+\d+(?:-\d+)?%\s+"
    r"|เมื่อ\s+ระดับความชอบมาสเตอร์\s+(?:เท่ากับ|ตั้งแต่)\s+\d+(?:\s+ขึ้นไป)?\s+"
    r"|เมื่อมี\s+.+?\s+อยู่ในสนาม,?\s+"
    r"|เมื่อโจมตี(?:ปกติ)?\s+ใช้\s+\[[^\]]+\]\s+\d+\s+ขั้น\s+เพื่อ"
    r"|เมื่อโจมตีด้วย Extra Attack\s+ใช้\s+\[[^\]]+\]\s+ทั้งหมด\s+เพื่อ"
    r"|หากมีดาวคริติคอลน้อยกว่า\s+\d+\s+ดวง,?\s+"
    r"|หาก(?:ไม่มีสถานะ\s+)?\[[^\]]+\]\s+"
    r")+"
)


def _split_leading_option_tag(line: str) -> tuple[str, str]:
    """Peel a leading '[OptionTag] ' prefix (preserving balanced brackets) so target splicing never enters it."""
    if not line.startswith("["):
        return "", line
    depth = 0
    for i, ch in enumerate(line):
        if ch == "[":
            depth += 1
        elif ch == "]":
            depth -= 1
            if depth == 0:
                if i + 2 <= len(line) and line[i + 1] == " ":
                    tag = line[1:i]
                    if tag != "Demerit":
                        return line[: i + 2], line[i + 2 :]
                return "", line
    return "", line


def _find_splice_pos(head: str, search_start: int) -> Optional[int]:
    """Find the first value/duration splice offset outside [...], <...>, and \"...\"."""
    bracket_depth = 0
    angle_depth = 0
    in_quotes = False
    for m in _TH_VAL_OR_DUR_RE.finditer(head, search_start):
        pos = m.start()
        # Scan depth up to pos
        bracket_depth = 0
        angle_depth = 0
        in_quotes = False
        for ch in head[:pos]:
            if ch == '"':
                in_quotes = not in_quotes
            elif not in_quotes:
                if ch == "[":
                    bracket_depth += 1
                elif ch == "]" and bracket_depth > 0:
                    bracket_depth -= 1
                elif ch == "<":
                    angle_depth += 1
                elif ch == ">" and angle_depth > 0:
                    angle_depth -= 1
        if bracket_depth == 0 and angle_depth == 0 and not in_quotes:
            return pos
    return None


def _extract_top_level_demerit(head: str) -> tuple[str, bool]:
    """Remove top-level ' [Demerit]' from head (outside quotes/angles) so it stays at line end."""
    if "[Demerit]" not in head:
        return head, False
    in_quotes = False
    angle_depth = 0
    i = 0
    n = len(head)
    while i < n:
        ch = head[i]
        if ch == '"':
            in_quotes = not in_quotes
        elif not in_quotes:
            if ch == "<":
                angle_depth += 1
            elif ch == ">" and angle_depth > 0:
                angle_depth -= 1
            elif angle_depth == 0 and head.startswith("[Demerit]", i):
                before = head[:i].rstrip()
                after = head[i + len("[Demerit]") :].lstrip()
                merged = f"{before} {after}".strip() if (before and after) else (before or after)
                return merged, True
        i += 1
    return head, False


_TH_STATIC_REPLACEMENTS = (
    ("Remove DEF Buffs", "ลบล้างบัฟป้องกัน"),
    ("Remove ATK Buffs", "ลบล้างบัฟโจมตี"),
    ("Remove Buffs", "ลบล้างบัฟ"),
    ("Mental Debuffs", "ดีบัฟทางจิต"),
    ("Mental Debuff", "ดีบัฟทางจิต"),
    ("ATK Debuffs", "ดีบัฟโจมตี"),
    ("DEF Buffs", "บัฟป้องกัน"),
    ("Remove Debuffs", "ลบล้างดีบัฟ"),
    ("Removes Buffs", "ลบล้างบัฟ"),
    ("Remove ", "ลบล้าง "),
    ("Nullify Buff", "ยกเลิกบัฟ"),
    ("Skill Seal", "ผนึกสกิล"),
    ("เพิ่มอัตราสำเร็จ Buff", "เพิ่มอัตราสำเร็จบัฟ"),
    ("Increase Master Skill cooldown by ", "เพิ่มคูลดาวน์มาสเตอร์สกิล "),
    ("Increases Fullness gauge by ", "เพิ่มเกจความอิ่ม "),
    ("Increases เกจความอิ่ม by ", "เพิ่มเกจความอิ่ม "),
    ("Increases Master Affection Gauge by ", "เพิ่มเกจความชอบมาสเตอร์ "),
    ("Increase Master Affection Gauge by ", "เพิ่มเกจความชอบมาสเตอร์ "),
    ("Increases เกจความชอบมาสเตอร์ by ", "เพิ่มเกจความชอบมาสเตอร์ "),
    ("Increase เกจความชอบมาสเตอร์ by ", "เพิ่มเกจความชอบมาสเตอร์ "),
    ("Increase Guts HP recovery amount by ", "เพิ่มปริมาณฟื้นฟู HP ของกัทส์ "),
    ("Increase Quick Card effectiveness by ", "เพิ่มประสิทธิภาพการ์ด Quick "),
    ("Increase NP Strength by ", "เพิ่มความแรงโฮกุ "),
    ("Increase ATK by ", "เพิ่มพลังโจมตี "),
    ("Increase Buff Success Rate when receiving a Buff by ", "เพิ่มอัตราสำเร็จบัฟเมื่อได้รับบัฟ "),
    ("Increase Buff Success Rate when receiving a Buff", "เพิ่มอัตราสำเร็จบัฟเมื่อได้รับบัฟ"),
    ("Increase Critical Strength ", "เพิ่มความแรงคริติคอล "),
    ("Increase NP Gauge by ", "เพิ่ม NP "),
    ("Decrease DEF by ", "ลดพลังป้องกัน "),
    ("Decrease NP Gauge by ", "ลด NP "),
    ("Decrease Quick Card resistance by ", "ลดความต้านทานการ์ด Quick "),
    ("Decrease ดีบัฟ Resist by ", "ลดความต้านทานดีบัฟ "),
    ("Decrease Robin Counter by ", "ลด Robin Counter ลง "),
    ("Decrease Charge ", "ลดชาร์จ "),
    ("equal to 2-3x the damage taken during the turn", "เท่ากับ 2-3 เท่าของความเสียหายที่ได้รับในเทิร์นนั้น"),
    ("[HP Recovery per Turn, NP Gain per Turn, Critical Stars per Turn]", "[ฟื้นฟู HP ทุกเทิร์น, เพิ่ม NP ทุกเทิร์น, ได้รับดาวคริติคอลทุกเทิร์น]"),
    ("Decrease HP by ", "ลด HP "),
    ("Restore HP by ", "ฟื้นฟู HP "),
    ("Change Extra Attacks to attack all enemies", "เปลี่ยน Extra Attack ให้โจมตีศัตรูทั้งหมด"),
    ("Change NP Card type to ", "เปลี่ยนประเภทการ์ดโฮกุเป็น "),
    ("Change Noble Phantasm to ", "เปลี่ยนโฮกุเป็น "),
    ("Gain advantage against ", "ได้รับความได้เปรียบคลาสต่อ "),
    ("Deal significant Quick damage by ", "โจมตี Quick อย่างรุนแรงมาก "),
    ("Deal damage to all enemies", "สร้างความเสียหายใส่ศัตรูทั้งหมด"),
    ("NP Absorb", "ดูดซับ NP"),
    ("Absorb ", "ดูดซับ "),
    ("Extend duration of removable ", "ขยายระยะเวลาของผลที่ลบล้างได้ "),
    ("Extend duration of ", "ขยายระยะเวลาของ "),
    ("Transform into ", "แปลงร่างเป็น "),
    ("Inflict ", "ใส่สถานะ "),
    ("Apply Death <Ignore Guts>", "ทำให้ตายทันที <<ไม่สนกัทส์>>"),
    ("Apply Death", "ทำให้ตายทันที"),
    ("Apply Invincible", "มอบสถานะอมตะ"),
    ("Apply a state that ", "มอบสถานะ "),
    ("Apply a state", "มอบสถานะ"),
    ("Apply [", "มอบสถานะ ["),
    ("effect increases when HP is low", "ผลเพิ่มขึ้นเมื่อ HP ต่ำ"),
    ("effect increases with Level", "ผลเพิ่มขึ้นตามเลเวล"),
    ("effect increases with Overcharge", "ผลเพิ่มขึ้นตาม Overcharge"),
    ("stackable with Guts states other than those with an activation chance", "ทับซ้อนกับสถานะกัทส์อื่นได้ ยกเว้นกัทส์ที่มีโอกาสทำงาน"),
    ("stackable with other Guts", "ทับซ้อนกับกัทส์อื่นได้"),
    ("Double the number of hits of normal attacks", "เพิ่มจำนวนฮิตของการโจมตีปกติเป็น 2 เท่า"),
    ("strength greatly decreases for each hit, but overall damage increases", "พลังโจมตีต่อฮิตลดลงมาก แต่ความเสียหายรวมเพิ่มขึ้น"),
    ("when countdown reaches 0 to trigger ", "เมื่อนับถอยหลังถึง 0 จะเปิดใช้งาน "),
    ("Disastrous Curse by ", "คำสาปร้ายแรง "),
    ("[Servants พร้อม ฟ้า]", "[เซอร์แวนต์คุณสมบัติฟ้า]"),
    ("[Servants พร้อม ชินเซ็นกุมิ]", "[เซอร์แวนต์ชินเซ็นกุมิ]"),
    ("[เซอร์แวนต์ พร้อม ฟ้า]", "[เซอร์แวนต์คุณสมบัติฟ้า]"),
    ("[เซอร์แวนต์ พร้อม ชินเซ็นกุมิ]", "[เซอร์แวนต์ชินเซ็นกุมิ]"),
    ("[Servants พร้อม ", "[เซอร์แวนต์ที่มี "),
    ("[เซอร์แวนต์ พร้อม ", "[เซอร์แวนต์ที่มี "),
    ("Servants เพิ่มความต้านทานโฮกุ", "เพิ่มความต้านทานโฮกุจากเซอร์แวนต์"),
    ("[Servants with multiple beings in one]", "[เซอร์แวนต์ที่มีหลายตัวตนในร่างเดียว]"),
    ("[Servants with Heaven or Earth attributes (except Pseudo-Servants and Demi-Servants)]", "[เซอร์แวนต์คุณสมบัติฟ้าหรือดิน (ยกเว้น Pseudo-Servant และ Demi-Servant)]"),
    ("Negate the DEF disadvantage due to Class attributes against ", "ยกเลิกความเสียเปรียบด้านพลังป้องกันจากคลาสต่อ "),
    ("Negate the DEF disadvantage due to Class attributes", "ยกเลิกความเสียเปรียบด้านพลังป้องกันจากคลาส"),
    ("based on the number of enemies", "ตามจำนวนศัตรู"),
    ("depending on number of enemies", "ตามจำนวนศัตรู"),
    ("Transform to 3rd Ascension", "แปลงร่างเป็นร่างยกระดับขั้นที่ 3"),
    ("Evade or Invincible", "หลบหลีก หรือ อมตะ"),
    ("and Spreading Fire", "และไฟลุกลาม"),
    ("Spreading Fire", "ไฟลุกลาม"),
    ("(Max 3 available skills)", "(สูงสุด 3 สกิลที่ใช้ได้)"),
    ("Triggers Each Turn (Increase NP)", "ทำงานทุกเทิร์น (เพิ่ม NP)"),
    ("Triggers Each Turn", "ทำงานทุกเทิร์น"),
    ("(including sub-members) except yourself", "(รวมสมาชิกสำรอง) ยกเว้นตนเอง"),
    ("for พันธมิตร", "ให้พันธมิตร"),
    ("per Master Skill drained", "ต่อมาสเตอร์สกิลที่ดูดซับ"),
    ("when receiving a Buff", "เมื่อได้รับบัฟ"),
    ("เพิ่มความต้านทาน Buff", "เพิ่มความต้านทานบัฟ"),
    (" and ฟื้นฟู HP", " และฟื้นฟู HP"),
    (" and Immobilize and Bind and Pigify", ", หยุดนิ่ง, พันธนาการ และกลายเป็นหมู"),
    ("}} or [", "}} หรือ ["),
    ("] or [", "] หรือ ["),
    (") class ", ") "),
    (" 0 to ", " 0 ถึง "),
    (" that \"", " \""),
    ("Stun", "มึนงง"),
    ("Charm", "หลงใหล"),
    ("Fear", "หวาดกลัว"),
    ("Confusion", "สับสน"),
    ("Bind", "พันธนาการ"),
    ("Immobilize", "หยุดนิ่ง"),
    ("Sleep", "หลับใหล"),
    ("Standby", "รอทำงาน"),
    ("Eternal Slumber", "นิทราอันเป็นนิรันดร์"),
    ("Ending of Dreams", "จุดจบแห่งความฝัน"),
    ("Taisui's Calamity", "มหันตภัยแห่งไท่ซุ่ย"),
    ("nullify Resistance, unable to remove", "ไม่สนความต้านทาน, ไม่สามารถลบล้างได้"),
    ("unable to select Sacrifice", "ไม่สามารถเลือกเป็นเป้าหมายเสียสละได้"),
    ("unable to Order Change", "ไม่สามารถสลับตัวได้"),
    ("unable to select", "ไม่สามารถเลือกได้"),
    ("for the triggered ally", "ให้พันธมิตรที่เปิดใช้งาน"),
    ("based on NP consumed", "ตามจำนวน NP ที่ใช้"),
    ("while Guts is applied", "ระหว่างที่มีสถานะกัทส์"),
    ("while กัทส์ is applied", "ระหว่างที่มีสถานะกัทส์"),
    ("activates a special Invincible [Guardian Parry] that also activates for allies other than yourself", "เปิดใช้งานอมตะพิเศษ [Guardian Parry] ที่ทำงานกับพันธมิตรอื่นนอกจากตนเองด้วย"),
    ("Reduces the fullness gauge by ", "ลดเกจความอิ่มลง "),
    ("Reduces เกจความอิ่ม by ", "ลดเกจความอิ่มลง "),
    (" and เพิ่ม NP", " และเพิ่ม NP"),
    ("On Instant Death", "เมื่อตายทันที"),
    ("Instant Death", "ตายทันที"),
    ("Sacrifice", "เสียสละ"),
    ("at enemy turn end", "เมื่อจบเทิร์นศัตรู"),
    ("at turn end", "เมื่อจบเทิร์น"),
    ("at turn start", "เมื่อเริ่มเทิร์น"),
    ("each turn", "ทุกเทิร์น"),
    ("when defeated", "เมื่อถูกกำจัด"),
    ("When normal attacking, consume ", "เมื่อโจมตีปกติ ใช้ "),
    ("When performing an Extra Attack, consume all ", "เมื่อโจมตีด้วย Extra Attack ใช้ทั้งหมด "),
    ("for all allies (including sub-members) except yourself", "ให้พันธมิตรทั้งหมด (รวมสมาชิกสำรอง) ยกเว้นตนเอง"),
    ("for all allies on the field", "ให้พันธมิตรทั้งหมดในสนาม"),
    ("for all allies behind yourself", "ให้พันธมิตรทั้งหมดที่อยู่ด้านหลังตนเอง"),
    ("for all allies", "ให้พันธมิตรทั้งหมด"),
    ("for all enemies on the field", "ใส่ศัตรูทั้งหมดในสนาม"),
    ("for all enemies", "ใส่ศัตรูทั้งหมด"),
    ("for yourself", "ให้ตนเอง"),
    ("from all allies and enemies excluding yourself", "จากพันธมิตรและศัตรูทั้งหมดยกเว้นตนเอง"),
    ("according to the number of allies and enemies excluding yourself in ", "ตามจำนวนพันธมิตรและศัตรูยกเว้นตนเองที่อยู่ในสถานะ "),
    ("corresponding to the amount decreased", "ตามจำนวนที่ลดลง"),
    ("effects by ", "เพิ่มขึ้น "),
    ("[Death Resist Down]", "[ลดความต้านทานความตาย]"),
    ("[Do not switch]", "[ไม่สลับตัว]"),
    ("[Switch]", "[สลับตัว]"),
    ("[Reflect Damage]", "[สะท้อนความเสียหาย]"),
    ("[Skill Rank Up]", "[เพิ่มแรงก์สกิล]"),
    ("[Animal]", "[สัตว์]"),
    (" to all enemies", " ใส่ศัตรูทั้งหมด"),
    (" to a single enemy", " ใส่ศัตรูหนึ่งตัว"),
    ("when receiving HP recovery or Max HP Up", "เมื่อได้รับการฟื้นฟู HP หรือเพิ่ม HP สูงสุด"),
    ("when Target Focus เมื่อได้รับความเสียหาย", "เมื่อได้รับความเสียหายขณะมีสถานะดึงดูดเป้าหมาย"),
    ("when ดึงดูดเป้าหมาย เมื่อได้รับความเสียหาย", "เมื่อได้รับความเสียหายขณะมีสถานะดึงดูดเป้าหมาย"),
    ("when entering a [Near Water] field", "เมื่อเข้าสู่สนาม [ริมน้ำ]"),
    ("when selecting a Command Card", "เมื่อเลือกคอมมานด์การ์ด"),
    ("when forming a Brave Chain", "เมื่อทำ Brave Chain"),
    ("when using a skill first in the turn", "เมื่อใช้สกิลเป็นคนแรกในเทิร์น"),
    ("when using a skill", "เมื่อใช้สกิล"),
    ("when targeted by a Master Skill", "เมื่อตกเป็นเป้าหมายของมาสเตอร์สกิล"),
    ("when targeted by a Command Spell", "เมื่อตกเป็นเป้าหมายของเรจู"),
    ("when targeted by an enemy's normal action", "เมื่อตกเป็นเป้าหมายจากการโจมตีปกติของศัตรู"),
    ("Counterattack with ", "สวนกลับด้วย "),
    ("before Guts is activated on any ally excluding yourself", "ก่อนที่กัทส์จะทำงานบนพันธมิตรอื่นยกเว้นตนเอง"),
    ("Convert Invincible effects granted to yourself into Anti-Enforcement DEF", "เปลี่ยนสถานะอมตะที่ได้รับเป็นป้องกันการทะลุอมตะ"),
    ("Apply Target Focus", "มอบสถานะดึงดูดเป้าหมาย"),
    ("for a single ally", "ให้พันธมิตรหนึ่งคน"),
    ("from all allies excluding yourself", "จากพันธมิตรทั้งหมดยกเว้นตนเอง"),
    ("and Pigify", "และกลายเป็นหมู"),
    ("Pigify", "กลายเป็นหมู"),
    ("ATK Buffs", "บัฟโจมตี"),
    ("Retreat to the sub-member slot <cannot retreat if there is only 1 allied Servant on the field>", "ถอยกลับไปยังตำแหน่งสำรอง <ไม่สามารถถอยได้หากมีเซอร์แวนต์พันธมิตรอยู่ในสนามเพียง 1 คน>"),
    ("Double the number of hits of normal Arts attacks", "เพิ่มจำนวนฮิตของการโจมตีปกติด้วยการ์ด Arts เป็น 2 เท่า"),
    ("ความเสียหายรวมเพิ่มขึ้น by ", "ความเสียหายรวมเพิ่มขึ้น "),
    ("Master Affection starts at Lv. 1 (0 points); +1 Level per 10 points (Max Lv. 10 at 90 points)", "ระดับความชอบมาสเตอร์เริ่มที่ Lv. 1 (0 แต้ม); +1 เลเวลต่อ 10 แต้ม (สูงสุด Lv. 10 ที่ 90 แต้ม)"),
    ("of the back-most single ally, excluding yourself", "ให้พันธมิตรที่อยู่ด้านหลังสุดหนึ่งคนยกเว้นตนเอง"),
    ("Gain Critical Stars ทุกเทิร์น by ", "ได้รับดาวคริติคอลทุกเทิร์น "),
    ("เพิ่มความแรงคริติคอล by ", "เพิ่มความแรงคริติคอล "),
    ("when NP หลังใช้โฮกุ", "หลังใช้โฮกุ"),
    ("when NP หลังโจมตี", "หลังโจมตีด้วยโฮกุ"),
    ("when NP ก่อนสร้างความเสียหาย เมื่อโจมตี", "ก่อนสร้างความเสียหาย เมื่อโจมตีด้วยโฮกุ"),
    ("when Critical หลังโจมตี", "หลังโจมตีคริติคอล"),
    ("when Non-Critical หลังโจมตี", "หลังโจมตีแบบไม่คริติคอล"),
    ("when Critical ก่อนสร้างความเสียหาย เมื่อโจมตี", "ก่อนสร้างความเสียหาย เมื่อโจมตีคริติคอล"),
    ("when Arts Buster หลังโจมตี", "หลังโจมตีด้วยการ์ด Arts หรือ Buster"),
    ("when ก่อนใช้โฮกุ", "ก่อนใช้โฮกุ"),
    ("[Genderless]", "[ไม่ทราบเพศ]"),
    ("[Non-Servant]", "[ไม่ใช่เซอร์แวนต์]"),
    ("[Servant]", "[เซอร์แวนต์]"),
    ("[Servants]", "[เซอร์แวนต์]"),
    ("[Serpent]", "[งู]"),
    ("[Round Table Knights]", "[อัศวินโต๊ะกลม]"),
    ("[Targets with Special Attack: Good], [เป้าหมายโจมตีพิเศษ: ดี]", "[เป้าหมายโจมตีพิเศษ: ดี]"),
    ("[Targets with Special Attack: Evil], [เป้าหมายโจมตีพิเศษ: ชั่วร้าย]", "[เป้าหมายโจมตีพิเศษ: ชั่วร้าย]"),
    ("Arts ผนึกการ์ด", "ผนึกการ์ด Arts"),
    ("Buster ผนึกการ์ด", "ผนึกการ์ด Buster"),
    ("Quick ผนึกการ์ด", "ผนึกการ์ด Quick"),
    ("(Female)", "(เพศหญิง)"),
    ("(HP Recovery & ลบล้าง Debuff)", "(ฟื้นฟู HP และลบล้างดีบัฟ)"),
    ("(NP Strength Up)", "(เพิ่มความแรงโฮกุ)"),
    ("(ATK Down & Critical Hit Rate Down)", "(ลดพลังโจมตี และลดอัตราการเกิดคริติคอล)"),
    ("When attacking", "เมื่อโจมตี"),
    ("Transform to 1st Ascension", "แปลงร่างเป็นร่างยกระดับขั้นที่ 1"),
    ("Buff Success Rate Up", "เพิ่มอัตราสำเร็จบัฟ"),
    ("Sure Hit", "โจมตีแม่นยำ"),
    ("HP Loss Per Turn", "ลด HP ทุกเทิร์น"),
    ("Multiply NP Gauge by ", "คูณ NP ด้วย "),
    ("DEF Debuffs", "ดีบัฟป้องกัน"),
    ("or Excluded from Animals", "หรือ [ยกเว้นจากสัตว์]"),
    ("increases by ", "เพิ่มขึ้น "),
    (" with [", " พร้อม ["),
    ("หาก not [", "หากไม่มีสถานะ ["),
    ("เมื่อ ตราบาป หลังโจมตี", "หลังโจมตีเมื่อมีสถานะ [ตราบาป]"),
)
_TH_REDUCE_CD_RE = re.compile(r"Reduce Skill Cooldown by (\d+(?:-\d+)?)")
_TH_INFLICT_BY_RE = re.compile(r"(ใส่สถานะ\s+[^\s(]+(?:\s+\{\{icon:[^}]+\}\})?)\s+by\s+(\d+(?:-\d+)?%?)")
_TH_PER_STATE_RE = re.compile(r"per \[([^\]]+)\] state")
_TH_PER_CONSUMED_RE = re.compile(r"per \[([^\]]+)\] consumed")


def _fmt_th_np_type(label: str) -> str:
    is_card = bool(
        re.fullmatch(
            r"(?:Arts|Buster|Quick)(?:,\s*(?:Arts|Buster|Quick))*(?:\s+or\s+(?:Arts|Buster|Quick))?",
            label,
        )
    )
    lbl = (
        label.replace(" or ", " หรือ ")
        .replace("Single-Target", "โจมตีเดี่ยว")
        .replace("AOE", "โจมตีหมู่")
        .replace("Support", "สนับสนุน")
    )
    return f"การ์ด {lbl}" if is_card else lbl


def postprocess_th_effect(line: str) -> str:
    """Apply Thai target-before-value order and Apply=ให้ / Inflict=ใส่ / Other=ของ rules."""
    if not isinstance(line, str) or not line:
        return line
    # Preserve Select N Options wire header verbatim so frontend parseSkillOptions() builds option tabs.
    if line.startswith("Select ") and " Options" in line:
        return line
    option_prefix, line = _split_leading_option_tag(line)
    line = _TH_CHANCE_RE.sub(r"โอกาส \1% ", line)
    line = _TH_REDUCE_CD_RE.sub(r"ลดคูลดาวน์สกิลลง \1 เทิร์น", line)
    line = re.sub(
        r"Usable only when there are more than (\d+) Critical Stars",
        r"ใช้งานได้เมื่อมีดาวคริติคอลมากกว่า \1 ดวงเท่านั้น",
        line,
    )
    for src, dst in _TH_STATIC_REPLACEMENTS:
        if src in line:
            line = line.replace(src, dst)
    line = _TH_INFLICT_BY_RE.sub(r"\1 \2", line)
    line = _TH_GAIN_STACK_RE.sub(r"ได้รับ [\2] \1 ขั้น", line)
    line = _TH_AGAINST_ENEMIES_RE.sub(r"ต่อศัตรู [\1] ", line)
    line = _TH_PER_STATE_RE.sub(r"ต่อสถานะ [\1]", line)
    line = _TH_PER_CONSUMED_RE.sub(r"ต่อ [\1] ที่ใช้", line)
    line = _TH_EN_TIMES_RE.sub(r"\1 ครั้ง", line)
    line = _TH_EN_TURNS_RE.sub(r"\1 เทิร์น", line)
    line = _TH_CARD_PREFIX_RE.sub(r"\2 \1", line)
    line = _TH_WHEN_CARD_RE.sub(r"เมื่อโจมตีด้วยการ์ด \1", line)
    line = re.sub(
        r"when Critical Normal (ก่อนสร้างความเสียหาย|หลังสร้างความเสียหาย) เมื่อโจมตี",
        r"\1 เมื่อโจมตีปกติแบบคริติคอล",
        line,
    )
    line = line.replace("when Critical Normal เมื่อโจมตี", "เมื่อโจมตีปกติแบบคริติคอล")
    line = re.sub(
        r"when (Buster|Arts|Quick|Extra) Normal (ก่อนสร้างความเสียหาย|หลังสร้างความเสียหาย) เมื่อโจมตี",
        r"\2 เมื่อโจมตีปกติด้วยการ์ด \1",
        line,
    )
    line = re.sub(r"when (Buster|Arts|Quick|Extra) Normal เมื่อโจมตี", r"เมื่อโจมตีปกติด้วยการ์ด \1", line)
    line = line.replace("when Normal ก่อนสร้างความเสียหาย เมื่อโจมตี", "ก่อนสร้างความเสียหาย เมื่อโจมตีปกติ")
    line = line.replace("when Normal หลังสร้างความเสียหาย เมื่อโจมตี", "หลังสร้างความเสียหาย เมื่อโจมตีปกติ")
    line = line.replace("when Normal เมื่อโจมตี", "เมื่อโจมตีปกติ")
    line = line.replace("when เมื่อ", "เมื่อ")
    line = re.sub(r"ลบล้าง (\d+) Buffs?", r"ลบล้างบัฟ \1 อัน", line)
    line = re.sub(r"ลบล้าง (\d+) DEF Buffs?", r"ลบล้างบัฟป้องกัน \1 อัน", line)
    line = re.sub(r"ลบล้าง (\d+) (ดีบัฟ|บัฟป้องกัน|บัฟโจมตี|คำสาป|กัทส์|Guts)", r"ลบล้าง\2 \1 อัน", line)
    line = re.sub(r"ลบล้าง (\d+) (\[[^\]]+\])", r"ลบล้าง \2 \1 อัน", line)
    line = line.replace("ลบล้าง Guts", "ลบล้างกัทส์").replace("ลบล้างGuts", "ลบล้างกัทส์")
    line = re.sub(r"Apply (\d+) \[([^\]]+)\]", r"มอบสถานะ [\2] \1 ขั้น", line)
    line = re.sub(
        r"Apply Guts (\{\{icon:[^}]+\}\}) \[([^\]]+)\] by (\d+(?:-\d+)?%?)",
        lambda m: f"มอบสถานะกัทส์ {m.group(1)} [{m.group(2)}] {m.group(3)}" + ("" if m.group(3).endswith("%") else " หน่วย"),
        line,
    )
    line = re.sub(r"when a \[([^\]]+)\] ally excluding yourself uses NP", r"เมื่อพันธมิตร [\1] ยกเว้นตนเองใช้โฮกุ", line)
    line = re.sub(r"If there are less than (\d+) Critical Stars,", r"หากมีดาวคริติคอลน้อยกว่า \1 ดวง,", line)
    line = re.sub(r"with (\d+(?:-\d+)?%) activation chance", r"ด้วยโอกาสทำงาน \1", line)
    line = re.sub(r"only when on a (\[[^\]]+\](?:\s+หรือ\s+\[[^\]]+\])*) field", r"เฉพาะเมื่ออยู่ในสนาม \1 เท่านั้น", line)
    line = re.sub(r"when on a (\[[^\]]+\](?:\s+หรือ\s+\[[^\]]+\])*) field", r"เมื่ออยู่ในสนาม \1", line)
    line = re.sub(r"only when \[([^\]]+)\] is on field", r"เฉพาะเมื่อมี [\1] อยู่ในสนามเท่านั้น", line)
    line = re.sub(r"When \[([^\]]+)\] is on field excluding yourself,", r"เมื่อมี [\1] (ยกเว้นตนเอง) อยู่ในสนาม,", line)
    line = re.sub(r"When (.+?) is on field,", r"เมื่อมี \1 อยู่ในสนาม,", line)
    line = re.sub(r"based on the number of \[([^\]]+)\] states", r"ตามจำนวนสถานะ [\1]", line)
    line = re.sub(r"according to the number of allies and enemies in \[([^\]]+)\] state", r"ตามจำนวนพันธมิตรและศัตรูที่อยู่ในสถานะ [\1]", line)
    line = re.sub(r"according to the number of enemies in \[([^\]]+)\] state", r"ตามจำนวนศัตรูที่อยู่ในสถานะ [\1]", line)
    line = re.sub(r"according to the number of allies \[([^\]]+)\] excluding yourself", r"ตามจำนวนพันธมิตร [\1] ยกเว้นตนเอง", line)
    line = re.sub(r"ที่อยู่ในสถานะ \[([^\]]+)\] state", r"ที่อยู่ในสถานะ [\1]", line)
    line = re.sub(r"Max (\d+) stacks", r"สูงสุด \1 ขั้น", line)
    line = re.sub(r"\(Max (\d+)\)", r"(สูงสุด \1)", line)
    line = re.sub(r"when ([^\"]+?)\s+(เมื่อลงสนาม|เมื่อได้รับความเสียหาย|หลังโจมตี)", r"เมื่อ \1 \2", line)
    line = _TH_TIMING_ORDER_RE.sub(r"\2 \1", line)
    line = line.replace("หลังสร้างความเสียหาย เมื่อโจมตี", "หลังโจมตี")
    line = line.replace("ก่อนสร้างความเสียหาย เมื่อโจมตี", "ก่อนโจมตี")
    line = re.sub(r"เมื่อโจมตี(ปกติ(?:แบบคริติคอล|ด้วยการ์ด (?:Buster|Arts|Quick|Extra))?)\s+หลังสร้างความเสียหาย", r"หลังโจมตี\1", line)
    line = re.sub(r"เมื่อโจมตี(ปกติ(?:แบบคริติคอล|ด้วยการ์ด (?:Buster|Arts|Quick|Extra))?)\s+ก่อนสร้างความเสียหาย", r"ก่อนโจมตี\1", line)
    line = line.replace("เมื่อโจมตีด้วยการ์ด Artsด้วยโฮกุ ก่อนสร้างความเสียหาย", "ก่อนโจมตีด้วยการ์ด Arts หรือโฮกุ")
    line = (
        line.replace("when NP หลังใช้โฮกุ", "หลังใช้โฮกุ")
        .replace("when NP หลังโจมตี", "หลังโจมตีด้วยโฮกุ")
        .replace("when NP ก่อนโจมตี", "ก่อนโจมตีด้วยโฮกุ")
        .replace("when Critical หลังโจมตี", "หลังโจมตีคริติคอล")
        .replace("when Non-Critical หลังโจมตี", "หลังโจมตีแบบไม่คริติคอล")
        .replace("when Critical ก่อนโจมตี", "ก่อนโจมตีคริติคอล")
        .replace("when Arts Buster หลังโจมตี", "หลังโจมตีด้วยการ์ด Arts หรือ Buster")
    )
    line = re.sub(r"when ([^\"]+?)\s+(หลังโจมตี|ก่อนโจมตี)", r"เมื่อ \1 \2", line)
    line = line.replace("เมื่อ ตราบาป หลังโจมตี", "หลังโจมตีเมื่อมีสถานะ [ตราบาป]")
    line = re.sub(r"เมื่อโจมตี,\s*consume (\d+) (\[[^\]]+\]) to ", r"เมื่อโจมตี ใช้ \2 \1 ขั้น เพื่อ", line)
    line = re.sub(r"ใช้ (\d+) (\[[^\]]+\]) to ", r"ใช้ \2 \1 ขั้น เพื่อ", line)
    line = re.sub(r"ใช้ทั้งหมด (\[[^\]]+\]) to ", r"ใช้ \1 ทั้งหมด เพื่อ", line)
    line = _TH_GUTS_EN_RE.sub(
        lambda m: f"มอบสถานะกัทส์ {m.group(1)} {m.group(2)}" + ("" if m.group(2).endswith("%") else " หน่วย"),
        line,
    )
    line = _TH_GAIN_STAR_EN_RE.sub(r"ได้รับดาวคริติคอล \1 ดวง", line)
    line = _TH_SKILL_RELOAD_EN_RE.sub(
        r"ลดคูลดาวน์ของสกิลที่ใช้ลง \1 เทิร์นหลังใช้สกิล\2(\3, สูงสุด \4 ครั้งต่อสกิล)",
        line,
    )
    line = _TH_CONSUME_STAR_NP_RE.sub(
        r"ใช้ดาวคริติคอลสูงสุด \1 ดวง เพื่อเพิ่ม NP \2 ต่อดาวคริติคอลที่ใช้",
        line,
    )
    line = line.replace("ลบล้างBuffs", "ลบล้างบัฟ").replace("ลบล้างATK Buffs", "ลบล้างบัฟโจมตี")
    line = re.sub(r"ลบล้าง([A-Za-z0-9\[])", r"ลบล้าง \1", line)
    line = re.sub(r"Change Skill (\d+) to \[([^\]]+)\]", r"เปลี่ยนสกิล \1 เป็น [\2]", line)
    line = re.sub(
        r"ลดคูลดาวน์สกิลลง (\d+(?:-\d+)?) เทิร์น for Skill (\d+)",
        r"ลดคูลดาวน์สกิล \2 ลง \1 เทิร์น",
        line,
    )
    line = line.replace("ใส่สถานะ Curse ", "ใส่สถานะคำสาป ")
    line = re.sub(r"(ต้านทาน|ภูมิคุ้มกัน|ลบล้าง|ใส่สถานะ|สร้างสถานะ|อัตราสำเร็จ)\s+([\u0e00-\u0e7f]+)", r"\1\2", line)
    line = re.sub(r"(เมื่อได้รับบัฟ\s+\{\{icon:[^}]+\}\})\s+by\s+", r"\1 ", line)
    # Ensure flat DoT / HP / star units inside triggered/inner effects
    line = re.sub(
        r"(ใส่สถานะ(?:เผาไหม้|คำสาป|พิษ)(?:\s+\{\{icon:[^}]+\}\})?\s+\d+(?:-\d+)?)(?!\d|-|\s*หน่วย|%)",
        r"\1 หน่วย",
        line,
    )
    line = re.sub(r"(ฟื้นฟู HP\s+\d{3,}(?:-\d{3,})?)(?!\d|-|\s*หน่วย|%)", r"\1 หน่วย", line)
    line = re.sub(r"(ได้รับดาวคริติคอลทุกเทิร์น\s+\d+(?:-\d+)?)(?!\d|-|\s*ดวง|%)", r"\1 ดวง", line)
    line = line.replace("}}<", "}} <")
    line = re.sub(r"\(x(\d+)\)", r"\1 ขั้น", line)
    line = _TH_MID_TARGET_RE.sub(r"\1 ของ\2", line)
    if '"' in line:
        line = _TH_QUOTED_INNER_RE.sub(
            lambda m: '"' + " & ".join(postprocess_th_effect(p) for p in m.group(1).split(" & ")) + '"',
            line,
        )
    # Countdown debuffs applied to enemies: inner self-references target that enemy
    if "เมื่อนับถอยหลังถึง 0 จะเปิดใช้งาน" in line and "ใส่ศัตรู" in line:
        line = _TH_QUOTED_INNER_RE.sub(
            lambda m: '"'
            + m.group(1)
            .replace("ทำให้ตายทันที ของตนเอง", "ทำให้ตายทันที ใส่ศัตรูตัวนั้น")
            .replace("ของตนเอง", "ของศัตรูตัวนั้น")
            + '"',
            line,
        )
    if "<เปลี่ยนประเภทการ์ดโฮกุเป็น [" in line:
        line = re.sub(
            r"<เปลี่ยนประเภทการ์ดโฮกุเป็น \[([^\]]+)\]",
            lambda m: f"<เปลี่ยนประเภทการ์ดโฮกุเป็น{_fmt_th_np_type(m.group(1))}",
            line,
        )
    if line.startswith("โจมตี") and "ใส่ศัตรู" in line:
        return f"{option_prefix}{line}"
    if "ยกเว้น [" not in line and "ลดความเสียหายจาก [" not in line:
        line = re.sub(r"(\[[^\]]+\]),\s+และ\s+(\[[^\]]+\])", r"\1 หรือ \2", line)
        line = re.sub(r"(\[[^\]]+\])\s+และ\s+(\[[^\]]+\])", r"\1 หรือ \2", line)
    # Two-clause drain patterns (NP drain, HP drain, Charge drain): keep each clause's own target
    m_np_drain = re.fullmatch(
        r"ลด NP (\d+(?:-\d+)?%) (?:ให้|ของ|ใส่)(.+?) และเพิ่ม NP (\d+(?:-\d+)?%) ตามจำนวนที่ลดลง (?:ให้|ของ)(.+)",
        line,
    )
    if m_np_drain:
        return f"{option_prefix}ลด NP ของ{m_np_drain.group(2)} {m_np_drain.group(1)} และเพิ่ม NP ของ{m_np_drain.group(4)} {m_np_drain.group(3)} ตามจำนวนที่ลดลง"
    m_hp_drain = re.fullmatch(
        r"ลด HP (\d+(?:-\d+)?)(?: หน่วย)? (?:ใส่|ของ)(.+?) และฟื้นฟู HP (\d+(?:-\d+)?)(?: หน่วย)? ตามจำนวนที่ลดลง (?:ให้|ของ)(.+)",
        line,
    )
    if m_hp_drain:
        return f"{option_prefix}ลด HP ของ{m_hp_drain.group(2)} {m_hp_drain.group(1)} หน่วย และฟื้นฟู HP ของ{m_hp_drain.group(4)} {m_hp_drain.group(3)} หน่วย ตามจำนวนที่ลดลง"
    m_chg_drain = re.fullmatch(
        r"ลดชาร์จ (?:ใส่|ของ)(.+?) และเพิ่ม NP (\d+(?:-\d+)?%) ตามจำนวนที่ลดลง (?:ให้|ของ)(.+)",
        line,
    )
    if m_chg_drain:
        return f"{option_prefix}ลดชาร์จ ของ{m_chg_drain.group(1)} และเพิ่ม NP ของ{m_chg_drain.group(3)} {m_chg_drain.group(2)} ตามจำนวนที่ลดลง"
    # "เพิ่ม NP X% ให้ตนเอง ตามจำนวน..." (gainNpIndividualSum)
    line = re.sub(
        r"^(เพิ่ม NP)\s+(\d+(?:-\d+)?%)\s+(?:ให้|ของ)(ตนเอง|พันธมิตร[^\s]+)\s+(ตามจำนวน.+)$",
        r"\1 ของ\3 \2 \4",
        line,
    )
    # "ขยายระยะเวลาของผลที่ลบล้างได้ [X] เพิ่มขึ้น 3 เทิร์น ให้..."
    m_ext = re.fullmatch(
        r"(ขยายระยะเวลาของ[^\[]+\[[^\]]+\])\s+เพิ่มขึ้น\s+(\d+(?:-\d+)?\s+เทิร์น)\s+(?:ให้|ของ)(.+)",
        line,
    )
    if m_ext:
        return f"{option_prefix}{m_ext.group(1)} ของ{m_ext.group(3)} {m_ext.group(2)}"
    # Standalone gauge/counter lines
    m_gauge = re.fullmatch(
        r"(เพิ่มเกจความอิ่ม|เพิ่มเกจความชอบมาสเตอร์)\s+(\d+(?:-\d+)?)\s*(<<[^>]+>>)?\s*(?:ให้|ของ)(.+?)(?:\s+(<<[^>]+>>))?$",
        line,
    )
    if m_gauge:
        oc = m_gauge.group(3) or m_gauge.group(5) or ""
        oc_part = f" {oc}" if oc else ""
        return f"{option_prefix}{m_gauge.group(1)} ของ{m_gauge.group(4)} {m_gauge.group(2)}{oc_part}"
    m = _TH_TARGET_RE.search(line)
    if not m:
        return f"{option_prefix}{line}"
    pre_note, target, suffix = m.group(1), m.group(2), m.group(3)
    suffix = f"{pre_note}{suffix}"
    head = line[: m.start()]
    head, had_demerit = _extract_top_level_demerit(head)
    if had_demerit and "[Demerit]" not in suffix:
        suffix = f"{suffix} [Demerit]"
    if " [Demerit]" in suffix and not suffix.endswith(" [Demerit]"):
        suffix = suffix.replace(" [Demerit]", "") + " [Demerit]"
    is_apply = "มอบสถานะ" in head or head.startswith("หลังผ่านไป")
    is_inflict = any(
        k in head for k in ("มอบสถานะ", "ใส่สถานะ", "สร้างสถานะ", "ทำให้ตายทันที", "ผนึกสกิล", "ผนึกโฮกุ", "หลังผ่านไป")
    )
    if not is_apply and target.startswith("ให้"):
        target = "ของ" + target[3:]
    elif not is_inflict and target.startswith("ใส่"):
        target = "ของ" + target[3:]
    # Apply/Inflict/Delayed state with quoted or <...> state description: place target right before outer (turns/times)
    has_state_angle = "<" in head and "<ผลเพิ่มขึ้น" not in head and "<เพิ่มขึ้น" not in head
    is_quoted_state = (
        is_apply or head.startswith("ใส่สถานะ") or head.startswith("สร้างสถานะ")
    ) and ('"' in head or has_state_angle)
    if is_quoted_state:
        tail_start = max(head.rfind('"'), head.rfind(">")) + 1
        dm = _TH_DUR_RE.search(head, tail_start)
        if dm:
            res = f"{head[:dm.start()]} {target}{head[dm.start():]}{suffix}"
        else:
            res = f"{head} {target}{suffix}"
        return f"{option_prefix}{res}"
    if "ลดคูลดาวน์ของสกิลที่ใช้ลง" in head:
        dm = _TH_DUR_RE.search(head)
        if dm:
            return f"{option_prefix}{head[:dm.start()]} {target}{head[dm.start():]}{suffix}"
        return f"{option_prefix}{head} {target}{suffix}"
    search_start = 0
    cm = _TH_COND_PREFIX_RE.match(head)
    if cm:
        search_start = cm.end()
    splice_pos = _find_splice_pos(head, search_start)
    if splice_pos is not None:
        res = f"{head[:splice_pos]} {target}{head[splice_pos:]}{suffix}"
    else:
        res = f"{head} {target}{suffix}"
    res = res.replace("ลด HP ลง ของ", "ลด HP ของ")
    res = re.sub(r"(ของตนเอง|ให้ตนเอง)\s+\1", r"\1", res)
    res = re.sub(r"ลดคูลดาวน์สกิล( \d+)?\s*ลง (ของ[^\s(]+) ", r"ลดคูลดาวน์สกิล\1 \2 ลง ", res)
    res = re.sub(
        r"ใช้ดาวคริติคอลสูงสุด (ของ[^\s(]+) (\d+(?:-\d+)? ดวง) เพื่อเพิ่ม NP ",
        r"ใช้ดาวคริติคอลสูงสุด \2 เพื่อเพิ่ม NP \1 ",
        res,
    )
    res = re.sub(
        r"เปลี่ยนคอมมานด์การ์ดทั้งหมดเป็นการ์ด (Buster|Arts|Quick) (\{\{icon:[^}]+\}\}) (ของ[^\s(]+)",
        r"เปลี่ยนคอมมานด์การ์ดทั้งหมด \2 \3 เป็นการ์ด \1",
        res,
    )
    res = re.sub(
        r"เปลี่ยนประเภทการ์ดโฮกุเป็น \[([^\]]+)\] (\{\{icon:[^}]+\}\}) (ของ[^\s(]+)",
        lambda m: f"เปลี่ยนประเภทการ์ดโฮกุ {m.group(2)} {m.group(3)} เป็น{_fmt_th_np_type(m.group(1))}",
        res,
    )
    res = re.sub(
        r"เปลี่ยนประเภทการ์ดโฮกุเป็น \[([^\]]+)\]",
        lambda m: f"เปลี่ยนประเภทการ์ดโฮกุเป็น{_fmt_th_np_type(m.group(1))}",
        res,
    )
    res = re.sub(r"(ของ(?:ตนเอง|พันธมิตร[^\s(]*|ศัตรู[^\s(]*))(ลง |เป็น)", r"\1 \2", res)
    return f"{option_prefix}{res}"


def _postprocess_th_effect_list(items: Any) -> None:
    if isinstance(items, list):
        for i, item in enumerate(items):
            if isinstance(item, str):
                items[i] = postprocess_th_effect(item)


def postprocess_th_payload(payload: dict) -> dict:
    """Post-process converter-generated Thai payload for slot titles and effect sentence order."""
    formatted = payload.get("formatted")
    if isinstance(formatted, dict):
        for slot in formatted.get("slots") or []:
            skey = slot.get("slotKey")
            for variant in (slot.get("variantsByTier") or {}).values():
                if skey == "passive_1" and variant.get("cleanTitle") == "Passives":
                    variant["cleanTitle"] = "สกิลประจำคลาส"
                    variant["rawTitle"] = "สกิลประจำคลาส"
                elif skey == "append_1" and variant.get("cleanTitle") == "Append Skills":
                    variant["cleanTitle"] = "แอพเพนด์สกิล"
                    variant["rawTitle"] = "แอพเพนด์สกิล"
                _postprocess_th_effect_list(variant.get("effects"))
                for form in variant.get("forms") or []:
                    _postprocess_th_effect_list(form.get("effects"))
                    for opt in form.get("options") or []:
                        _postprocess_th_effect_list(opt.get("effects"))
    for ce in payload.get("bondCEs") or []:
        _postprocess_th_effect_list(ce.get("effects"))
    return payload
