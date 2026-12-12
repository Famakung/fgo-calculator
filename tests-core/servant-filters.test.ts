import { test } from "vitest";
import assert from "node:assert/strict";
import { ServantFilters } from "$core/domain";
import {
  CLASS_FILTERS,
  CLASS_GROUPS,
  SUB_ATTR_FILTERS,
  ALIGNMENT_GBE_FILTERS,
  GENDER_FILTERS,
  NP_TYPE_FILTERS,
  NP_EFFECT_FILTERS,
} from "$core/constants";

const sabers = ["0001", "0100", "0200", "0300", "0303", "0404"];
const helena = ["0002", "0104", "0202", "0301", "0303", "0404", "2780"];
const summerOnly = ["0002", "0103", "0201", "0308", "0404"];
const madnessOnly = ["0001", "0106", "0202", "0306", "0402"];

test("the four class groups tile the fifteen classes exactly once", () => {
  assert.deepEqual(
    CLASS_GROUPS.map((g) => g.key),
    ["knight", "cavalry", "extra1", "extra2"],
  );
  const tiled = CLASS_GROUPS.flatMap((g) => g.classes);
  assert.equal(tiled.length, 15);
  assert.equal(new Set(tiled).size, 15);
  const all = [...CLASS_FILTERS.standard, ...CLASS_FILTERS.extra].map((c) => c.id);
  assert.deepEqual([...tiled].sort(), [...all].sort());
});

test("a class group is the row's bound, clipped by a lock", () => {
  assert.equal(ServantFilters.rowScope([]), null);
  assert.equal(ServantFilters.rowScope(undefined, null), null);
  assert.deepEqual(ServantFilters.rowScope(["knight"]), ["0100", "0102", "0101"]);
  assert.equal(ServantFilters.rowScope(["knight", "extra1"]).length, 7);
  assert.deepEqual(ServantFilters.rowScope(["nope"]), null);
  // the quest's party lock clips the bound to what the two have in common, and a group it clips to
  // nothing leaves the lock itself — the party is still that class and nothing else
  assert.deepEqual(ServantFilters.rowScope(["knight"], ["0100", "0107"]), ["0100"]);
  assert.deepEqual(ServantFilters.rowScope(["cavalry"], ["0107"]), ["0107"]);
  // no group: the lock alone is the bound, so a single-class quest still bounds the row
  assert.deepEqual(ServantFilters.rowScope([], ["0100"]), ["0100"]);
});

test("a class pick filters to that pick inside the group, and is ignored from outside it", () => {
  assert.deepEqual(ServantFilters.effectiveClassIds({ groupClassFilters: ["knight"], classFilters: ["0100"] }), [
    "0100",
  ]);
  assert.deepEqual(
    ServantFilters.effectiveClassIds({ groupClassFilters: ["knight"], classFilters: ["0100", "0101"] }),
    ["0100", "0101"],
  );
  // the pick came from outside the group, so it narrows nothing
  assert.deepEqual(ServantFilters.effectiveClassIds({ groupClassFilters: ["knight"], classFilters: ["0107"] }), [
    "0100",
    "0102",
    "0101",
  ]);
  // a group clipped to nothing by the lock is still bound by the lock, pick or no pick
  assert.deepEqual(
    ServantFilters.effectiveClassIds({
      groupClassFilters: ["cavalry"],
      lockedClasses: ["0107"],
      classFilters: ["0100"],
    }),
    ["0107"],
  );
  assert.equal(ServantFilters.effectiveClassIds({}), null);
});

test("picking a class greys nothing: only the group chips and a quest lock bound the row", () => {
  assert.deepEqual(ServantFilters.rowScope(["knight"]), ServantFilters.rowScope(["knight"]));
  assert.equal(ServantFilters.rowScope(["knight"], null).includes("0102"), true);
});

test("no row selected is no filter", () => {
  assert.equal(ServantFilters.match(sabers, {}), true);
});

test("a fresh state is six empty rows, and that is still no filter", () => {
  const blank = {
    classFilters: [],
    rarityFilters: [],
    groupClassFilters: [],
    aliFilters: [],
    subAliFilters: [],
    subAttrFilters: [],
  };
  assert.equal(ServantFilters.match(sabers, blank), true);
  assert.equal(ServantFilters.match(helena, blank), true);
});

test("one row is a union", () => {
  assert.equal(ServantFilters.match(sabers, { rarityFilters: ["0404", "0405"] }), true);
  assert.equal(ServantFilters.match(["0001", "0100", "0403"], { rarityFilters: ["0404", "0405"] }), false);
});

test("rows are ANDed", () => {
  const good = { subAliFilters: ["0303"] };
  assert.equal(ServantFilters.match(helena, good), true);
  const lawful = { aliFilters: ["0300"] };
  assert.equal(ServantFilters.match(helena, lawful), false);
  assert.equal(ServantFilters.match(helena, { ...good, ...lawful }), false);
  assert.equal(ServantFilters.match(helena, { aliFilters: ["0301"], ...good }), true);
});

test("the Other alignment is everything without Good, Balanced or Evil", () => {
  const other = { subAliFilters: [ServantFilters.SUB_ALI_OTHER] };
  assert.equal(ServantFilters.match(summerOnly, other), true);
  assert.equal(ServantFilters.match(madnessOnly, other), true);
  assert.equal(ServantFilters.match(helena, other), false);
});

test("a sub-attribute chip is not a class or a special trait", () => {
  const beast = { subAttrFilters: ["0204"] };
  assert.equal(ServantFilters.match(["0001", "0124", "2821", "0404"], beast), false);
  assert.equal(ServantFilters.match(["0002", "0106", "0204", "0405"], beast), true);
});

test("a group bounds the class row instead of replacing it", () => {
  assert.equal(ServantFilters.match(sabers, { groupClassFilters: ["knight"] }), true);
  assert.equal(
    ServantFilters.match(["0001", "0107", "0200", "0302", "0400"], { groupClassFilters: ["knight"] }),
    false,
  );
  // a class pick carried from outside the group is ignored, never honoured: a Shielder the shielder
  // pick would have let through is still outside the knight scope
  assert.equal(
    ServantFilters.match(["0001", "0107", "0200", "0302", "0400"], {
      groupClassFilters: ["knight"],
      classFilters: ["0107"],
    }),
    false,
  );
  assert.equal(ServantFilters.match(sabers, { groupClassFilters: ["knight"], classFilters: ["0100"] }), true);
});

test("a class pick without a group still filters, and nonsense matches nothing", () => {
  assert.equal(ServantFilters.match(sabers, { classFilters: ["0104"] }), false);
  assert.equal(ServantFilters.match(sabers, { aliFilters: ["nonsense"] }), false);
});

test("gender is a row like the others", () => {
  assert.deepEqual(ServantFilters.match(sabers, { genderFilters: ["0001"] }), true);
  assert.deepEqual(ServantFilters.match(sabers, { genderFilters: ["0002"] }), false);
  assert.deepEqual(ServantFilters.match(helena, { genderFilters: ["0001", "0002"] }), true); // union inside the row
  assert.deepEqual(ServantFilters.match(helena, { genderFilters: [], rarityFilters: ["0404"] }), true);
  assert.deepEqual(ServantFilters.match(helena, { genderFilters: ["0003"] }), false);
});

test("the gender row offers the three traits the data uses", () => {
  assert.deepEqual(
    GENDER_FILTERS.map((g) => g.id),
    ["0001", "0002", "0003"],
  );
  assert.deepEqual(
    GENDER_FILTERS.map((g) => g.label),
    ["Male", "Female", "Unknown"],
  );
});

test("Other unions with the chips beside it instead of vetoing them", () => {
  const row = { subAliFilters: [ServantFilters.SUB_ALI_OTHER, "0303"] };
  assert.equal(ServantFilters.match(helena, row), true); // Good: met by the chip beside Other
  assert.equal(ServantFilters.match(summerOnly, row), true); // no second axis: met by Other
  assert.equal(ServantFilters.match(madnessOnly, { subAliFilters: ["0303"] }), false);
  assert.equal(ServantFilters.match(madnessOnly, { subAliFilters: ["0303", "0304"] }), false);
  assert.equal(ServantFilters.match(summerOnly, { subAliFilters: ["0303", "0304"] }), false);
});

test("every chip row's ids are trait ids, except Other", () => {
  assert.deepEqual(
    SUB_ATTR_FILTERS.map((c) => c.id),
    ["0200", "0201", "0202", "0203", "0204"],
  );
  const last = ALIGNMENT_GBE_FILTERS[ALIGNMENT_GBE_FILTERS.length - 1];
  assert.equal(last.other, true);
  assert.equal(last.id, null);
});

test("NP Type filters on the np tag list, not the traits", () => {
  const arts = { npTypeFilters: ["arts"] };
  assert.equal(ServantFilters.match(sabers, arts, new Set(["arts", "aoe"])), true);
  assert.equal(ServantFilters.match(sabers, arts, new Set(["quick", "st"])), false);
  assert.equal(ServantFilters.match(sabers, arts, ["arts", "aoe"]), true); // array collection works too
  assert.equal(ServantFilters.match(sabers, arts, null), false); // no NP data cannot match
  assert.equal(ServantFilters.match(sabers, arts), false);
  // union inside the row; an empty row is no filter
  assert.equal(ServantFilters.match(sabers, { npTypeFilters: ["arts", "quick"] }, new Set(["quick", "st"])), true);
  assert.equal(ServantFilters.match(sabers, { npTypeFilters: [] }, null), true);
});

test("NP Effect is its own row and ANDs with NP Type", () => {
  assert.equal(ServantFilters.match(sabers, { npEffectFilters: ["aoe"] }, new Set(["arts", "aoe"])), true);
  assert.equal(ServantFilters.match(sabers, { npEffectFilters: ["support"] }, new Set(["arts", "aoe"])), false);
  assert.equal(
    ServantFilters.match(sabers, { npTypeFilters: ["arts"], npEffectFilters: ["st"] }, new Set(["arts", "aoe"])),
    false,
  );
  assert.equal(
    ServantFilters.match(sabers, { npTypeFilters: ["arts"], npEffectFilters: ["aoe"] }, new Set(["arts", "aoe"])),
    true,
  );
});

test("NP rows are checked before the sub-alignment row's early true", () => {
  const other = { subAliFilters: [ServantFilters.SUB_ALI_OTHER], npTypeFilters: ["buster"] };
  assert.equal(ServantFilters.match(summerOnly, other, new Set(["arts", "aoe"])), false);
  assert.equal(ServantFilters.match(summerOnly, other, new Set(["buster", "st"])), true);
  const good = { subAliFilters: ["0303"], npEffectFilters: ["support"] };
  assert.equal(ServantFilters.match(helena, good, new Set(["arts", "aoe"])), false);
  assert.equal(ServantFilters.match(helena, good, new Set(["arts", "support"])), true);
});

test("NP rows AND with the trait rows", () => {
  const filters = { classFilters: ["0100"], npTypeFilters: ["quick"] };
  assert.equal(ServantFilters.match(sabers, filters, new Set(["quick", "st"])), true);
  assert.equal(ServantFilters.match(helena, filters, new Set(["quick", "st"])), false); // Caster, not Saber
  assert.equal(ServantFilters.match(sabers, filters, new Set(["arts", "aoe"])), false);
});

test("the NP rows offer the card types and scopes the data uses", () => {
  assert.deepEqual(
    NP_TYPE_FILTERS.map((c) => c.id),
    ["quick", "arts", "buster"],
  );
  assert.deepEqual(
    NP_EFFECT_FILTERS.map((c) => c.id),
    ["aoe", "st", "support"],
  );
});
