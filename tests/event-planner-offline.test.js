import { test } from "node:test";
import assert from "node:assert/strict";

/* A failed snapshot fetch during a switch must not commit a thin selection: EventPlanner keeps
   the previous event/server and returns false so the caller (event-lazy.js) resets the selector. */

const EVENTS = [
  { event: { id: 80639, name: "Event A" }, hasCombo: false, hasRaids: false },
  { event: { id: 80630, name: "Event B" }, hasCombo: false, hasRaids: false },
];

function fakeStorage() {
  const data = new Map();
  return {
    getItem: (key) => (data.has(key) ? data.get(key) : null),
    setItem: (key, value) => data.set(key, String(value)),
  };
}

async function plannerWith(data) {
  globalThis.localStorage = fakeStorage();
  const { EventPlanner } = await import("../src/scripts/event-planner.js");
  EventPlanner._initialized = false;
  EventPlanner.load(null, data);
  EventPlanner._fetchSnapshot = () => Promise.reject(new Error("offline"));
  return EventPlanner;
}

test("selectAsync keeps the previous event when the snapshot fetch rejects", async () => {
  const planner = await plannerWith({ events: EVENTS });
  const before = planner.state.selectedEventId;
  assert.equal(before, 80639, "the newest listed event is the default selection");

  const moved = await planner.selectAsync(80630);

  assert.equal(moved, false, "a failed snapshot must not commit the switch");
  assert.equal(planner.state.selectedEventId, before, "the previous selection is preserved");
});

test("setServerAsync keeps the previous server when the snapshot fetch rejects", async () => {
  const planner = await plannerWith({
    events: EVENTS,
    servers: { JP: [{ id: 80639, name: "Event A" }], NA: [{ id: 80630, name: "Event B" }] },
  });
  assert.equal(planner.server(), "JP");

  const moved = await planner.setServerAsync("NA");

  assert.equal(moved, false, "a failed snapshot must not commit the server switch");
  assert.equal(planner.server(), "JP", "the previous server is preserved");
  assert.equal(planner.state.selectedEventId, 80639, "the previous event is preserved");
});

const THIN_EVENTS = Array.from({ length: 10 }, (_, i) => ({
  event: { id: 80000 + i, name: `Event ${i}` },
  hasCombo: false,
  hasRaids: false,
}));

function fullSnapshot(id) {
  return {
    event: { id, name: `Event ${id - 80000}` },
    hasCombo: false,
    hasRaids: false,
    currencies: [{ id: 1, name: "Gold" }],
    items: [],
    trades: [],
    farm: { quests: [], raids: [] },
  };
}

test("LRU eviction restores the thin stub, keeps the active event, and refetches on switch", async () => {
  globalThis.localStorage = fakeStorage();
  const fetchCounts = new Map();
  globalThis.fetch = async (url) => {
    const id = Number(/events\/(\d+)\.json/.exec(String(url))[1]);
    fetchCounts.set(id, (fetchCounts.get(id) || 0) + 1);
    return { ok: true, status: 200, json: async () => fullSnapshot(id) };
  };
  // Fresh module instance: the offline tests above overwrite the shared singleton's _fetchSnapshot.
  const { EventPlanner } = await import("../src/scripts/event-planner.js?lru=1");
  EventPlanner.load(null, { events: THIN_EVENTS });
  assert.equal(EventPlanner.state.selectedEventId, 80000, "the newest listed event is the default selection");

  for (let id = 80001; id <= 80009; id++) await EventPlanner._fetchSnapshot(id);

  assert.equal(EventPlanner._snapshotCache.size, 8, "the snapshot cache is capped");
  assert.equal(EventPlanner._snapshotCache.has("80001"), false, "the oldest entry is evicted");
  assert.equal(EventPlanner._hasFullSnapshot(80001), false, "an evicted event falls back to its thin stub");
  assert.equal(EventPlanner._hasFullSnapshot(80009), true, "the newest entry keeps its payload");

  await EventPlanner._fetchSnapshot(80000);
  assert.equal(EventPlanner._snapshotCache.has("80000"), true, "the active event is never evicted");
  assert.equal(EventPlanner._snapshotCache.size, 8);

  assert.equal(fetchCounts.get(80001), 1);
  assert.equal(await EventPlanner.selectAsync(80001), true, "an evicted event refetches cleanly on switch");
  assert.equal(fetchCounts.get(80001), 2, "the switch refetched the evicted snapshot");
  assert.equal(EventPlanner._hasFullSnapshot(80001), true);
});
