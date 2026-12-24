import { test } from "vitest";
import assert from "node:assert/strict";
import { render } from "svelte/server";
import BondSkeleton from "#features/bond/BondSkeleton.svelte";
import BondTab from "#features/bond/BondTab.svelte";
import CeFilterSkeleton from "#features/ce-filter/CeFilterSkeleton.svelte";
import CeFilterTab from "#features/ce-filter/CeFilterTab.svelte";
import EventShopSkeleton from "#features/event-shop/EventShopSkeleton.svelte";
import EventShopTab from "#features/event-shop/EventShopTab.svelte";
import { bondState } from "#stores/bond.svelte";
import { ceFilterState } from "#stores/ce-filter.svelte";
import { eventPlannerState } from "#stores/event-planner.svelte";
import { doc, fakeLocalStorage } from "./setup-dom";

function extractAttrValues(html: string, attr: string): string[] {
  const re = new RegExp(`(?:^|\\s)${attr}="([^"]*)"`, "g");
  const out: string[] = [];
  let m: RegExpExecArray | null;
  while ((m = re.exec(html)) !== null) out.push(m[1]);
  return out;
}

function countCardLandmarks(html: string): number {
  const matches = html.match(/class="[^"]*\bcard\b[^"]*"/g);
  return matches ? matches.length : 0;
}

function sortedUnique(items: string[]): string[] {
  return [...new Set(items)].sort();
}

function resetColdState(): void {
  fakeLocalStorage.clear();
  doc.documentElement.dataset = {};
  bondState.questMain = "fq";
  bondState.customTier = "";
  bondState.raidTier = "";
  bondState.questDiff = "1";
  bondState.questClass = "all";
  bondState.teapotOn = false;
  bondState.slots = Array.from({ length: 6 }, () => ({
    servantId: "",
    ascension: "000",
    isGrand: false,
    ceIds: [],
    bondLv: 0,
    bondNeeded: 0,
  }));
  ceFilterState.subTab = "ce";
  ceFilterState.selectedCEs = [];
  ceFilterState.mode = "all";
  ceFilterState.pickedServantIds = [];
  ceFilterState._allCEMatchesCache = null;
  ceFilterState.comboLoading = false;
  eventPlannerState.initialized = false;
  eventPlannerState.loadingIndex = false;
  eventPlannerState.indexAttempted = false;
  eventPlannerState.switchingEvent = false;
  eventPlannerState._events = [];
  eventPlannerState._servers = {};
  eventPlannerState.selectedEventId = null;
  eventPlannerState.plans = {};
  eventPlannerState.resultsVisible = false;
  eventPlannerState.snapshotRevision += 1;
}

function assertLandmarkParity(label: string, skeletonHtml: string, liveHtml: string): void {
  assert.equal(
    countCardLandmarks(skeletonHtml),
    countCardLandmarks(liveHtml),
    `${label}: .card count mismatch between Skeleton and live Tab`,
  );
  assert.deepEqual(
    extractAttrValues(skeletonHtml, "id").sort(),
    extractAttrValues(liveHtml, "id").sort(),
    `${label}: id landmark mismatch between Skeleton and live Tab`,
  );
  for (const attr of ["data-quest-panel", "data-subpanel", "data-tier", "data-i18n"]) {
    assert.deepEqual(
      sortedUnique(extractAttrValues(skeletonHtml, attr)),
      sortedUnique(extractAttrValues(liveHtml, attr)),
      `${label}: ${attr} landmark mismatch between Skeleton and live Tab`,
    );
  }
}

test("BondSkeleton matches BondTab cold-state structural landmarks", () => {
  resetColdState();
  const skel = render(BondSkeleton).body;
  const live = render(BondTab).body;
  assertLandmarkParity("Bond", skel, live);
});

test("CeFilterSkeleton matches CeFilterTab cold-state structural landmarks", () => {
  resetColdState();
  const skel = render(CeFilterSkeleton).body;
  const live = render(CeFilterTab).body;
  assertLandmarkParity("CeFilter", skel, live);
});

test("EventShopSkeleton matches EventShopTab cold-state structural landmarks", () => {
  resetColdState();
  const skel = render(EventShopSkeleton).body;
  const live = render(EventShopTab).body;
  assertLandmarkParity("EventShop", skel, live);
});
