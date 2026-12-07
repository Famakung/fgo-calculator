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


_TH_CHANCE_RE = re.compile(r"(\d+(?:-\d+)?)% Chance to ")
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
    r"Consume up to (\d+) Critical Stars to Increase NP Gauge by (\d+(?:-\d+)?%) per Critical Star consumed"
)
_TH_QUOTED_INNER_RE = re.compile(r'"([^"]+)"')
_TH_MID_TARGET_RE = re.compile(r"(เพิ่ม NP|ฟื้นฟู HP|ลดคูลดาวน์สกิล(?:\s+สกิล\s+\d+)?)\s+ให้(ตนเอง|พันธมิตร)")
_TH_TARGET_RE = re.compile(
    r"((?:\s+<<[^>]+>>)*)\s+((?:ให้|ของ)(?:ตนเอง|พันธมิตร[^\s<(]*(?:\s+\[[^\]]+\][^\s<(]*|\s+\([^)]+\)[^\s<(]*)*)|ใส่ศัตรู[^\s<(]*)"
    r"((?:\s+<<[^>]+>>|\s+\[Demerit\]|\s+ระหว่างที่ตนเองอยู่ในสนาม)*)$"
)
_TH_VAL_OR_DUR_RE = re.compile(r"\s+(?=\d+(?:\.\d+)?(?:-\d+(?:\.\d+)?)?(?:%|\s*หน่วย|\s*ดวง|\s*เทิร์น|\s*ครั้ง)|\()")
_TH_DUR_RE = re.compile(r"\s+(?=\([^)]*(?:เทิร์น|ครั้ง)[^)]*\))")


def postprocess_th_effect(line: str) -> str:
    """Apply Thai target-before-value order and Apply=ให้ / Inflict=ใส่ / Other=ของ rules."""
    if not isinstance(line, str) or not line:
        return line
    line = _TH_CHANCE_RE.sub(r"โอกาส \1% ", line)
    line = line.replace(" to all enemies", " ใส่ศัตรูทั้งหมด").replace(" to a single enemy", " ใส่ศัตรูหนึ่งตัว")
    line = _TH_EN_TIMES_RE.sub(r"\1 ครั้ง", line)
    line = _TH_EN_TURNS_RE.sub(r"\1 เทิร์น", line)
    line = _TH_CARD_PREFIX_RE.sub(r"\2 \1", line)
    line = _TH_WHEN_CARD_RE.sub(r"เมื่อโจมตีด้วยการ์ด \1", line)
    line = line.replace("when เมื่อ", "เมื่อ")
    line = _TH_TIMING_ORDER_RE.sub(r"\2 \1", line)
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
    line = line.replace("ลบล้างBuffs", "ลบล้างบัฟ").replace("ลบล้างATK Buffs", "ลบล้างบัฟ ATK")
    line = _TH_MID_TARGET_RE.sub(r"\1 ของ\2", line)
    if '"' in line:
        line = _TH_QUOTED_INNER_RE.sub(lambda m: f'"{postprocess_th_effect(m.group(1))}"', line)
    if line.startswith("โจมตี") and "ใส่ศัตรู" in line:
        return line
    m = _TH_TARGET_RE.search(line)
    if not m:
        return line
    pre_note, target, suffix = m.group(1), m.group(2), m.group(3)
    suffix = f"{pre_note}{suffix}"
    head = line[: m.start()]
    is_apply = "มอบสถานะ" in head
    if not is_apply and target.startswith("ให้"):
        target = "ของ" + target[3:]
    # Apply-a-state with quoted or <...> description: place target right before outer (turns/times)
    if is_apply and ('"' in head or "<" in head):
        tail_start = max(head.rfind('"'), head.rfind(">")) + 1
        dm = _TH_DUR_RE.search(head, tail_start)
        if dm:
            return f"{head[:dm.start()]} {target}{head[dm.start():]}{suffix}"
        return f"{head} {target}{suffix}"
    if "ลดคูลดาวน์ของสกิลที่ใช้ลง" in head:
        dm = _TH_DUR_RE.search(head)
        if dm:
            return f"{head[:dm.start()]} {target}{head[dm.start():]}{suffix}"
        return f"{head} {target}{suffix}"
    vm = _TH_VAL_OR_DUR_RE.search(head)
    if vm:
        res = f"{head[:vm.start()]} {target}{head[vm.start():]}{suffix}"
    else:
        res = f"{head} {target}{suffix}"
    res = res.replace("ลด HP ลง ของ", "ลด HP ของ")
    return re.sub(
        r"เปลี่ยนคอมมานด์การ์ดทั้งหมดเป็นการ์ด (Buster|Arts|Quick) (\{\{icon:[^}]+\}\}) (ของ[^\s(]+)",
        r"เปลี่ยนคอมมานด์การ์ดทั้งหมด \2 \3เป็นการ์ด \1",
        res,
    )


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
