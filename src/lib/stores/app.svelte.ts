/**
 * Application shell store (Svelte 5 runes).
 *
 * Owns the values the navbar, the tab panels and the changelog jump share: the active tab, the
 * light/dark theme, the locale, and a one-shot "navigate to this servant / CE / event" request the
 * changelog rows raise. Persistence keys are the legacy ones from `#core/constants`, so a returning
 * player keeps their tab, theme and language.
 */
import { ACTIVE_TAB_KEY, THEME_STORAGE_KEY, VALID_TABS } from "#core/constants";
import {
  applyLanguage,
  clearI18nPending,
  getLanguage,
  loadLocale,
  readSavedLanguage,
  switchLanguage,
  t,
} from "#core/i18n";

export type TabId = "servantinfo" | "cefilter" | "bond" | "event";
export type Theme = "light" | "dark";
export type Lang = "en" | "th";

export type PendingNavigation =
  | { type: "servant"; svtId: string; costumeId?: string | null; openerEl?: HTMLElement | null }
  | { type: "ce"; ceId: string }
  | { type: "event"; server: string; eventId: number }
  | null;

/** The subset of a changelog entry the jump cares about; untyped on purpose, the JSON is untrusted. */
export interface ChangelogNavEntry {
  type?: unknown;
  svtId?: unknown;
  ceId?: unknown;
  server?: unknown;
  eventId?: unknown;
  costumeId?: unknown;
}

/** localStorage key for the newest changelog timestamp the player has already seen. */
export const CHANGELOG_SEEN_KEY = "fgo_changelog_seen";

function readSavedTab(): TabId {
  try {
    const saved = localStorage.getItem(ACTIVE_TAB_KEY);
    if (saved && (VALID_TABS as string[]).includes(saved)) return saved as TabId;
  } catch (_e) {
    /* ignore */
  }
  return "servantinfo";
}

function readSavedTheme(): Theme {
  if (typeof document !== "undefined" && document.documentElement.dataset.theme === "dark") return "dark";
  try {
    if (localStorage.getItem(THEME_STORAGE_KEY) === "dark") return "dark";
  } catch (_e) {
    /* ignore */
  }
  return "light";
}

/* Unread while the newest ts baked into <html data-changelog-ts> is newer than the last open. */
function readChangelogUnread(): boolean {
  if (typeof document === "undefined" || typeof localStorage === "undefined") return false;
  const latest = Number(document.documentElement.dataset.changelogTs || 0);
  let seen = 0;
  try {
    seen = Number(localStorage.getItem(CHANGELOG_SEEN_KEY) || 0);
  } catch (_e) {
    /* ignore */
  }
  return latest > seen;
}

/* `<html data-tab>` means "a non-default tab is showing"; the boot script in `app.html` and the
   `html[data-tab]` CSS rely on it being absent for `servantinfo`, so setting it there would hide
   the servant info panel. */
function applyTabAttribute(tab: TabId): void {
  if (tab === "servantinfo") document.documentElement.removeAttribute("data-tab");
  else document.documentElement.dataset.tab = tab;
}

/* One in-flight Thai bundle preload, shared by the eager client boot below and `initClient()`, so a
   TH refresh clears the `data-i18n-pending` cloak as early as possible without loading twice or
   mutating active language state before `initClient()` checks `_langReqId`. */
let _thLoad: Promise<unknown> | null = null;
function ensureThaiLoaded(): Promise<unknown> {
  if (!_thLoad) {
    _thLoad = loadLocale("th").catch((err) => {
      _thLoad = null;
      throw err;
    });
  }
  return _thLoad;
}

/* Reveal the cloak one frame after the localized first paint, so the Thai text is on screen before
   the bootstrap's fail-safe is disarmed. */
function clearI18nPendingAfterPaint(): void {
  if (typeof requestAnimationFrame === "function") requestAnimationFrame(() => clearI18nPending());
  else clearI18nPending();
}

class AppState {
  /* Static defaults on purpose: the server render and the client's hydration pass must agree, so the
     saved tab/theme/lang/changelog values are applied only in `initClient()` after mount. */
  activeTab = $state<TabId>("servantinfo");
  theme = $state<Theme>("light");
  lang = $state<Lang>("en");
  langVersion = $state(0);
  changelogUnread = $state(false);
  changelogOpen = $state(false);
  pendingNav = $state<PendingNavigation>(null);
  /* False until `initClient()` resolves the saved tab from localStorage, so child `$effect`s that
     mount before parent `onMount` never kick off the SSR default tab's fetches on another tab. */
  clientReady = $state(false);
  /* Monotonic guard preventing a slow async locale chunk from overwriting a newer language pick. */
  _langReqId = 0;

  /* Re-read persisted state and paint `<html>` before the first tab renders. A saved Thai locale
     loads its bundle here so the first paint is already localized. */
  initClient(): void {
    if (typeof document === "undefined") return;
    const reqId = ++this._langReqId;
    const doc = document.documentElement;
    this.activeTab = readSavedTab();
    this.theme = readSavedTheme();
    const savedLang = readSavedLanguage();
    this.lang = getLanguage() === "th" ? "th" : "en";
    this.changelogUnread = readChangelogUnread();
    applyTabAttribute(this.activeTab);
    doc.dataset.theme = this.theme;
    doc.dataset.lang = this.lang;
    if (savedLang === "th") {
      void ensureThaiLoaded()
        .then(() => {
          if (reqId !== this._langReqId) return;
          applyLanguage("th");
          this.lang = "th";
          this.langVersion += 1;
        })
        .catch((e) => {
          if (reqId !== this._langReqId) return;
          this.lang = "en";
          doc.lang = "en";
          doc.dataset.lang = "en";
          console.warn("Failed to load Thai locale:", e);
        })
        .finally(() => {
          if (reqId === this._langReqId) clearI18nPendingAfterPaint();
        });
    } else {
      clearI18nPending();
    }
    this.clientReady = true;
  }

  setTab(tab: TabId): void {
    if (!(VALID_TABS as string[]).includes(tab)) return;
    this.activeTab = tab;
    if (typeof document !== "undefined") applyTabAttribute(tab);
    try {
      localStorage.setItem(ACTIVE_TAB_KEY, tab);
    } catch (_e) {
      /* ignore */
    }
  }

  toggleTheme(): void {
    const next: Theme = this.theme === "dark" ? "light" : "dark";
    this.theme = next;
    if (typeof document !== "undefined") document.documentElement.dataset.theme = next;
    try {
      localStorage.setItem(THEME_STORAGE_KEY, next);
    } catch (_e) {
      /* ignore */
    }
  }

  async setLang(next: Lang): Promise<void> {
    const reqId = ++this._langReqId;
    await switchLanguage(next, { shouldCommit: () => reqId === this._langReqId });
    if (reqId !== this._langReqId) return;
    this.lang = next;
    if (typeof document !== "undefined") document.documentElement.dataset.lang = next;
    this.langVersion += 1;
  }

  openChangelog(): void {
    this.changelogOpen = true;
    this.changelogUnread = false;
    if (typeof document === "undefined") return;
    const ts = document.documentElement.dataset.changelogTs || "0";
    try {
      localStorage.setItem(CHANGELOG_SEEN_KEY, ts);
    } catch (_e) {
      /* ignore */
    }
  }

  closeChangelog(): void {
    this.changelogOpen = false;
  }

  /* A servant / rank-up / dress row leaves the changelog open and stacks the detail modal on top;
     a CE or event row navigates away, so it closes. The pending request is consumed by the tab. */
  navigateFromChangelog(entry: ChangelogNavEntry, openerEl?: HTMLElement | null): void {
    const type = String(entry.type);
    if (type === "new_ce") {
      this.closeChangelog();
      this.setTab("cefilter");
      this.pendingNav = { type: "ce", ceId: String(entry.ceId) };
      return;
    }
    if (type === "new_event") {
      this.closeChangelog();
      this.setTab("event");
      this.pendingNav = { type: "event", server: String(entry.server || "JP"), eventId: Number(entry.eventId) };
      return;
    }
    this.setTab("servantinfo");
    this.pendingNav = {
      type: "servant",
      svtId: String(entry.svtId),
      costumeId: type === "new_costume" && entry.costumeId ? String(entry.costumeId) : null,
      openerEl: openerEl ?? null,
    };
  }

  clearPendingNav(): void {
    this.pendingNav = null;
  }
}

export const appState = new AppState();

/* Start the saved Thai bundle load during script evaluation, in parallel with hydration, so the
   language cloak lifts sooner. `initClient()` awaits the same promise and bumps the reactive
   `langVersion` once it lands. */
if (typeof window !== "undefined" && readSavedLanguage() === "th") void ensureThaiLoaded().catch(() => {});

/* Reactive translation: reading `langVersion` makes any template that calls `tr()` re-run once the
   locale bundle finishes loading. */
export function tr(key: string, params?: Record<string, string | number>): string {
  void appState.langVersion;
  return t(key, params);
}
