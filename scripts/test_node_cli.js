#!/usr/bin/env node
/**
 * scripts/test_node_cli.js
 * CLI contract tests for the four Node utility scripts under scripts/.
 *
 * Run: node --test scripts/test_node_cli.js
 *
 * Every probe runs in a child process. Importing these scripts must not run
 * them, and one of them calls process.exit() — an in-process import would take
 * the test runner down with it and report a false green.
 */

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const SCRIPTS_DIR = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(SCRIPTS_DIR, "..");
const DATA_READY = fs.existsSync(path.join(ROOT, "src", "scripts", "data", "servants.js"));
const DIST_READY = fs.existsSync(path.join(ROOT, "dist", "index.html"));

const CLI_SCRIPTS = ["ensure_data.js", "split_data_chunks.js", "validate_data.js", "check_build_output.js"];

function runCli(file, args = []) {
  return spawnSync(process.execPath, [path.join(SCRIPTS_DIR, file), ...args], {
    encoding: "utf8",
    env: { ...process.env, NO_COLOR: "1" },
  });
}

/** Import a script in a child and run `body` with its exports bound to `m`. */
function runSnippet(file, body) {
  const code = `const m = await import(${JSON.stringify(path.join(SCRIPTS_DIR, file))});\n${body}`;
  return spawnSync(process.execPath, ["--input-type=module", "-e", code], {
    encoding: "utf8",
    env: { ...process.env, NO_COLOR: "1" },
  });
}

for (const file of CLI_SCRIPTS) {
  test(`${file} --help prints usage to stdout and exits 0`, () => {
    const r = runCli(file, ["--help"]);
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /usage/i);
    assert.equal((r.stdout + r.stderr).includes("\u001b["), false);
    assert.doesNotMatch(r.stdout + r.stderr, /\r/);
  });

  test(`${file} rejects an unknown flag with exit 64 and empty stdout`, () => {
    const r = runCli(file, ["--unknown-flag-xyz"]);
    assert.equal(r.status, 64, r.stderr);
    assert.equal(r.stdout, "");
    assert.match(r.stderr, /unknown/i);
  });

  test(`importing ${file} runs nothing and stays quiet on stdout`, () => {
    const r = runSnippet(file, "");
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.stdout, "");
  });
}

test("ensure_data.inspectData reports missing datasets without syncing", () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "fgo-ensure-"));
  const probe = `process.stdout.write(JSON.stringify(m.inspectData(${JSON.stringify(tmp)})));`;

  const empty = runSnippet("ensure_data.js", probe);
  assert.equal(empty.status, 0, empty.stderr);
  const missing = JSON.parse(empty.stdout);
  assert.equal(missing.missing.length, 5);
  assert.equal(missing.hasServantInfo, false);
  assert.equal(missing.hasServantInfoTh, false);
  assert.equal(missing.hasBuffIcons, false);

  const dataDir = path.join(tmp, "src", "scripts", "data");
  fs.mkdirSync(dataDir, { recursive: true });
  for (const name of ["servants.js", "craft_essences.js", "traits.js", "bond_growth.js", "event_shop.js"]) {
    fs.writeFileSync(path.join(dataDir, name), "");
  }
  for (const dir of ["servant_info", "servant_info_th"]) {
    fs.mkdirSync(path.join(tmp, "public", dir), { recursive: true });
    fs.writeFileSync(path.join(tmp, "public", dir, "1.json"), "{}");
  }
  for (const dir of ["skill_icons", "buff_icons"]) {
    fs.mkdirSync(path.join(tmp, "public", dir), { recursive: true });
    fs.writeFileSync(path.join(tmp, "public", dir, "x.webp"), "");
  }

  const full = runSnippet("ensure_data.js", probe);
  assert.equal(full.status, 0, full.stderr);
  const present = JSON.parse(full.stdout);
  assert.equal(present.missing.length, 0);
  assert.equal(present.hasServantInfo, true);
  assert.equal(present.hasServantInfoTh, true);
  assert.equal(present.hasSkillIcons, true);
  assert.equal(present.hasBuffIcons, true);
});

test("splitDataChunks writes the chunk set into an override out-dir", { skip: !DATA_READY }, () => {
  const outDir = fs.mkdtempSync(path.join(os.tmpdir(), "fgo-chunks-"));
  const r = runSnippet(
    "split_data_chunks.js",
    `const manifest = await m.splitDataChunks({ outDir: ${JSON.stringify(outDir)} });\n` +
      "process.stdout.write(JSON.stringify(manifest));",
  );
  assert.equal(r.status, 0, r.stderr);
  assert.ok(fs.existsSync(path.join(outDir, "manifest.json")));
  assert.ok(fs.existsSync(path.join(outDir, "servants-index.json")));
  const manifest = JSON.parse(r.stdout);
  assert.equal(typeof manifest.version, "string");
  assert.ok(manifest.servantCount > 0);
});

test("split_data_chunks.js --out-dir writes there and keeps stdout empty", { skip: !DATA_READY }, () => {
  const outDir = fs.mkdtempSync(path.join(os.tmpdir(), "fgo-chunks-cli-"));
  const r = runCli("split_data_chunks.js", ["--out-dir", outDir]);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout, "");
  assert.ok(fs.existsSync(path.join(outDir, "manifest.json")));
});

test("restoreChangelogBaselines seeds a missing changelog but never overwrites one", () => {
  const outDir = fs.mkdtempSync(path.join(os.tmpdir(), "fgo-changelog-out-"));
  const baseDir = fs.mkdtempSync(path.join(os.tmpdir(), "fgo-changelog-base-"));
  fs.writeFileSync(path.join(baseDir, "changelog.json"), '{"entries":[]}');
  fs.writeFileSync(path.join(baseDir, "changelog_state.json"), '{"servants":{}}');
  fs.writeFileSync(path.join(outDir, "changelog.json"), '{"entries":[{"id":"fresh"}]}');

  const probe =
    "const fs = await import('node:fs');\n" +
    `m.restoreChangelogBaselines(${JSON.stringify(outDir)}, ${JSON.stringify(baseDir)});\n` +
    `process.stdout.write(fs.readFileSync(${JSON.stringify(path.join(outDir, "changelog.json"))}, "utf8"));\n` +
    "process.stdout.write('\\n');\n" +
    `process.stdout.write(fs.readFileSync(${JSON.stringify(path.join(outDir, "changelog-state.json"))}, "utf8"));`;
  const r = runSnippet("split_data_chunks.js", probe);
  assert.equal(r.status, 0, r.stderr);
  const [log, state] = r.stdout.split("\n");
  assert.equal(log, '{"entries":[{"id":"fresh"}]}'); // the freshly built log wins
  assert.equal(state, '{"servants":{}}'); // the missing snapshot is seeded from the baseline
});

test("validateData returns a structured report", { skip: !DATA_READY }, () => {
  const r = runSnippet(
    "validate_data.js",
    "const report = await m.validateData();\n" +
      "process.stdout.write(JSON.stringify({ errors: report.errors, warnings: report.warnings }));",
  );
  assert.equal(r.status, 0, r.stderr);
  const report = JSON.parse(r.stdout);
  assert.ok(Array.isArray(report.errors));
  assert.equal(report.errors.length, 0);
});

test("check_build_output exposes measure and a decoupled checkBuildOutput", { skip: !DIST_READY }, () => {
  const r = runSnippet(
    "check_build_output.js",
    "const m1 = m.measure();\n" +
      "const report = m.checkBuildOutput();\n" +
      "process.stdout.write(JSON.stringify({\n" +
      "  hasChunks: m1.chunks.length > 0,\n" +
      "  shaIsString: typeof m1.rawTextSha === 'string',\n" +
      "  arrays: Array.isArray(report.assertions) && Array.isArray(report.drift) && Array.isArray(report.notes),\n" +
      "  assertions: report.assertions.length,\n" +
      "}));",
  );
  assert.equal(r.status, 0, r.stderr);
  const probe = JSON.parse(r.stdout);
  assert.equal(probe.hasChunks, true);
  assert.equal(probe.shaIsString, true);
  assert.equal(probe.arrays, true);
  assert.equal(probe.assertions, 0);
});

test("check_build_output flags inline style= attributes but not CSSOM or code", () => {
  const cases = {
    doubleQuotedAttr: '<div class="a" style="color:red">x</div>',
    singleQuotedAttr: "<img src=\"i\" style='width:1px'>",
    unquotedAttr: "<div style=color:red>x</div>",
    newlineAttr: '<div\n  style="x:1">x</div>',
    gtInsideValue: '<div title="a > b" style="color:red">x</div>',
    dataStyle: '<div data-style="x" class="style-thing">x</div>',
    styleInOtherAttr: '<div title="foo style=bar">x</div>',
    cssSelector: '<style>[style="color:red"]{color:red}</style>',
    jsString: '<script>el.setAttribute("style","c")</script>',
    htmlComment: '<!-- <div style="color:red">x</div> -->',
    textOnly: "<p>style= is not an attribute here</p>",
  };
  const r = runSnippet(
    "check_build_output.js",
    `const f = m.styleAttributeHits;\nconst cases = ${JSON.stringify(cases)};\n` +
      "process.stdout.write(JSON.stringify(Object.fromEntries(Object.entries(cases).map(([k, v]) => [k, f(v).length]))));",
  );
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(JSON.parse(r.stdout), {
    doubleQuotedAttr: 1,
    singleQuotedAttr: 1,
    unquotedAttr: 1,
    newlineAttr: 1,
    gtInsideValue: 1,
    dataStyle: 0,
    styleInOtherAttr: 0,
    cssSelector: 0,
    jsString: 0,
    htmlComment: 0,
    textOnly: 0,
  });
});
