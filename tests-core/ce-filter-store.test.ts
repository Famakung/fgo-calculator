import { test } from "vitest";
import assert from "node:assert/strict";

import { CEData } from "#stores/ce-data.svelte";
import { CeFilterState } from "#stores/ce-filter.svelte";
import { ServantData } from "#stores/data.svelte";
import { cancelComboCompute } from "#core/workers/combo-client";
import { fakeLocalStorage, doc } from "./setup-dom";

const KEY = "fgo_ce_filter_data";

function fresh(): CeFilterState {
  fakeLocalStorage.clear();
  doc.documentElement.dataset = {};
  return new CeFilterState();
}

const entry = (id: string, ceIds: string[]) => ({
  servant: { id },
  matchingCEIds: new Set(ceIds),
  matchingCEs: ceIds.map((ceId) => ({ id: ceId })),
});

test("selectSingleCE replaces picks, switches to the CE sub-tab and persists", () => {
  const s = fresh();
  s.selectedCEs = ["9407480"];
  assert.equal(s.selectSingleCE("9308100"), true);
  assert.deepEqual(s.selectedCEs, ["9308100"]);
  assert.equal(s.subTab, "ce");
  const stored = JSON.parse(fakeLocalStorage.getItem(KEY) as string);
  assert.deepEqual(stored.cePicks, ["9308100"]);
  assert.equal(s.selectSingleCE("does-not-exist"), false);
});

test("filterByCEs matches all / any / custom", () => {
  const s = fresh();
  const rows = [entry("001", ["9308100", "9407480"]), entry("002", ["9308100"]), entry("003", ["9407480"])];
  s.selectedCEs = ["9308100", "9407480"];

  s.setMode("all");
  assert.deepEqual(
    s.filterByCEs(rows).map((r) => r.servant.id),
    ["001"],
  );
  s.setMode("any");
  assert.deepEqual(
    s.filterByCEs(rows).map((r) => r.servant.id),
    ["001", "002", "003"],
  );
  s.setMode("custom");
  s.matchCustomCounts = [2];
  assert.deepEqual(
    s.filterByCEs(rows).map((r) => r.servant.id),
    ["001"],
  );
  s.matchCustomCounts = [1];
  assert.deepEqual(
    s.filterByCEs(rows).map((r) => r.servant.id),
    ["002", "003"],
  );
});

test("filterByCEs with no picks returns the list unchanged", () => {
  const s = fresh();
  const rows = [entry("001", ["9308100"])];
  assert.equal(s.filterByCEs(rows), rows);
});

test("legacy JSON is migrated on load and a write keeps the other sub-tab's picks", () => {
  fakeLocalStorage.clear();
  doc.documentElement.dataset = {};
  fakeLocalStorage.setItem(
    KEY,
    JSON.stringify({ cePicks: [1973, "9308100"], ceMode: "any", subTab: "servant", servantPicks: ["100"], _v: 1 }),
  );
  const s = new CeFilterState();
  assert.deepEqual(s.selectedCEs, ["9308100"]);
  assert.equal(s.mode, "any");
  assert.equal(s.subTab, "servant");
  assert.equal(doc.documentElement.dataset.subtab, "servant");

  s.setSubTab("ce");
  assert.equal(doc.documentElement.dataset.subtab, undefined);
  const stored = JSON.parse(fakeLocalStorage.getItem(KEY) as string);
  assert.deepEqual(stored.servantPicks, ["100"]);
});

test("CEData.migrateId maps a legacy collection number to its Atlas id", () => {
  assert.equal(CEData.migrateId("1973"), "9308100");
  assert.equal(CEData.migrateId("9308100"), "9308100");
  assert.equal(CEData.migrateId("nope"), "nope");
});

test("servant picks hydrate after the index is available", () => {
  ServantData.load({ "100": { name: "Alpha", collectionNo: 1 } });
  fakeLocalStorage.clear();
  doc.documentElement.dataset = {};
  fakeLocalStorage.setItem(KEY, JSON.stringify({ servantPicks: ["1", "999999"] }));
  const s = new CeFilterState();
  s._hydrateServantPicks();
  assert.deepEqual(s.pickedServantIds, ["100"]);
});

/* A cold refresh straight onto the Servant sub-tab must compute the shared-CE groups inside
   ensureLoaded(), not wait for a picker interaction that never happens. */
function seedServants(): void {
  ServantData.load({
    "001": { name: "Alpha", collectionNo: 1 },
    "002": { name: "Beta", collectionNo: 2 },
  });
  (ServantData as any)._traitsLoaded = true;
}

const sharedEntries = () => [
  { servant: { id: "001" }, matchingCEIds: new Set(["0001", "0002"]), matchingCEs: [{ id: "0001" }, { id: "0002" }] },
  { servant: { id: "002" }, matchingCEIds: new Set(["0001"]), matchingCEs: [{ id: "0001" }] },
];

/* `ensureLoaded()` fires `recomputeCombos()` without awaiting it, so flush the microtask queue. */
async function waitForCombos(s: CeFilterState): Promise<void> {
  for (let i = 0; i < 50 && (s.comboLoading || s.comboGroups.length === 0); i++) {
    await new Promise((r) => setTimeout(r, 0));
  }
}

test("cold refresh on the servant sub-tab computes combos with zero picks", async () => {
  const s = fresh();
  seedServants();
  s.subTab = "servant";
  s._allCEMatchesCache = sharedEntries();
  await s.ensureLoaded();
  await waitForCombos(s);
  assert.ok(s.comboGroups.length > 0, "ensureLoaded populated comboGroups without any picker interaction");
});

test("cold refresh on the servant sub-tab computes combos from stored picks", async () => {
  seedServants();
  fakeLocalStorage.clear();
  doc.documentElement.dataset = {};
  fakeLocalStorage.setItem(KEY, JSON.stringify({ subTab: "servant", servantPicks: ["1", "2"] }));
  const s = new CeFilterState();
  s._allCEMatchesCache = sharedEntries();
  await s.ensureLoaded();
  await waitForCombos(s);
  assert.deepEqual(s.pickedServantIds, ["001", "002"]);
  assert.ok(s.comboGroups.length > 0);
});

test("recomputeCombos clears comboLoading when its worker result is cancelled", async () => {
  const s = fresh();
  s._allCEMatchesCache = sharedEntries();
  const p = s.recomputeCombos();
  assert.equal(s.comboLoading, true);
  cancelComboCompute();
  await p;
  assert.equal(s.comboLoading, false, "a cancelled run must not wedge the loading flag");
});

test("recomputeCombos clears comboLoading when superseded", async () => {
  const s = fresh();
  s._allCEMatchesCache = sharedEntries();
  const p1 = s.recomputeCombos();
  const p2 = s.recomputeCombos();
  await Promise.all([p1, p2]);
  assert.equal(s.comboLoading, false);
});

test("openOverlap clears overlapLoading when its worker result is cancelled", async () => {
  const s = fresh();
  const rows = sharedEntries();
  s._allCEMatchesCache = rows;
  const p = s.openOverlap(rows[0]);
  assert.equal(s.overlapLoading, true);
  cancelComboCompute();
  await p;
  assert.equal(s.overlapLoading, false, "a cancelled run must not wedge the loading flag");
});

test("closeOverlap releases the groups and cancels the worker", () => {
  const s = fresh();
  s.overlapOpen = true;
  s.overlapFilterModalOpen = true;
  s.overlapEntry = { servant: { id: "001" } };
  s.overlapGroups = [{ ceIds: ["9308100"] }];
  s.closeOverlap();
  assert.equal(s.overlapOpen, false);
  assert.equal(s.overlapFilterModalOpen, false);
  assert.equal(s.overlapEntry, null);
  assert.deepEqual(s.overlapGroups, []);
});

test("CE selection mutators atomically normalize mode and matchCustomCounts", () => {
  const s = fresh();
  s.setSelectedCEs(["9308100", "9407480"]);
  s.setMode("custom");
  s.matchCustomCounts = [1, 2];

  s.toggleCE("9407480");
  assert.deepEqual(s.selectedCEs, ["9308100"]);
  assert.equal(s.mode, "all", "dropping below 2 CEs resets mode to all atomically");
  assert.deepEqual(s.matchCustomCounts, [], "dropping below 2 CEs clears custom counts");
  const stored = JSON.parse(fakeLocalStorage.getItem(KEY) as string);
  assert.equal(stored.ceMode, "all", "persisted storage reflects normalized mode in one write");
});

test("ensureLoaded hydrates stored servant picks only once and keeps in-session edits", async () => {
  seedServants();
  fakeLocalStorage.clear();
  doc.documentElement.dataset = {};
  fakeLocalStorage.setItem(KEY, JSON.stringify({ servantPicks: ["1"] }));
  const s = new CeFilterState();
  s._allCEMatchesCache = sharedEntries();

  await s.ensureLoaded();
  assert.deepEqual(s.pickedServantIds, ["001"]);

  /* Update picks in-session, then revisit the tab (calling ensureLoaded again). */
  s.setPickedServants(["002"]);
  await s.ensureLoaded();
  assert.deepEqual(s.pickedServantIds, ["002"], "revisiting tab must not revert in-session picks");

  /* Clear picks in-session, then revisit again. */
  s.clearPickedServants();
  await s.ensureLoaded();
  assert.deepEqual(s.pickedServantIds, [], "revisiting tab must not resurrect cleared picks");
});

test("clearPickedServants before hydration still clears persisted picks in storage", async () => {
  seedServants();
  fakeLocalStorage.clear();
  doc.documentElement.dataset = {};
  fakeLocalStorage.setItem(KEY, JSON.stringify({ servantPicks: ["001"] }));
  const s = new CeFilterState();

  assert.equal(s._picksHydrated, false);
  s.clearPickedServants();

  const stored = JSON.parse(fakeLocalStorage.getItem(KEY) ?? "{}");
  assert.deepEqual(stored.servantPicks, [], "persisted picks cleared in localStorage");
  await s.ensureLoaded();
  assert.deepEqual(s.pickedServantIds, [], "hydration after pre-hydration clear stays empty");
});

test("recomputeCombos and openOverlap/closeOverlap do not cross-cancel each other", async () => {
  const s = fresh();
  const rows = sharedEntries();
  s._allCEMatchesCache = rows;

  /* Start both concurrently; neither should cancel the other. */
  const comboPromise = s.recomputeCombos();
  const overlapPromise = s.openOverlap(rows[0]);
  await Promise.all([comboPromise, overlapPromise]);

  assert.equal(s.comboLoading, false);
  assert.equal(s.overlapLoading, false);
  assert.ok(s.comboGroups.length > 0, "openOverlap must not cancel in-flight recomputeCombos");
  assert.ok(s.overlapGroups.length > 0, "recomputeCombos must not cancel in-flight openOverlap");

  /* Closing the overlap modal while recomputeCombos is in flight must not cancel combos. */
  s.comboGroups = [];
  const combo2 = s.recomputeCombos();
  s.closeOverlap();
  await combo2;
  assert.equal(s.comboLoading, false);
  assert.ok(s.comboGroups.length > 0, "closeOverlap must not cancel in-flight recomputeCombos");
});
