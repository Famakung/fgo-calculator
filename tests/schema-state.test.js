import { test, after } from "node:test";
import assert from "node:assert/strict";
import { Schema, Validator, STORAGE_SCHEMA_VERSION } from "../src/scripts/domain.js";
import { Persistence, StateManager } from "../src/scripts/state.js";
import { STORAGE_KEY } from "../src/scripts/constants.js";

/* Map-backed localStorage; state.js Persistence only touches getItem/setItem/removeItem. */
const blobs = new Map();
const realLocalStorage = globalThis.localStorage;
globalThis.localStorage = {
  getItem: (key) => (blobs.has(key) ? blobs.get(key) : null),
  setItem: (key, value) => blobs.set(key, String(value)),
  removeItem: (key) => blobs.delete(key),
};

after(() => {
  globalThis.localStorage = realLocalStorage;
});

/* --- Validator.clamp ------------------------------------------------------ */

test("clamp maps every non-numeric input to min, even with a negative min", () => {
  const hostile = ["", "   ", null, undefined, true, false, {}, [], [7], "12abc", "10px", NaN, () => 3];
  for (const value of hostile) {
    assert.equal(Validator.clamp(value, -5, 5), -5, `clamp(${String(value)}, -5, 5)`);
    assert.equal(Validator.clamp(value, 0, 5), 0, `clamp(${String(value)}, 0, 5)`);
  }
});

test("clamp keeps numbers and numeric strings, including scientific notation and whitespace", () => {
  assert.equal(Validator.clamp(" 42 ", 0, 100), 42);
  assert.equal(Validator.clamp("1e3", 0, 999999), 1000);
  assert.equal(Validator.clamp("3.7", 0, 5), 3.7);
  assert.equal(Validator.clamp(-3, 0, 5), 0);
  assert.equal(Validator.clamp(9, 0, 5), 5);
  assert.equal(Validator.clamp(0, 0, 5), 0);
});

test("clamp bounds infinity without mapping it to min or zero", () => {
  assert.equal(Validator.clamp(Infinity, 0, 5), 5);
  assert.equal(Validator.clamp("Infinity", 0, 5), 5);
  assert.equal(Validator.clamp("1e999", 0, 5), 5);
  assert.equal(Validator.clamp(-Infinity, 0, 5), 0);
  assert.equal(Validator.clamp("-Infinity", 0, 5), 0);
});

test("clamp normalizes signed zero to positive zero", () => {
  assert.ok(Object.is(Validator.clamp("-0", -5, 5), 0), "-0 at a negative bound");
  assert.ok(Object.is(Validator.clamp(-0, 0, 5), 0), "-0 number");
  assert.ok(Object.is(Validator.clamp("-0", 0, 5), 0), "-0 string");
});

test("validate clamps through each schema bound", () => {
  assert.equal(Validator.validate("5", Schema.tier.Have), 5);
  assert.equal(Validator.validate(-1, Schema.baseDrop), 0);
  assert.equal(Validator.validate(999999, Schema.tier.Bonus), 1000);
  assert.equal(Validator.validate(1, Schema.ceEquipLimit), 1);
  assert.equal(Validator.validate("nope", Schema.primaryMultiplier), 100);
});

/* --- Validator.validateStorageData ---------------------------------------- */

test("validateStorageData rejects non-objects and arrays", () => {
  for (const junk of [null, undefined, "nope", 42, true, []]) {
    assert.equal(Validator.validateStorageData(junk), null, `validateStorageData(${String(junk)})`);
  }
});

test("validateStorageData keeps allowed numeric keys, preserves 0, drops unknown and invalid values", () => {
  const out = Validator.validateStorageData({
    _v: 1,
    bronzeNeed: 0,
    goldHave: "42",
    baseDrop: 3,
    evil: 9,
    silverNeed: true,
    goldNeed: "12abc",
    bronzeHave: "",
    primaryMultiplier: 1e9,
  });
  assert.deepEqual(out, {
    bronzeNeed: 0,
    goldHave: 42,
    baseDrop: 3,
    primaryMultiplier: 1e9,
  });
  assert.equal(Object.hasOwn(out, "_v"), false, "_v is not a stored field");
  assert.equal(Object.hasOwn(out, "evil"), false, "unknown keys are dropped");
});

test("validateStorageData accepts legacy unversioned and _v === 1 payloads, refuses any other version", () => {
  assert.deepEqual(Validator.validateStorageData({ bronzeNeed: 3 }), { bronzeNeed: 3 });
  assert.deepEqual(Validator.validateStorageData({ _v: 1, bronzeNeed: 3 }), { bronzeNeed: 3 });
  for (const version of [2, 0, -1, "1", null, true, {}]) {
    assert.equal(Validator.validateStorageData({ _v: version, bronzeNeed: 3 }), null, `_v ${JSON.stringify(version)}`);
  }
});

/* --- Persistence ---------------------------------------------------------- */

test("save writes _v and load round-trips the sanitized state", () => {
  blobs.clear();
  const state = StateManager.createInitial();
  state.tiers.bronze.need = 42;
  state.tiers.gold.have = 7;
  state.baseDrop = 5;
  state.primaryMultiplier = 2000;

  assert.equal(Persistence.save(state), true);
  const raw = JSON.parse(blobs.get(STORAGE_KEY));
  assert.equal(raw._v, STORAGE_SCHEMA_VERSION);
  assert.equal(raw.bronzeNeed, 42);

  const loaded = Persistence.load();
  assert.equal(loaded.tiers.bronze.need, 42);
  assert.equal(loaded.tiers.gold.have, 7);
  assert.equal(loaded.baseDrop, 5);
  assert.equal(loaded.primaryMultiplier, 2000);
});

test("load accepts a legacy unversioned payload", () => {
  blobs.clear();
  blobs.set(STORAGE_KEY, JSON.stringify({ bronzeNeed: 3, baseDrop: 2 }));
  const loaded = Persistence.load();
  assert.equal(loaded.tiers.bronze.need, 3);
  assert.equal(loaded.baseDrop, 2);
  assert.equal(loaded.tiers.gold.need, 0, "missing fields fall back to defaults");
});

test("load refuses an unknown or mistyped _v", () => {
  for (const version of [2, "1", null]) {
    blobs.clear();
    blobs.set(STORAGE_KEY, JSON.stringify({ _v: version, bronzeNeed: 3 }));
    assert.equal(Persistence.load(), null, `_v ${JSON.stringify(version)}`);
  }
});

test("load copies a corrupt payload to _corrupt_backup and returns null", () => {
  blobs.clear();
  blobs.set(STORAGE_KEY, "{not json");
  assert.equal(Persistence.load(), null);
  assert.equal(blobs.get(`${STORAGE_KEY}_corrupt_backup`), "{not json");
});
