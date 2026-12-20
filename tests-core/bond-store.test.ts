import { test } from "vitest";
import assert from "node:assert/strict";

import { BondState } from "#stores/bond.svelte";
import { computeBondPartyResults, Quest } from "#core/domain";
import { ServantFilters } from "#core/servant-filters";
import { fakeLocalStorage, doc } from "./setup-dom";

const KEY = "fgo_bond_calculator_data";

function fresh(): BondState {
  fakeLocalStorage.clear();
  doc.documentElement.dataset = {};
  return new BondState();
}

function seed(raw: unknown): void {
  fakeLocalStorage.setItem(KEY, typeof raw === "string" ? raw : JSON.stringify(raw));
}

test("migrates legacy selectedQuest / questSub / type maxbond", () => {
  const s = fresh();
  seed({
    selectedQuest: "gd100",
    questSub: "fq83",
    slots: [{ servantId: "001", type: "maxbond", bondNeeded: 1234 }],
  });
  s.init();

  assert.equal(s.questMain, "gd");
  assert.equal(s.questClass, "all");
  assert.equal(s.questDiff, "9");
  assert.equal(s.customRecLv, 83);
  assert.equal(s.slots[0].maxBond, true);
  assert.equal(s.slots[0].bond15, true);
  assert.equal(s.slots[0].bondNeeded, 1234);
  assert.equal(s.slots.length, 6);
});

test("grand is stripped outside Grand Duel and kept inside it", () => {
  const s = fresh();
  seed({ questMain: "fq", slots: [{ servantId: "001", grand: true, ces: ["9308100", "9308101"] }] });
  s.init();
  assert.equal(s.slots[0].grand, false);
  assert.equal(s.slots[0].ces.length, 1);

  const s2 = fresh();
  seed({
    questMain: "gd",
    questClass: "saber",
    slots: [{ servantId: "001", grand: true, ces: ["9308100", "9308101"] }],
  });
  s2.init();
  assert.equal(s2.slots[0].grand, true);
  assert.equal(s2.slots[0].ces.length, 2);
});

test("corrupt JSON is parked under _corrupt_backup and the party falls back to fresh", () => {
  const s = fresh();
  seed("{ this is not json");
  s.init();
  assert.equal(fakeLocalStorage.getItem(`${KEY}_corrupt_backup`), "{ this is not json");
  assert.equal(
    s.slots.every((slot) => slot.servantId === null),
    true,
  );
  assert.equal(s.questMain, "fq");
});

test("parties park and swap between Free Quest and Grand Duel classes", () => {
  const s = fresh();
  s.setQuestFamily("fq");
  s.setServant(0, "001", null);

  s.setQuestFamily("gd");
  assert.equal(s.slots[0].servantId, null);
  s.setServant(0, "002", null);

  s.setQuestClass("0100");
  assert.equal(s.slots[0].servantId, null);
  s.setServant(0, "003", null);

  s.setQuestFamily("fq");
  assert.equal(s.slots[0].servantId, "001");

  s.setQuestFamily("gd");
  assert.equal(s.slots[0].servantId, "003");
  s.setQuestClass("all");
  assert.equal(s.slots[0].servantId, "002");
});

test("swapSlots moves servants and their essences together", () => {
  const s = fresh();
  s.setServant(0, "001", null);
  s.setSlotCE(0, 0, "9308100");
  s.setServant(3, "004", null);
  s.setSlotCE(3, 0, "9308101");

  s.swapSlots(0, 3);

  assert.equal(s.slots[0].servantId, "004");
  assert.deepEqual(s.slots[0].ces, ["9308101"]);
  assert.equal(s.slots[3].servantId, "001");
  assert.deepEqual(s.slots[3].ces, ["9308100"]);
});

test("setSlotBondNeeded ignores garbage on input but clamps on commit", () => {
  const s = fresh();
  s.setServant(0, "001", null);
  s.setSlotBondNeeded(0, "1000");
  assert.equal(s.slots[0].bondNeeded, 1000);

  s.setSlotBondNeeded(0, "abc");
  assert.equal(s.slots[0].bondNeeded, 1000, "input keeps the typed value");

  s.setSlotBondNeeded(0, "abc", true);
  assert.equal(s.slots[0].bondNeeded, 0, "commit clamps garbage to 0");

  s.setSlotBondNeeded(0, "99999999", true);
  assert.equal(s.slots[0].bondNeeded, 9999999);
});

test("Grand Duel class lock narrows the picker to the party's classes", () => {
  const s = fresh();
  s.setQuestFamily("gd");

  s.setQuestClass("all");
  assert.equal(Quest.classIds(s.questClass), null, "'all' locks nothing");

  s.setQuestClass("0100");
  const lock = Quest.classIds(s.questClass);
  assert.deepEqual(lock, ["0100"]);
  assert.deepEqual(ServantFilters.effectiveClassIds({ lockedClasses: lock }), ["0100"]);
  assert.deepEqual(
    ServantFilters.effectiveClassIds({ classFilters: ["0101"], lockedClasses: lock }),
    ["0100"],
    "a pick carried over from another class is ignored, not honoured",
  );

  s.setQuestClass("extra");
  assert.equal(Quest.classIds(s.questClass)!.length > 1, true, "a group lock spans its classes");
});

test("_ceBonusText names a grouped flat-bonus CE by its flat points, not its 0% rate", () => {
  const s = fresh();
  const ce = { bonus: 0, flatBonus: 50, traitGroups: [], traits: [] };
  assert.equal(s._ceBonusText(ce, { groupId: "9308100" }, false), "+50 pts All");
});

test("_ceBonusText formats non-group flatBonus CE and grouped traited CE uniformly", () => {
  const s = fresh();
  assert.equal(s._ceBonusText({ bonus: 0, flatBonus: 50, traits: [] }, "ceFlat", false), "+50 pts All");
  const groupedTraited = { isGroup: true, bonus: 10, flatBonus: 0, traitGroups: [], traits: ["2883"] };
  assert.equal(s._ceBonusText(groupedTraited, { groupId: "9308100" }, false), "+10% Fate/stay night");
});

test("_ceBonusText appends alsoMatch traits for traitGroups, traits, and alsoMatch-only CEs", () => {
  const s = fresh();
  assert.equal(
    s._ceBonusText(
      { bonus: 5, flatBonus: 0, traitGroups: [["0100"]], traits: [], alsoMatch: ["2801200"] },
      "ce1",
      false,
    ),
    "+5% Class Saber or Solomon",
  );
  assert.equal(
    s._ceBonusText(
      { bonus: 5, flatBonus: 0, traitGroups: [], traits: ["0002"], alsoMatch: ["2801200"] },
      "ce2",
      false,
    ),
    "+5% Gender Female or Solomon",
  );
  assert.equal(
    s._ceBonusText({ bonus: 5, flatBonus: 0, traitGroups: [], traits: [], alsoMatch: ["2801200"] }, "ce3", false),
    "+5% Solomon",
  );
});

test("setSlotType restores bond15 for Lv.15 slots returning from support and leaves Lv.14 false", () => {
  const s = fresh();
  s.setServant(0, "001", null);
  s.setSlotBondLevel(0, 15);
  s.setSlotMaxBond(0, true);
  assert.equal(s.slots[0].bond15, true);
  s.setSlotType(0, "support");
  assert.equal(s.slots[0].bond15, false);
  assert.equal(s.slots[0].maxBond, false);
  s.setSlotType(0, "normal");
  assert.equal(s.slots[0].bond15, true);
  assert.equal(s.slots[0].maxBond, false);

  s.setServant(1, "002", null);
  s.setSlotBondLevel(1, 14);
  assert.equal(s.slots[1].bond15, false);
  s.setSlotType(1, "support");
  s.setSlotType(1, "normal");
  assert.equal(s.slots[1].bond15, false);
});

test("calculate prices the party the same way computeBondPartyResults does", () => {
  const s = fresh();
  s.setServant(0, "001", null);
  s.setSlotBondNeeded(0, "1000");
  s.calculate();

  assert.equal(s.resultsVisible, true);
  assert.equal(s.resultApPerRun, 22);
  assert.equal(s.slotResults.length, 1);

  const expected = computeBondPartyResults({
    bondPerRun: 855,
    teapotStock: 0,
    maxBondBonus: 0,
    maxBondServants: [],
    frontlineSupports: [],
    partyPool: [],
    ceMap: {},
    slots: [
      {
        index: 0,
        servantId: "001",
        bondNeeded: 1000,
        bondLevel: 0,
        targetLevel: 1,
        isFrontline: true,
        name: "001",
        image: null,
        altImage: null,
        altName: null,
        traits: [],
        growth: null,
      },
    ],
  });

  assert.deepEqual(s.slotResults, expected.slotResults);
});

test("computeBondPartyResults applies flatBonus on non-group CEs", () => {
  const ce = {
    id: "9900010",
    name: "Flat Test CE",
    bonus: 0,
    supportBonus: 0,
    flatBonus: 50,
    traits: [],
    traitGroups: [],
    alsoMatch: [],
    isGroup: false,
    image: "",
    thumbImage: "",
  };
  const res = computeBondPartyResults({
    bondPerRun: 1000,
    teapotStock: 0,
    maxBondBonus: 0,
    maxBondServants: [],
    frontlineSupports: [],
    partyPool: [{ entry: "9900010", isSupport: false }],
    ceMap: { "9900010": ce },
    slots: [
      {
        index: 0,
        servantId: "001",
        bondNeeded: 2100,
        bondLevel: 0,
        targetLevel: 1,
        isFrontline: false,
        name: "001",
        image: null,
        altImage: null,
        altName: null,
        traits: [],
        growth: null,
      },
    ],
  });

  assert.equal(res.slotResults.length, 1);
  assert.equal(res.slotResults[0].effectiveBond, 1050);
  assert.equal(res.slotResults[0].appliedCEs.length, 1);
  assert.equal(res.slotResults[0].appliedCEs[0].isFlatBonus, true);
  assert.equal(res.slotResults[0].appliedCEs[0].flatBonus, 50);
});
