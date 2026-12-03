import { test } from "node:test";
import assert from "node:assert/strict";
import { BondLevelCalculator, computeBondPartyResults } from "../src/scripts/domain/bond.js";
import { CEById } from "../src/scripts/ce-data.js";

const groupCE = CEById.get("9308100");

function slot(traits, index) {
  return {
    index,
    servantId: `900${index}`,
    name: `S${index}`,
    traits,
    isFrontline: false,
    growth: [100, 100, 100],
    bondLevel: 0,
    targetLevel: 1,
    bondNeeded: 100,
  };
}

test("a group CE with traits pays only servants matching that trait", () => {
  assert.ok(groupCE && groupCE.isGroup, "9308100 must be a group CE");
  assert.deepEqual(groupCE.traits, ["2883"]);

  const { slotResults } = computeBondPartyResults({
    bondPerRun: 100,
    partyPool: [{ entry: { groupId: "9308100", optionId: "9308100" }, isSupport: false }],
    ceMap: { 9308100: groupCE },
    slots: [slot(["2883"], 0), slot(["0001"], 1)],
  });

  const [matched, unmatched] = slotResults;
  assert.equal(matched.ceBonus, 10, "matching servant receives the group CE bonus");
  assert.equal(matched.effectiveBond, 110);
  assert.ok(matched.appliedCEs.some((ce) => ce.id === "9308100"));

  assert.equal(unmatched.ceBonus, 0, "non-matching servant receives no bonus");
  assert.equal(unmatched.effectiveBond, 100);
  assert.ok(!unmatched.appliedCEs.some((ce) => ce.id === "9308100"));
});

test("a short growth table never yields NaN rows", () => {
  const plan = BondLevelCalculator.plan({ growth: [100, 100], current: 0, target: 3, bondPerRun: 50 });
  assert.ok(
    plan.rows.every((row) => Number.isFinite(row.runs)),
    "every row run count must be finite",
  );
  assert.ok(Number.isFinite(plan.total), "total must be finite");
});
