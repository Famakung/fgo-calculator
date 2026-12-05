import { test } from "node:test";
import assert from "node:assert/strict";
import { buildCaptureFilename } from "../src/scripts/servant-info/formatters.js";

test("strips illegal characters and joins with underscores", () => {
  assert.equal(buildCaptureFilename("001", "Mash Kyrielight", 'Skill: "A/B"?'), "001_Mash_Kyrielight_Skill_AB.png");
});

test("collapses whitespace and tolerates missing parts", () => {
  assert.equal(buildCaptureFilename(undefined, "  Artoria   Pendragon ", ""), "Artoria_Pendragon.png");
  assert.equal(buildCaptureFilename(null, null, null), "card.png");
});

test("caps the base name at 120 characters", () => {
  const name = buildCaptureFilename("1", "x".repeat(300), "y");
  assert.equal(name.length, 120 + ".png".length);
  assert.ok(name.endsWith(".png"));
});

test("with-Servant composite titles sanitize to a distinct filename", () => {
  assert.equal(buildCaptureFilename("001", "Arash", "Skill A with Servant"), "001_Arash_Skill_A_with_Servant.png");
});
