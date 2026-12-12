import { hasOptionLabel, resolveOptionLabel, t, tFormOverride, translateAscensionStageLabel } from "../i18n";
import type { EntityId } from "../schemas";

export function formatNumber(val) {
  if (val === null || val === undefined || val === "") return "-";
  const num = Number(String(val).replace(/,/g, ""));
  return isNaN(num) ? String(val) : num.toLocaleString();
}

export function getRarityStars(rarity) {
  return `\u2605${Number(rarity) || 0}`;
}

export function formatServantNo(collectionNo: number, id: EntityId): string {
  return collectionNo > 0 ? `No.${String(collectionNo).padStart(3, "0")}` : `ID.${id}`;
}

export function translateOptionLabel(rawLabel) {
  return resolveOptionLabel(rawLabel);
}

export function getFormDisplayLabel(form: any, options: any = {}): string {
  if (!form) return "";
  const { bracketFormNumber = true, inferMetaFormLabel = true, svtId = null } = options;
  let lbl = (form.label || form.name || "").trim();
  if (hasOptionLabel(lbl)) return resolveOptionLabel(lbl) ?? "";
  let stripped = lbl.replace(/^\[+|\]+$/g, "").trim();
  if (hasOptionLabel(stripped)) return resolveOptionLabel(stripped) ?? "";
  if (/^If\s+/i.test(stripped)) stripped = stripped.replace(/^If\s+/i, "").trim();
  if (hasOptionLabel(stripped)) return resolveOptionLabel(stripped) ?? "";
  if (/^If\s+/i.test(lbl)) lbl = lbl.replace(/^If\s+/i, "").trim();
  if (hasOptionLabel(lbl)) return resolveOptionLabel(lbl) ?? "";

  const finalLabel = stripped || lbl;
  const cleaned = /^If\s+/i.test(finalLabel) ? finalLabel.replace(/^If\s+/i, "").trim() : finalLabel;

  // Per-servant override first, before any bracket/meta formatting, so a mapped label renders verbatim.
  if (svtId !== null) {
    const override = tFormOverride(svtId, cleaned);
    if (override) return override;
  }

  const formNumMatch = cleaned.match(/^Form\s+(\d+)$/i);
  if (formNumMatch) {
    if (inferMetaFormLabel && form.metaLines && form.metaLines.length > 0) {
      let card = "";
      let type = "";
      if (form.metaLines.some((m) => /^Arts\b/i.test(m))) card = t("term.card.arts");
      else if (form.metaLines.some((m) => /^Buster\b/i.test(m))) card = t("term.card.buster");
      else if (form.metaLines.some((m) => /^Quick\b/i.test(m))) card = t("term.card.quick");

      if (form.metaLines.some((m) => /\bSingle-Target\b|โจมตีเดี่ยว/i.test(m))) type = t("term.npTarget.st");
      else if (form.metaLines.some((m) => /\bAOE\b|โจมตีหมู่/i.test(m))) type = t("term.npTarget.aoe");
      else if (form.metaLines.some((m) => /\bSpecial\b|\bSupport\b|พิเศษ|สนับสนุน/i.test(m)))
        type = t("term.npTarget.special");

      if (card && type) return `${card} ${type}`;
      if (card) return card;
      if (type) return type;
    }
    return bracketFormNumber
      ? t("servantInfo.modal.formBracketN", { n: formNumMatch[1] })
      : t("servantInfo.modal.formN", { n: formNumMatch[1] });
  }

  const dressMatch = cleaned.match(/^Spiritron Dress:\s*(.+)$/i);
  if (dressMatch) return t("servantInfo.spiritronDressForm", { name: dressMatch[1].trim() });

  if (/^AOE$/i.test(cleaned)) return t("term.npTarget.aoe");
  if (/^Single-Target$/i.test(cleaned)) return t("term.npTarget.st");
  if (/^Special$/i.test(cleaned)) return t("term.npTarget.special");
  if (/^Support$/i.test(cleaned)) return t("term.npTarget.support");
  return translateAscensionStageLabel(cleaned) ?? "";
}

const NON_OPTION_TAG_PREFIXES = [
  "usable only when",
  "cannot use at the start",
  "cannot be used at the start",
  "unknown ",
  "ใช้ได้เฉพาะเมื่อ",
  "ไม่สามารถใช้ตอนเริ่มการต่อสู้ได้",
];

export function parseBlockHeaderOptions(rawEffects: any, headerRegex: any, formatLabel: any, kind: any = "block") {
  const options: any[] = [];
  const sharedEffects: any[] = [];
  let currentOpt: any = null;

  rawEffects.forEach((line) => {
    const m = String(line || "").match(headerRegex);
    if (m) {
      const label = formatLabel(m[1]);
      currentOpt = {
        idx: options.length,
        raw: label,
        label,
        rawMatch: m[1],
        effects: [...sharedEffects],
        ownEffects: [],
      };
      options.push(currentOpt);
    } else if (currentOpt) {
      currentOpt.effects.push(line);
      currentOpt.ownEffects.push(line);
    } else {
      sharedEffects.push(line);
    }
  });

  if (options.length < 2) return null;
  return { hasOptions: true, kind, sharedEffects, options };
}

export function parseSkillOptions(rawEffects) {
  if (!rawEffects || !Array.isArray(rawEffects)) {
    return { hasOptions: false, kind: null, sharedEffects: [], options: [] };
  }

  const cycleResult = parseBlockHeaderOptions(
    rawEffects,
    /^\[(\d+(?:st|nd|rd|th)\s+Time)\]$/i,
    (v) => resolveOptionLabel(v),
    "cycle",
  );
  if (cycleResult) {
    const first = cycleResult.options[0];
    const last = cycleResult.options[cycleResult.options.length - 1];
    last.label = `${last.label} -> ${first.label}`;
    return cycleResult;
  }

  const weightResult = parseBlockHeaderOptions(
    rawEffects,
    /^\[(\d+(?:\.\d+)?)%\s*Chance\]$/i,
    (v) => `${v}%`,
    "weight",
  );
  if (weightResult) return weightResult;

  let headerOptions: any[] = [];
  let hasSelectHeader = false;
  const cleanLines: any[] = [];

  rawEffects.forEach((line) => {
    const headerMatch = line.match(/^(?:Select\s+\d+\s+Options|เลือก\s+\d+\s+ตัวเลือก)(?:\s*\((.+)\))?/i);
    if (headerMatch) {
      hasSelectHeader = true;
      if (headerMatch[1]) {
        const rawTags = [...headerMatch[1].matchAll(/\[([^\]]+)\]/g)].map((m) => m[1].trim());
        if (rawTags.length > 0) headerOptions = rawTags;
      }
    } else {
      cleanLines.push(line);
    }
  });

  const tagsFound: any[] = [];
  cleanLines.forEach((line) => {
    const m = line.match(/^\[([^[\]]+)\]\s+/);
    if (m) {
      const tag = m[1].trim();
      const lowerTag = tag.toLowerCase();
      const isAllowedOptionTag =
        hasSelectHeader || hasOptionLabel(tag) || /^option\s+\d+$/i.test(tag) || /^\d+個消費する$/.test(tag);
      if (
        isAllowedOptionTag &&
        lowerTag !== "demerit" &&
        !NON_OPTION_TAG_PREFIXES.some((prefix) => lowerTag.startsWith(prefix)) &&
        !tagsFound.includes(tag)
      ) {
        tagsFound.push(tag);
      }
    }
  });

  if (!hasSelectHeader && tagsFound.length === 0 && !cleanLines.some((t) => /^Option\s+\d+/i.test(t))) {
    return { hasOptions: false, kind: null, sharedEffects: [], options: [] };
  }

  let optionRaws: any[] = [];
  if (headerOptions.length >= 2) {
    optionRaws = headerOptions;
  } else if (tagsFound.length >= 2) {
    optionRaws = tagsFound;
  } else if (tagsFound.length === 1) {
    const singleTag = tagsFound[0];
    const opt1 = singleTag === "10個消費する" || singleTag.includes("消費") ? "消費しない" : "Option 1";
    optionRaws = [opt1, singleTag];
  } else if (hasSelectHeader) {
    optionRaws = ["Option 1", "Option 2"];
  }

  if (optionRaws.length < 2) {
    return { hasOptions: false, kind: null, sharedEffects: [], options: [] };
  }

  const options: any[] = optionRaws.map((raw, idx) => {
    const optNumMatch = typeof raw === "string" ? raw.match(/^Option\s+(\d+)$/i) : null;
    const label = optNumMatch
      ? t("servantInfo.modal.optionN", { n: optNumMatch[1] })
      : raw
        ? translateOptionLabel(raw)
        : t("servantInfo.modal.optionN", { n: idx + 1 });
    return {
      idx,
      raw,
      label,
      effects: [],
      ownEffects: [],
    };
  });

  const sharedEffects: any[] = [];
  cleanLines.forEach((line) => {
    let matchedOptIdx = -1;
    let strippedLine = line;

    for (let i = 0; i < options.length; i++) {
      const opt = options[i];
      if (opt.raw && line.startsWith(`[${opt.raw}]`)) {
        matchedOptIdx = i;
        strippedLine = line.replace(`[${opt.raw}]`, "").trim();
        break;
      }
      const optRegex = new RegExp(`^\\[Option\\s+${i + 1}\\]\\s*`, "i");
      if (optRegex.test(line)) {
        matchedOptIdx = i;
        strippedLine = line.replace(optRegex, "").trim();
        break;
      }
    }

    if (matchedOptIdx >= 0) {
      options[matchedOptIdx].effects.push(strippedLine);
      options[matchedOptIdx].ownEffects.push(strippedLine);
    } else {
      sharedEffects.push(line);
      options.forEach((opt) => opt.effects.push(line));
    }
  });

  return { hasOptions: true, kind: "select", sharedEffects, options };
}

export function hasBracketedStageBlocks(blocks) {
  return Array.isArray(blocks) && blocks.some((line) => /^\[.+\]$/.test(String(line || "").trim()));
}

export function parseProfileBlocksByStage(blocks, fallbackValue) {
  const byStage = { 1: fallbackValue, 2: fallbackValue, 3: fallbackValue };
  if (!Array.isArray(blocks) || blocks.length === 0) return byStage;
  let currentStages: any = null;
  for (const rawItem of blocks) {
    const item = String(rawItem || "").trim();
    if (!item) continue;
    const tagMatch = item.match(/^\[(.+)\]$/);
    if (tagMatch) {
      const hdr = tagMatch[1].toLowerCase();
      const stages: any[] = [];
      if (/\b1st\b/.test(hdr)) stages.push("1");
      if (/\b2nd\b/.test(hdr)) stages.push("2");
      if (/\b3rd\b/.test(hdr)) stages.push("3");
      currentStages = stages.length > 0 ? stages : null;
      continue;
    }
    const val = item.replace(/^(?:Alignment|Sub-Attribute|Gender)\s*:\s*/i, "").trim();
    if (!val) continue;
    const targets = currentStages || ["1", "2", "3"];
    targets.forEach((s) => {
      byStage[s] = val;
    });
  }
  return byStage;
}

export function groupProfileStages(keyForStage) {
  const t1 = keyForStage("1");
  const t2 = keyForStage("2");
  const t3 = keyForStage("3");
  if (t1 === t2 && t2 === t3) return null;
  if (t1 === t2) {
    return [
      { label: "1st&2nd Ascension", stage: "1" },
      { label: "3rd Ascension", stage: "3" },
    ];
  }
  if (t1 === t3) {
    return [
      { label: "1st&3rd Ascension", stage: "1" },
      { label: "2nd Ascension", stage: "2" },
    ];
  }
  if (t2 === t3) {
    return [
      { label: "1st Ascension", stage: "1" },
      { label: "2nd&3rd Ascension", stage: "2" },
    ];
  }
  return [
    { label: "1st Ascension", stage: "1" },
    { label: "2nd Ascension", stage: "2" },
    { label: "3rd Ascension", stage: "3" },
  ];
}

export function normalizeProfileForms(svt, profile) {
  if (profile && Array.isArray(profile.forms) && profile.forms.length > 0) {
    const normalized = profile.forms.map((f, i) => ({
      index: i,
      globalFormIndex: f.globalFormIndex !== undefined ? f.globalFormIndex : i,
      label: f.label || "",
      className: f.className || svt.className || "",
      alignment: f.alignment || "Unknown",
      subAttr: f.subAttr || "Unknown",
      gender: f.gender || "Unknown",
      rarity: f.rarity !== undefined ? f.rarity : svt.rarity || 0,
      hpBase: f.hpBase !== undefined ? f.hpBase : svt.hpBase || "",
      hpMax: f.hpMax !== undefined ? f.hpMax : svt.hpMax || "",
      atkBase: f.atkBase !== undefined ? f.atkBase : svt.atkBase || "",
      atkMax: f.atkMax !== undefined ? f.atkMax : svt.atkMax || "",
      cardDeck: f.cardDeck || "",
      hits: Array.isArray(f.hits) ? f.hits : [],
      traits: Array.isArray(f.traits) ? f.traits : [],
    }));
    const hasBracketedBlock =
      normalized.length === 1 &&
      [profile.attributeBlocks, profile.alignmentBlocks, profile.genderBlocks].some(hasBracketedStageBlocks);
    if (hasBracketedBlock) {
      const base = normalized[0];
      const alignByStage = parseProfileBlocksByStage(profile.alignmentBlocks, base.alignment);
      const attrByStage = parseProfileBlocksByStage(profile.attributeBlocks, base.subAttr);
      const genderByStage = parseProfileBlocksByStage(profile.genderBlocks, base.gender);
      const groups = groupProfileStages((s) => `${alignByStage[s]}\0${attrByStage[s]}\0${genderByStage[s]}`);
      if (groups) {
        return groups.map((g, i) => ({
          ...base,
          index: i,
          label: g.label,
          alignment: alignByStage[g.stage],
          subAttr: attrByStage[g.stage],
          gender: genderByStage[g.stage],
        }));
      }
    }
    return normalized;
  }
  return [
    {
      index: 0,
      globalFormIndex: 0,
      label: "",
      className: svt.className || "",
      alignment: "Unknown",
      subAttr: "Unknown",
      gender: "Unknown",
      rarity: svt.rarity || 0,
      hpBase: svt.hpBase || "",
      hpMax: svt.hpMax || "",
      atkBase: svt.atkBase || "",
      atkMax: svt.atkMax || "",
      cardDeck: "",
      hits: [],
      traits: [],
    },
  ];
}

/* A changelog new-costume row carries only a costumeId, which a Saint Graph costume entry stores as
   its `key`. Returns the entry index, or 0 when the id is missing or matches nothing (clean fallback). */
export function resolveSaintGraphIndex(entries, costumeId) {
  if (costumeId == null || !Array.isArray(entries)) return 0;
  const key = String(costumeId);
  const idx = entries.findIndex((e) => e && e.kind === "costume" && String(e.key) === key);
  return idx >= 0 ? idx : 0;
}

export function formatStageFieldSummary(blocks, fallbackValue) {
  if (!hasBracketedStageBlocks(blocks)) return null;
  const byStage = parseProfileBlocksByStage(blocks, fallbackValue);
  const groups = groupProfileStages((s) => byStage[s]);
  if (!groups) return byStage["1"] || fallbackValue || "";
  return groups.map((g) => `${byStage[g.stage]} (${translateAscensionStageLabel(g.label)})`).join(", ");
}

const INLINE_ASCENSION_TAG_RE = /\s*\(((?:1st&2nd|1st&3rd|2nd&3rd|1st|2nd|3rd|Final) Ascension)\)/g;

export function localizeInlineAscensionTags(value) {
  if (!value) return value;
  return String(value).replace(INLINE_ASCENSION_TAG_RE, (_, stage) => ` (${translateAscensionStageLabel(stage)})`);
}

export const EMPTY_EFFECTS_FALLBACK = {
  get passive() {
    return t("servantInfo.modal.emptyPassive");
  },
  get append() {
    return t("servantInfo.modal.emptyAppend");
  },
  get skill() {
    return t("servantInfo.modal.emptySkill");
  },
  get np() {
    return t("servantInfo.modal.emptyNp");
  },
  get bondCE() {
    return t("servantInfo.modal.emptyEffects");
  },
};

export function buildCaptureFilename(collectionNo, servantName, slotTitle) {
  const clean = (s) =>
    String(s ?? "")
      // eslint-disable-next-line no-control-regex
      .replace(/[\\/:*?"<>|\u0000-\u001f]/g, "")
      .trim()
      .replace(/\s+/g, "_");
  const base = [clean(collectionNo), clean(servantName), clean(slotTitle)].filter(Boolean).join("_") || "card";
  return `${base.slice(0, 120)}.png`;
}

export function buildMarkdownFilename(svt, displayName) {
  const source = svt || {};
  return buildCaptureFilename(source.collectionNo, displayName || source.name, "").replace(/\.png$/, ".md");
}

export const SCALING_NOTE_REGEX =
  /^<(?:(?:effect|Special Attack damage|strength|STR)\s+increases\s+(?:with|when|by)|(?:times|cooldown turns reduced)\s+increase\s+with|increases\s+by)\s+[^<>]+>$/;
