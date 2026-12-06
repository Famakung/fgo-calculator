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

test("All Forms / All Ascensions discriminator sits early and survives the 120-char cap", () => {
  assert.equal(
    buildCaptureFilename("312", "Mélusine", "All Ascensions Skill 3 (Ray Horizon A)"),
    "312_Mélusine_All_Ascensions_Skill_3_(Ray_Horizon_A).png",
  );
  assert.equal(
    buildCaptureFilename("312", "Mélusine", "All Ascensions Skill 3 (Ray Horizon A) with Servant"),
    "312_Mélusine_All_Ascensions_Skill_3_(Ray_Horizon_A)_with_Servant.png",
  );
  const long = buildCaptureFilename("1", "Arash", `All Forms ${"y".repeat(300)}`);
  assert.equal(long.length, 120 + ".png".length);
  assert.ok(long.startsWith("1_Arash_All_Forms"), "discriminator is not truncated");
});

test("All Choices discriminator sits early and survives the 120-char cap", () => {
  assert.equal(
    buildCaptureFilename("268", "Space Ishtar", "All Choices Noble Phantasm (Edin Shugurra Quasar)"),
    "268_Space_Ishtar_All_Choices_Noble_Phantasm_(Edin_Shugurra_Quasar).png",
  );
  assert.equal(
    buildCaptureFilename("268", "Space Ishtar", "All Choices Noble Phantasm (Edin Shugurra Quasar) with Servant"),
    "268_Space_Ishtar_All_Choices_Noble_Phantasm_(Edin_Shugurra_Quasar)_with_Servant.png",
  );
});

test("a nested-choice All Choices slot still yields a clean All_Choices filename", () => {
  const name = buildCaptureFilename("475", "Beni-Enma", "All Choices Skill 1 (Kurakura's Meals A)");
  assert.ok(name.includes("All_Choices"), "keeps the All Choices discriminator marker");
  assert.ok(name.startsWith("475_Beni-Enma_All_Choices"), "marker stays early in the name");
  assert.ok(name.endsWith(".png"));
});
