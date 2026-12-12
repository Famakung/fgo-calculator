import { EN_FORM_OVERRIDES, EN_MESSAGES, EN_OPTION_LABELS } from "./i18n/en.js";
import {
  EN_ASCENSION_NAMES,
  EN_CE_NAMES,
  EN_COSTUME_LABELS,
  EN_SERIES_NAMES,
  EN_SERVANT_NAMES,
} from "./i18n/en-overrides.js";

const _locales = {
  en: {
    messages: EN_MESSAGES,
    options: EN_OPTION_LABELS,
    overrides: {
      servants: EN_SERVANT_NAMES,
      ascensions: EN_ASCENSION_NAMES,
      costumes: EN_COSTUME_LABELS,
      ces: EN_CE_NAMES,
      series: EN_SERIES_NAMES,
      forms: EN_FORM_OVERRIDES,
    },
  },
};

const LANG_STORAGE_KEY = "fgo_lang";
let _lang = "en";
const _localeLoaders = {
  th: () => import("./i18n/th.js").then((m) => m.TH_LOCALE),
};
const _langListeners = new Set();

export function getLanguage() {
  return _lang;
}

export function readSavedLanguage() {
  try {
    return localStorage.getItem(LANG_STORAGE_KEY) === "th" ? "th" : "en";
  } catch (_e) {
    return "en";
  }
}

export function setLanguage(lang) {
  _lang = lang && _locales[lang] ? lang : "en";
  return _lang;
}

export async function loadLocale(lang) {
  if (!lang || lang === "en" || _locales[lang]) return _locales[lang || "en"];
  const loader = _localeLoaders[lang];
  if (!loader) return null;
  const bundle = await loader();
  registerLocale(lang, bundle);
  return _locales[lang];
}

export function onLanguageChange(fn) {
  if (typeof fn !== "function") return () => {};
  _langListeners.add(fn);
  return () => _langListeners.delete(fn);
}

// Reveal the <head> bootstrap's zero-flash cloak. The hook owns the fail-safe timer,
// so the head script stays the single place that can hide the page.
function _clearI18nPending() {
  if (typeof window !== "undefined" && typeof window.__fgoClearI18nPending === "function") {
    window.__fgoClearI18nPending();
  }
}

export async function switchLanguage(lang) {
  const next = lang === "th" ? "th" : "en";
  try {
    await loadLocale(next);
    setLanguage(next);
    try {
      localStorage.setItem(LANG_STORAGE_KEY, next);
    } catch (_e) {
      /* ignore */
    }
    if (typeof document !== "undefined" && document.documentElement) {
      document.documentElement.lang = next;
      if (document.documentElement.dataset) {
        document.documentElement.dataset.lang = next;
      }
    }
    applyI18n();
    for (const fn of _langListeners) {
      try {
        fn(next);
      } catch (e) {
        console.warn("Language change listener failed:", e);
      }
    }
    return next;
  } finally {
    // Always reveal, and never let the bootstrap's lang outlive a locale that failed to load.
    if (typeof document !== "undefined" && document.documentElement && getLanguage() !== next) {
      document.documentElement.lang = getLanguage();
    }
    _clearI18nPending();
  }
}

export function registerLocale(lang, bundle) {
  if (!lang || !bundle || typeof bundle !== "object") return;
  const base = _locales.en;
  _locales[lang] = {
    messages: bundle.messages || {},
    options: bundle.options || {},
    overrides: {
      servants: bundle.overrides?.servants || {},
      servantsByJp: bundle.overrides?.servantsByJp || {},
      servantJpSuffixes: bundle.overrides?.servantJpSuffixes || {},
      ascensions: bundle.overrides?.ascensions || {},
      costumes: bundle.overrides?.costumes || {},
      ces: bundle.overrides?.ces || {},
      series: bundle.overrides?.series || {},
      forms: bundle.overrides?.forms || {},
    },
    diffPatterns: bundle.diffPatterns || null,
    fallback: base,
  };
}

export function getServantInfoUrl(svtId) {
  const id = encodeURIComponent(String(svtId));
  return _lang === "en" ? `servant_info/${id}.json` : `servant_info_${_lang}/${id}.json`;
}

export function getEffectDiffPatterns() {
  return _locales[_lang]?.diffPatterns || null;
}

export function t(key, vars) {
  const active = _locales[_lang]?.messages;
  const hasActive =
    active &&
    Object.prototype.hasOwnProperty.call(active, key) &&
    active[key] !== "" &&
    active[key] !== undefined &&
    active[key] !== null;
  const raw = hasActive ? active[key] : Object.prototype.hasOwnProperty.call(EN_MESSAGES, key) ? EN_MESSAGES[key] : key;
  if (!vars || typeof raw !== "string") return raw;
  return raw.replace(/\{(\w+)\}/g, (match, name) =>
    Object.prototype.hasOwnProperty.call(vars, name) && vars[name] !== undefined && vars[name] !== null
      ? String(vars[name])
      : match,
  );
}

export function applyI18n(root = typeof document !== "undefined" ? document : null) {
  if (!root || typeof root.querySelectorAll !== "function") return;
  root.querySelectorAll("[data-i18n]").forEach((el) => {
    const key = el.getAttribute("data-i18n");
    if (key) el.textContent = t(key);
  });
  root.querySelectorAll("[data-i18n-aria-label]").forEach((el) => {
    const key = el.getAttribute("data-i18n-aria-label");
    if (key) el.setAttribute("aria-label", t(key));
  });
  root.querySelectorAll("[data-i18n-placeholder]").forEach((el) => {
    const key = el.getAttribute("data-i18n-placeholder");
    if (key) el.setAttribute("placeholder", t(key));
  });
  root.querySelectorAll("[data-i18n-title]").forEach((el) => {
    const key = el.getAttribute("data-i18n-title");
    if (key) el.setAttribute("title", t(key));
  });
}

function _lookupOverride(section, key) {
  if (key === undefined || key === null || key === "") return undefined;
  const k = String(key);
  const activeMap = _locales[_lang]?.overrides?.[section];
  if (activeMap && Object.prototype.hasOwnProperty.call(activeMap, k) && activeMap[k]) {
    return activeMap[k];
  }
  const enMap = _locales.en.overrides[section];
  if (enMap && Object.prototype.hasOwnProperty.call(enMap, k) && enMap[k]) {
    return enMap[k];
  }
  return undefined;
}

// Per-servant form label override: overrides.forms[svtId][canonicalWireLabel]. "Form 1"/"Form 2".
export function tFormOverride(svtId, rawLabel) {
  if (svtId === undefined || svtId === null || svtId === "" || !rawLabel) return undefined;
  const id = String(svtId);
  const label = String(rawLabel);
  const activeMap = _locales[_lang]?.overrides?.forms;
  if (activeMap && activeMap[id] && Object.prototype.hasOwnProperty.call(activeMap[id], label)) {
    return activeMap[id][label];
  }
  const enMap = _locales.en.overrides.forms;
  if (enMap && enMap[id] && Object.prototype.hasOwnProperty.call(enMap[id], label)) {
    return enMap[id][label];
  }
  return undefined;
}

function _ownValue(map, key) {
  if (!map || key === undefined || key === null || key === "") return undefined;
  const k = String(key);
  return Object.prototype.hasOwnProperty.call(map, k) && map[k] ? map[k] : undefined;
}

/* Compose "<base TH name> (<suffix TH>)" for a JP name ending in a standard 〔...〕 suffix,
   e.g. `エミヤ〔オルタ〕` -> `เอมิยะ (อัลเตอร์)`. */
function _composeJpSuffixName(jpKey, overrides) {
  if (typeof jpKey !== "string") return undefined;
  const match = jpKey.match(/^(.+)〔([^〕]+)〕$/);
  if (!match) return undefined;
  const base = _ownValue(overrides.servantsByJp, match[1]);
  const suffix = _ownValue(overrides.servantJpSuffixes, match[2]);
  return base && suffix ? `${base} (${suffix})` : undefined;
}

/* EN: ID-keyed override, then the raw (EN) name. Non-EN: ID override, then the exact JP
   originalName, then a composed standard 〔suffix〕, then the EN fallback. `jpName` is the
   servant's Atlas originalName; a caller that omits it degrades to the raw-name lookup. */
export function resolveServantName(id, rawName, jpName) {
  if (_lang !== "en") {
    const overrides = _locales[_lang]?.overrides;
    if (overrides) {
      const byId = _ownValue(overrides.servants, id);
      if (byId) return byId;
      const byJp = _ownValue(overrides.servantsByJp, jpName || rawName);
      if (byJp) return byJp;
      const composed = _composeJpSuffixName(jpName || rawName, overrides);
      if (composed) return composed;
    }
  }
  return _lookupOverride("servants", id) || rawName || "";
}

export function getEnglishServantName(id) {
  if (id === undefined || id === null || id === "") return "";
  return _locales.en.overrides.servants[String(id)] || "";
}

/* Ascension/form display name. `jpName` is the Atlas JP original for the same slot (from
   originalOptionNames or saintGraphs[].originalName); when given, the JP-keyed servant table
   resolves it, so a name that later debuts as a standalone servant translates automatically.
   EN mode is unchanged (ascensions map + raw name). */
export function resolveAscensionName(rawName, jpName) {
  if (_lang !== "en") {
    const overrides = _locales[_lang]?.overrides;
    if (overrides) {
      const jpKey = jpName || rawName;
      const byJp = _ownValue(overrides.servantsByJp, jpKey);
      if (byJp) return byJp;
      const composed = _composeJpSuffixName(jpKey, overrides);
      if (composed) return composed;
    }
    const activeOpts = _locales[_lang]?.options;
    const opt = _ownValue(activeOpts, rawName) || _lookupNormalizedOption(rawName);
    if (opt) return opt;
  }
  return _lookupOverride("ascensions", rawName) || rawName || "";
}

export function getEnglishAscensionName(rawName) {
  if (!rawName) return "";
  return _locales.en.overrides.ascensions[String(rawName)] || "";
}

export function resolveCostumeLabel(costumeId, rawLabel) {
  return _lookupOverride("costumes", costumeId) || _lookupOverride("costumes", rawLabel) || rawLabel || "";
}

export function resolveCeName(id, rawName) {
  return _lookupOverride("ces", id) || rawName || "";
}

export function resolveSeriesName(rawSeries) {
  return _lookupOverride("series", rawSeries) || rawSeries || "";
}

const _normIndexCache = new WeakMap();

function _normalizeLabelKey(value) {
  return String(value)
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .trim();
}

function _normalizedIndex(map) {
  let index = _normIndexCache.get(map);
  if (!index) {
    index = new Map();
    for (const raw of Object.keys(map)) {
      const normalized = _normalizeLabelKey(raw);
      if (!index.has(normalized)) index.set(normalized, map[raw]);
    }
    _normIndexCache.set(map, index);
  }
  return index;
}

// Diacritic-insensitive fallback for the name-keyed override maps (ascensions/costumes). EN keeps
// exact matching so the English UX stays byte-identical; only the active non-EN locale gets fuzzy hits.
function _lookupNormalizedOverride(section, key) {
  if (!key) return undefined;
  if (_lang === "en") return undefined;
  const map = _locales[_lang]?.overrides?.[section];
  if (!map) return undefined;
  return _normalizedIndex(map).get(_normalizeLabelKey(key));
}

// Diacritic-insensitive fallback over the active locale's option labels, so an EN label that
// differs only by accents (e.g. "Francesca Prelati" vs "Francesca Prélati") still resolves.
function _lookupNormalizedOption(key) {
  if (!key) return undefined;
  if (_lang === "en") return undefined;
  const map = _locales[_lang]?.options;
  if (!map) return undefined;
  return _normalizedIndex(map).get(_normalizeLabelKey(key));
}

function _lookupOption(key) {
  if (!key) return undefined;
  const activeOpts = _locales[_lang]?.options;
  if (activeOpts && Object.prototype.hasOwnProperty.call(activeOpts, key) && activeOpts[key]) {
    return activeOpts[key];
  }
  if (Object.prototype.hasOwnProperty.call(EN_OPTION_LABELS, key) && EN_OPTION_LABELS[key]) {
    return EN_OPTION_LABELS[key];
  }
  return (
    _lookupOverride("costumes", key) ||
    _lookupOverride("ascensions", key) ||
    _lookupNormalizedOverride("costumes", key) ||
    _lookupNormalizedOverride("ascensions", key) ||
    _lookupNormalizedOption(key)
  );
}

export function hasOptionLabel(rawLabel) {
  if (!rawLabel) return false;
  return _lookupOption(String(rawLabel).trim()) !== undefined;
}

const ASCENSION_STAGE_KEYS = {
  "1st Ascension": "servantInfo.modal.ascension1",
  "2nd Ascension": "servantInfo.modal.ascension2",
  "3rd Ascension": "servantInfo.modal.ascension3",
  "Final Ascension": "servantInfo.modal.ascensionFinal",
  "1st&2nd Ascension": "servantInfo.modal.ascension12",
  "1st&3rd Ascension": "servantInfo.modal.ascension13",
  "2nd&3rd Ascension": "servantInfo.modal.ascension23",
};

export function translateAscensionStageLabel(label) {
  if (!label) return label;
  const clean = String(label).trim();
  if (Object.prototype.hasOwnProperty.call(ASCENSION_STAGE_KEYS, clean)) {
    return t(ASCENSION_STAGE_KEYS[clean]);
  }
  const stageMatch = clean.match(/^Stage\s+(\d+)$/i);
  if (stageMatch) return t("servantInfo.modal.stageN", { n: stageMatch[1] });
  return label;
}

export function resolveOptionLabel(rawLabel) {
  if (!rawLabel) return rawLabel;
  const clean = String(rawLabel).trim();
  const stripped = clean.replace(/^\[+|\]+$/g, "").trim();
  const direct = _lookupOption(clean) || _lookupOption(stripped);
  if (direct) return direct;
  const starMatch = clean.match(/^(\d+)個消費する$/) || stripped.match(/^(\d+)個消費する$/);
  if (starMatch) return t("servantInfo.modal.expendStars", { n: starMatch[1] });
  const asc = translateAscensionStageLabel(clean);
  if (asc !== clean) return asc;
  return clean;
}
