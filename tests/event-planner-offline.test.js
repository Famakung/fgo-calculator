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
