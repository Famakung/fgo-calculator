import { test } from "vitest";
import assert from "node:assert/strict";
import { ServantData, getDataVersion, getIndexVersion, getLocaleVersion } from "#stores/data.svelte";
import { loadLocale, setLanguage } from "#core/i18n";

test("miss paths return one shared empty set", () => {
  const a = ServantData.getNpTagSet("does-not-exist");
  const b = ServantData.getTraitSetForAscension("does-not-exist", "000");
  const c = ServantData.getAllTraitSet("does-not-exist");
  const d = ServantData.getEntryTraitSet(null);
  assert.equal(a.size, 0);
  assert.equal(a, b);
  assert.equal(b, c);
  assert.equal(c, d);
});

test("load builds byId/byCno and precomputed lookup sets", () => {
  ServantData.load({
    "100": { name: "Alpha", collectionNo: 1, np: ["quick"] },
    "200": { name: "Beta", collectionNo: 2, np: ["arts", "aoe"] },
  });
  assert.equal(ServantData.getServant("100")?.name, "Alpha");
  assert.equal(ServantData.migrateId("1"), "100");
  assert.equal(ServantData.migrateId("2"), "200");
  assert.deepEqual([...ServantData.getNpTagSet("200")].sort(), ["aoe", "arts"]);
});

test("refreshLocale bumps locale and data versions without bumping indexVersion", () => {
  ServantData.load({ "300": { name: "Gamma", collectionNo: 3 } });
  const beforeData = getDataVersion();
  const beforeIndex = getIndexVersion();
  const beforeLocale = getLocaleVersion();
  ServantData.refreshLocale();
  assert.ok(getDataVersion() > beforeData);
  assert.ok(getLocaleVersion() > beforeLocale);
  assert.equal(getIndexVersion(), beforeIndex);
  assert.equal(ServantData.getServant("300")?.name, "Gamma");
});

test("getAscensionLabel localizes the first three ascensions", async () => {
  await loadLocale("th");
  setLanguage("th");
  try {
    assert.equal(ServantData.getAscensionLabel("100", "000"), "ยกระดับร่างวิญญาณขั้นที่ 1");
  } finally {
    setLanguage("en");
  }
  assert.equal(ServantData.getAscensionLabel("100", "000"), "1st Ascension");
});
