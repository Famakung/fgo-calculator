import { test } from "vitest";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  ACTIVE_TAB_KEY,
  BOND_STORAGE_KEY,
  CEFILTER_STORAGE_KEY,
  EVENT_COMBO_STORAGE_KEY,
  EVENT_SHOP_STORAGE_KEY,
  GRAND_DIFFICULTIES,
  LANG_STORAGE_KEY,
  QUEST_FAMILIES,
  QUEST_TIERS,
  THEME_STORAGE_KEY,
  VALID_TABS,
} from "../src/scripts/constants.js";

const ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const APP_HTML = fs.readFileSync(path.join(ROOT_DIR, "src/app.html"), "utf8");

function extractJsonArray(source: string, varName: string): string[] {
  const m = source.match(new RegExp(`var\\s+${varName}\\s*=\\s*(\\[[^\\]]*\\])`));
  assert.ok(m, `Expected 'var ${varName} = [...]' in src/app.html`);
  return JSON.parse(m[1]);
}

test("src/app.html pre-hydration boot script matches storage keys in constants.js", () => {
  const keys = [
    THEME_STORAGE_KEY,
    LANG_STORAGE_KEY,
    ACTIVE_TAB_KEY,
    CEFILTER_STORAGE_KEY,
    BOND_STORAGE_KEY,
    EVENT_SHOP_STORAGE_KEY,
    EVENT_COMBO_STORAGE_KEY,
  ];
  for (const key of keys) {
    assert.ok(
      APP_HTML.includes(`"${key}"`),
      `src/app.html must reference storage key "${key}" from src/scripts/constants.js`,
    );
  }
});

test("src/app.html TIER_KEYS and GD_KEYS match QUEST_TIERS and GRAND_DIFFICULTIES", () => {
  assert.deepEqual(
    extractJsonArray(APP_HTML, "TIER_KEYS"),
    QUEST_TIERS.map((t) => t.key),
  );
  assert.deepEqual(
    extractJsonArray(APP_HTML, "GD_KEYS"),
    GRAND_DIFFICULTIES.map((g) => g.key),
  );
});

test("src/app.html tab allowlist, tabFiles, and bond quest families match constants.js", () => {
  const tabFilesMatch = APP_HTML.match(/var\s+tabFiles\s*=\s*\{([\s\S]*?)\};/);
  assert.ok(tabFilesMatch, "Expected 'var tabFiles = {...};' in src/app.html");
  for (const tab of VALID_TABS) {
    assert.ok(APP_HTML.includes(`"${tab}"`), `src/app.html must allow tab "${tab}"`);
    assert.ok(
      new RegExp(`\\b${tab}\\s*:`).test(tabFilesMatch[1]),
      `src/app.html tabFiles must include preload entry for tab "${tab}"`,
    );
  }
  for (const fam of QUEST_FAMILIES) {
    assert.ok(APP_HTML.includes(`"${fam.key}"`), `src/app.html must handle quest family "${fam.key}"`);
  }
});
