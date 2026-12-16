#!/usr/bin/env node
/**
 * scripts/split_data_chunks.js
 * Splits canonical generated JS datasets in src/scripts/data/ into lightweight
 * static JSON chunks under public/data/ for on-demand browser fetching:
 *   - public/data/servants-index.json
 *   - public/data/servants-traits.json
 *   - public/data/bond-growth.json
 *   - public/data/event-shop-index.json
 *   - public/data/events/<eventId>.json
 *   - public/data/manifest.json
 */

import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";
import { EX_ERROR, EX_OK, parseCliArgs, wantsHelp } from "./cli_utils.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, "..");
const DEFAULT_OUT_DIR = path.join(ROOT_DIR, "public", "data");

const USAGE = `Usage: node scripts/split_data_chunks.js [--out-dir <path>] [--help]
Split the generated JS datasets into static JSON chunks (default: public/data/).
The summary goes to stderr; stdout stays empty.`;

const CORE_FILTER_PREFIXES = ["00", "01", "02", "03", "04"];

// Top-level chunks that seed manifest.version, in the same order they are written.
export const MANIFEST_CHUNK_FILES = [
  "servants-index.json",
  "servants-traits.json",
  "bond-growth.json",
  "event-shop-index.json",
];

/* Deterministic manifest version over IMAGE_VERSION, every split chunk and every
   public/servant_info{,_th} JSON, so an EN or TH servant-info regen busts ?v=<dataVersion>. */
export function computeManifestVersion({
  imageVersion,
  chunks,
  servantInfoDir,
  servantInfoThDir,
  servantInfoFiles,
  servantInfoThFiles,
}) {
  const hash = crypto.createHash("sha256");
  hash.update(String(imageVersion || "1"));
  hash.update("\0");
  const feed = (name, content) => {
    hash.update(name);
    hash.update("\0");
    hash.update(content);
    hash.update("\0");
  };
  const feedJsonDir = (prefix, dirPath, preRead) => {
    if (!dirPath || !fs.existsSync(dirPath)) return;
    const names = fs
      .readdirSync(dirPath)
      .filter((name) => name.endsWith(".json"))
      .sort();
    for (const name of names) {
      const content = preRead?.get(name) ?? fs.readFileSync(path.join(dirPath, name));
      feed(`${prefix}/${name}`, content);
    }
  };
  for (const name of Object.keys(chunks).sort()) feed(name, chunks[name]);
  feedJsonDir("servant_info", servantInfoDir, servantInfoFiles);
  feedJsonDir("servant_info_th", servantInfoThDir, servantInfoThFiles);
  return hash.digest("hex").slice(0, 12);
}

/* Reject a path that would escape baseDir once resolved (remote ids must never
   write outside the output tree). */
export function resolveInsideDir(baseDir, relName) {
  const base = path.resolve(baseDir);
  const resolved = path.resolve(baseDir, relName);
  if (resolved !== base && !resolved.startsWith(base + path.sep)) {
    throw new Error(`refusing to write outside ${baseDir}: ${relName}`);
  }
  return resolved;
}

/* Event ids come from remote Atlas JSON; only digits are ever valid. */
export function assertNumericEventId(id) {
  if (!/^\d+$/.test(String(id))) {
    throw new Error(`invalid event id in event_shop data: ${JSON.stringify(id)}`);
  }
}

function isCoreFilterTrait(traitId) {
  const s = String(traitId);
  return CORE_FILTER_PREFIXES.some((p) => s.startsWith(p));
}

function collectCoreTraits(rawTraits) {
  const set = new Set();
  if (Array.isArray(rawTraits)) {
    for (const t of rawTraits) if (isCoreFilterTrait(t)) set.add(t);
  } else if (rawTraits && typeof rawTraits === "object") {
    for (const arr of Object.values(rawTraits)) {
      if (!Array.isArray(arr)) continue;
      for (const t of arr) if (isCoreFilterTrait(t)) set.add(t);
    }
  }
  return [...set].sort((a, b) => String(a).localeCompare(String(b), undefined, { numeric: true }));
}

// Write via a sibling temp file + rename so a crash mid-write never leaves a
// truncated JSON chunk behind for the browser or the build to read.
function atomicWriteFileSync(filePath, content) {
  const tmp = `${filePath}.tmp.${process.pid}`;
  try {
    fs.writeFileSync(tmp, content);
    fs.renameSync(tmp, filePath);
  } catch (err) {
    try {
      fs.unlinkSync(tmp);
    } catch {
      // temp file already gone
    }
    throw err;
  }
}

// A crashed split can leave `<file>.tmp.<pid>` behind; Vite copies public/ into dist/.
function removeStrayTempFiles(dir) {
  if (!fs.existsSync(dir)) return;
  for (const name of fs.readdirSync(dir)) {
    if (name.includes(".tmp.")) fs.rmSync(path.join(dir, name), { force: true });
  }
}

const DEFAULT_BASELINES_DIR = path.join(ROOT_DIR, ".ci-baselines");

/* The changelog builder only runs when the sync runs, so a CI code-only push (Atlas data
   unchanged) would ship a site with no changelog and data-changelog-ts=0. The run-scoped
   .ci-baselines cache still holds the last log + snapshot, so seed public/data from them.
   Never overwrites a freshly built file. */
export function restoreChangelogBaselines(outDir, baselinesDir = DEFAULT_BASELINES_DIR) {
  const copies = [
    ["changelog.json", "changelog.json"],
    ["changelog_state.json", "changelog-state.json"],
  ];
  for (const [srcName, destName] of copies) {
    const src = path.join(baselinesDir, srcName);
    const dest = path.join(outDir, destName);
    if (fs.existsSync(dest) || !fs.existsSync(src)) continue;
    atomicWriteFileSync(dest, fs.readFileSync(src));
  }
}

export async function splitDataChunks({ outDir = DEFAULT_OUT_DIR } = {}) {
  const OUT_DIR = outDir;
  const EVENTS_DIR = path.join(OUT_DIR, "events");
  const [{ SERVANT_DATA }, { BOND_TABLES, BOND_TABLE_BY_SVT }, { EVENT_SHOP_DATA }, { IMAGE_VERSION }] =
    await Promise.all([
      import(path.join(ROOT_DIR, "src/scripts/data/servants.js")),
      import(path.join(ROOT_DIR, "src/scripts/data/bond_growth.js")),
      import(path.join(ROOT_DIR, "src/scripts/data/event_shop.js")),
      import(path.join(ROOT_DIR, "src/scripts/constants.js")),
    ]);

  fs.mkdirSync(EVENTS_DIR, { recursive: true });
  removeStrayTempFiles(OUT_DIR);
  removeStrayTempFiles(EVENTS_DIR);

  const servantsIndex = {};
  const servantsTraits = {};
  for (const [id, svt] of Object.entries(SERVANT_DATA || {})) {
    const rawTraits = svt.traits || [];
    const hasAscensions =
      !Array.isArray(rawTraits) && typeof rawTraits === "object" && Object.keys(rawTraits).some((k) => k !== "base");

    const idxEntry = {
      name: svt.name || "",
      ...(svt.originalName ? { originalName: svt.originalName } : {}),
      collectionNo: svt.collectionNo || 0,
      traits: collectCoreTraits(rawTraits),
      np: Array.isArray(svt.np) ? svt.np : [],
      hasAscensions,
    };
    if (svt.altId) idxEntry.altId = String(svt.altId);
    if (svt.optionNames) idxEntry.optionNames = svt.optionNames;
    if (svt.originalOptionNames) idxEntry.originalOptionNames = svt.originalOptionNames;
    servantsIndex[id] = idxEntry;

    const traitEntry = { traits: rawTraits };
    if (svt.optionLabels) traitEntry.optionLabels = svt.optionLabels;
    if (svt.optionCostumeIds) traitEntry.optionCostumeIds = svt.optionCostumeIds;
    servantsTraits[id] = traitEntry;
  }

  const bondGrowth = {
    tables: BOND_TABLES || {},
    bySvt: BOND_TABLE_BY_SVT || {},
  };

  const shop = EVENT_SHOP_DATA || { events: [], servers: {} };
  const eventSnapshots = Array.isArray(shop.events) ? shop.events : [];
  const eventIndex = {
    servers: shop.servers || {},
    events: eventSnapshots.map((snap) => ({
      event: snap.event,
      hasCombo:
        Array.isArray(snap.currencies) &&
        snap.currencies.length > 0 &&
        Array.isArray(snap.farm?.quests) &&
        snap.farm.quests.some(
          (q) =>
            q?.drops &&
            snap.currencies.every(
              (c) => Number(q.drops[String(c.id)]?.dropExpected) > 0 && Number(q.drops[String(c.id)]?.num) > 0,
            ),
        ),
      hasRaids:
        Array.isArray(snap.farm?.raids) && snap.farm.raids.some((b) => Array.isArray(b?.quests) && b.quests.length > 0),
    })),
  };

  const chunks = {};
  const writeJson = (rel, data) => {
    const raw = JSON.stringify(data);
    atomicWriteFileSync(resolveInsideDir(OUT_DIR, rel), raw);
    chunks[rel] = raw;
  };

  writeJson("servants-index.json", servantsIndex);
  writeJson("servants-traits.json", servantsTraits);
  writeJson("bond-growth.json", bondGrowth);
  writeJson("event-shop-index.json", eventIndex);

  const liveEventFiles = new Set();
  for (const snap of eventSnapshots) {
    if (!snap?.event?.id) continue;
    assertNumericEventId(snap.event.id);
    const fname = `${snap.event.id}.json`;
    liveEventFiles.add(fname);
    writeJson(`events/${fname}`, snap);
  }
  for (const existing of fs.readdirSync(EVENTS_DIR)) {
    if (existing.endsWith(".json") && !liveEventFiles.has(existing)) {
      fs.unlinkSync(path.join(EVENTS_DIR, existing));
    }
  }

  removeStrayTempFiles(OUT_DIR);
  removeStrayTempFiles(EVENTS_DIR);

  restoreChangelogBaselines(OUT_DIR);

  const manifest = {
    version: computeManifestVersion({
      imageVersion: IMAGE_VERSION,
      chunks,
      servantInfoDir: path.join(ROOT_DIR, "public", "servant_info"),
      servantInfoThDir: path.join(ROOT_DIR, "public", "servant_info_th"),
    }),
    servantCount: Object.keys(servantsIndex).length,
    eventCount: eventSnapshots.length,
  };
  atomicWriteFileSync(path.join(OUT_DIR, "manifest.json"), JSON.stringify(manifest, null, 2) + "\n");
  return manifest;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const argv = process.argv.slice(2);
  if (wantsHelp(argv)) {
    process.stdout.write(`${USAGE}\n`);
    process.exit(EX_OK);
  }
  const { values } = parseCliArgs({ argv, options: { "out-dir": { type: "string" } }, usage: USAGE });
  try {
    const manifest = await splitDataChunks({ outDir: values["out-dir"] });
    process.stderr.write(
      `Split data chunks: ${manifest.servantCount} servants, ${manifest.eventCount} events (version ${manifest.version})\n`,
    );
  } catch (error) {
    process.stderr.write(`Failed to split data chunks: ${error.message}\n`);
    process.exit(EX_ERROR);
  }
}
