import { test } from "vitest";
import assert from "node:assert/strict";
import { ServantData } from "#stores/data.svelte";
import { INFO_CACHE_MAX, servantInfoState as st } from "#stores/servant-info.svelte";
import { resolveSaintGraphIndex } from "#core/servant-info/formatters";
import { setLanguage } from "#core/i18n";

function jsonResponse(data: unknown): any {
  return { ok: true, status: 200, json: async () => data };
}

test("the info cache evicts the oldest key past the cap and refreshes on a hit", () => {
  st._infoCache.clear();
  for (let i = 0; i < INFO_CACHE_MAX + 5; i++) st._cacheSet(`en:${i}`, { i });
  assert.equal(st._infoCache.size, INFO_CACHE_MAX);
  assert.equal(st._infoCache.has("en:0"), false);
  assert.equal(st._infoCache.has("en:4"), false);
  assert.equal(st._infoCache.has("en:5"), true);

  /* A hit deletes and re-sets, so the refreshed key outlives the one after it. */
  st._cacheSet("en:5", { i: 5 });
  st._cacheSet("en:new", { i: -1 });
  assert.equal(st._infoCache.has("en:5"), true);
  assert.equal(st._infoCache.has("en:6"), false);
});

test("openById forwards the dress costume and closeDetail clears the whole view", async () => {
  st._infoCache.clear();
  ServantData.load({ "100": { name: "Alpha", collectionNo: 1, np: ["quick"] } });
  (globalThis as any).fetch = async () => jsonResponse({ id: "100", formatted: { slots: [] } });

  const opener = { tagName: "BUTTON" } as any;
  const opened = await st.openById("100", opener, { costumeId: "500" });
  assert.equal(opened, true);
  assert.equal(st.detailOpen, true);
  assert.equal(st.initialCostumeId, "500");
  assert.equal(st.detailServant?.id, "100");
  assert.equal(st.detailData?.id, "100");
  assert.equal(st.detailLoading, false);
  assert.equal(st.detailError, false);
  assert.equal(st.detailOpener, opener);

  st.activeFormIndex = 3;
  st.activeAscensionStage = "2";
  st.activeSgEntry = { key: "500" };
  st.servantForms = [{ index: 0, label: "Default", key: "default" }];
  st.closeDetail();
  assert.equal(st.detailOpen, false);
  assert.equal(st.detailServant, null);
  assert.equal(st.detailData, null);
  assert.equal(st.initialCostumeId, null);
  assert.equal(st.detailOpener, null);
  assert.equal(st.activeSgEntry, null);
  assert.equal(st.activeAscensionStage, null);
  assert.equal(st.servantForms, null);
  assert.equal(st.sgStep, null);
});

test("openById reports false for an unknown servant", async () => {
  ServantData.load({ "100": { name: "Alpha", collectionNo: 1 } });
  const opened = await st.openById("nope-9999");
  assert.equal(opened, false);
  assert.equal(st.detailOpen, false);
});

test("a reload superseded before its fetch lands does not restore the stale form", async () => {
  st._infoCache.clear();
  ServantData.load({ "100": { name: "Alpha", collectionNo: 1 } });
  (globalThis as any).fetch = async () => jsonResponse({ id: "100" });

  await st.openById("100");
  st.activeFormIndex = 5;

  /* Force the reload to refetch, start it, then supersede it with a close + a later open's form pick. */
  st._infoCache.clear();
  st.reloadActiveForLanguage(0);
  st.closeDetail();
  st.activeFormIndex = 2;
  await new Promise((r) => setTimeout(r, 0));

  assert.equal(st.activeFormIndex, 2, "the superseded reload must not clobber the newer form pick");
});

test("a rejected TH fetch caches the EN fallback under the en: key", async () => {
  st._infoCache.clear();
  setLanguage("th");
  try {
    (globalThis as any).fetch = async (url: string) => {
      if (String(url).includes("servant_info_th/")) throw new Error("404");
      return jsonResponse({ id: "100" });
    };
    const data = await st._fetchInfo("100");
    assert.equal(data.id, "100");
    assert.equal(st._infoCache.has("th:100"), false, "a transient TH failure must not pin EN under th:");
    assert.equal(st._infoCache.has("en:100"), true);
  } finally {
    setLanguage("en");
  }
});

test("resolveSaintGraphIndex lands on the dress entry and falls back to the first", () => {
  const entries = [
    { key: "1", kind: "ascension" },
    { key: "2", kind: "ascension" },
    { key: "500", kind: "costume" },
  ];
  assert.equal(resolveSaintGraphIndex(entries, "500"), 2);
  assert.equal(resolveSaintGraphIndex(entries, "999"), 0);
  assert.equal(resolveSaintGraphIndex(entries, null), 0);
});

test("preserveScrollTop is cleared on closeDetail, fresh openDetail, and failed reload", async () => {
  st._infoCache.clear();
  ServantData.load({
    "100": { name: "Alpha", collectionNo: 1 },
    "200": { name: "Beta", collectionNo: 2 },
  });
  (globalThis as any).fetch = async () => jsonResponse({ id: "100" });

  /* 1. closeDetail clears pending preserveScrollTop */
  await st.openById("100");
  st._infoCache.clear();
  st.reloadActiveForLanguage(600);
  assert.equal(st.preserveScrollTop, 600);
  st.closeDetail();
  assert.equal(st.preserveScrollTop, null);

  /* 2. Opening a different servant (_resetDetailView) clears preserveScrollTop */
  await st.openById("100");
  st.preserveScrollTop = 450;
  await st.openById("200");
  assert.equal(st.preserveScrollTop, null);

  /* 3. A failed language reload clears preserveScrollTop in openDetail catch */
  st._infoCache.clear();
  (globalThis as any).fetch = async () => {
    throw new Error("network down");
  };
  st.preserveScrollTop = 320;
  await st.openDetail(ServantData.getServant("200"), null, { preserveOpen: true });
  assert.equal(st.detailError, true);
  assert.equal(st.preserveScrollTop, null);

  st.closeDetail();
});
