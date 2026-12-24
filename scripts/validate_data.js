#!/usr/bin/env node
/**
 * scripts/validate_data.js
 * Validates data integrity for FGO Calculator:
 * - Checks SERVANT_DATA, CE_DATA, and TRAIT_DATA consistency.
 * - Verifies trait formats, ascending sort order, and trait dictionary coverage.
 * - Confirms existence of all referenced WebP images in public/servants and public/craft_essences.
 */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { EX_ERROR, EX_OK, parseCliArgs, wantsHelp } from "./cli_utils.js";
import { computeManifestVersion, MANIFEST_CHUNK_FILES } from "./split_data_chunks.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const DEFAULT_ROOT_DIR = path.resolve(__dirname, "..");

const USAGE = `Usage: node scripts/validate_data.js [--help]
Validate SERVANT_DATA, CE_DATA, TRAIT_DATA, bond tables, event shop data and on-disk images.
Progress and errors go to stderr; exit 0 when clean, 1 on any error.`;

/** Validate every dataset under a project root (or injected in-memory datasets) and return the findings. */
export async function validateData({ rootDir = DEFAULT_ROOT_DIR, datasets = null, checkSplitChunks = true } = {}) {
  const ROOT_DIR = rootDir;

  let SERVANT_DATA;
  let CE_DATA;
  let TRAIT_DATA;
  let BOND_TABLES;
  let BOND_TABLE_BY_SVT;
  let EVENT_SHOP_DATA;
  let IMAGE_VERSION;

  if (datasets) {
    ({
      SERVANT_DATA = {},
      CE_DATA = {},
      TRAIT_DATA = {},
      BOND_TABLES = {},
      BOND_TABLE_BY_SVT = {},
      EVENT_SHOP_DATA = { events: [] },
      IMAGE_VERSION = "1",
    } = datasets);
  } else {
    // Dynamic imports from src/scripts/data/
    [
      { SERVANT_DATA },
      { CE_DATA },
      { TRAIT_DATA },
      { BOND_TABLES, BOND_TABLE_BY_SVT },
      { EVENT_SHOP_DATA },
      { IMAGE_VERSION },
    ] = await Promise.all([
      import(path.join(ROOT_DIR, "src/scripts/data/servants.js")),
      import(path.join(ROOT_DIR, "src/scripts/data/craft_essences.js")),
      import(path.join(ROOT_DIR, "src/scripts/data/traits.js")),
      import(path.join(ROOT_DIR, "src/scripts/data/bond_growth.js")),
      import(path.join(ROOT_DIR, "src/scripts/data/event_shop.js")),
      import(path.join(ROOT_DIR, "src/scripts/constants.js")),
    ]);
  }

  const errors = [];
  const warnings = [];

  // Cache per-directory entry sets so repeated existence checks across thousands of icon/image refs
  // collapse to one readdirSync per directory instead of ~25k stat syscalls.
  const dirEntriesCache = new Map();
  function getDirEntries(dir) {
    if (dirEntriesCache.has(dir)) return dirEntriesCache.get(dir);
    try {
      const entries = new Set(fs.readdirSync(dir));
      dirEntriesCache.set(dir, entries);
      return entries;
    } catch {
      dirEntriesCache.set(dir, null);
      return null;
    }
  }
  function fileExists(filePath) {
    const entries = getDirEntries(path.dirname(filePath));
    return entries !== null && entries.has(path.basename(filePath));
  }

  function checkAscending(arr, context) {
    for (let i = 1; i < arr.length; i++) {
      const prev = String(arr[i - 1]);
      const curr = String(arr[i]);
      if (prev.localeCompare(curr, undefined, { numeric: true }) > 0) {
        errors.push(`${context}: Trait array is not sorted ascending: [${prev}] should be before [${curr}]`);
      }
    }
  }

  function validateTraitId(tid, context) {
    const s = String(tid);
    if (!(s in TRAIT_DATA)) {
      warnings.push(`${context}: Trait ID "${s}" is not explicitly registered in TRAIT_DATA`);
    }
  }

  function requireRegisteredTrait(tid, context) {
    const s = String(tid);
    if (!(s in TRAIT_DATA)) {
      errors.push(`${context}: Trait ID "${s}" is not registered in TRAIT_DATA`);
    }
  }

  // 1. Validate TRAIT_DATA
  console.error("Validating TRAIT_DATA...");
  const traitKeys = Object.keys(TRAIT_DATA);
  if (traitKeys.length === 0) {
    errors.push("TRAIT_DATA is empty");
  }

  // 2. Validate SERVANT_DATA
  console.error(`Validating SERVANT_DATA (${Object.keys(SERVANT_DATA).length} entries)...`);
  const VALID_NP_TAGS = new Set(["quick", "arts", "buster", "aoe", "st", "support"]);
  for (const [id, svt] of Object.entries(SERVANT_DATA)) {
    const ctx = `Servant ${id}`;
    if (!svt || typeof svt !== "object") {
      errors.push(`${ctx}: Invalid servant entry`);
      continue;
    }
    if (!/^\d{5,8}$/.test(id)) {
      errors.push(`${ctx}: Key must be numeric Atlas svt ID (5-8 digits)`);
    }
    if (!svt.name || typeof svt.name !== "string") {
      errors.push(`${ctx}: Missing or invalid name`);
    }
    // Validate the JP originalName (optional until data:sync regenerates the entry; the TH
    // name lookup keys on it, so a present-but-empty value is always wrong).
    if (svt.originalName !== undefined && (typeof svt.originalName !== "string" || !svt.originalName.trim())) {
      errors.push(`${ctx}: Invalid originalName (expected non-empty JP string)`);
    }
    // originalOptionNames maps the same stage keys as optionNames to their JP originals; the TH
    // lookup keys on them, so an empty key or value is always wrong.
    const origOptNames = svt.originalOptionNames;
    if (
      origOptNames !== undefined &&
      (typeof origOptNames !== "object" ||
        origOptNames === null ||
        Array.isArray(origOptNames) ||
        Object.entries(origOptNames).some(([k, v]) => !k || typeof v !== "string" || !v.trim()))
    ) {
      errors.push(`${ctx}: Invalid originalOptionNames (expected object of non-empty JP strings)`);
    }
    if (typeof svt.collectionNo !== "number" || svt.collectionNo <= 0) {
      errors.push(`${ctx}: Missing or invalid collectionNo (expected positive integer)`);
    }

    // Validate traits
    const rawTraits = svt.traits;
    if (Array.isArray(rawTraits)) {
      checkAscending(rawTraits, `${ctx} (flat traits)`);
      rawTraits.forEach((t) => validateTraitId(t, `${ctx} (flat traits)`));
    } else if (typeof rawTraits === "object" && rawTraits !== null) {
      if (!rawTraits.base || !Array.isArray(rawTraits.base)) {
        errors.push(`${ctx}: Multi-ascension traits missing base array`);
      } else {
        checkAscending(rawTraits.base, `${ctx} (base traits)`);
        rawTraits.base.forEach((t) => validateTraitId(t, `${ctx} (base traits)`));
      }
      for (const [stage, arr] of Object.entries(rawTraits)) {
        if (stage === "base") continue;
        if (Array.isArray(arr)) {
          checkAscending(arr, `${ctx} (ascension ${stage})`);
          arr.forEach((t) => validateTraitId(t, `${ctx} (ascension ${stage})`));
        }
      }
    } else {
      errors.push(`${ctx}: Missing or invalid traits field`);
    }

    // Validate NP filter tags (optional until data:sync regenerates the entry)
    if (
      svt.np !== undefined &&
      (!Array.isArray(svt.np) || svt.np.length === 0 || !svt.np.every((t) => VALID_NP_TAGS.has(t)))
    ) {
      errors.push(`${ctx}: Invalid np tags field`);
    }

    // Validate default face image
    const defaultImg = path.join(ROOT_DIR, "public", "servants", String(id), "000.webp");
    if (!fileExists(defaultImg)) {
      errors.push(`${ctx}: Missing default image at public/servants/${id}/000.webp`);
    }

    // Validate unified dual-portrait for servant 467
    if (svt.altId) {
      const altImg = path.join(ROOT_DIR, "public", "servants", String(svt.altId), "000.webp");
      if (!fileExists(altImg)) {
        errors.push(`${ctx}: Missing alt image for unified servant at public/servants/${svt.altId}/000.webp`);
      }
    }

    // Check ascension images if multi-ascension
    const hasAscensions =
      typeof rawTraits === "object" && !Array.isArray(rawTraits) && Object.keys(rawTraits).some((k) => k !== "base");
    if (hasAscensions) {
      const standard = ["001", "002"];
      const custom = Object.keys(rawTraits).filter((k) => k !== "base" && !standard.includes(k) && k !== "000");
      if (svt.optionLabels) {
        Object.keys(svt.optionLabels).forEach((k) => {
          if (!standard.includes(k) && k !== "000" && !custom.includes(k)) custom.push(k);
        });
      }
      for (const stage of [...standard, ...custom]) {
        const ascImg = path.join(ROOT_DIR, "public", "servants", String(id), `${stage}.webp`);
        if (!fileExists(ascImg)) {
          errors.push(`${ctx}: Ascension stage "${stage}" image missing at public/servants/${id}/${stage}.webp`);
        }
      }
    }
  }

  // 2b. Validate bond point tables (Bond Calculator level costs)
  console.error(
    `Validating BOND_TABLES (${Object.keys(BOND_TABLES).length} tables over ${Object.keys(BOND_TABLE_BY_SVT).length} servants)...`,
  );
  for (const [key, table] of Object.entries(BOND_TABLES)) {
    if (!Array.isArray(table) || table.length !== 16 || !table.every((v) => Number.isInteger(v) && v > 0)) {
      errors.push(`Bond table ${key}: expected 16 positive integers`);
    }
  }
  for (const [id, key] of Object.entries(BOND_TABLE_BY_SVT)) {
    if (!BOND_TABLES[key]) {
      errors.push(`Bond table ${id}: key "${key}" is missing from BOND_TABLES`);
    }
  }
  for (const id of Object.keys(SERVANT_DATA)) {
    if (!BOND_TABLE_BY_SVT[id]) {
      errors.push(`Servant ${id}: no bond point table`);
    }
  }

  // 2c. Validate per-servant info JSONs (EN + TH) when present
  const servantKeys = Object.keys(SERVANT_DATA);
  const servantInfoBuffers = {
    servant_info: new Map(),
    servant_info_th: new Map(),
  };
  const BUFF_ICON_RE = /\{\{icon:([^}]*)\}\}/g;
  const VALID_ICON_STEM_RE = /^[A-Za-z0-9_-]+$/;
  const SKILL_ICON_PATH_RE = /^skill_icons\/[A-Za-z0-9_.-]+\.webp$/;
  for (const infoSubdir of ["servant_info", "servant_info_th"]) {
    const relInfoDir = `public/${infoSubdir}`;
    const servantInfoDir = path.join(ROOT_DIR, "public", infoSubdir);
    const infoEntries = getDirEntries(servantInfoDir);
    if (servantKeys.length > 0 && infoEntries === null) {
      warnings.push(`${relInfoDir}/ not found; run 'npm run data:sync' to generate per-servant info JSON files`);
      continue;
    }
    if (infoEntries === null) continue;
    console.error(`Validating ${relInfoDir} (${servantKeys.length} expected)...`);
    for (const [id, svt] of Object.entries(SERVANT_DATA)) {
      const infoFilename = `${id}.json`;
      const infoPath = path.join(servantInfoDir, infoFilename);
      if (!infoEntries.has(infoFilename)) {
        errors.push(`Servant ${id}: Missing servant info JSON at ${relInfoDir}/${id}.json`);
        continue;
      }
      try {
        const rawBuf = fs.readFileSync(infoPath);
        servantInfoBuffers[infoSubdir].set(infoFilename, rawBuf);
        const raw = rawBuf.toString("utf8");
        if (raw.includes("https://")) {
          errors.push(`Servant ${id}: ${relInfoDir}/${id}.json must not contain external https:// URLs`);
        }
        const info = JSON.parse(raw);
        if (info.collectionNo !== svt.collectionNo) {
          errors.push(
            `Servant ${id}: servant_info collectionNo mismatch (${info.collectionNo} !== ${svt.collectionNo})`,
          );
        }
        if ("convertedText" in info || "charaGraphs" in info || "faceUrl" in info || "borderedFaceUrl" in info) {
          errors.push(`Servant ${id}: servant_info contains disallowed raw/media keys`);
        }
        if (!Array.isArray(info.saintGraphs)) {
          errors.push(`Servant ${id}: servant_info.saintGraphs must be an array`);
        } else {
          for (const sg of info.saintGraphs) {
            const ok =
              sg &&
              ["key", "label", "file", "kind"].every((f) => typeof sg[f] === "string" && sg[f]) &&
              sg.file.endsWith(".webp") &&
              !sg.file.includes("/") &&
              ["ascension", "costume", "form"].includes(sg.kind);
            if (!ok) errors.push(`Servant ${id}: invalid saintGraphs entry ${JSON.stringify(sg)}`);
          }
        }
        const fmt = info.formatted;
        if (!fmt || !fmt.profile || !Array.isArray(fmt.profile.forms) || !Array.isArray(fmt.slots)) {
          errors.push(`Servant ${id}: servant_info.formatted missing required profile/slots arrays`);
        } else {
          const checkEffectIcons = (effectsList, label) => {
            if (!Array.isArray(effectsList)) return;
            for (const eff of effectsList) {
              if (typeof eff !== "string") continue;
              BUFF_ICON_RE.lastIndex = 0;
              let m;
              while ((m = BUFF_ICON_RE.exec(eff)) !== null) {
                const stem = m[1];
                if (!VALID_ICON_STEM_RE.test(stem)) {
                  errors.push(`Servant ${id}: ${label} has invalid buff icon token ${JSON.stringify(m[0])}`);
                  continue;
                }
                const buffIconPath = path.join(ROOT_DIR, "public", "buff_icons", `${stem}.webp`);
                if (!fileExists(buffIconPath)) {
                  errors.push(`Servant ${id}: ${label} buff icon missing at public/buff_icons/${stem}.webp`);
                }
              }
            }
          };
          for (const slot of fmt.slots) {
            if (!slot || typeof slot !== "object") continue;
            checkEffectIcons(slot.effects, `${slot.slotKey}`);
            if (!slot.variantsByTier || typeof slot.variantsByTier !== "object") {
              continue;
            }
            for (const [tierKey, variant] of Object.entries(slot.variantsByTier)) {
              if (!variant || typeof variant !== "object") continue;
              const checkSkillIcon = (iconVal, label) => {
                if (typeof iconVal !== "string" || !SKILL_ICON_PATH_RE.test(iconVal)) {
                  errors.push(`Servant ${id}: ${label} has invalid skill icon path ${JSON.stringify(iconVal)}`);
                  return;
                }
                const iconDiskPath = path.join(ROOT_DIR, "public", iconVal);
                if (!fileExists(iconDiskPath)) {
                  errors.push(`Servant ${id}: ${label} skill icon missing at public/${iconVal}`);
                }
              };
              if (slot.type === "skill") {
                checkSkillIcon(variant.icon, `${slot.slotKey} tier ${tierKey}`);
              }
              checkEffectIcons(variant.effects, `${slot.slotKey} tier ${tierKey}`);
              if (Array.isArray(variant.forms)) {
                variant.forms.forEach((f, fIdx) => {
                  if (f && typeof f === "object") {
                    if (slot.type === "skill") {
                      checkSkillIcon(f.icon, `${slot.slotKey} tier ${tierKey} form ${fIdx}`);
                    }
                    checkEffectIcons(f.effects, `${slot.slotKey} tier ${tierKey} form ${fIdx}`);
                  }
                });
              }
            }
          }

          if (info.bondCEs !== undefined) {
            const ces = info.bondCEs;
            if (!Array.isArray(ces) || ces.length === 0) {
              errors.push(`Servant ${id}: bondCEs must be a non-empty array`);
            } else {
              ces.forEach((bce, i) => {
                const ok =
                  bce &&
                  typeof bce === "object" &&
                  Number.isInteger(bce.id) &&
                  bce.id > 0 &&
                  typeof bce.name === "string" &&
                  bce.name.trim() !== "" &&
                  typeof bce.equipLine === "string" &&
                  bce.equipLine.trim() !== "" &&
                  Array.isArray(bce.effects);
                if (!ok) {
                  errors.push(`Servant ${id}: invalid bondCEs[${i}] (expected {id, name, equipLine, effects[]})`);
                  return;
                }
                const cePath = path.join(ROOT_DIR, "public", "craft_essences", `${bce.id}.webp`);
                if (!fileExists(cePath)) {
                  errors.push(`Servant ${id}: bondCEs[${i}] image missing at public/craft_essences/${bce.id}.webp`);
                }
                if (bce.altId !== undefined) {
                  if (!Number.isInteger(bce.altId) || bce.altId <= 0 || bce.altId === bce.id) {
                    errors.push(`Servant ${id}: bondCEs[${i}].altId must be a positive integer different from id`);
                  } else {
                    const altPath = path.join(ROOT_DIR, "public", "craft_essences", `${bce.altId}.webp`);
                    if (!fileExists(altPath)) {
                      errors.push(
                        `Servant ${id}: bondCEs[${i}] alternate image missing at public/craft_essences/${bce.altId}.webp`,
                      );
                    }
                  }
                }
                checkEffectIcons(bce.effects, `bondCEs[${i}]`);
              });
            }
          }
        }
      } catch (e) {
        errors.push(`Servant ${id}: Invalid JSON in ${relInfoDir}/${id}.json (${e.message})`);
      }
    }
  }

  // 3. Validate CE_DATA
  console.error(`Validating CE_DATA (${Object.keys(CE_DATA).length} entries)...`);
  for (const [id, ce] of Object.entries(CE_DATA)) {
    const ctx = `CE ${id}`;
    if (!/^\d{5,8}$/.test(id)) {
      errors.push(`${ctx}: Key must be numeric Atlas equip ID (5-8 digits)`);
    }
    if (!ce || typeof ce !== "object") {
      errors.push(`${ctx}: Invalid CE entry`);
      continue;
    }
    if (!ce.name) {
      errors.push(`${ctx}: Missing CE name`);
    }
    if (typeof ce.collectionNo !== "number" || ce.collectionNo <= 0) {
      errors.push(`${ctx}: Missing or invalid collectionNo (expected positive integer)`);
    }

    if (ce.traits !== undefined) {
      if (!Array.isArray(ce.traits) || ce.traits.some((t) => typeof t !== "string" || !t)) {
        errors.push(`${ctx}: traits must be an array of non-empty trait-id strings`);
      } else {
        for (const tid of ce.traits) requireRegisteredTrait(tid, ctx);
      }
    }
    if (ce.traitGroups !== undefined) {
      const badGroup =
        !Array.isArray(ce.traitGroups) ||
        ce.traitGroups.some((g) => !Array.isArray(g) || g.length === 0 || g.some((t) => typeof t !== "string" || !t));
      if (badGroup) {
        errors.push(`${ctx}: traitGroups must be a non-empty array of non-empty trait-id arrays`);
      } else {
        for (const group of ce.traitGroups) for (const tid of group) requireRegisteredTrait(tid, ctx);
      }
    }
    if (ce.alsoMatch !== undefined) {
      if (!Array.isArray(ce.alsoMatch) || ce.alsoMatch.some((t) => typeof t !== "string" || !t)) {
        errors.push(`${ctx}: alsoMatch must be an array of non-empty trait-id strings`);
      } else {
        for (const tid of ce.alsoMatch) requireRegisteredTrait(tid, ctx);
      }
    }
    if (ce.bonus !== undefined && (typeof ce.bonus !== "number" || !Number.isFinite(ce.bonus) || ce.bonus <= 0)) {
      errors.push(`${ctx}: bonus must be a positive number`);
    }
    if (
      ce.flatBonus !== undefined &&
      (typeof ce.flatBonus !== "number" || !Number.isFinite(ce.flatBonus) || ce.flatBonus <= 0)
    ) {
      errors.push(`${ctx}: flatBonus must be a positive number`);
    }

    // Check CEs image
    if (ce.isGroup && ce.options) {
      for (const [optId, opt] of Object.entries(ce.options)) {
        if (!/^\d{5,8}$/.test(optId)) {
          errors.push(`${ctx}: Group option key "${optId}" must be numeric Atlas equip ID (5-8 digits)`);
        }
        if (!opt || typeof opt.collectionNo !== "number" || opt.collectionNo <= 0) {
          errors.push(`${ctx}: Group option "${optId}" missing or invalid collectionNo (expected positive integer)`);
        }
        const optImg = path.join(ROOT_DIR, "public", "craft_essences", `${optId}.webp`);
        if (!fileExists(optImg)) {
          errors.push(`${ctx}: Group option image missing at public/craft_essences/${optId}.webp`);
        }
      }
    } else {
      const ceImg = path.join(ROOT_DIR, "public", "craft_essences", `${id}.webp`);
      if (!fileExists(ceImg)) {
        errors.push(`${ctx}: Image missing at public/craft_essences/${id}.webp`);
      }
    }
  }

  // 4. Validate EVENT_SHOP_DATA — { events: [ { event, currencies, items, farm } ] } (Amendment G)
  function checkShopIcon(entry, what) {
    if (entry.icon === null || entry.icon === undefined) return;
    const publicDir = path.join(ROOT_DIR, "public");
    const iconPath = path.join(publicDir, entry.icon);
    if (!iconPath.startsWith(publicDir + path.sep) || !fileExists(iconPath)) {
      errors.push(
        `Event Shop ${what} ${entry.id}: icon must be null or an existing file under public/ (got "${entry.icon}")`,
      );
    }
  }

  function checkShopName(entry, what) {
    if (typeof entry.name !== "string") {
      errors.push(`Event Shop ${what} ${entry.id}: name must be a string (got ${JSON.stringify(entry.name)})`);
    } else if (!entry.name) {
      warnings.push(`Event Shop ${what} ${entry.id}: name is empty`);
    }
  }

  function validateEventShopCurrencies(currencies, ctx) {
    if (!Array.isArray(currencies)) {
      errors.push(`${ctx}: currencies must be an array (got ${JSON.stringify(currencies)})`);
      return [];
    }
    const currencyIds = new Set();
    currencies.forEach((cur, i) => {
      if (!Number.isInteger(cur.id) || cur.id <= 0) {
        errors.push(`Event Shop currency ${cur.id}: id must be a positive integer`);
      }
      if (currencyIds.has(cur.id)) errors.push(`Event Shop currency ${cur.id}: duplicate id`);
      currencyIds.add(cur.id);
      if (i > 0 && currencies[i - 1].id > cur.id) {
        errors.push(`${ctx}: currencies not sorted ascending at ${cur.id}`);
      }
      /* background carries Atlas' own vocabulary — event 80292 ships "zero" (QP) live — so only
         emptiness is an error here: the tier map ignores strings it cannot name and the CSS
         :where() fallback absorbs them. A closed set would reject the next value Atlas invents. */
      if (typeof cur.background !== "string" || !cur.background) {
        errors.push(
          `Event Shop currency ${cur.id}: background must be a non-empty string (got ${JSON.stringify(cur.background)})`,
        );
      }
      checkShopName(cur, "currency");
      checkShopIcon(cur, "currency");
    });
    return currencyIds;
  }

  const EVENT_SERVERS = new Set(["JP", "NA", "CN", "TW", "KR"]);

  function validateEventShopItems(items, currencyIds, ctx) {
    if (!Array.isArray(items)) {
      errors.push(`${ctx}: items must be an array (got ${JSON.stringify(items)})`);
      return;
    }
    const seenIds = new Set();
    items.forEach((item, i) => {
      const itemCtx = `Event Shop item ${item.id}`;
      if (!Number.isInteger(item.id) || item.id <= 0) {
        errors.push(`${ctx}: items[${i}].id must be a positive integer (got ${JSON.stringify(item.id)})`);
      } else if (seenIds.has(item.id)) {
        errors.push(`${ctx}: duplicate item.id ${item.id}`);
      } else {
        seenIds.add(item.id);
      }
      if (typeof item.purchaseType !== "string" || !item.purchaseType) {
        errors.push(`${itemCtx}: purchaseType must be a non-empty string (got ${JSON.stringify(item.purchaseType)})`);
      }
      const amount = (item.cost || {}).amount;
      if (!currencyIds.has(item.cost && item.cost.itemId)) {
        errors.push(`${itemCtx}: cost.itemId ${JSON.stringify(item.cost && item.cost.itemId)} is not a known currency`);
      }
      if (!Number.isInteger(amount) || amount <= 0) {
        errors.push(`${itemCtx}: cost.amount must be a positive integer`);
      }
      for (const field of ["limitNum", "setNum", "priority"]) {
        if (!Number.isInteger(item[field]) || item[field] < 0) {
          errors.push(`${itemCtx}: ${field} must be a non-negative integer`);
        }
      }
      if (i > 0) {
        const prev = items[i - 1];
        if (prev.priority > item.priority || (prev.priority === item.priority && prev.id > item.id)) {
          errors.push(`${itemCtx}: items not sorted by (priority, id)`);
        }
      }
      checkShopName(item, "item");
      checkShopIcon(item, "item");
    });
  }

  /* farm = { quests: [ { questId, questName, recommendLv, ap, sampleRuns, drops: { [currencyId]:
     { dropExpected, num } } } ], best: { [currencyId]: questId } } (Amendment L2). quests are the
     repeatable quests that pay at least one shop currency on repeat runs; best names the top quest per
     currency. recommendLv stays the string Atlas gives ("70"), but a number is equally readable.
     trades = [ { fromId, toId, costAmount, getNum } ] (Amendment L8): the shop's upgrade exchanges,
     both endpoints shop currencies and the ratio costAmount/getNum strictly positive. */
  function validateEventShopFarm(farm, currencyIds, ctx) {
    if (!farm || typeof farm !== "object" || Array.isArray(farm)) {
      errors.push(`${ctx}: farm must be an object with quests and best (got ${JSON.stringify(farm)})`);
      return;
    }
    if (!Array.isArray(farm.quests)) {
      errors.push(`${ctx}: farm.quests must be an array (got ${JSON.stringify(farm.quests)})`);
      return;
    }
    const questIds = new Set();
    farm.quests.forEach((quest) => validateFarmQuest(ctx, quest, currencyIds, questIds));
    validateFarmBest(ctx, farm.best, currencyIds, questIds);
    if (farm.raids !== undefined) {
      validateFarmRaids(ctx, farm.raids, currencyIds);
    }
  }

  function validateFarmQuest(ctx, quest, currencyIds, questIds, opts = {}) {
    const { requireDrops = true, checkDifficultyLabel = false, label = "farm quest" } = opts;
    const what = `${ctx} ${label} ${quest && quest.questId}`;
    if (!quest || typeof quest !== "object" || Array.isArray(quest)) {
      errors.push(`${what}: ${label} must be an object (got ${JSON.stringify(quest)})`);
      return;
    }
    if (!Number.isInteger(quest.questId) || quest.questId <= 0)
      errors.push(`${what}: questId must be a positive integer`);
    if (questIds.has(quest.questId)) errors.push(`${what}: duplicate ${label}Id`);
    questIds.add(quest.questId);
    if (typeof quest.questName !== "string") errors.push(`${what}: questName must be a string`);
    if (checkDifficultyLabel && quest.difficultyLabel !== undefined && typeof quest.difficultyLabel !== "string") {
      errors.push(`${what}: difficultyLabel must be a string`);
    }
    if (typeof quest.recommendLv !== "string" && typeof quest.recommendLv !== "number") {
      errors.push(`${what}: recommendLv must be a string or number (got ${JSON.stringify(quest.recommendLv)})`);
    }
    for (const field of ["ap", "sampleRuns"]) {
      if (!Number.isInteger(quest[field]) || quest[field] < 0)
        errors.push(`${what}: ${field} must be a non-negative integer`);
    }
    const keys = validateFarmDrops(what, quest.drops, currencyIds);
    if (requireDrops && !keys.length) errors.push(`${what}: drops must carry at least one shop currency`);
  }

  function validateFarmRaids(ctx, raids, currencyIds) {
    if (!Array.isArray(raids)) {
      errors.push(`${ctx}: farm.raids must be an array (got ${JSON.stringify(raids)})`);
      return;
    }
    const bossIds = new Set();
    const raidQuestIds = new Set();
    raids.forEach((boss, index) => {
      const bossCtx = `${ctx} farm raid ${boss && boss.bossId}`;
      if (!boss || typeof boss !== "object" || Array.isArray(boss)) {
        errors.push(`${ctx}: farm.raids[${index}] must be an object (got ${JSON.stringify(boss)})`);
        return;
      }
      if (!Number.isInteger(boss.bossId) || boss.bossId <= 0) {
        errors.push(`${bossCtx}: bossId must be a positive integer`);
      }
      if (bossIds.has(boss.bossId)) errors.push(`${bossCtx}: duplicate bossId`);
      bossIds.add(boss.bossId);
      if (typeof boss.bossName !== "string") errors.push(`${bossCtx}: bossName must be a string`);
      if (!Array.isArray(boss.quests) || boss.quests.length === 0) {
        errors.push(`${bossCtx}: quests must be a non-empty array`);
        return;
      }
      boss.quests.forEach((quest) =>
        validateFarmQuest(bossCtx, quest, currencyIds, raidQuestIds, {
          requireDrops: false,
          checkDifficultyLabel: true,
          label: "raid quest",
        }),
      );
    });
  }

  function validateFarmDrops(what, drops, currencyIds) {
    if (!drops || typeof drops !== "object" || Array.isArray(drops)) {
      errors.push(`${what}.drops: must be an object of currency id to drop figures (got ${JSON.stringify(drops)})`);
      return [];
    }
    for (const [key, drop] of Object.entries(drops)) {
      if (!currencyIds.has(Number(key))) errors.push(`${what}.drops: key ${key} is not a shop currency`);
      if (!drop || typeof drop !== "object" || Array.isArray(drop)) {
        errors.push(`${what}.drops[${key}]: must be an object (got ${JSON.stringify(drop)})`);
        continue;
      }
      if (typeof drop.dropExpected !== "number" || !(drop.dropExpected > 0)) {
        errors.push(`${what}.drops[${key}]: dropExpected must be a number above 0`);
      }
      if (!Number.isInteger(drop.num) || drop.num <= 0)
        errors.push(`${what}.drops[${key}]: num must be a positive integer`);
    }
    return Object.keys(drops);
  }

  function validateFarmBest(ctx, best, currencyIds, questIds) {
    if (!best || typeof best !== "object" || Array.isArray(best)) {
      errors.push(`${ctx}: farm.best must be an object of currency id to quest id (got ${JSON.stringify(best)})`);
      return;
    }
    for (const [key, questId] of Object.entries(best)) {
      if (!currencyIds.has(Number(key))) errors.push(`${ctx}: farm.best key ${key} is not a shop currency`);
      if (!Number.isInteger(questId) || questId <= 0) {
        errors.push(`${ctx}: farm.best ${key}: questId must be a positive integer (got ${JSON.stringify(questId)})`);
        continue;
      }
      if (!questIds.has(questId)) errors.push(`${ctx}: farm.best ${key}: quest ${questId} is not in farm.quests`);
    }
  }

  function validateEventShopTrades(trades, currencyIds, ctx) {
    if (!Array.isArray(trades)) {
      errors.push(`${ctx}: trades must be an array (got ${JSON.stringify(trades)})`);
      return;
    }
    trades.forEach((trade) => {
      const what = `${ctx} trade ${JSON.stringify(trade && [trade.fromId, trade.toId])}`;
      if (!trade || typeof trade !== "object" || Array.isArray(trade)) {
        errors.push(`${what}: trade must be an object`);
        return;
      }
      if (!currencyIds.has(Number(trade.fromId)))
        errors.push(`${what}: fromId ${JSON.stringify(trade.fromId)} is not a shop currency`);
      if (!currencyIds.has(Number(trade.toId)))
        errors.push(`${what}: toId ${JSON.stringify(trade.toId)} is not a shop currency`);
      if (Number(trade.fromId) === Number(trade.toId)) errors.push(`${what}: fromId and toId are the same currency`);
      for (const field of ["costAmount", "getNum"]) {
        if (!Number.isInteger(trade[field]) || trade[field] <= 0)
          errors.push(`${what}: ${field} must be a positive integer`);
      }
    });
  }

  function validateEventShopBonusCes(bonusCes, currencyIds, ctx) {
    if (!Array.isArray(bonusCes)) {
      errors.push(`${ctx}: bonusCes must be an array (got ${JSON.stringify(bonusCes)})`);
      return;
    }
    const ceIds = new Set();
    bonusCes.forEach((ce, i) => {
      const what = `${ctx} bonus CE ${ce && ce.id}`;
      if (!ce || typeof ce !== "object" || Array.isArray(ce)) {
        errors.push(`${ctx}: bonusCes[${i}] must be an object`);
        return;
      }
      if (!Number.isInteger(ce.id) || ce.id <= 0) {
        errors.push(`${what}: id must be a positive integer`);
      }
      if (ceIds.has(ce.id)) errors.push(`${what}: duplicate bonus CE id`);
      ceIds.add(ce.id);
      if (!Number.isInteger(ce.rarity) || ce.rarity < 1 || ce.rarity > 5) {
        errors.push(`${what}: rarity must be an integer 1..5 (got ${JSON.stringify(ce.rarity)})`);
      }
      if (i > 0) {
        const prev = bonusCes[i - 1];
        if (prev.rarity > ce.rarity || (prev.rarity === ce.rarity && prev.id >= ce.id)) {
          errors.push(`${ctx}: bonusCes not sorted by (rarity asc, id asc) at ${ce.id}`);
        }
      }
      checkShopName(ce, "bonus CE");
      checkShopIcon(ce, "bonus CE");
      if (!ce.bonuses || typeof ce.bonuses !== "object" || Array.isArray(ce.bonuses)) {
        errors.push(`${what}: bonuses must be an object`);
        return;
      }
      const bonusEntries = Object.entries(ce.bonuses);
      if (!bonusEntries.length) {
        errors.push(`${what}: bonuses must include at least one shop currency`);
      }
      for (const [cidKey, bonus] of bonusEntries) {
        if (!currencyIds.has(Number(cidKey))) {
          errors.push(`${what}.bonuses: key ${cidKey} is not a shop currency`);
        }
        if (!bonus || typeof bonus !== "object" || Array.isArray(bonus)) {
          errors.push(`${what}.bonuses[${cidKey}]: must be an object`);
          continue;
        }
        if (!Number.isInteger(bonus.nonLimitBreak) || bonus.nonLimitBreak <= 0) {
          errors.push(`${what}.bonuses[${cidKey}]: nonLimitBreak must be a positive integer`);
        }
        if (!Number.isInteger(bonus.limitBreak) || bonus.limitBreak < (bonus.nonLimitBreak || 1)) {
          errors.push(`${what}.bonuses[${cidKey}]: limitBreak must be an integer >= nonLimitBreak`);
        }
      }
    });
  }

  function validateEventMeta(event, label) {
    if (typeof event.shortName !== "string") {
      errors.push(`${label}: shortName must be a string (got ${JSON.stringify(event.shortName)})`);
    }
    if (!Number.isInteger(event.startedAt)) {
      errors.push(`${label}: startedAt must be an integer (got ${JSON.stringify(event.startedAt)})`);
    }
    if (!Number.isInteger(event.endedAt)) {
      errors.push(`${label}: endedAt must be an integer (got ${JSON.stringify(event.endedAt)})`);
    }
  }

  function validateEventShopSnapshot(snapshot, index, total) {
    if (!snapshot || typeof snapshot.event !== "object" || snapshot.event === null) {
      errors.push(`Event Shop: events[${index}].event must be an object (got ${JSON.stringify(snapshot)})`);
      return;
    }
    const event = snapshot.event;
    const ctx = `Event Shop event ${event.id}`;
    if (!Number.isInteger(event.id) || event.id <= 0) {
      errors.push(`Event Shop: events[${index}].event.id must be a positive integer (got ${JSON.stringify(event.id)})`);
    }
    checkShopName(event, "event");
    validateEventMeta(event, ctx);
    const currencyIds = validateEventShopCurrencies(snapshot.currencies, ctx);
    validateEventShopItems(snapshot.items, currencyIds, ctx);
    validateEventShopFarm(snapshot.farm, currencyIds, ctx);
    validateEventShopTrades(snapshot.trades, currencyIds, ctx);
    validateEventShopBonusCes(snapshot.bonusCes, currencyIds, ctx);
    if (index > 0) {
      const prev = total[index - 1];
      if ((prev.event.startedAt || 0) < (event.startedAt || 0)) {
        errors.push(`${ctx}: events not sorted by startedAt descending`);
      }
    }
  }

  function validateEventShop(data) {
    if (!Array.isArray(data.events)) {
      errors.push(`Event Shop: events must be an array (got ${JSON.stringify(data.events)})`);
      return;
    }
    data.events.forEach((snapshot, index) => validateEventShopSnapshot(snapshot, index, data.events));
    if (data.servers !== undefined) {
      if (!data.servers || typeof data.servers !== "object" || Array.isArray(data.servers)) {
        errors.push(`Event Shop: servers must be an object`);
        return;
      }
      const knownIds = new Set(data.events.map((s) => s.event && s.event.id));
      for (const [server, list] of Object.entries(data.servers)) {
        if (!EVENT_SERVERS.has(server)) {
          errors.push(`Event Shop: unknown server key ${JSON.stringify(server)}`);
        }
        if (!Array.isArray(list)) {
          errors.push(`Event Shop server ${server}: list must be an array`);
          continue;
        }
        list.forEach((ev, idx) => {
          if (!ev || !Number.isInteger(ev.id) || !knownIds.has(ev.id)) {
            errors.push(`Event Shop server ${server}[${idx}]: unknown event id ${JSON.stringify(ev && ev.id)}`);
          }
          checkShopName(ev || {}, `server ${server}`);
          validateEventMeta(ev || {}, `Event Shop server ${server}[${idx}]`);
        });
      }
    }
  }

  console.error(`Validating EVENT_SHOP_DATA...`);
  const shop = EVENT_SHOP_DATA || {};
  if (!Array.isArray(shop.events) || shop.events.length === 0) {
    console.error("  events: [] — empty stub, shop checks skipped.");
  } else {
    validateEventShop(shop);
  }

  // 5. Validate split static JSON chunks under public/data/ when present
  const splitDataDir = path.join(ROOT_DIR, "public", "data");
  if (checkSplitChunks && getDirEntries(splitDataDir) !== null) {
    console.error("Validating public/data/ split chunks...");
    const chunkRawCache = new Map();
    const readChunkRaw = (rel) => {
      if (chunkRawCache.has(rel)) return chunkRawCache.get(rel);
      const p = path.join(splitDataDir, rel);
      if (!fileExists(p)) {
        chunkRawCache.set(rel, undefined);
        return undefined;
      }
      const raw = fs.readFileSync(p, "utf8");
      chunkRawCache.set(rel, raw);
      return raw;
    };
    const readChunkJson = (rel) => {
      let raw;
      try {
        raw = readChunkRaw(rel);
      } catch (e) {
        errors.push(`Invalid public/data/${rel}: ${e.message}`);
        return undefined;
      }
      if (raw === undefined) {
        errors.push(`public/data/${rel} is missing`);
        return undefined;
      }
      try {
        return JSON.parse(raw);
      } catch (e) {
        errors.push(`Invalid public/data/${rel}: ${e.message}`);
        return undefined;
      }
    };
    const isPlainObject = (v) => !!v && typeof v === "object" && !Array.isArray(v);
    const checkChunkObject = (rel, data, { nonEmpty = false } = {}) => {
      if (data === undefined) return false;
      if (!isPlainObject(data)) {
        errors.push(`public/data/${rel} must be a JSON object`);
        return false;
      }
      if (nonEmpty && Object.keys(data).length === 0) {
        errors.push(`public/data/${rel} is empty`);
      }
      return true;
    };

    const eventsDir = path.join(splitDataDir, "events");
    const eventEntries = getDirEntries(eventsDir);
    const manifest = readChunkJson("manifest.json");
    if (manifest !== undefined) {
      if (!isPlainObject(manifest)) {
        errors.push("public/data/manifest.json must be a JSON object");
      } else {
        if (typeof manifest.version !== "string" || !manifest.version) {
          errors.push("public/data/manifest.json version must be a non-empty string");
        } else {
          try {
            const chunks = {};
            for (const rel of MANIFEST_CHUNK_FILES) {
              const raw = readChunkRaw(rel);
              if (raw !== undefined) chunks[rel] = raw;
            }
            if (eventEntries !== null) {
              for (const fname of [...eventEntries].sort()) {
                if (fname.endsWith(".json")) {
                  const raw = readChunkRaw(`events/${fname}`);
                  if (raw !== undefined) chunks[`events/${fname}`] = raw;
                }
              }
            }
            const expected = computeManifestVersion({
              imageVersion: IMAGE_VERSION,
              chunks,
              servantInfoDir: path.join(ROOT_DIR, "public", "servant_info"),
              servantInfoThDir: path.join(ROOT_DIR, "public", "servant_info_th"),
              servantInfoFiles: servantInfoBuffers.servant_info,
              servantInfoThFiles: servantInfoBuffers.servant_info_th,
            });
            if (manifest.version !== expected) {
              errors.push(
                `public/data/manifest.json version (${manifest.version}) does not match the current chunks + public/servant_info{,_th} (${expected}); rerun node scripts/split_data_chunks.js`,
              );
            }
          } catch (e) {
            errors.push(`Cannot recompute public/data/manifest.json version: ${e.message}`);
          }
        }
        if (!Number.isInteger(manifest.servantCount)) {
          errors.push(
            `public/data/manifest.json servantCount must be an integer (got ${JSON.stringify(manifest.servantCount)})`,
          );
        } else if (manifest.servantCount !== servantKeys.length) {
          errors.push(
            `public/data/manifest.json servantCount (${manifest.servantCount}) !== SERVANT_DATA (${servantKeys.length})`,
          );
        }
        if (!Number.isInteger(manifest.eventCount)) {
          errors.push(
            `public/data/manifest.json eventCount must be an integer (got ${JSON.stringify(manifest.eventCount)})`,
          );
        } else if (manifest.eventCount !== (shop.events || []).length) {
          errors.push(
            `public/data/manifest.json eventCount (${manifest.eventCount}) !== EVENT_SHOP_DATA (${(shop.events || []).length})`,
          );
        }
      }
    }

    const servantsIndexChunk = readChunkJson("servants-index.json");
    if (checkChunkObject("servants-index.json", servantsIndexChunk, { nonEmpty: servantKeys.length > 0 })) {
      for (const [id, entry] of Object.entries(servantsIndexChunk)) {
        if (!entry || typeof entry !== "object") continue;
        if (
          entry.originalName !== undefined &&
          (typeof entry.originalName !== "string" || !entry.originalName.trim())
        ) {
          errors.push(`public/data/servants-index.json ${id}: invalid originalName (expected non-empty JP string)`);
        }
        const source = SERVANT_DATA[id];
        if (source && source.originalName && entry.originalName && source.originalName !== entry.originalName) {
          errors.push(
            `public/data/servants-index.json ${id}: originalName mismatch (${entry.originalName} !== ${source.originalName})`,
          );
        }
        if (
          entry.originalOptionNames !== undefined &&
          (!isPlainObject(entry.originalOptionNames) ||
            Object.entries(entry.originalOptionNames).some(([k, v]) => !k || typeof v !== "string" || !v.trim()))
        ) {
          errors.push(
            `public/data/servants-index.json ${id}: invalid originalOptionNames (expected object of non-empty JP strings)`,
          );
        }
        if (
          source &&
          source.originalOptionNames &&
          entry.originalOptionNames &&
          JSON.stringify(source.originalOptionNames) !== JSON.stringify(entry.originalOptionNames)
        ) {
          errors.push(`public/data/servants-index.json ${id}: originalOptionNames mismatch with SERVANT_DATA`);
        }
      }
    }
    checkChunkObject("servants-traits.json", readChunkJson("servants-traits.json"), {
      nonEmpty: servantKeys.length > 0,
    });

    const bondChunk = readChunkJson("bond-growth.json");
    if (checkChunkObject("bond-growth.json", bondChunk)) {
      if (!isPlainObject(bondChunk.tables)) errors.push("public/data/bond-growth.json tables must be an object");
      if (!isPlainObject(bondChunk.bySvt)) errors.push("public/data/bond-growth.json bySvt must be an object");
    }

    const eventIndex = readChunkJson("event-shop-index.json");
    if (checkChunkObject("event-shop-index.json", eventIndex)) {
      if (!Array.isArray(eventIndex.events)) errors.push("public/data/event-shop-index.json events must be an array");
      if (!isPlainObject(eventIndex.servers))
        errors.push("public/data/event-shop-index.json servers must be an object");
    }

    // The changelog is written by the sync's changelog stage, so it is optional on a checkout that
    // has not synced yet; validate its shape only when present.
    if (fileExists(path.join(splitDataDir, "changelog.json"))) {
      const changelog = readChunkJson("changelog.json");
      if (!isPlainObject(changelog)) {
        errors.push("public/data/changelog.json must be a JSON object");
      } else {
        if (!Number.isInteger(changelog.latestTs)) {
          errors.push(
            `public/data/changelog.json latestTs must be an integer (got ${JSON.stringify(changelog.latestTs)})`,
          );
        }
        if (!Array.isArray(changelog.entries)) {
          errors.push("public/data/changelog.json entries must be an array");
        }
      }
    }

    if (eventEntries !== null) {
      for (const fname of eventEntries) {
        if (!fname.endsWith(".json")) continue;
        const snap = readChunkJson(`events/${fname}`);
        if (snap === undefined) continue;
        if (!isPlainObject(snap) || !isPlainObject(snap.event)) {
          errors.push(`public/data/events/${fname} must be a JSON object with an event object`);
        }
      }
    }
  } else if (checkSplitChunks && servantKeys.length > 0) {
    const msg =
      "public/data/ split chunks directory is missing; run 'node scripts/split_data_chunks.js' before validate_data.js";
    if (process.env.CI) {
      errors.push(msg);
    } else {
      warnings.push(msg);
    }
  }

  return { errors, warnings };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const argv = process.argv.slice(2);
  if (wantsHelp(argv)) {
    process.stdout.write(`${USAGE}\n`);
    process.exit(EX_OK);
  }
  parseCliArgs({ argv, usage: USAGE });

  const report = await validateData();
  const info = (msg) => process.stderr.write(`${msg}\n`);
  info("--------------------------------------------------");
  if (report.warnings.length > 0) {
    info(`Warnings (${report.warnings.length}):`);
    report.warnings.slice(0, 10).forEach((w) => info(`  [WARN] ${w}`));
    if (report.warnings.length > 10) info(`  ... and ${report.warnings.length - 10} more warnings.`);
  }
  if (report.errors.length > 0) {
    info(`\nFAILED with ${report.errors.length} error(s):`);
    report.errors.forEach((e) => info(`  [ERROR] ${e}`));
    process.exit(EX_ERROR);
  }
  info("SUCCESS: All data, traits, and images validated cleanly.");
  process.exit(EX_OK);
}
