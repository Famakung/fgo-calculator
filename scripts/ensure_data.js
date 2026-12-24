#!/usr/bin/env node
/**
 * scripts/ensure_data.js
 * Cross-platform data availability check for FGO Calculator.
 *
 * Runs before `dev` or `build` (via predev/prebuild hooks).
 * If generated data files are missing (e.g. on fresh clone),
 * automatically executes `python3 scripts/sync_atlas_data.py`.
 */

import fs from "fs";
import path from "path";
import { execSync } from "child_process";
import { fileURLToPath } from "url";
import { EX_ERROR, EX_OK, parseCliArgs, wantsHelp } from "./cli_utils.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const baseDir = path.dirname(__dirname);

const REQUIRED_FILES = ["servants.js", "craft_essences.js", "traits.js", "bond_growth.js", "event_shop.js"];

const USAGE = `Usage: node scripts/ensure_data.js [--help]
Ensure the generated game data exists, generating it via sync_atlas_data.py when missing.
Progress and errors go to stderr. Set FGO_SKIP_SPLIT=1 to skip splitting public/data/ chunks
(when a caller splits them separately).`;

function hasFileWithExt(dir, ext) {
  return fs.existsSync(dir) && fs.readdirSync(dir).some((name) => name.endsWith(ext));
}

/** Inspect a project root without generating anything. */
export function inspectData(rootDir = baseDir) {
  const dataDir = path.join(rootDir, "src", "scripts", "data");
  return {
    missing: REQUIRED_FILES.map((name) => path.join(dataDir, name)).filter((file) => !fs.existsSync(file)),
    hasServantInfo: hasFileWithExt(path.join(rootDir, "public", "servant_info"), ".json"),
    hasServantInfoTh: hasFileWithExt(path.join(rootDir, "public", "servant_info_th"), ".json"),
    hasSkillIcons: hasFileWithExt(path.join(rootDir, "public", "skill_icons"), ".webp"),
    hasBuffIcons: hasFileWithExt(path.join(rootDir, "public", "buff_icons"), ".webp"),
  };
}

/** Check and, when needed, generate the datasets. Throws on failure. */
export async function ensureData({ rootDir = baseDir } = {}) {
  const state = inspectData(rootDir);
  if (state.missing.length > 0) {
    process.stderr.write("Local game dataset missing. Auto-generating from Atlas Academy API...\n");
    execSync("python3 scripts/sync_atlas_data.py", { cwd: rootDir, stdio: "inherit" });
  } else if (!state.hasServantInfo || !state.hasServantInfoTh || !state.hasSkillIcons || !state.hasBuffIcons) {
    process.stderr.write(
      "Local servant info JSON or icons missing. Auto-generating via sync_atlas_data.py --servant-info-only...\n",
    );
    execSync("python3 scripts/sync_atlas_data.py --servant-info-only", { cwd: rootDir, stdio: "inherit" });
  }
  if (process.env.FGO_SKIP_SPLIT === "1") {
    const manifestPath = path.join(rootDir, "public", "data", "manifest.json");
    try {
      JSON.parse(fs.readFileSync(manifestPath, "utf8"));
    } catch (error) {
      throw new Error(
        `FGO_SKIP_SPLIT=1 but ${path.relative(rootDir, manifestPath) || manifestPath} is missing or unreadable (${error.message}); run node scripts/split_data_chunks.js first`,
        { cause: error },
      );
    }
    return;
  }
  const { splitDataChunks } = await import("./split_data_chunks.js");
  await splitDataChunks({ outDir: path.join(rootDir, "public", "data") });
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const argv = process.argv.slice(2);
  if (wantsHelp(argv)) {
    process.stdout.write(`${USAGE}\n`);
    process.exit(EX_OK);
  }
  parseCliArgs({ argv, usage: USAGE });
  try {
    await ensureData();
  } catch (error) {
    process.stderr.write(`Failed to ensure game dataset: ${error.message}\n`);
    process.exit(EX_ERROR);
  }
}
