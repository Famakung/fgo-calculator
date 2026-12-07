import { hasOptionLabel, resolveOptionLabel, t, translateAscensionStageLabel } from "../i18n.js";

export function formatNumber(val) {
  if (val === null || val === undefined || val === "") return "-";
  const num = Number(String(val).replace(/,/g, ""));
  return isNaN(num) ? String(val) : num.toLocaleString();
}

export function getRarityStars(rarity) {
  return `\u2605${Number(rarity) || 0}`;
}

export { formatServantNo } from "../presentation.js";

export function translateOptionLabel(rawLabel) {
  return resolveOptionLabel(rawLabel);
}

export function getFormDisplayLabel(form) {
  if (!form) return "";
  let lbl = (form.label || form.name || "").trim();
  if (hasOptionLabel(lbl)) return resolveOptionLabel(lbl);
  let stripped = lbl.replace(/^\[+|\]+$/g, "").trim();
  if (hasOptionLabel(stripped)) return resolveOptionLabel(stripped);
  if (/^If\s+/i.test(stripped)) stripped = stripped.replace(/^If\s+/i, "").trim();
  if (hasOptionLabel(stripped)) return resolveOptionLabel(stripped);
  if (/^If\s+/i.test(lbl)) lbl = lbl.replace(/^If\s+/i, "").trim();
  if (hasOptionLabel(lbl)) return resolveOptionLabel(lbl);

  const formNumMatch = lbl.match(/^Form\s+(\d+)$/i);
  if (formNumMatch) {
    if (form.metaLines && form.metaLines.length > 0) {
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
    return t("servantInfo.modal.formBracketN", { n: formNumMatch[1] });
  }

  const finalLabel = stripped || lbl;
  const cleaned = /^If\s+/i.test(finalLabel) ? finalLabel.replace(/^If\s+/i, "").trim() : finalLabel;
  return translateAscensionStageLabel(cleaned);
}

export function parseBlockHeaderOptions(rawEffects, headerRegex, formatLabel) {
  const options = [];
  const sharedEffects = [];
  let currentOpt = null;

  rawEffects.forEach((line) => {
    const m = String(line || "").match(headerRegex);
    if (m) {
      const label = formatLabel(m[1]);
      currentOpt = {
        idx: options.length,
        raw: label,
        label,
        effects: [...sharedEffects],
      };
      options.push(currentOpt);
    } else if (currentOpt) {
      currentOpt.effects.push(line);
    } else {
      sharedEffects.push(line);
    }
  });

  if (options.length < 2) return null;
  return { hasOptions: true, options };
}

export function parseSkillOptions(rawEffects) {
  if (!rawEffects || !Array.isArray(rawEffects)) {
    return { hasOptions: false, options: [] };
  }

  const cycleResult = parseBlockHeaderOptions(rawEffects, /^\[(\d+(?:st|nd|rd|th)\s+Time)\]$/i, (v) =>
    resolveOptionLabel(v),
  );
  if (cycleResult) {
    const first = cycleResult.options[0];
    const last = cycleResult.options[cycleResult.options.length - 1];
    last.label = `${last.label} -> ${first.label}`;
    return cycleResult;
  }

  const weightResult = parseBlockHeaderOptions(rawEffects, /^\[(\d+(?:\.\d+)?)%\s*Chance\]$/i, (v) => `${v}%`);
  if (weightResult) return weightResult;

  let headerOptions = [];
  let hasSelectHeader = false;
  const cleanLines = [];

  rawEffects.forEach((line) => {
    const headerMatch = line.match(/^Select\s+\d+\s+Options(?:\s*\((.+?)\))?/i);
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

  const tagsFound = [];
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
        !lowerTag.startsWith("usable only when") &&
        !lowerTag.startsWith("unknown ") &&
        !tagsFound.includes(tag)
      ) {
        tagsFound.push(tag);
      }
    }
  });

  if (!hasSelectHeader && tagsFound.length === 0 && !cleanLines.some((t) => /^Option\s+\d+/i.test(t))) {
    return { hasOptions: false, options: [] };
  }

  let optionRaws = [];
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
    return { hasOptions: false, options: [] };
  }

  const options = optionRaws.map((raw, idx) => {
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
    };
  });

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
    } else {
      options.forEach((opt) => opt.effects.push(line));
    }
  });

  return { hasOptions: true, options };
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
