/**
 * Pure i18n lookup engine (zero DOM, zero Svelte).
 *
 * Phase 0 scope: the synchronous name/label/message resolution that the pure core
 * (constants, formatters, effect-diff, markdown-export) needs. The DOM-facing bits
 * (localStorage persistence, `<html lang>` switching, `[data-i18n]` application) and
 * the reactive language store arrive in Phase 1.
 */
import { EN_FORM_OVERRIDES, EN_MESSAGES, EN_OPTION_LABELS } from "./i18n/en.js";
import {
  EN_ASCENSION_NAMES,
  EN_CE_NAMES,
  EN_COSTUME_LABELS,
  EN_SERIES_NAMES,
  EN_SERVANT_NAMES,
} from "./i18n/en-overrides.js";

export interface LocaleOverrides {
  servants: Record<string, string>;
  servantsByJp?: Record<string, string>;
  servantJpSuffixes?: Record<string, string>;
  ascensions: Record<string, string>;
  costumes: Record<string, string>;
  ces: Record<string, string>;
  series: Record<string, string>;
  forms: Record<string, Record<string, string>>;
}

export interface LocaleBundle {
  messages: Record<string, string>;
  options: Record<string, string>;
  overrides: LocaleOverrides;
  diffPatterns?: unknown;
}

interface LocaleEntry extends LocaleBundle {
  fallback?: LocaleEntry;
}

const _locales: Record<string, LocaleEntry> = {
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

let _lang = "en";
const _localeLoaders: Record<string, () => Promise<LocaleBundle>> = {
  th: () => import("./i18n/th.js").then((m) => m.TH_LOCALE as unknown as LocaleBundle),
};
const _langListeners = new Set<(lang: string) => void>();

export function getLanguage(): string {
  return _lang;
}

export function setLanguage(lang: string): string {
  _lang = lang && _locales[lang] ? lang : "en";
  return _lang;
}

export async function loadLocale(lang: string): Promise<LocaleEntry | undefined> {
  if (!lang || lang === "en" || _locales[lang]) return _locales[lang || "en"];
  const loader = _localeLoaders[lang];
  if (!loader) return undefined;
  const bundle = await loader();
  registerLocale(lang, bundle);
  return _locales[lang];
}

export function onLanguageChange(fn: (lang: string) => void): () => void {
  if (typeof fn !== "function") return () => {};
  _langListeners.add(fn);
  return () => _langListeners.delete(fn);
}

function notifyLanguageChange(lang: string): void {
  for (const fn of _langListeners) {
    try {
      fn(lang);
    } catch (e) {
      console.warn("Language change listener failed:", e);
    }
  }
}

export function setLanguageAndNotify(lang: string): string {
  const next = setLanguage(lang);
  notifyLanguageChange(next);
  return next;
}

export function registerLocale(lang: string, bundle: LocaleBundle): void {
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

export function getServantInfoUrl(svtId: string | number): string {
  const id = encodeURIComponent(String(svtId));
  return _lang === "en" ? `servant_info/${id}.json` : `servant_info_${_lang}/${id}.json`;
}

export function getEffectDiffPatterns(): any {
  return _locales[_lang]?.diffPatterns || null;
}

export function t(key: string, vars?: Record<string, unknown>): string {
  const active = _locales[_lang]?.messages;
  const hasActive =
    active && Object.prototype.hasOwnProperty.call(active, key) && active[key] !== "" && active[key] != null;
  const raw = hasActive ? active[key] : Object.prototype.hasOwnProperty.call(EN_MESSAGES, key) ? EN_MESSAGES[key] : key;
  if (!vars || typeof raw !== "string") return raw;
  return raw.replace(/\{(\w+)\}/g, (match, name) =>
    Object.prototype.hasOwnProperty.call(vars, name) && vars[name] !== undefined && vars[name] !== null
      ? String(vars[name])
      : match,
  );
}

function _lookupOverride(section: keyof LocaleOverrides, key: unknown): string | undefined {
  if (key === undefined || key === null || key === "") return undefined;
  const k = String(key);
  const activeMap = _locales[_lang]?.overrides?.[section] as Record<string, string> | undefined;
  if (activeMap && Object.prototype.hasOwnProperty.call(activeMap, k) && activeMap[k]) {
    return activeMap[k];
  }
  const enMap = _locales.en.overrides[section] as Record<string, string> | undefined;
  if (enMap && Object.prototype.hasOwnProperty.call(enMap, k) && enMap[k]) {
    return enMap[k];
  }
  return undefined;
}

// Per-servant form label override: overrides.forms[svtId][canonicalWireLabel]. "Form 1"/"Form 2".
export function tFormOverride(svtId: unknown, rawLabel: unknown): string | undefined {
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

function _ownValue(map: Record<string, string> | undefined, key: unknown): string | undefined {
  if (!map || key === undefined || key === null || key === "") return undefined;
  const k = String(key);
  return Object.prototype.hasOwnProperty.call(map, k) && map[k] ? map[k] : undefined;
}

/* Compose "<base TH name> (<suffix TH>)" for a JP name ending in a standard 〔...〕 suffix,
   e.g. `エミヤ〔オルタ〕` -> `เอมิยะ (อัลเตอร์)`, or space-separated suffixes joined by `・`,
   e.g. `ジャンヌ・ダルク・オルタ・サンタ` -> `ฌาน ดาร์ก อัลเตอร์ ซานต้า`. */
function _composeJpSuffixName(jpKey: unknown, overrides: LocaleOverrides): string | undefined {
  if (typeof jpKey !== "string") return undefined;
  const match = jpKey.match(/^(.+)〔([^〕]+)〕$/);
  if (match) {
    const suffix = _ownValue(overrides.servantJpSuffixes, match[2]);
    if (!suffix) return undefined;
    const base = _ownValue(overrides.servantsByJp, match[1]) || _composeJpSuffixName(match[1], overrides);
    return base ? `${base} (${suffix})` : undefined;
  }
  const parts = jpKey.split("・");
  if (parts.length < 2) return undefined;
  const suffixes: string[] = [];
  for (let i = parts.length - 1; i >= 1; i--) {
    const suffix = _ownValue(overrides.servantJpSuffixes, parts[i]);
    if (!suffix) break;
    suffixes.unshift(suffix);
    const base = _ownValue(overrides.servantsByJp, parts.slice(0, i).join("・"));
    if (base) return `${base} ${suffixes.join(" ")}`;
  }
  return undefined;
}

/* EN: ID-keyed override, then the raw (EN) name. Non-EN: ID override, then the exact JP
   originalName, then a composed standard 〔suffix〕, then the EN fallback. `jpName` is the
   servant's Atlas originalName; a caller that omits it degrades to the raw-name lookup. */
export function resolveServantName(id: unknown, rawName?: string, jpName?: string): string {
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

export function getEnglishServantName(id: unknown): string {
  if (id === undefined || id === null || id === "") return "";
  return _locales.en.overrides.servants[String(id)] || "";
}

/* Ascension/form display name. `jpName` is the Atlas JP original for the same slot (from
   originalOptionNames or saintGraphs[].originalName); when given, the JP-keyed servant table
   resolves it, so a name that later debuts as a standalone servant translates automatically.
   EN mode is unchanged (ascensions map + raw name). */
export function resolveAscensionName(rawName?: string, jpName?: string): string {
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

export function getEnglishAscensionName(rawName?: string): string {
  if (!rawName) return "";
  return _locales.en.overrides.ascensions[String(rawName)] || "";
}

export function resolveCostumeLabel(costumeId: unknown, rawLabel?: string): string {
  return _lookupOverride("costumes", costumeId) || _lookupOverride("costumes", rawLabel) || rawLabel || "";
}

export function resolveCeName(id: unknown, rawName?: string): string {
  return _lookupOverride("ces", id) || rawName || "";
}

export function resolveSeriesName(rawSeries?: string): string {
  return _lookupOverride("series", rawSeries) || rawSeries || "";
}

const _normIndexCache = new WeakMap<Record<string, string>, Map<string, string>>();

function _normalizeLabelKey(value: unknown): string {
  return String(value)
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .trim();
}

function _normalizedIndex(map: Record<string, string>): Map<string, string> {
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
function _lookupNormalizedOverride(section: keyof LocaleOverrides, key?: string): string | undefined {
  if (!key) return undefined;
  if (_lang === "en") return undefined;
  const map = _locales[_lang]?.overrides?.[section] as Record<string, string> | undefined;
  if (!map) return undefined;
  return _normalizedIndex(map).get(_normalizeLabelKey(key));
}

// Diacritic-insensitive fallback over the active locale's option labels, so an EN label that
// differs only by accents (e.g. "Francesca Prelati" vs "Francesca Prélati") still resolves.
function _lookupNormalizedOption(key?: string): string | undefined {
  if (!key) return undefined;
  if (_lang === "en") return undefined;
  const map = _locales[_lang]?.options;
  if (!map) return undefined;
  return _normalizedIndex(map).get(_normalizeLabelKey(key));
}

function _lookupOption(key?: string): string | undefined {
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

export function hasOptionLabel(rawLabel?: string): boolean {
  if (!rawLabel) return false;
  return _lookupOption(String(rawLabel).trim()) !== undefined;
}

const ASCENSION_STAGE_KEYS: Record<string, string> = {
  "1st Ascension": "servantInfo.modal.ascension1",
  "2nd Ascension": "servantInfo.modal.ascension2",
  "3rd Ascension": "servantInfo.modal.ascension3",
  "Final Ascension": "servantInfo.modal.ascensionFinal",
  "1st&2nd Ascension": "servantInfo.modal.ascension12",
  "1st&3rd Ascension": "servantInfo.modal.ascension13",
  "2nd&3rd Ascension": "servantInfo.modal.ascension23",
};

export function translateAscensionStageLabel(label?: string): string | undefined {
  if (!label) return label;
  const clean = String(label).trim();
  if (Object.prototype.hasOwnProperty.call(ASCENSION_STAGE_KEYS, clean)) {
    return t(ASCENSION_STAGE_KEYS[clean]);
  }
  const stageMatch = clean.match(/^Stage\s+(\d+)$/i);
  if (stageMatch) return t("servantInfo.modal.stageN", { n: stageMatch[1] });
  return label;
}

export function resolveOptionLabel(rawLabel?: string): string | undefined {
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

/* ============================================
   DOM-FACING LANGUAGE SWITCHING
   ============================================ */

/* Kept here rather than in constants.ts, which imports this module — a reverse import would be a cycle. */
const LANG_STORAGE_KEY = "fgo_lang";

export function readSavedLanguage(): "en" | "th" {
  try {
    return localStorage.getItem(LANG_STORAGE_KEY) === "th" ? "th" : "en";
  } catch (_e) {
    return "en";
  }
}

/* Reveal the <head> bootstrap's zero-flash cloak. The hook owns the fail-safe timer,
   so the head script stays the single place that can hide the page. */
export function clearI18nPending(): void {
  if (typeof window === "undefined") return;
  const w = window as unknown as { __fgoClearI18nPending?: () => void };
  if (typeof w.__fgoClearI18nPending === "function") w.__fgoClearI18nPending();
}

let _switchReqId = 0;

/* Commit a loaded locale to state, localStorage, `<html>`, and listeners synchronously. */
export function applyLanguage(lang: string, { clearPending = false }: { clearPending?: boolean } = {}): string {
  const next = lang === "th" ? "th" : "en";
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
  notifyLanguageChange(next);
  if (clearPending) clearI18nPending();
  return next;
}

/* Load the locale bundle, persist the choice, paint `<html lang>` / `data-lang`, and notify every
   listener (data stores, navbar, changelog). The `finally` reveals the cloak even when the bundle
   fails, so a missing locale can never leave the page hidden. A stale async switch is dropped. */
export async function switchLanguage(
  lang: string,
  { clearPending = true, shouldCommit }: { clearPending?: boolean; shouldCommit?: () => boolean } = {},
): Promise<string> {
  const next = lang === "th" ? "th" : "en";
  const reqId = ++_switchReqId;
  const isCurrent = () => reqId === _switchReqId && (!shouldCommit || shouldCommit());
  try {
    await loadLocale(next);
    if (!isCurrent()) return getLanguage();
    applyLanguage(next, { clearPending: false });
    return next;
  } finally {
    if (isCurrent()) {
      if (typeof document !== "undefined" && document.documentElement && getLanguage() !== next) {
        document.documentElement.lang = getLanguage();
      }
      if (clearPending) clearI18nPending();
    }
  }
}
