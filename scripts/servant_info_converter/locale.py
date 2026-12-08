"""Locale loader, dynamic Mapping proxies, and grammar-native effect assembly for Servant Info."""

from collections.abc import Mapping
from contextlib import contextmanager
from contextvars import ContextVar
import json
from pathlib import Path
from typing import Any, Dict, Optional

_LOCALES_DIR = Path(__file__).resolve().parent / "locales"
_LOCALE_CACHE: Dict[str, "ConverterLocale"] = {}
_REGISTERED_DATA: Dict[str, Dict[str, Any]] = {}
_ACTIVE_LOCALE: ContextVar[Optional["ConverterLocale"]] = ContextVar("_active_locale", default=None)


def _collapse_spaces(text: str) -> str:
    while "  " in text:
        text = text.replace("  ", " ")
    return text.strip()


def _is_thai_char(ch: str) -> bool:
    return "\u0E00" <= ch <= "\u0E7F"


def _protected_token_end(text: str, start: int) -> int:
    """Return the index just past a {{icon:...}} or {placeholder} token at start, else -1."""
    if text.startswith("{{", start):
        end = text.find("}}", start + 2)
        return end + 2 if end != -1 and end > start + 2 else -1
    if text[start] == "{":
        j = start + 1
        if j < len(text) and text[j].isascii() and (text[j].isalpha() or text[j] == "_"):
            k = j + 1
            while k < len(text) and text[k].isascii() and (text[k].isalnum() or text[k] == "_"):
                k += 1
            if k < len(text) and text[k] == "}":
                return k + 1
    return -1


def normalize_thai_latin_spacing(text: str) -> str:
    """Insert one space at Thai<->ASCII-letter boundaries, leaving {{icon:...}} and {placeholders} intact."""
    if not text:
        return text
    out = []
    i = 0
    n = len(text)
    while i < n:
        end = _protected_token_end(text, i)
        if end != -1:
            out.append(text[i:end])
            i = end
            continue
        ch = text[i]
        prev = out[-1][-1] if out else ""
        if (_is_thai_char(prev) and ch.isascii() and ch.isalpha()) or (
            prev.isascii() and prev.isalpha() and _is_thai_char(ch)
        ):
            out.append(" ")
        out.append(ch)
        i += 1
    return "".join(out)


def insert_icon_in_template(template: str, icon: str) -> str:
    """Insert an icon token into a template at {icon}, before {target}/{val}/<explain>, without regex."""
    if not icon:
        if "{icon}" in template:
            return _collapse_spaces(template.replace("{icon}", ""))
        return template
    if icon in template:
        if "{icon}" in template:
            return _collapse_spaces(template.replace("{icon}", ""))
        return template
    if "{icon}" in template:
        return template.replace("{icon}", icon, 1)
    if not template:
        return icon

    explain_idx = template.find(" <")
    head, tail = (
        (template[:explain_idx], template[explain_idx:])
        if explain_idx > 0
        else (template, "")
    )
    for sep in (" {target}", " by {val}", " with {val}", " of {val}", " {val}"):
        if sep in head:
            return f"{head.replace(sep, f' {icon}{sep}', 1)}{tail}"
    val_idx = head.find("{val}")
    if val_idx > 0:
        paren_idx = head.rfind("(", 0, val_idx)
        close_idx = head.rfind(")", 0, val_idx)
        if paren_idx != -1 and paren_idx > close_idx:
            before = head[:paren_idx].rstrip()
            after = head[paren_idx:]
            return f"{before} {icon} {after}{tail}" if before else f"{icon} {after}{tail}"
    return f"{head} {icon}{tail}"


class ConverterLocale:
    """Holds one locale's string tables and grammar rules with automatic EN fallback."""

    def __init__(self, lang: str, data: Dict[str, Any], fallback: Optional["ConverterLocale"] = None):
        self.lang = lang
        self.data = data or {}
        self.fallback = fallback
        self._sections: Dict[str, Dict[str, Any]] = {}

    @property
    def target_order(self) -> str:
        val = self.data.get("target_order")
        if val:
            return str(val)
        return self.fallback.target_order if self.fallback else "after_cond"

    @property
    def oxford_comma(self) -> bool:
        val = self.data.get("oxford_comma")
        if isinstance(val, bool):
            return val
        return self.fallback.oxford_comma if self.fallback else True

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
        if not kwargs:
            return tmpl
        # Preserve unprovided template slots like {val}/{target}/{icon} for assemble_effect().
        for k, v in kwargs.items():
            tmpl = tmpl.replace(f"{{{k}}}", str(v))
        if self.target_order == "before_val":
            return normalize_thai_latin_spacing(tmpl)
        return tmpl

    def join_inline_clauses(self, parts) -> str:
        items = [str(p) for p in (parts or []) if p]
        if not items:
            return ""
        if len(items) == 1:
            return items[0]
        sep = self.phrase("inline_clause_sep")
        if sep.endswith(" "):
            return sep.join(items)
        out = items[0]
        for item in items[1:]:
            first = item[0]
            if first in ("[", "(", '"') or (first.isascii() and first.isalnum()):
                out = f"{out}{sep} {item}"
            else:
                out = f"{out}{sep}{item}"
        return out

    def scaling_note(self, key: str, **kwargs) -> str:
        text = self.phrase(key, **kwargs)
        if self.has_override("phrases", key):
            open_delim = self.data.get("scaling_note_open", "<")
            close_delim = self.data.get("scaling_note_close", ">")
        else:
            open_delim, close_delim = "<", ">"
        return f"{open_delim}{text}{close_delim}"

    def target(self, key: str, role: str = "apply", *, invert: bool = False) -> str:
        """Resolve a localized target phrase for a semantic role ('apply', 'inflict', 'of')."""
        if invert:
            if role == "of":
                of_map = self.section("enemy_caster_targets_of")
                if key in of_map and of_map[key]:
                    return of_map[key]
            base_map = self.section("enemy_caster_targets")
            if key in base_map and base_map[key]:
                return base_map[key]
        if role == "of":
            of_map = self.section("targets_of")
            if key in of_map and of_map[key]:
                return of_map[key]
        elif role == "inflict_to":
            inf_to_map = self.section("targets_inflict_to")
            if key in inf_to_map and inf_to_map[key]:
                return inf_to_map[key]
            inf_map = self.section("targets_inflict")
            if key in inf_map and inf_map[key]:
                return inf_map[key]
        elif role == "inflict":
            inf_map = self.section("targets_inflict")
            if key in inf_map and inf_map[key]:
                return inf_map[key]
        base_map = self.section("targets")
        return base_map.get(key, key)

    def from_target(self, key: str) -> str:
        from_map = self.section("from_targets")
        if key in from_map and from_map[key]:
            return from_map[key]
        return self.phrase("from_target_fallback", target=self.target(key, role="of"))

    def buff_special_case(self, buff_type: str, trait_id: int) -> Optional[str]:
        cases = self.section("buff_special_cases")
        return cases.get(f"{buff_type}:{trait_id}")

    def assemble_effect(
        self,
        template: str,
        *,
        icon: str = "",
        target: str = "",
        val: Optional[str] = None,
        cond: str = "",
        extra_after_val: str = "",
        extra_after_cond: str = "",
        on_field: str = "",
        demerit: str = "",
        rate_prefix: str = "",
        hide_zero_val: bool = False,
    ) -> str:
        """Assemble an effect clause natively in the active locale's grammar order (zero regex)."""
        tmpl = template or ""
        if hide_zero_val:
            for marker in (" by {val}", " {val} หน่วย", " {val} ดวง", " {val}"):
                if marker in tmpl:
                    tmpl = tmpl.replace(marker, "", 1)
                    break
            val = None

        tmpl = insert_icon_in_template(tmpl, icon)
        val_str = "" if val is None else str(val)

        if "{target}" in tmpl:
            rendered = tmpl.replace("{target}", target)
            if val is not None:
                rendered = rendered.replace("{val}", val_str)
            res = f"{rate_prefix}{rendered}{extra_after_val}{cond}{extra_after_cond}{on_field}{demerit}"
            if self.target_order == "before_val":
                res = normalize_thai_latin_spacing(res)
            return _collapse_spaces(res)

        if self.target_order == "before_val":
            if " <" in tmpl:
                rendered = tmpl.replace("{val}", val_str) if val is not None else tmpl
                body = f"{rendered} {target}" if target else rendered
            elif "{val}" in tmpl:
                if " {val}" in tmpl:
                    head, tail = tmpl.split(" {val}", 1)
                    val_part = f"{val_str}{tail}"
                else:
                    head, tail = tmpl.split("{val}", 1)
                    val_part = f"{val_str}{tail}"
                body = f"{head} {target} {val_part}" if target else f"{head} {val_part}"
            else:
                body = f"{tmpl} {target}" if target else tmpl
            res = f"{rate_prefix}{body}{extra_after_val}{cond}{extra_after_cond}{on_field}{demerit}"
            if self.target_order == "before_val":
                res = normalize_thai_latin_spacing(res)
            return _collapse_spaces(res)

        rendered = tmpl.replace("{val}", val_str) if val is not None else tmpl
        target_part = f" {target}" if target else ""
        res = f"{rate_prefix}{rendered}{extra_after_val}{cond}{extra_after_cond}{target_part}{on_field}{demerit}"
        if self.target_order == "before_val":
            res = normalize_thai_latin_spacing(res)
        return _collapse_spaces(res)


def register_locale_data(lang: str, data: Dict[str, Any]) -> ConverterLocale:
    """Register an in-memory locale overlay (primarily for tests)."""
    en = load_locale("en") if lang != "en" else None
    loc = ConverterLocale(lang, data, fallback=en)
    _REGISTERED_DATA[lang] = data
    _LOCALE_CACHE[lang] = loc
    return loc


def load_locale_data(lang: str = "en", locales_dir: Optional[Path] = None) -> Dict[str, Any]:
    """Load raw locale dict from locales/<lang>/*.json (or single-file locales/<lang>.json)."""
    key = (lang or "en").strip() or "en"
    base_dir = Path(locales_dir) if locales_dir is not None else _LOCALES_DIR
    dir_path = base_dir / key
    part_files = sorted(dir_path.glob("*.json")) if dir_path.is_dir() else []

    if part_files:
        merged: Dict[str, Any] = {}
        seen_in: Dict[str, str] = {}
        for part_path in part_files:
            with open(part_path, "r", encoding="utf-8") as f:
                part = json.load(f)
            if not isinstance(part, dict):
                raise ValueError(f"Converter locale file must be a JSON object: {part_path}")
            for sec_key, sec_val in part.items():
                if sec_key in merged:
                    raise ValueError(
                        f"Duplicate locale section '{sec_key}' in {part_path.name} "
                        f"(already defined in {seen_in[sec_key]})"
                    )
                merged[sec_key] = sec_val
                seen_in[sec_key] = part_path.name
        return merged

    file_path = base_dir / f"{key}.json"
    if not file_path.exists():
        raise FileNotFoundError(
            f"Converter locale not found: {dir_path}/*.json or {file_path}"
        )

    with open(file_path, "r", encoding="utf-8") as f:
        data = json.load(f)
    if not isinstance(data, dict):
        raise ValueError(f"Converter locale file must be a JSON object: {file_path}")
    return data


def load_locale(lang: str = "en", locales_dir: Optional[Path] = None) -> ConverterLocale:
    """Load and cache a converter locale, overlaying onto EN when lang != 'en'."""
    key = (lang or "en").strip() or "en"
    if locales_dir is None and key in _LOCALE_CACHE:
        return _LOCALE_CACHE[key]

    base_dir = Path(locales_dir) if locales_dir is not None else _LOCALES_DIR
    if key in _REGISTERED_DATA and locales_dir is None:
        return register_locale_data(key, _REGISTERED_DATA[key])

    data = load_locale_data(key, locales_dir=base_dir)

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
