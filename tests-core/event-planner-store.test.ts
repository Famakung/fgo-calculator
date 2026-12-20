import { test } from "vitest";
import assert from "node:assert/strict";

import { EventPlannerState } from "#stores/event-planner.svelte";
import { EVENT_SHOP_STORAGE_KEY } from "#core/constants";
import { fakeLocalStorage } from "./setup-dom";

/* One currency (500, gold), one limited item (600) paid in it, and one bonus CE (700) that boosts
   it — the smallest snapshot every plan sanitizer accepts. */
function fullSnapshot(id: number): any {
  return {
    event: { id, name: `Event ${id}`, startedAt: 1700000000 },
    currencies: [{ id: 500, name: "Gold", background: "gold" }],
    items: [{ id: 600, name: "Item", cost: { itemId: 500, amount: 2 }, limitNum: 10, setNum: 1 }],
    trades: [],
    farm: { quests: [], raids: [] },
    bonusCes: [{ id: 700, name: "CE", rarity: 5, bonuses: { "500": { limitBreak: 1, nonLimitBreak: 1 } } }],
  };
}

/* The thin `event-shop-index.json` entry: event metadata only, no arrays to sanitize against. */
function thinSnapshot(id: number): any {
  return { event: { id, name: `Event ${id}`, startedAt: 1700000000 } };
}

function jsonResponse(data: unknown): any {
  return { ok: true, status: 200, json: async () => data };
}

/* Serve `/data/event-shop-index.json` and `/data/events/<id>.json` from one map keyed by file name
   (without extension); `offline` makes every request reject like a dead network. */
function stubFetch(files: Record<string, any>, offline = false): void {
  (globalThis as any).fetch = async (url: string) => {
    if (offline) throw new Error("offline");
    const name = String(url)
      .split("?")[0]
      .split("/")
      .pop()!
      .replace(/\.json$/, "");
    return jsonResponse(files[name]);
  };
}

function fresh(): EventPlannerState {
  fakeLocalStorage.clear();
  return new EventPlannerState();
}

test("the snapshot cache evicts past its cap, pins the active event, and restores a thin stub", async () => {
  const st = fresh();
  st.load(null, { events: Array.from({ length: 10 }, (_, i) => thinSnapshot(i + 1)) });
  assert.equal(st.selectedEventId, 1);

  const files: Record<string, any> = {};
  for (let id = 1; id <= 10; id++) files[String(id)] = fullSnapshot(id);
  stubFetch(files);
  for (let id = 1; id <= 10; id++) await st._fetchSnapshot(id);

  assert.equal(st._snapshotCache.size, 8);
  assert.equal(st._snapshotCache.has("1"), true, "the active event is pinned");
  assert.equal(st._hasFullSnapshot(1), true);
  assert.equal(st._hasFullSnapshot(2), false, "the oldest other entry fell back to its thin stub");

  /* Switching back refetches the evicted event cleanly. */
  await st._fetchSnapshot(2);
  assert.equal(st._hasFullSnapshot(2), true);
  assert.equal(st._snapshotCache.size, 8);
});

test("a rejected fetch keeps the previous event and server", async () => {
  const st = fresh();
  st.load(null, {
    events: [fullSnapshot(1), thinSnapshot(2), thinSnapshot(3)],
    servers: { JP: [{ id: 1 }, { id: 2 }], NA: [{ id: 3 }] },
  });
  assert.equal(st.server(), "JP");
  assert.equal(st.selectedEventId, 1);

  stubFetch({}, true);
  assert.equal(await st.selectAsync(2), false);
  assert.equal(st.selectedEventId, 1, "the rejected switch kept the previous event");

  assert.equal(await st.setServerAsync("NA"), false);
  assert.equal(st.server(), "JP", "the rejected switch kept the previous server");
});

test("saving keeps a pruned event's plan verbatim and corrupt JSON parks a backup", () => {
  const st = fresh();
  st.load(
    {
      selectedServer: "JP",
      selectedEventId: 1,
      plans: { "1": { requires: { "600": 3 } }, "999": { requires: { abc: 42 } } },
    },
    { events: [fullSnapshot(1)] },
  );

  st.setHeld(500, 4);

  const persisted = JSON.parse(fakeLocalStorage.getItem(EVENT_SHOP_STORAGE_KEY) as string);
  assert.equal(persisted.selectedServer, "JP");
  assert.equal(persisted.selectedEventId, 1);
  assert.deepEqual(persisted.plans["999"], { requires: { abc: 42 } }, "the retired plan rides along verbatim");
  assert.equal(persisted.plans["1"].held["500"], 4);
  assert.equal(fakeLocalStorage.getItem(`${EVENT_SHOP_STORAGE_KEY}_corrupt_backup`), null);

  const st2 = fresh();
  fakeLocalStorage.setItem(EVENT_SHOP_STORAGE_KEY, "{ not json");
  assert.equal(st2._loadSaved(), null);
  assert.equal(fakeLocalStorage.getItem(`${EVENT_SHOP_STORAGE_KEY}_corrupt_backup`), "{ not json");
});

test("a thin index load defers sanitize and keeps the saved plan until the full snapshot arrives", async () => {
  const st = fresh();
  st.load(
    {
      selectedServer: "JP",
      selectedEventId: 1,
      plans: {
        "1": {
          requires: { "600": 3 },
          held: { "500": 7 },
          ceOwned: { "700": { limitBreak: 1, nonLimitBreak: 2 } },
          ceEquipLimit: 4,
        },
      },
    },
    { events: [thinSnapshot(1)] },
  );

  const deferred = st.activePlan();
  assert.equal(deferred.requires["600"], 3, "the thin index keeps the saved requires");
  assert.equal(deferred.held["500"], 7);

  stubFetch({ "1": fullSnapshot(1) });
  await st._fetchSnapshot(1);

  const hydrated = st.activePlan();
  assert.equal(hydrated.requires["600"], 3);
  assert.equal(hydrated.held["500"], 7);
  assert.deepEqual(hydrated.ceOwned["700"], { limitBreak: 1, nonLimitBreak: 2 });
  assert.equal(hydrated.ceEquipLimit, 4);
});

test("a fetched snapshot prunes currencies whose only shop rows are QP-only dumps", async () => {
  const st = fresh();
  st.load(null, { events: [thinSnapshot(1)] });

  const snap = fullSnapshot(1);
  snap.currencies.push({ id: 900, name: "Materials", background: "bronze" });
  snap.items.push({
    id: 901,
    name: "Materials",
    cost: { itemId: 900, amount: 1 },
    limitNum: 0,
    purchaseType: "item",
    icon: "event_shop/item_1.webp",
  });
  stubFetch({ "1": snap });
  await st._fetchSnapshot(1);

  const active = st.activeEvent();
  assert.deepEqual(
    active.currencies.map((c: any) => c.id),
    [500],
    "the QP-only currency is pruned",
  );
  assert.deepEqual(
    active.items.map((i: any) => i.id),
    [600],
    "its QP-only shop row is pruned too",
  );
});

test("hydrating a JP snapshot keeps the server's localized event metadata", async () => {
  const st = fresh();
  st.load(null, {
    events: [fullSnapshot(3)],
    servers: { JP: [{ id: 3 }], NA: [{ id: 3, name: "NA Event 3", startedAt: 222 }] },
  });
  assert.equal(st._servers.NA[0].event.name, "NA Event 3");

  stubFetch({ "3": fullSnapshot(3) });
  await st._fetchSnapshot(3);

  assert.equal(st._servers.NA[0].event.name, "NA Event 3", "the NA name survives the JP payload hydrate");
  assert.equal(st._servers.NA[0].event.startedAt, 222);
  assert.equal(st._servers.NA[0].event.id, 3);
});

test("selectEventByServer switches the server and then selects the event", async () => {
  const st = fresh();
  st.load(null, { events: [fullSnapshot(1), fullSnapshot(3)], servers: { JP: [{ id: 1 }], NA: [{ id: 3 }] } });
  st.initialized = true; // the index fetch is not part of this test
  stubFetch({ "1": fullSnapshot(1), "3": fullSnapshot(3) });

  await st.selectEventByServer("NA", 3);

  assert.equal(st.server(), "NA");
  assert.equal(st.selectedEventId, 3);
  assert.equal(st.activeEvent().event.id, 3);
});

test("plan box edits bump revision without invalidating snapshotRevision or untouched sub-maps", () => {
  const st = fresh();
  st.load(null, { events: [fullSnapshot(1)] });
  const snapRevBefore = st.snapshotRevision;
  const revBefore = st.revision;
  const reqRefBefore = st._rawActivePlan().requires;
  const cqRefBefore = st._rawActivePlan().currencyQuest;

  st.setHeld(500, 12);
  assert.equal(st.snapshotRevision, snapRevBefore, "typing Held does not bump snapshotRevision");
  assert.equal(st.revision, revBefore + 1, "typing Held still bumps revision for calc race guard");
  assert.equal(st.heldOf(500), 12);
  assert.equal(st._rawActivePlan().requires, reqRefBefore, "untouched requires reference stays stable");
  assert.equal(st._rawActivePlan().currencyQuest, cqRefBefore, "untouched currencyQuest reference stays stable");
});

test("calculate returns cleanly on a thin index entry without throwing or running legacy", async () => {
  const st = fresh();
  st.load(null, { events: [thinSnapshot(1)] });

  assert.deepEqual(st.itemsFor(500), []);
  await st.calculate();

  assert.equal(st.calculating, false);
  assert.equal(st.resultsVisible, false);
  assert.equal(st.farmResult, null);
  assert.equal(st.legacyResult, null);
});

test("calculate is a no-op while loadingIndex is true and does not run legacy fallback", async () => {
  const st = fresh();
  st.loadingIndex = true;
  let legacyCalls = 0;
  st._calculateLegacy = async () => {
    legacyCalls += 1;
  };

  await st.calculate();

  assert.equal(legacyCalls, 0);
  assert.equal(st.calculating, false);
  assert.equal(st.resultsVisible, false);
});
