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

  const servantsIndex = {};
  const servantsTraits = {};
  for (const [id, svt] of Object.entries(SERVANT_DATA || {})) {
    const rawTraits = svt.traits || [];
    const hasAscensions =
      !Array.isArray(rawTraits) && typeof rawTraits === "object" && Object.keys(rawTraits).some((k) => k !== "base");

    const idxEntry = {
      name: svt.name || "",
      collectionNo: svt.collectionNo || 0,
      traits: collectCoreTraits(rawTraits),
      np: Array.isArray(svt.np) ? svt.np : [],
      hasAscensions,
    };
    if (svt.altId) idxEntry.altId = String(svt.altId);
    if (svt.optionNames) idxEntry.optionNames = svt.optionNames;
    servantsIndex[id] = idxEntry;

    const traitEntry = { traits: rawTraits };
    if (svt.optionLabels) traitEntry.optionLabels = svt.optionLabels;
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
        snap.farm.quests.some((q) =>
          q?.drops && snap.currencies.every((c) => Number(q.drops[String(c.id)]?.dropExpected) > 0 && Number(q.drops[String(c.id)]?.num) > 0),
        ),
      hasRaids: Array.isArray(snap.farm?.raids) && snap.farm.raids.some((b) => Array.isArray(b?.quests) && b.quests.length > 0),
    })),
  };

  const hash = crypto.createHash("sha256");
  hash.update(String(IMAGE_VERSION || "1"));

  const writeJson = (filePath, data) => {
    const raw = JSON.stringify(data);
    atomicWriteFileSync(filePath, raw);
    hash.update(raw);
  };

  writeJson(path.join(OUT_DIR, "servants-index.json"), servantsIndex);
  writeJson(path.join(OUT_DIR, "servants-traits.json"), servantsTraits);
  writeJson(path.join(OUT_DIR, "bond-growth.json"), bondGrowth);
  writeJson(path.join(OUT_DIR, "event-shop-index.json"), eventIndex);

  const liveEventFiles = new Set();
  for (const snap of eventSnapshots) {
    if (!snap?.event?.id) continue;
    const fname = `${snap.event.id}.json`;
    liveEventFiles.add(fname);
    writeJson(path.join(EVENTS_DIR, fname), snap);
  }
  for (const existing of fs.readdirSync(EVENTS_DIR)) {
    if (existing.endsWith(".json") && !liveEventFiles.has(existing)) {
      fs.unlinkSync(path.join(EVENTS_DIR, existing));
    }
  }

  const manifest = {
    version: hash.digest("hex").slice(0, 12),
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
