import { test, describe } from "node:test";
import assert from "node:assert/strict";
import { BOND_CONSTANTS, BOND_STORAGE_KEY } from "../src/scripts/constants.js";

/* saveState() only needs a Map-backed localStorage, and _commitSlotBond() only touches `state.slots`
   and `elements`, so BondApp runs here without a DOM. */
const blobs = new Map();
globalThis.localStorage = {
  getItem: (key) => (blobs.has(key) ? blobs.get(key) : null),
  setItem: (key, value) => blobs.set(key, String(value)),
  removeItem: (key) => blobs.delete(key),
};

const { BondApp } = await import("../src/scripts/bond-app.js");

function normalSlot(overrides = {}) {
  return { servantId: "001", bondNeeded: 0, type: "normal", maxBond: false, ces: [], ...overrides };
}

function setup(slotData, value) {
  blobs.clear();
  BondApp.state = { slots: [slotData] };
  BondApp.elements = { slotBond_0: { value } };
}

const saved = () => {
  const raw = blobs.get(BOND_STORAGE_KEY);
  return raw === undefined ? undefined : JSON.parse(raw);
};

describe("_commitSlotBond immediate persistence", () => {
  test("writes the typed figure into state and localStorage", () => {
    setup(normalSlot(), "1000");
    BondApp._commitSlotBond(0);
    assert.equal(BondApp.state.slots[0].bondNeeded, 1000);
    assert.equal(saved().slots[0].bondNeeded, 1000);
  });

  test("empty and non-numeric resolve to 0, negatives and overflows clamp", () => {
    for (const [typed, expected] of [
      ["", 0],
      ["abc", 0],
      ["-5", 0],
      ["999999999", BOND_CONSTANTS.MAX_BOND_NEEDED],
    ]) {
      setup(normalSlot(), typed);
      BondApp._commitSlotBond(0);
      assert.equal(BondApp.state.slots[0].bondNeeded, expected, `${JSON.stringify(typed)} -> ${expected}`);
    }
  });

  test("writeBack false leaves the box untouched while the input handler runs", () => {
    setup(normalSlot(), "-5");
    BondApp._commitSlotBond(0);
    assert.equal(BondApp.elements.slotBond_0.value, "-5");
    assert.equal(BondApp.state.slots[0].bondNeeded, 0);
  });

  test("writeBack true normalizes the displayed value to the clamped figure", () => {
    setup(normalSlot(), "-5");
    BondApp._commitSlotBond(0, { writeBack: true });
    assert.equal(BondApp.elements.slotBond_0.value, "0");

    setup(normalSlot(), "12345");
    BondApp._commitSlotBond(0, { writeBack: true });
    assert.equal(BondApp.elements.slotBond_0.value, "12345");
  });

  test("max bond and support slots are ignored without mutating or throwing", () => {
    for (const overrides of [{ maxBond: true }, { type: "support" }]) {
      setup(normalSlot(overrides), "500");
      BondApp._commitSlotBond(0);
      assert.equal(BondApp.state.slots[0].bondNeeded, 0, JSON.stringify(overrides));
      assert.equal(saved(), undefined, "an ignored slot is never saved");

      setup(normalSlot(overrides), "500");
      assert.doesNotThrow(() => BondApp._commitSlotBond(0, { writeBack: true }));
      assert.equal(BondApp.elements.slotBond_0.value, "500");
    }
  });

  test("a missing slot or input is ignored", () => {
    BondApp.state = { slots: [] };
    BondApp.elements = {};
    assert.doesNotThrow(() => BondApp._commitSlotBond(0));
    assert.doesNotThrow(() => BondApp._commitSlotBond(9));
  });
});
