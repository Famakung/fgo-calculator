import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, "..");
const SCRIPT_PATH = path.join(ROOT_DIR, "tools", "merge_code_only.sh");

function runMergeScript(args = [], extraEnv = {}) {
  return spawnSync("bash", [SCRIPT_PATH, ...args], {
    cwd: ROOT_DIR,
    encoding: "utf8",
    // Default the gate off so tests never invoke `npm run verify` (which would re-run this file).
    env: { ...process.env, MERGE_CODE_ONLY_SKIP_TESTS: "1", ...extraEnv },
  });
}

test("merge_code_only: 0 arguments exits 1 and requires commit message", () => {
  const res = runMergeScript([]);
  assert.strictEqual(res.status, 1);
  assert.match(
    res.stderr,
    /commit message required — describe what updated \(e\.g\. 'feat\(scope\): \.\.\.'\), do not use generic 'Merge branch develop'/,
  );
});

test("merge_code_only: 1 argument matching existing local branch exits 1 and requires commit message", () => {
  const res = runMergeScript(["develop"]);
  assert.strictEqual(res.status, 1);
  assert.match(
    res.stderr,
    /commit message required — describe what updated \(e\.g\. 'feat\(scope\): \.\.\.'\), do not use generic 'Merge branch develop'/,
  );

  const resMain = runMergeScript(["main"]);
  assert.strictEqual(resMain.status, 1);
  assert.match(
    resMain.stderr,
    /commit message required — describe what updated \(e\.g\. 'feat\(scope\): \.\.\.'\), do not use generic 'Merge branch develop'/,
  );
});

test("merge_code_only: 1 argument starting with 'Merge branch...' exits 1 with warning", () => {
  const resCapital = runMergeScript(["Merge branch 'develop' into main"]);
  assert.strictEqual(resCapital.status, 1);
  assert.match(resCapital.stderr, /commit message must describe what updated, not 'Merge branch \.\.\.'/);

  const resLower = runMergeScript(["merge branch develop"]);
  assert.strictEqual(resLower.status, 1);
  assert.match(resLower.stderr, /commit message must describe what updated, not 'Merge branch \.\.\.'/);
});

test("merge_code_only: 2 arguments where argument 2 starts with 'Merge branch...' exits 1", () => {
  const res = runMergeScript(["develop", "Merge branch 'feat/some-change'"]);
  assert.strictEqual(res.status, 1);
  assert.match(res.stderr, /commit message must describe what updated, not 'Merge branch \.\.\.'/);

  const resLower = runMergeScript(["develop", "merge branch develop into main"]);
  assert.strictEqual(resLower.status, 1);
  assert.match(resLower.stderr, /commit message must describe what updated, not 'Merge branch \.\.\.'/);
});

test("merge_code_only: nonexistent source branch with valid message exits 1 before checkout", () => {
  const res = runMergeScript(["nonexistent-branch-xyz", "feat(test): valid update message"]);
  assert.strictEqual(res.status, 1);
  assert.match(res.stderr, /no local branch 'nonexistent-branch-xyz'/);
});

test("merge_code_only: empty string arguments exit 1 and require commit message", () => {
  const res1 = runMergeScript([""]);
  assert.strictEqual(res1.status, 1);
  assert.match(res1.stderr, /commit message required/);

  const res2 = runMergeScript(["develop", ""]);
  assert.strictEqual(res2.status, 1);
  assert.match(res2.stderr, /commit message required/);
});

test("merge_code_only: whitespace-only commit messages exit 1 and require commit message", () => {
  const resSpaces = runMergeScript(["   "]);
  assert.strictEqual(resSpaces.status, 1);
  assert.match(resSpaces.stderr, /commit message required/);

  const resTabsNewlines = runMergeScript(["\t\n "]);
  assert.strictEqual(resTabsNewlines.status, 1);
  assert.match(resTabsNewlines.stderr, /commit message required/);

  const resBranchSpaces = runMergeScript(["develop", "   "]);
  assert.strictEqual(resBranchSpaces.status, 1);
  assert.match(resBranchSpaces.stderr, /commit message required/);
});

test("merge_code_only: leading-space regex bypasses exit 1 with warning", () => {
  const resLeadingSpace = runMergeScript(["  Merge branch 'develop'"]);
  assert.strictEqual(resLeadingSpace.status, 1);
  assert.match(resLeadingSpace.stderr, /commit message must describe what updated, not 'Merge branch \.\.\.'/);

  const resLeadingTab = runMergeScript(["\tmerge branch develop"]);
  assert.strictEqual(resLeadingTab.status, 1);
  assert.match(resLeadingTab.stderr, /commit message must describe what updated, not 'Merge branch \.\.\.'/);

  const resMultiSpace = runMergeScript(["develop", "  merge   branch 'feat'"]);
  assert.strictEqual(resMultiSpace.status, 1);
  assert.match(resMultiSpace.stderr, /commit message must describe what updated, not 'Merge branch \.\.\.'/);
});

test("merge_code_only: excessive unquoted arguments (>2) exit 1 with quoting tip", () => {
  const resThreeArgs = runMergeScript(["develop", "arg2", "arg3"]);
  assert.strictEqual(resThreeArgs.status, 1);
  assert.match(resThreeArgs.stderr, /too many arguments \(got 3\) — quote commit message/);

  const resUnquotedWords = runMergeScript(["develop", "feat(shop):", "fix", "layout"]);
  assert.strictEqual(resUnquotedWords.status, 1);
  assert.match(resUnquotedWords.stderr, /too many arguments \(got 4\) — quote commit message/);
});

test("merge_code_only: --no-wiki flag is accepted before branch/message validation", () => {
  const resMissingMsg = runMergeScript(["--no-wiki"]);
  assert.strictEqual(resMissingMsg.status, 1);
  assert.match(resMissingMsg.stderr, /commit message required/);

  const resBadBranch = runMergeScript(["--no-wiki", "nonexistent-branch-xyz", "feat(test): valid update"]);
  assert.strictEqual(resBadBranch.status, 1);
  assert.match(resBadBranch.stderr, /no local branch 'nonexistent-branch-xyz'/);
});

test("merge_code_only: --skip-tests is accepted before branch/message validation", () => {
  const res = runMergeScript(["--skip-tests"]);
  assert.strictEqual(res.status, 1);
  assert.match(res.stderr, /commit message required/);

  const resBadBranch = runMergeScript(["--skip-tests", "nonexistent-branch-xyz", "feat(test): valid update"]);
  assert.strictEqual(resBadBranch.status, 1);
  assert.match(resBadBranch.stderr, /no local branch 'nonexistent-branch-xyz'/);
});

test("merge_code_only: pre-merge test gate aborts before any branch switch, and --skip-tests bypasses it", () => {
  const repoDir = fs.mkdtempSync(path.join(os.tmpdir(), "mco-repo-"));
  const binDir = fs.mkdtempSync(path.join(os.tmpdir(), "mco-bin-"));
  const marker = path.join(binDir, "npm-called");
  try {
    const npmStub = path.join(binDir, "npm");
    fs.writeFileSync(npmStub, `#!/usr/bin/env bash\necho "$@" >> ${JSON.stringify(marker)}\nexit 1\n`);
    fs.chmodSync(npmStub, 0o755);

    const git = (...args) => spawnSync("git", args, { cwd: repoDir, encoding: "utf8" });
    git("init", "-q");
    git("config", "user.email", "test@example.com");
    git("config", "user.name", "Test");
    fs.writeFileSync(path.join(repoDir, "f.txt"), "x\n");
    git("add", "f.txt");
    git("commit", "-qm", "init");
    git("branch", "-M", "develop");
    git("branch", "main");

    const env = { ...process.env, PATH: `${binDir}${path.delimiter}${process.env.PATH}` };
    delete env.MERGE_CODE_ONLY_SKIP_TESTS;
    const run = (args) => spawnSync("bash", [SCRIPT_PATH, ...args], { cwd: repoDir, encoding: "utf8", env });

    // Gate on: stub npm exits 1 → script aborts before checkout/merge.
    const res = run(["--no-wiki", "feat(test): gate run"]);
    assert.strictEqual(res.status, 1);
    assert.ok(fs.existsSync(marker), "stub npm must have been invoked");
    assert.match(fs.readFileSync(marker, "utf8"), /run verify/);
    assert.strictEqual(git("rev-parse", "--abbrev-ref", "HEAD").stdout.trim(), "develop");
    assert.ok(!fs.existsSync(path.join(repoDir, ".git", "MERGE_HEAD")), "no merge must have started");

    // --skip-tests: stub npm is NOT invoked and the gate is skipped.
    fs.rmSync(marker, { force: true });
    const resSkip = run(["--no-wiki", "--skip-tests", "feat(test): gate run"]);
    assert.ok(!fs.existsSync(marker), "stub npm must not run with --skip-tests");
    assert.strictEqual(resSkip.status, 0);
  } finally {
    fs.rmSync(repoDir, { recursive: true, force: true });
    fs.rmSync(binDir, { recursive: true, force: true });
  }
});
