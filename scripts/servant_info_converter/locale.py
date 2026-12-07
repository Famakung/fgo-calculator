"""Locale loader and dynamic Mapping proxies for the Servant Info converter."""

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
                base.update(overlay)
            self._sections[name] = base
        return self._sections[name]

    def phrase(self, key: str, **kwargs) -> str:
        phrases = self.section("phrases")
        tmpl = phrases.get(key, key)
        return tmpl.format(**kwargs) if kwargs else tmpl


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
