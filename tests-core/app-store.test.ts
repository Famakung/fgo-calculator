import { test } from "vitest";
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
