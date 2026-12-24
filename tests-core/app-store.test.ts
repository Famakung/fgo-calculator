import { test, vi } from "vitest";
import assert from "node:assert/strict";
import { appState } from "#stores/app.svelte";
import { fakeLocalStorage, doc } from "./setup-dom";

function reset() {
  fakeLocalStorage.clear();
  doc.documentElement.dataset = {};
  doc.activeElement = null;
  appState.changelogOpen = false;
  appState.pendingNav = null;
  appState.initClient();
}

test("setTab persists and paints the documentElement", () => {
  reset();
  appState.setTab("event");
  assert.equal(appState.activeTab, "event");
  assert.equal(doc.documentElement.dataset.tab, "event");
  assert.equal(fakeLocalStorage.getItem("fgo_active_tab"), "event");
});

test("initClient hydrates the saved tab and flips clientReady", () => {
  reset();
  appState.clientReady = false;
  fakeLocalStorage.setItem("fgo_active_tab", "bond");
  appState.initClient();
  assert.equal(appState.activeTab, "bond");
  assert.equal(appState.clientReady, true);
  assert.equal(doc.documentElement.dataset.tab, "bond");
});

test("toggleTheme flips and persists", () => {
  reset();
  assert.equal(appState.theme, "light");
  appState.toggleTheme();
  assert.equal(appState.theme, "dark");
  assert.equal(fakeLocalStorage.getItem("fgo_theme"), "dark");
  assert.equal(doc.documentElement.dataset.theme, "dark");
});

test("changelogUnread follows the baked ts vs the seen ts", () => {
  reset();
  doc.documentElement.dataset.changelogTs = "500";
  fakeLocalStorage.setItem("fgo_changelog_seen", "100");
  appState.initClient();
  assert.equal(appState.changelogUnread, true);
  appState.openChangelog();
  assert.equal(appState.changelogOpen, true);
  assert.equal(appState.changelogUnread, false);
  assert.equal(fakeLocalStorage.getItem("fgo_changelog_seen"), "500");
});

test("navigateFromChangelog routes CE/event away and keeps servant rows stacked", () => {
  reset();

  appState.changelogOpen = true;
  appState.navigateFromChangelog({ type: "new_ce", ceId: 42 });
  assert.equal(appState.changelogOpen, false);
  assert.equal(appState.activeTab, "cefilter");
  assert.equal(appState.pendingNav?.type, "ce");

  appState.changelogOpen = true;
  appState.navigateFromChangelog({ type: "new_event", server: "NA", eventId: 7 });
  assert.equal(appState.changelogOpen, false);
  assert.equal(appState.activeTab, "event");
  assert.equal(appState.pendingNav?.type, "event");

  appState.changelogOpen = true;
  const opener = doc.createElement("button");
  appState.navigateFromChangelog({ type: "new_servant", svtId: 100 }, opener as unknown as HTMLElement);
  assert.equal(appState.changelogOpen, true);
  assert.equal(appState.activeTab, "servantinfo");
  assert.equal(appState.pendingNav?.type, "servant");

  appState.clearPendingNav();
  assert.equal(appState.pendingNav, null);
});

test("setLang switches to Thai and bumps langVersion", async () => {
  reset();
  const before = appState.langVersion;
  await appState.setLang("th");
  assert.equal(appState.lang, "th");
  assert.equal(doc.documentElement.dataset.lang, "th");
  assert.ok(appState.langVersion > before);
});

test("initClient loads the saved Thai bundle before clearing the i18n cloak", async () => {
  reset();
  fakeLocalStorage.setItem("fgo_lang", "th");
  const before = appState.langVersion;
  let versionAtClear = -1;
  (globalThis as any).__fgoClearI18nPending = () => {
    versionAtClear = appState.langVersion;
  };
  try {
    appState.initClient();
    for (let i = 0; i < 50 && appState.langVersion === before; i++) await new Promise((r) => setTimeout(r, 0));
    await new Promise((r) => setTimeout(r, 0));
    assert.equal(appState.lang, "th");
    assert.equal(doc.documentElement.dataset.lang, "th");
    assert.ok(appState.langVersion > before);
    assert.ok(versionAtClear > before, "cloak cleared only after langVersion bumped");
  } finally {
    delete (globalThis as any).__fgoClearI18nPending;
  }
});

test("slow TH locale chunk cannot overwrite a newer EN selection (setLang and initClient races)", async () => {
  const emptyOverrides = { servants: {}, ascensions: {}, costumes: {}, ces: {}, series: {}, forms: {} };
  const makeDeferred = () => {
    let resolve!: () => void;
    const promise = new Promise<void>((r) => {
      resolve = r;
    });
    return { promise, resolve };
  };

  /* Case 1: EN -> TH (slow) -> EN */
  {
    const gate = makeDeferred();
    vi.resetModules();
    vi.doMock("../src/lib/core/i18n/th.js", async () => {
      await gate.promise;
      return { TH_LOCALE: { messages: {}, options: {}, overrides: emptyOverrides } };
    });
    try {
      fakeLocalStorage.clear();
      doc.documentElement.dataset = {};
      doc.documentElement.lang = "en";
      const i18nMod = await import("#core/i18n");
      const appMod = await import("#stores/app.svelte");
      appMod.appState.initClient();

      const seen: string[] = [];
      const unsub = i18nMod.onLanguageChange((l) => seen.push(l));
      const slowTh = appMod.appState.setLang("th");
      await appMod.appState.setLang("en");

      gate.resolve();
      await slowTh;
      await new Promise((r) => setTimeout(r, 0));
      unsub();

      assert.equal(appMod.appState.lang, "en");
      assert.equal(i18nMod.getLanguage(), "en");
      assert.equal(fakeLocalStorage.getItem("fgo_lang"), "en");
      assert.equal(doc.documentElement.lang, "en");
      assert.equal(doc.documentElement.dataset.lang, "en");
      assert.deepEqual(seen, ["en"]);
    } finally {
      vi.doUnmock("../src/lib/core/i18n/th.js");
      vi.resetModules();
    }
  }

  /* Case 2: Cold TH boot (slow) -> user clicks EN before TH resolves */
  {
    const gate = makeDeferred();
    vi.resetModules();
    vi.doMock("../src/lib/core/i18n/th.js", async () => {
      await gate.promise;
      return { TH_LOCALE: { messages: {}, options: {}, overrides: emptyOverrides } };
    });
    try {
      fakeLocalStorage.clear();
      fakeLocalStorage.setItem("fgo_lang", "th");
      doc.documentElement.dataset = {};
      doc.documentElement.lang = "th";
      const i18nMod = await import("#core/i18n");
      const appMod = await import("#stores/app.svelte");

      const seen: string[] = [];
      const unsub = i18nMod.onLanguageChange((l) => seen.push(l));
      appMod.appState.initClient();
      await appMod.appState.setLang("en");

      gate.resolve();
      await new Promise((r) => setTimeout(r, 10));
      unsub();

      assert.equal(appMod.appState.lang, "en");
      assert.equal(i18nMod.getLanguage(), "en");
      assert.equal(fakeLocalStorage.getItem("fgo_lang"), "en");
      assert.equal(doc.documentElement.lang, "en");
      assert.equal(doc.documentElement.dataset.lang, "en");
      assert.deepEqual(seen, ["en"]);
    } finally {
      vi.doUnmock("../src/lib/core/i18n/th.js");
      vi.resetModules();
    }
  }
});
