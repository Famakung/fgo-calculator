import { CLASS_FILTERS } from "../constants.js";

export const KNOWN_CLASS_ICONS = new Set([...CLASS_FILTERS.standard, ...CLASS_FILTERS.extra].map((c) => c.icon));

export const OPTION_TRANSLATIONS = {
  消費しない: "Do not expend",
  "10個消費する": "Expend 10 Critical Stars",
  "20個消費する": "Expend 20 Critical Stars",
  "30個消費する": "Expend 30 Critical Stars",
  "月下(全体タイプ)": "Under the Moonlight (AOE)",
  "日輪(単体タイプ)": "Under the Sunlight (Single-Target)",
  "威力アップ〔天の力〕": "STR Up [Heaven]",
  "威力アップ〔地の力〕": "STR Up [Earth]",
  "威力アップ〔人の力〕": "STR Up [Human]",
  入れ替えない: "Do not switch",
  入れ替える: "Switch",
  ガッツなし: "No Guts",
  "ガッツ50%回復": "Guts (50% HP)",
  ガッツ1回復: "Guts (1 HP)",
  無敵: "Invincible",
  ガッツ: "Guts",
  Artsアップ: "Arts Up",
  Busterアップ: "Buster Up",
  Quickアップ: "Quick Up",
  クリティカル威力アップ: "Critical STR Up",
  宝具威力アップ: "NP STR Up",
  単体化しない: "Do not change to Single-Target",
  単体化する: "Change to Single-Target",
  "天国化(Arts強化)": "Heaven (Arts Up)",
  "地獄化(Buster強化)": "Hell (Buster Up)",
  通常状態: "Normal State",
  "〔冥界の花園〕状態": "[Underworld Flower Garden] State",
  付与しない: "Do not apply",
  付与する: "Apply",
  Normal: "Normal",
  "When loaded with the Holy Sword": "When loaded with the Holy Sword",
  聖剣装填時: "When loaded with the Holy Sword",
  ストレンジドレス: "Strange Dress",
  "簡易霊衣：ストレンジドレス": "Spiritron Dress: Strange Dress",
  "常夏の水着Ver.03": "Swimsuit of Everlasting Summer Ver. 03",
  "簡易霊衣：常夏の水着Ver.03": "Simple Spiritron Dress: Swimsuit of Everlasting Summer Ver. 03",
  "レッドフード＆ビッグバッドウルフ": "Red Hood & Big Bad Wolf",
  "アトランティス・スタイル": "Atlantis Style",
  地球大統領: "Earth President",
  "ブラッディ・バニー": "Bloody Bunny",
  夏の銀騎士: "Silver Knight of Summer",
  ヴァンプ武者: "Vampire Warrior",
  白の虎徹: "White Kotetsu",
  夏の奇兵隊: "Summer Kiheitai",
  "西の王、突如の目覚め！": "The Western King's Sudden Awakening!",
  "ディノス・ウィッチ": "Deinos Witch",
  "笠・オフ・Re/Q": "Hat Off Re/Q",
  "リラクシング・ダンテ": "Relaxing Dante",
  シーサー着ぐるみパーカー: "Shisa Onesie Hoodie",
  切り裂きゾンビナース: "Zombie Nurse the Ripper",
  "ビビッド・サマー": "Vivid Summer",
  笠無し彦斎: "Hatless Gensai",
  "ボンバー☆ギャル": "Bomber☆Gal",
  "メイク無し（第一再臨）": "No Makeup (First Ascension)",
  キューティ駒: "Cutie Koma",
};

export function formatNumber(val) {
  if (val === null || val === undefined || val === "") return "-";
  const num = Number(String(val).replace(/,/g, ""));
  return isNaN(num) ? String(val) : num.toLocaleString();
}

export function getRarityStars(rarity) {
  const r = parseInt(rarity, 10) || 0;
  return r > 0 ? "\u2605".repeat(r) : "0\u2605";
}

export function getRarityBadgeClass(rarity) {
  const r = parseInt(rarity, 10) || 0;
  if (r >= 4) return "badge-rarity-gold";
  if (r === 3) return "badge-rarity-silver";
  if (r >= 1) return "badge-rarity-bronze";
  return "badge-rarity-0";
}

export function resolveClassIconKey(className) {
  if (!className) return null;
  const key = String(className).toLowerCase().replace(/\s+/g, "");
  if (key.startsWith("beast") || key === "olgamarie") return "beast";
  if (key === "loregrandcaster") return "caster";
  return KNOWN_CLASS_ICONS.has(key) ? key : null;
}

export { formatServantNo } from "../presentation.js";

export function translateOptionLabel(rawLabel) {
  if (!rawLabel) return rawLabel;
  const clean = rawLabel.trim();
  const stripped = clean.replace(/^\[+|\]+$/g, "").trim();
  if (OPTION_TRANSLATIONS[clean]) return OPTION_TRANSLATIONS[clean];
  if (OPTION_TRANSLATIONS[stripped]) return OPTION_TRANSLATIONS[stripped];
  const starMatch = clean.match(/^(\d+)個消費する$/) || stripped.match(/^(\d+)個消費する$/);
  if (starMatch) return `Expend ${starMatch[1]} Critical Stars`;
  return clean;
}

export function getFormDisplayLabel(form) {
  if (!form) return "";
  let lbl = (form.label || form.name || "").trim();
  if (OPTION_TRANSLATIONS[lbl]) return OPTION_TRANSLATIONS[lbl];
  let stripped = lbl.replace(/^\[+|\]+$/g, "").trim();
  if (OPTION_TRANSLATIONS[stripped]) return OPTION_TRANSLATIONS[stripped];
  if (/^If\s+/i.test(stripped)) stripped = stripped.replace(/^If\s+/i, "").trim();
  if (OPTION_TRANSLATIONS[stripped]) return OPTION_TRANSLATIONS[stripped];
  if (/^If\s+/i.test(lbl)) lbl = lbl.replace(/^If\s+/i, "").trim();
  if (OPTION_TRANSLATIONS[lbl]) return OPTION_TRANSLATIONS[lbl];

  const formNumMatch = lbl.match(/^Form\s+(\d+)$/i);
  if (formNumMatch) {
    if (form.metaLines && form.metaLines.length > 0) {
      let card = "";
      let type = "";
      if (form.metaLines.some((m) => /^Arts\b/i.test(m))) card = "Arts";
      else if (form.metaLines.some((m) => /^Buster\b/i.test(m))) card = "Buster";
      else if (form.metaLines.some((m) => /^Quick\b/i.test(m))) card = "Quick";

      if (form.metaLines.some((m) => /\bSingle-Target\b/i.test(m))) type = "Single-Target";
      else if (form.metaLines.some((m) => /\bAOE\b/i.test(m))) type = "AOE";
      else if (form.metaLines.some((m) => /\bSpecial\b|\bSupport\b/i.test(m))) type = "Special";

      if (card && type) return `${card} ${type}`;
      if (card) return card;
      if (type) return type;
    }
    return `[ Form ${formNumMatch[1]} ]`;
  }

  const finalLabel = stripped || lbl;
  return /^If\s+/i.test(finalLabel) ? finalLabel.replace(/^If\s+/i, "").trim() : finalLabel;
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

  const cycleResult = parseBlockHeaderOptions(rawEffects, /^\[(\d+(?:st|nd|rd|th)\s+Time)\]$/i, (v) => v);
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
        hasSelectHeader ||
        Object.prototype.hasOwnProperty.call(OPTION_TRANSLATIONS, tag) ||
        /^option\s+\d+$/i.test(tag) ||
        /^\d+個消費する$/.test(tag);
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

  const options = optionRaws.map((raw, idx) => ({
    idx,
    raw,
    label: translateOptionLabel(raw || `Option ${idx + 1}`),
    effects: [],
  }));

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
  passive: "No class passives.",
  append: "No append skills.",
  skill: "No skill effects.",
  np: "No Noble Phantasm effects.",
  bondCE: "No effects.",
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
