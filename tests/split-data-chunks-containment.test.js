import test from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { assertNumericEventId, resolveInsideDir } from "../scripts/split_data_chunks.js";

const BASE = path.resolve("public", "data");

test("resolveInsideDir accepts names inside the base", () => {
  assert.equal(resolveInsideDir(BASE, "events/12345.json"), path.join(BASE, "events", "12345.json"));
});

test("resolveInsideDir rejects traversal", () => {
  assert.throws(() => resolveInsideDir(BASE, "../evil.json"), /refusing to write outside/);
  assert.throws(() => resolveInsideDir(BASE, "events/../../evil.json"), /refusing to write outside/);
});

test("assertNumericEventId accepts numeric ids", () => {
  assert.doesNotThrow(() => assertNumericEventId(12345));
  assert.doesNotThrow(() => assertNumericEventId("12345"));
});

test("assertNumericEventId rejects traversal and non-numeric ids", () => {
  for (const bad of ["../evil", "..", "12/3", "abc", ""]) {
    assert.throws(() => assertNumericEventId(bad), /invalid event id/);
  }
});
