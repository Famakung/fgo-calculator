import {
  formatNumber,
  formatServantNo,
  formatStageFieldSummary,
  getFormDisplayLabel,
  localizeInlineAscensionTags,
  parseSkillOptions,
} from "./formatters";
import { resolveAscensionName, resolveServantName, t } from "../i18n";

const ICON_TOKEN = /\{\{icon:[A-Za-z0-9_-]+\}\}/g;
const RANKUP_MARK = /\[▲[12]\]/g;
const MARKDOWN_FORM_LABEL_OPTS = { bracketFormNumber: false, inferMetaFormLabel: false };

// Render one effect line as plain text: drop buff-icon tokens and Rank Up markers, keep <...> notes and [Demerit].
export function cleanMarkdownLine(text) {
  return String(text == null ? "" : text)
    .replace(/<<([\s\S]*?)>>/g, "<$1>")
    .replace(ICON_TOKEN, "")
    .replace(RANKUP_MARK, "")
    .replace(/[ \t]{2,}/g, " ")
    .replace(/ +([,.;:%])/g, "$1")
    .trim();
}

function getVariant(slot, tier) {
  if (!slot || !slot.variantsByTier) return null;
  return slot.variantsByTier[String(tier)] || slot.variantsByTier[tier] || slot.variantsByTier["0"] || null;
}

function maxTierOf(slot, formLabel, formKey) {
  const tiers = Array.isArray(slot.tiers) && slot.tiers.length ? slot.tiers : [0];
  if (!formLabel && !formKey) return Math.max(...tiers);

  const valid: any[] = [];
  for (const tier of tiers) {
    const variant = getVariant(slot, tier);
    if (!variant) continue;
    const forms = variant.forms;
    if (!Array.isArray(forms) || forms.length === 0) {
      valid.push(tier);
      continue;
    }
    const matches = forms.some((f) => {
      const label = String(f.label || "").toLowerCase();
      return (formLabel && label.includes(formLabel)) || (formKey && label.includes(formKey));
    });
    if (matches) valid.push(tier);
  }
  return valid.length ? Math.max(...valid) : 0;
}

function formEntryFor(variant, formLabel, formKey, formIdx) {
  if (!variant) return null;
  const forms = variant.forms;
  if (!Array.isArray(forms) || forms.length === 0) return variant;
  if (formLabel || formKey) {
    const found = forms.find((f) => {
      const label = String(f.label || "").toLowerCase();
      return (formLabel && label.includes(formLabel)) || (formKey && label.includes(formKey));
    });
    if (found) return found;
  }
  return forms[formIdx] || forms[0];
}

function effectsOf(entry, variant) {
  if (entry && entry !== variant && Array.isArray(entry.effects) && entry.effects.length > 0) return entry.effects;
  return (variant && variant.effects) || [];
}

function metaOf(entry, variant) {
  const meta = (entry && entry.metaLines) || (variant && variant.metaLines) || [];
  return Array.isArray(meta) ? meta : [];
}

function pushCleaned(target, values) {
  (values || []).forEach((value) => {
    const line = cleanMarkdownLine(value);
    if (line) target.push(line);
  });
}

function pushOptionableEffects(target, rawEffects) {
  if (!Array.isArray(rawEffects) || rawEffects.length === 0) return;
  const optInfo = parseSkillOptions(rawEffects);
  if (!optInfo.hasOptions) {
    pushCleaned(target, rawEffects);
    return;
  }

  if (optInfo.kind === "select") {
    const labels = optInfo.options.map((opt) => `[${opt.label}]`).join(" / ");
    target.push(t("servantInfo.markdown.selectOptions", { count: optInfo.options.length, labels }));
    pushCleaned(target, optInfo.sharedEffects);
    optInfo.options.forEach((opt) => {
      if (!opt.ownEffects || opt.ownEffects.length === 0) return;
      const nested = parseSkillOptions(opt.ownEffects);
      if (nested.hasOptions) {
        target.push(`[${opt.label}]`);
        pushOptionableEffects(target, opt.ownEffects);
      } else {
        opt.ownEffects.forEach((eff) => {
          const cleaned = cleanMarkdownLine(eff);
          if (cleaned) target.push(`[${opt.label}] ${cleaned}`);
        });
      }
    });
    return;
  }

  pushCleaned(target, optInfo.sharedEffects);
  optInfo.options.forEach((opt) => {
    if (optInfo.kind === "weight") {
      target.push(t("servantInfo.markdown.chanceOption", { pct: opt.rawMatch }));
    } else {
      target.push(`[${opt.label}]`);
    }
    pushOptionableEffects(target, opt.ownEffects);
  });
}

function parseProfileBlock(blocks, prefix) {
  if (!Array.isArray(blocks)) return "";
  const re = new RegExp(`^${prefix}\\s*:\\s*(.+)$`, "i");
  for (const line of blocks) {
    const match = String(line || "").match(re);
    if (match) return match[1].trim();
  }
  return "";
}

// Trim, drop empties, dedupe case-insensitively, keep first-seen order.
function joinNames(names) {
  const seen = new Set();
  const out: any[] = [];
  for (const value of names) {
    const name = value == null ? "" : String(value).trim();
    if (!name) continue;
    const key = name.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(name);
  }
  return out.join(" / ");
}

// Ascension/true-name variants for one form, from saintGraphs[*].name (never the JP originalName).
function stageNamesFor(svt, idx) {
  const graphs = Array.isArray(svt.saintGraphs) ? svt.saintGraphs : [];
  return graphs
    .filter((g) => g && Number(g.form) === Number(idx))
    .map((g) => resolveAscensionName(g.name, g.originalName));
}

function resolveFormList(svt, displayName) {
  const formatted = svt.formatted || {};
  const profile = formatted.profile || {};
  const profileForms = Array.isArray(profile.forms) ? profile.forms : [];
  const formConfig = formatted.formConfig || svt.formConfig || null;
  const cfgKeys = formConfig ? Object.keys(formConfig).sort((a, b) => parseInt(a, 10) - parseInt(b, 10)) : [];

  const defaultAlignment = parseProfileBlock(profile.alignmentBlocks, "Alignment");
  const defaultSubAttr = parseProfileBlock(profile.attributeBlocks, "Sub-Attribute");
  const defaultGender = parseProfileBlock(profile.genderBlocks, "Gender");

  const read = (profileForm, configForm, idx = 0, singleProfile = false) => {
    const first = (...values) => values.find((v) => v !== undefined && v !== null && v !== "");
    const rarity = first(
      configForm && configForm.rarity,
      profileForm && profileForm.rarity,
      svt.rarity,
      profile.rarity,
    );
    const resolvedSvtName = resolveServantName(svt.id, svt.name, svt.originalName || "");
    const nameBase =
      first(
        configForm && configForm.changeName === true ? configForm.name : "",
        profileForm && profileForm.name,
        displayName,
        resolvedSvtName,
        profile.name,
      ) || "";
    const rawAlignment = first(profileForm && profileForm.alignment, defaultAlignment);
    const rawSubAttr = first(profileForm && profileForm.subAttr, configForm && configForm.attribute, defaultSubAttr);
    const rawGender = first(profileForm && profileForm.gender, defaultGender);
    let alignment = rawAlignment;
    let subAttr = rawSubAttr;
    let gender = rawGender;
    if (singleProfile) {
      const stageAlign = formatStageFieldSummary(profile.alignmentBlocks, defaultAlignment);
      const stageSubAttr = formatStageFieldSummary(profile.attributeBlocks, defaultSubAttr);
      const stageGender = formatStageFieldSummary(profile.genderBlocks, defaultGender);
      alignment = stageAlign || localizeInlineAscensionTags(rawAlignment);
      subAttr = stageSubAttr || localizeInlineAscensionTags(rawSubAttr);
      gender = stageGender || localizeInlineAscensionTags(rawGender);
    }
    return {
      label: first(configForm && (configForm.label || configForm.name), profileForm && profileForm.label) || "",
      key: (configForm && configForm.key) || "",
      nameLine: joinNames([nameBase, ...stageNamesFor(svt, idx)]),
      className: first(profileForm && profileForm.className, configForm && configForm.className, svt.className) || "",
      rarityStr: first(profileForm && profileForm.rarityStr, profile.rarityStr, `${rarity || 0}★`),
      alignment: alignment || t("term.gender.unknown"),
      subAttr: subAttr || t("term.gender.unknown"),
      gender: gender || t("term.gender.unknown"),
      hpBase: first(configForm && configForm.hpBase, profileForm && profileForm.hpBase, svt.hpBase),
      hpMax: first(configForm && configForm.hpMax, profileForm && profileForm.hpMax, svt.hpMax),
      atkBase: first(configForm && configForm.atkBase, profileForm && profileForm.atkBase, svt.atkBase),
      atkMax: first(configForm && configForm.atkMax, profileForm && profileForm.atkMax, svt.atkMax),
      cardDeck: (profileForm && profileForm.cardDeck) || "",
      hits: (profileForm && Array.isArray(profileForm.hits) && profileForm.hits) || [],
    };
  };

  if (cfgKeys.length > 1) {
    return {
      multi: true,
      forms: cfgKeys.map((k, idx) => {
        const configForm = formConfig[k] || {};
        const label = configForm.label || configForm.name || `Form ${k}`;
        const matched = profileForms.find((f) => {
          const formLabel = String(f.label || "").toLowerCase();
          const target = String(label).toLowerCase();
          return formLabel && (formLabel.includes(target) || target.includes(formLabel));
        });
        return read(matched || profileForms[0] || null, configForm, idx);
      }),
    };
  }
  if (profileForms.length > 1) {
    return { multi: true, forms: profileForms.map((profileForm, idx) => read(profileForm, null, idx)) };
  }
  return { multi: false, forms: [read(profileForms[0] || null, null, 0, true)] };
}

function profileLines(svt, form, multi) {
  const lines: any[] = [];
  if (multi && form.label) {
    lines.push(
      t("servantInfo.markdown.formPrefix", {
        label: getFormDisplayLabel(form, { ...MARKDOWN_FORM_LABEL_OPTS, svtId: svt.id }),
      }),
    );
  }
  lines.push(form.nameLine || "");
  lines.push(formatServantNo(svt.collectionNo, svt.id));
  lines.push(t("servantInfo.markdown.classLine", { className: form.className || "" }).trimEnd());
  lines.push(t("servantInfo.markdown.rarityLine", { rarity: form.rarityStr }));
  lines.push(t("servantInfo.markdown.alignmentLine", { value: form.alignment || t("term.gender.unknown") }));
  lines.push(t("servantInfo.markdown.subAttrLine", { value: form.subAttr || t("term.gender.unknown") }));
  lines.push(t("servantInfo.markdown.genderLine", { value: form.gender || t("term.gender.unknown") }));
  return lines;
}

function statsLines(form) {
  return [
    t("servantInfo.markdown.hp"),
    t("servantInfo.markdown.statLine", { base: formatNumber(form.hpBase), max: formatNumber(form.hpMax) }),
    t("servantInfo.markdown.atk"),
    t("servantInfo.markdown.statLine", { base: formatNumber(form.atkBase), max: formatNumber(form.atkMax) }),
  ];
}

function cardLines(form) {
  const lines: any[] = [];
  if (form.cardDeck) lines.push(t("servantInfo.markdown.cardLine", { deck: form.cardDeck }));
  (form.hits || []).forEach((hit) => lines.push(String(hit)));
  return lines.length ? lines : null;
}

function skillLines(slotNum, variant, entry, subLabel) {
  let name = entry && entry.name;
  if (!name && variant && variant.cleanTitle) {
    const skMatch = String(variant.cleanTitle)
      .trim()
      .match(/^Skill\s+\d+\s*\((.+)\)$/i);
    if (skMatch) name = skMatch[1];
  }
  let title = name
    ? t("servantInfo.modal.skillNamed", { n: slotNum, name })
    : t("servantInfo.modal.skillN", { n: slotNum });
  if (subLabel) title += ` [${subLabel}]`;
  const lines = [title];
  const cooldown = cleanMarkdownLine((entry && entry.cooldown) || variant.cooldown || "");
  if (cooldown) lines.push(cooldown);
  pushOptionableEffects(lines, effectsOf(entry, variant));
  return lines;
}

function skillSections(slot, ctx) {
  const variant = getVariant(slot, maxTierOf(slot, ctx.formLabel, ctx.formKey));
  if (!variant) return [];
  const slotNum = slot.slotNum || 0;
  const forms = variant.forms;
  if (!ctx.multiProfile && Array.isArray(forms) && forms.length > 1) {
    return forms.map((form) =>
      skillLines(
        slotNum,
        variant,
        form,
        form.label ? getFormDisplayLabel(form, { ...MARKDOWN_FORM_LABEL_OPTS, svtId: ctx.svtId }) : "",
      ),
    );
  }
  const entry = formEntryFor(variant, ctx.formLabel, ctx.formKey, ctx.formIdx);
  return [skillLines(slotNum, variant, entry, "")];
}

function npLines(variant, entry, subLabel) {
  const name = (entry && entry.name) || variant.name || "";
  let title = name ? t("servantInfo.modal.npNamed", { name }) : t("servantInfo.modal.np");
  if (subLabel) title += ` [${subLabel}]`;
  const lines = [title];
  pushCleaned(lines, metaOf(entry, variant));
  pushOptionableEffects(lines, effectsOf(entry, variant));
  return lines;
}

function npSections(slot, ctx) {
  const variant = getVariant(slot, maxTierOf(slot, ctx.formLabel, ctx.formKey));
  if (!variant) return [];
  const forms = variant.forms;
  if (!ctx.multiProfile && Array.isArray(forms) && forms.length > 1) {
    return forms.map((form) =>
      npLines(
        variant,
        form,
        form.label ? getFormDisplayLabel(form, { ...MARKDOWN_FORM_LABEL_OPTS, svtId: ctx.svtId }) : "",
      ),
    );
  }
  const entry = formEntryFor(variant, ctx.formLabel, ctx.formKey, ctx.formIdx);
  return [npLines(variant, entry, "")];
}

function passiveSections(slot) {
  if (!slot) return [];
  const variant = getVariant(slot, maxTierOf(slot, "", ""));
  if (!variant) return [];
  const lines = [variant.cleanTitle || t("servantInfo.modal.passives")];
  pushCleaned(lines, variant.effects);
  return lines.length > 1 ? [lines] : [];
}

function bondCeSections(svt) {
  const ces = Array.isArray(svt.bondCEs) ? svt.bondCEs : [];
  return ces
    .filter((bondCE) => bondCE && typeof bondCE === "object")
    .map((bondCE) => {
      const lines = [t("servantInfo.markdown.bondCeHeading", { name: bondCE.name })];
      pushCleaned(lines, bondCE.effects);
      return lines;
    });
}

function buildFormString(svt, form, multi, formIdx, bondSections) {
  const formatted = svt.formatted || {};
  const slots = Array.isArray(formatted.slots) ? formatted.slots : [];
  const ctx = {
    multiProfile: multi,
    formLabel: multi ? String(form.label || "").toLowerCase() : "",
    formKey: multi ? String(form.key || "").toLowerCase() : "",
    formIdx,
    svtId: svt.id,
  };

  const sections = [profileLines(svt, form, multi), statsLines(form)];
  const card = cardLines(form);
  if (card) sections.push(card);
  sections.push(...bondSections);
  slots.filter((slot) => slot.type === "skill").forEach((slot) => sections.push(...skillSections(slot, ctx)));
  slots.filter((slot) => slot.type === "np").forEach((slot) => sections.push(...npSections(slot, ctx)));
  slots.filter((slot) => slot.type === "passive").forEach((slot) => sections.push(...passiveSections(slot)));

  return sections.map((lines) => lines.join("\n")).join("\n\n");
}

export function buildServantMarkdown(svt: any, options: any = {}) {
  if (!svt || typeof svt !== "object") return "";
  const displayName = options && options.displayName;
  const { multi, forms } = resolveFormList(svt, displayName);
  // Bond CEs have no form dimension, so emit them once, with the first form block.
  const bondSections = bondCeSections(svt);
  return forms.map((form, idx) => buildFormString(svt, form, multi, idx, idx === 0 ? bondSections : [])).join("\n\n");
}
