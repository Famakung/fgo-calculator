import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import { ServantSort } from "../src/scripts/domain.js";
import { t } from "../src/scripts/i18n.js";
import { ServantInfoGrid } from "../src/scripts/servant-info-grid.js";
import { ServantSelector } from "../src/scripts/selectors/servant-selector.js";

const read = (rel) => readFileSync(new URL(rel, import.meta.url), "utf8");

test("Servant Info defaults to id + descending so the newest servants come first", () => {
  assert.equal(ServantInfoGrid.state.sortBy, "id");
  assert.equal(ServantInfoGrid.state.sortOrder, "desc");
});

test("the id key sorts by collectionNo, and desc puts the highest collectionNo first", () => {
  const roster = [
    { id: "800100", collectionNo: 1 },
    { id: "2501700", collectionNo: 487 },
    { id: "100100", collectionNo: 2 },
  ];
  const { sortBy, sortOrder } = ServantInfoGrid.state;
  const ordered = ServantSort.sorted(roster, sortBy, sortOrder, (s) => s.collectionNo || s.id);
  assert.deepEqual(
    ordered.map((s) => s.collectionNo),
    [487, 2, 1],
  );
});

test("SSR sort button markup matches the descending default (no ascending flash)", () => {
  const html = read("../src/components/tabs/ServantInfoTab.astro");
  const btn = html.match(/id="servantInfoSortDirBtn"[\s\S]*?<\/button>/)[0];
  assert.match(btn, /data-order="desc"/);
  assert.match(btn, /aria-label=\{t\("servantInfo\.sortDesc"\)\}/);
  assert.match(btn, /title=\{t\("servantInfo\.sortDesc"\)\}/);
  assert.equal(t("servantInfo.sortDesc"), "Sort descending");
  assert.match(btn, /&#9660;/);
});

test("BaseLayout warms the newest row for servantinfo and keeps the oldest row for cefilter", () => {
  const src = read("../src/layouts/BaseLayout.astro");
  assert.match(src, /const preloadServantIdsNewest = servantsByCollectionNo\.slice\(-6\)\.reverse\(\)/);
  assert.match(src, /preloadIdsNewest: preloadServantIdsNewest/);
  assert.match(src, /var ids=t==="servantinfo"\?preloadIdsNewest:preloadIds/);
});

test("the shared servant picker keeps its ascending default", () => {
  assert.equal(ServantSelector.sortBy, "id");
  assert.equal(ServantSelector.sortOrder, "asc");
});
