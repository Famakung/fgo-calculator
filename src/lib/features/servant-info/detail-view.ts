/**
 * Pure view-model helpers for the Servant Info detail modal.
 *
 * Ported 1:1 from the legacy DOM builders in `src/scripts/servant-info/detail-modal-{hero,combat}.js`,
 * with every `DOMFactory` call replaced by a plain value the Svelte components render. No DOM, no
 * HTML sink, so the same functions feed both the live modal and the offscreen capture clone.
 */
import { IMAGE_VERSION } from "#core/constants";
import { assetUrl } from "#core/asset-url";
import {
  resolveAscensionName,
  resolveCostumeLabel,
  resolveServantName,
  t,
  translateAscensionStageLabel,
} from "#core/i18n";
import {
  EMPTY_EFFECTS_FALLBACK,
  formatNumber,
  formatServantNo,
  getFormDisplayLabel,
  getRarityStars,
  normalizeProfileForms,
  parseProfileBlocksByStage,
  parseSkillOptions,
  resolveSaintGraphIndex,
  translateOptionLabel,
} from "#core/servant-info/formatters";
import {
  annotateRankUpEffects,
  getCooldownRankUpTiers,
  getTargetStageForAscensionForm,
  getVariantByTier,
} from "#core/servant-info/effect-diff";

export {
  formatNumber,
  formatServantNo,
  getRarityStars,
  getFormDisplayLabel,
  normalizeProfileForms,
  parseProfileBlocksByStage,
  resolveSaintGraphIndex,
  translateOptionLabel,
  resolveAscensionName,
  resolveCostumeLabel,
  resolveServantName,
  translateAscensionStageLabel,
  getTargetStageForAscensionForm,
};

export interface SlotViewState {
  svt: any;
  servantForms: { index: number; label: string; key: string }[] | null;
  activeFormIndex: number;
  activeSgEntry: any;
  activeAscensionStage?: string | null;
}

export interface FormBarView {
  mode: "servant" | "ascension" | "plain";
  buttons: { label: string; rawLabel?: string; value: number }[];
  activeValue: number;
}

export interface OptionBarView {
  labels: string[];
  activeIdx: number;
}

export interface NpOptionBarView extends OptionBarView {
  /** "option" updates `npOption` (`activeForm.options`); "form" updates `npForm` (`variant.forms`). */
  target: "form" | "option";
}

export function clampIdx(idx: unknown, len: number): number {
  const n = parseInt(String(idx), 10);
  return !isNaN(n) && n >= 0 && n < len ? n : 0;
}

export function slotHasServantForms(slot: any, state: SlotViewState): boolean {
  if (!slot || !slot.variantsByTier) return false;
  const variants = Object.values(slot.variantsByTier) as any[];
  if (!variants.some((v) => Array.isArray(v.forms) && v.forms.length > 1)) return false;
  const formConfig = state.svt.formatted?.formConfig || state.svt.formConfig;
  if (formConfig && Object.keys(formConfig).length > 1) return true;
  return variants.some(
    (v) =>
      Array.isArray(v.forms) &&
      v.forms.length > 1 &&
      v.forms.some((f: any) => /^If\s+|Spiritron Dress|All Ascensions/i.test(f.label || "")),
  );
}

function formMatchKeys(formIdx: number, state: SlotViewState): { formLabel: string; formKey: string } {
  const numIdx = parseInt(String(formIdx), 10) || 0;
  const formConfig = state.svt.formatted?.formConfig || state.svt.formConfig;
  const formRule = formConfig && formConfig[String(numIdx)];
  const sfItem = state.servantForms && state.servantForms.find((f) => f.index === numIdx);
  const formLabel = (formRule && formRule.label ? formRule.label : sfItem ? sfItem.label : "").toLowerCase();
  const formKey = (formRule && formRule.key ? formRule.key : sfItem ? sfItem.key : "").toLowerCase();
  return { formLabel, formKey };
}

export function getSupportedTiersForForm(slot: any, formIdx: number, state: SlotViewState): number[] {
  if (!slot) return [0];
  const tiers = slot.tiers && slot.tiers.length > 0 ? slot.tiers : [0];
  if (!slotHasServantForms(slot, state)) return tiers;

  const { formLabel, formKey } = formMatchKeys(formIdx, state);
  const validTiers: number[] = [];
  tiers.forEach((tier: number) => {
    const v = getVariantByTier(slot, tier);
    if (!v) return;
    if (!v.forms || v.forms.length === 0) {
      validTiers.push(tier);
      return;
    }
    const matches = v.forms.some((f: any) => {
      const lbl = (f.label || "").toLowerCase();
      return (formLabel && lbl.includes(formLabel)) || (formKey && lbl.includes(formKey));
    });
    if (matches) validTiers.push(tier);
  });
  return validTiers.length > 0 ? validTiers : [0];
}

export function findFormEntry(
  variant: any,
  formIdx: number,
  state: SlotViewState,
): { formEntry: any; formEntryIdx: number } {
  if (!variant || !variant.forms || variant.forms.length === 0) {
    return { formEntry: variant, formEntryIdx: 0 };
  }
  const numIdx = parseInt(String(formIdx), 10) || 0;
  const { formLabel, formKey } = formMatchKeys(formIdx, state);
  if (formLabel || formKey) {
    const foundIdx = variant.forms.findIndex((f: any) => {
      const lbl = (f.label || "").toLowerCase();
      return (formLabel && lbl.includes(formLabel)) || (formKey && lbl.includes(formKey));
    });
    if (foundIdx >= 0) return { formEntry: variant.forms[foundIdx], formEntryIdx: foundIdx };
  }
  if (variant.forms[numIdx]) return { formEntry: variant.forms[numIdx], formEntryIdx: numIdx };
  return { formEntry: variant.forms[0], formEntryIdx: 0 };
}

export function getTiersUpToActive(slot: any, activeTier: number, formIdx: number, state: SlotViewState): number[] {
  const validTiers = getSupportedTiersForForm(slot, formIdx, state);
  const maxTier = Number(activeTier) || 0;
  const upTo = validTiers.filter((t) => t <= maxTier).sort((a, b) => a - b);
  return upTo.length > 0 ? upTo : [maxTier];
}

export function resolveSkillFormEntryForTier(
  variant: any,
  formIdx: number,
  isServantForm: boolean,
  targetLabel: string,
  state: SlotViewState,
): any {
  if (!variant) return null;
  if (isServantForm) return findFormEntry(variant, formIdx, state).formEntry;
  if (variant.forms && variant.forms.length > 0) {
    if (targetLabel) {
      const lower = targetLabel.toLowerCase();
      const byLabel = variant.forms.find((f: any) => (f.label || "").toLowerCase() === lower);
      if (byLabel) return byLabel;
    }
    const idx = Math.min(Math.max(0, parseInt(String(formIdx), 10) || 0), variant.forms.length - 1);
    return variant.forms[idx];
  }
  return null;
}

export function selectOptionEffectsForTier(
  rawEffects: any,
  optLabel: string,
  optIdx: number,
  subLabel: string | null,
  subIdx: number | null,
): any[] {
  const optInfo = parseSkillOptions(rawEffects);
  if (!optInfo.hasOptions || optInfo.options.length < 2) return rawEffects || [];
  const lowerOpt = (optLabel || "").toLowerCase();
  const optLabelMatches = lowerOpt
    ? optInfo.options.filter((o: any) => (o.label || "").toLowerCase() === lowerOpt)
    : [];
  const matchedOpt =
    (optLabelMatches.length === 1 ? optLabelMatches[0] : null) || optInfo.options[optIdx] || optInfo.options[0];
  let branchEffects = matchedOpt ? matchedOpt.effects || [] : [];
  if (subLabel !== null && subIdx !== null) {
    const subInfo = parseSkillOptions(branchEffects);
    if (subInfo.hasOptions && subInfo.options.length >= 2) {
      const lowerSub = (subLabel || "").toLowerCase();
      const subLabelMatches = lowerSub
        ? subInfo.options.filter((o: any) => (o.label || "").toLowerCase() === lowerSub)
        : [];
      const matchedSub =
        (subLabelMatches.length === 1 ? subLabelMatches[0] : null) || subInfo.options[subIdx] || subInfo.options[0];
      branchEffects = matchedSub ? matchedSub.effects || [] : [];
    }
  }
  return branchEffects;
}

export function isNpAscensionOrFormBase(variant: any): boolean {
  if (!variant || !variant.forms || variant.forms.length <= 1) return false;
  if (variant.forms.some((f: any) => /ascension|spiritron\s+dress|if\s+/i.test(f.label || ""))) return true;
  const distinctNames = new Set(variant.forms.map((f: any) => (f.name || "").trim()).filter(Boolean));
  return distinctNames.size > 1;
}

export function buildNpTierEffectsHistory(
  slot: any,
  variant: any,
  activeForm: any,
  npOptIdx: number | null,
  activeOpt: any,
  state: SlotViewState,
): any[] | null {
  const activeTier = variant.tier !== undefined ? variant.tier : slot.activeTier;
  const servantForms = state.servantForms;
  const hasServantForms = slotHasServantForms(slot, state) && !!servantForms && servantForms.length > 1;
  const formIdx = hasServantForms ? state.activeFormIndex || 0 : activeForm ? variant.forms?.indexOf(activeForm) : 0;
  const tiersUpToActive = getTiersUpToActive(slot, activeTier, formIdx, state);
  if (tiersUpToActive.length <= 1) return null;

  const targetFormLabel = (activeForm && activeForm.label ? activeForm.label : "").toLowerCase();
  const targetOptLabel = (activeOpt && activeOpt.label ? activeOpt.label : "").toLowerCase();

  return tiersUpToActive.map((tier) => {
    const v = getVariantByTier(slot, tier);
    if (!v) return [];
    const f = resolveSkillFormEntryForTier(v, formIdx, hasServantForms, targetFormLabel, state);
    if (f && Array.isArray(f.options) && f.options.length > 0 && npOptIdx !== null) {
      const labelMatches = targetOptLabel
        ? f.options.filter((o: any) => (o.label || "").toLowerCase() === targetOptLabel)
        : [];
      const opt = (labelMatches.length === 1 ? labelMatches[0] : null) || f.options[npOptIdx] || f.options[0];
      return (opt && opt.effects) || [];
    }
    if (f && Array.isArray(f.effects) && f.effects.length > 0) return f.effects;
    return v.effects || [];
  });
}

export function resolveSingleSlotTitle(slot: any, variant: any, sgEntry: any): string {
  if (!variant) return "";
  const title = String(variant.cleanTitle || "").trim();
  if (slot && slot.type === "np") {
    if (sgEntry && sgEntry.npName) return t("servantInfo.modal.npNamed", { name: sgEntry.npName });
    const npMatch = title.match(/^Noble Phantasm(?:\s*\((.+)\))?$/i);
    if (npMatch) {
      const npName = npMatch[1] || variant.name;
      return npName ? t("servantInfo.modal.npNamed", { name: npName }) : t("servantInfo.modal.np");
    }
    return variant.cleanTitle;
  }
  if (slot && slot.type === "skill") {
    const skMatch = title.match(/^Skill\s+(\d+)(?:\s*\((.+)\))?$/i);
    const slotNum = slot.slotNum || (skMatch && skMatch[1]);
    const override = sgEntry && sgEntry.skillNames && sgEntry.skillNames[slot.slotKey];
    if (override) {
      return slotNum
        ? t("servantInfo.modal.skillNamed", { n: slotNum, name: override })
        : `${variant.cleanTitle} (${override})`;
    }
    if (skMatch) {
      return skMatch[2]
        ? t("servantInfo.modal.skillNamed", { n: slotNum, name: skMatch[2] })
        : t("servantInfo.modal.skillN", { n: slotNum });
    }
    return variant.cleanTitle;
  }
  if (slot && slot.type === "append") return variant.cleanTitle || t("servantInfo.modal.appendSkills");
  return variant.cleanTitle;
}

export function resolveOptionableView(
  activeEffects: any[],
  optIdx: number,
  subIdx: number,
  tierEffectsHistory: any[] | null,
): { bars: OptionBarView[]; effects: string[] } {
  const optInfo = parseSkillOptions(activeEffects);
  if (!optInfo.hasOptions || optInfo.options.length < 2) {
    const annotated =
      tierEffectsHistory && tierEffectsHistory.length > 1 ? annotateRankUpEffects(tierEffectsHistory) : activeEffects;
    return { bars: [], effects: annotated || [] };
  }
  const activeOptIdx = clampIdx(optIdx, optInfo.options.length);
  const currentOpt = optInfo.options[activeOptIdx] || optInfo.options[0];
  const bars: OptionBarView[] = [{ labels: optInfo.options.map((o: any) => o.label), activeIdx: activeOptIdx }];

  let displayEffects = currentOpt ? currentOpt.effects : [];
  const subOptInfo = parseSkillOptions(displayEffects);
  let activeSubIdx: number | null = null;
  let activeSubLabel: string | null = null;
  if (subOptInfo.hasOptions && subOptInfo.options.length >= 2) {
    activeSubIdx = clampIdx(subIdx, subOptInfo.options.length);
    activeSubLabel = subOptInfo.options[activeSubIdx]?.label || null;
    bars.push({ labels: subOptInfo.options.map((o: any) => o.label), activeIdx: activeSubIdx });
    displayEffects = subOptInfo.options[activeSubIdx]?.effects || [];
  }
  if (tierEffectsHistory && tierEffectsHistory.length > 1) {
    const optionTierHistory = tierEffectsHistory.map((tierRaw) =>
      selectOptionEffectsForTier(tierRaw, currentOpt?.label || "", activeOptIdx, activeSubLabel, activeSubIdx),
    );
    displayEffects = annotateRankUpEffects(optionTierHistory);
  }
  return { bars, effects: displayEffects || [] };
}

function iconSrc(iconPath: string | null): string | null {
  return iconPath ? assetUrl(`${iconPath}?v=${IMAGE_VERSION}`) : null;
}

export interface SkillView {
  title: string;
  cooldownText: string;
  cooldownMarks: ("1" | "2")[];
  iconSrc: string | null;
  formBar: FormBarView | null;
  optionBars: OptionBarView[];
  effects: string[];
  emptyText: string;
}

export function buildSkillView(
  slot: any,
  variant: any,
  state: SlotViewState,
  sel: { formIdx: number; option: number; subOption: number },
): SkillView {
  const emptyText = EMPTY_EFFECTS_FALLBACK[slot.type] || t("servantInfo.modal.emptyEffects");
  if (!variant) {
    return {
      title: "",
      cooldownText: "",
      cooldownMarks: [],
      iconSrc: null,
      formBar: null,
      optionBars: [],
      effects: [],
      emptyText,
    };
  }
  const servantForms = state.servantForms;
  const hasServantForms = slotHasServantForms(slot, state) && !!servantForms && servantForms.length > 1;
  const formIdxForTier = hasServantForms ? state.activeFormIndex || 0 : sel.formIdx;
  const activeTier = variant.tier !== undefined ? variant.tier : slot.activeTier;
  const tiersUpToActive = getTiersUpToActive(slot, activeTier, formIdxForTier, state);

  let activeEffects = variant.effects || [];
  let activeFormLabel = "";
  let formBar: FormBarView | null = null;
  let title: string;
  let icon: string | null;

  const titleAndCooldown = (activeForm: any): { title: string; cooldownText: string; cooldownMarks: ("1" | "2")[] } => {
    let nextTitle: string;
    if (activeForm && activeForm.name) {
      const slotNum = slot.slotNum || (variant.cleanTitle.match(/^Skill\s+(\d+)/i) || [])[1];
      nextTitle = slotNum
        ? t("servantInfo.modal.skillNamed", { n: slotNum, name: activeForm.name })
        : `${variant.cleanTitle} (${activeForm.name})`;
    } else {
      nextTitle = variant.cleanTitle;
    }
    const cdText = (activeForm && activeForm.cooldown) || variant.cooldown;
    const tierCooldowns = tiersUpToActive.map((tier) => {
      const v = getVariantByTier(slot, tier);
      const f = resolveSkillFormEntryForTier(v, formIdxForTier, hasServantForms, activeFormLabel, state);
      return (f && f.cooldown) || (v && v.cooldown) || "";
    });
    const cooldownMarks = getCooldownRankUpTiers(tierCooldowns).map((tier) => (tier >= 2 ? "2" : "1")) as ("1" | "2")[];
    return { title: nextTitle, cooldownText: cdText || "", cooldownMarks };
  };

  let cd: { title: string; cooldownText: string; cooldownMarks: ("1" | "2")[] };

  if (hasServantForms) {
    const currentFormIdx = state.activeFormIndex || 0;
    const activeForm = findFormEntry(variant, currentFormIdx, state).formEntry;
    activeFormLabel = activeForm?.label || "";
    activeEffects = activeForm ? activeForm.effects || [] : variant.effects || [];
    cd = titleAndCooldown(activeForm);
    title = cd.title;
    icon = slot.type === "skill" ? (activeForm && activeForm.icon) || variant.icon || null : null;
    formBar = {
      mode: "servant",
      buttons: servantForms!.map((sf) => ({
        label: getFormDisplayLabel(sf, { svtId: state.svt.id }),
        value: sf.index,
      })),
      activeValue: currentFormIdx,
    };
  } else if (variant.forms && variant.forms.length > 0) {
    const fIdx = Math.min(Math.max(0, parseInt(String(sel.formIdx), 10) || 0), variant.forms.length - 1);
    const activeForm = variant.forms[fIdx];
    activeFormLabel = activeForm?.label || "";
    activeEffects =
      activeForm && Array.isArray(activeForm.effects) && activeForm.effects.length > 0
        ? activeForm.effects
        : variant.effects || [];
    cd = titleAndCooldown(activeForm);
    title = activeForm && activeForm.name ? cd.title : resolveSingleSlotTitle(slot, variant, state.activeSgEntry);
    icon = slot.type === "skill" ? (activeForm && activeForm.icon) || variant.icon || null : null;

    if (variant.forms.length > 1) {
      const isAscensionForm = variant.forms.some((f: any) => f.isAscension || /ascension/i.test(f.label || ""));
      formBar = {
        mode: isAscensionForm ? "ascension" : "plain",
        buttons: variant.forms.map((f: any, i: number) => ({
          label: getFormDisplayLabel(f, { svtId: state.svt.id }),
          rawLabel: f.label || "",
          value: i,
        })),
        activeValue: fIdx,
      };
    }
  } else {
    cd = titleAndCooldown(null);
    title = resolveSingleSlotTitle(slot, variant, state.activeSgEntry);
    icon = slot.type === "skill" ? variant.icon || null : null;
  }

  const tierEffectsHistory =
    tiersUpToActive.length > 1
      ? tiersUpToActive.map((tier) => {
          const v = getVariantByTier(slot, tier);
          const f = resolveSkillFormEntryForTier(v, formIdxForTier, hasServantForms, activeFormLabel, state);
          return f && Array.isArray(f.effects) && f.effects.length > 0 ? f.effects : (v && v.effects) || [];
        })
      : null;

  const view = resolveOptionableView(activeEffects, sel.option, sel.subOption, tierEffectsHistory);
  return {
    title: title || cd.title,
    cooldownText: cd.cooldownText,
    cooldownMarks: cd.cooldownMarks,
    iconSrc: iconSrc(icon),
    formBar,
    optionBars: view.bars,
    effects: view.effects,
    emptyText,
  };
}

export interface NpView {
  title: string;
  formBar: FormBarView | null;
  npOptions: NpOptionBarView | null;
  metaLines: string[];
  optionBars: OptionBarView[];
  effects: string[];
  emptyText: string;
}

export function buildNpView(
  slot: any,
  variant: any,
  state: SlotViewState,
  sel: { selectedForm: number; npOption: number; effectOption: number; effectSubOption: number },
): NpView {
  const emptyText = EMPTY_EFFECTS_FALLBACK.np;
  const base: NpView = {
    title: "",
    formBar: null,
    npOptions: null,
    metaLines: [],
    optionBars: [],
    effects: [],
    emptyText,
  };
  if (!variant) return base;

  const servantForms = state.servantForms;
  const hasServantForms = slotHasServantForms(slot, state) && !!servantForms && servantForms.length > 1;

  const subOptions = (activeForm: any, formBar: FormBarView | null): NpView | null => {
    if (!activeForm || !activeForm.options || activeForm.options.length <= 1) return null;
    const optIdx = clampIdx(sel.npOption, activeForm.options.length);
    const activeOpt = activeForm.options[optIdx];
    const title =
      activeOpt && activeOpt.name
        ? t("servantInfo.modal.npNamed", { name: activeOpt.name })
        : activeForm.name
          ? t("servantInfo.modal.npNamed", { name: activeForm.name })
          : variant.cleanTitle;
    const tierEffectsHistory = buildNpTierEffectsHistory(slot, variant, activeForm, optIdx, activeOpt, state);
    const view = resolveOptionableView(activeOpt?.effects, sel.effectOption, sel.effectSubOption, tierEffectsHistory);
    return {
      title,
      formBar,
      npOptions: {
        labels: activeForm.options.map((o: any) => getFormDisplayLabel(o, { svtId: state.svt.id })),
        activeIdx: optIdx,
        target: "option",
      },
      metaLines: activeOpt?.metaLines || [],
      optionBars: view.bars,
      effects: view.effects,
      emptyText,
    };
  };

  if (hasServantForms) {
    const currentFormIdx = state.activeFormIndex || 0;
    const formBar: FormBarView = {
      mode: "servant",
      buttons: servantForms!.map((sf) => ({
        label: getFormDisplayLabel(sf, { svtId: state.svt.id }),
        value: sf.index,
      })),
      activeValue: currentFormIdx,
    };
    const activeForm = findFormEntry(variant, currentFormIdx, state).formEntry;
    const sub = subOptions(activeForm, formBar);
    if (sub) return sub;
    const title =
      activeForm && activeForm.name
        ? t("servantInfo.modal.npNamed", { name: activeForm.name })
        : resolveSingleSlotTitle(slot, variant, state.activeSgEntry);
    const tierEffectsHistory = buildNpTierEffectsHistory(slot, variant, activeForm, null, null, state);
    const view = resolveOptionableView(
      activeForm ? activeForm.effects : variant.effects,
      sel.effectOption,
      sel.effectSubOption,
      tierEffectsHistory,
    );
    return {
      title,
      formBar,
      npOptions: null,
      metaLines: (activeForm ? activeForm.metaLines : variant.metaLines) || [],
      optionBars: view.bars,
      effects: view.effects,
      emptyText,
    };
  }

  if (!variant.forms || variant.forms.length === 0) {
    const title = resolveSingleSlotTitle(slot, variant, state.activeSgEntry);
    const tierEffectsHistory = buildNpTierEffectsHistory(slot, variant, null, null, null, state);
    const view = resolveOptionableView(variant.effects, sel.effectOption, sel.effectSubOption, tierEffectsHistory);
    return {
      title,
      formBar: null,
      npOptions: null,
      metaLines: variant.metaLines || [],
      optionBars: view.bars,
      effects: view.effects,
      emptyText,
    };
  }

  const idx = clampIdx(sel.selectedForm, variant.forms.length);
  const activeForm = variant.forms[idx];
  let formBar: FormBarView | null = null;
  let npOptions: NpOptionBarView | null = null;

  if (isNpAscensionOrFormBase(variant)) {
    if (variant.forms.length > 1) {
      const isAscensionForm = variant.forms.some((f: any) => f.isAscension || /ascension/i.test(f.label || ""));
      formBar = {
        mode: isAscensionForm ? "ascension" : "plain",
        buttons: variant.forms.map((f: any, i: number) => ({
          label: getFormDisplayLabel(f, { svtId: state.svt.id }),
          rawLabel: f.label || "",
          value: i,
        })),
        activeValue: idx,
      };
    }
    const sub = subOptions(activeForm, formBar);
    if (sub) return sub;
  } else if (variant.forms.length > 1) {
    npOptions = {
      labels: variant.forms.map((f: any) => getFormDisplayLabel(f, { svtId: state.svt.id })),
      activeIdx: idx,
      target: "form",
    };
  }

  const title =
    activeForm && activeForm.name && /^Noble Phantasm(\s+\(|$)/.test(variant.cleanTitle)
      ? t("servantInfo.modal.npNamed", { name: activeForm.name })
      : resolveSingleSlotTitle(slot, variant, state.activeSgEntry);
  const tierEffectsHistory = buildNpTierEffectsHistory(slot, variant, activeForm, null, null, state);
  const view = resolveOptionableView(
    activeForm ? activeForm.effects : variant.effects,
    sel.effectOption,
    sel.effectSubOption,
    tierEffectsHistory,
  );
  return {
    title,
    formBar,
    npOptions,
    metaLines: (activeForm ? activeForm.metaLines : variant.metaLines) || [],
    optionBars: view.bars,
    effects: view.effects,
    emptyText,
  };
}

export function resolveServantFormsList(
  formConfig: any,
  formsToUse: any[],
  isServantFormProfile: boolean,
  slots: any[],
): { index: number; label: string; key: string }[] | null {
  if (formConfig) {
    const keys = Object.keys(formConfig).sort((a, b) => parseInt(a, 10) - parseInt(b, 10));
    if (keys.length > 1) {
      return keys.map((k) => ({
        index: parseInt(k, 10),
        label: formConfig[k].label || formConfig[k].name || `Form ${k}`,
        key: (formConfig[k].key || formConfig[k].label || "").toLowerCase(),
      }));
    }
  }
  if (isServantFormProfile && formsToUse.length > 1) {
    return formsToUse.map((f, i) => ({
      index: f.globalFormIndex !== undefined ? f.globalFormIndex : i,
      label: f.label.replace(/^If\s+/i, "").trim(),
      key: f.label
        .replace(/^If\s+/i, "")
        .trim()
        .toLowerCase(),
    }));
  }
  if (Array.isArray(slots)) {
    const seen = new Set<string>();
    const uniqueForms: { index: number; label: string; key: string }[] = [];
    for (const slot of slots) {
      const variants = slot.variantsByTier ? Object.values(slot.variantsByTier) : [];
      for (const v of variants as any[]) {
        for (const f of v.forms || []) {
          if (/^If\s+|Spiritron Dress|All Ascensions/i.test(f.label || "")) {
            const clean = f.label.replace(/^If\s+/i, "").trim();
            if (clean && !seen.has(clean.toLowerCase())) {
              seen.add(clean.toLowerCase());
              uniqueForms.push({ index: uniqueForms.length, label: clean, key: clean.toLowerCase() });
            }
          }
        }
      }
    }
    if (uniqueForms.length > 1) return uniqueForms;
  }
  return null;
}

/* Port of the legacy `getMatchingButtonForStage`, returning the form index whose label matches the
   requested ascension stage (1-4), with the same 4->3rd and 2->1st fallbacks. */
export function getMatchingFormIdxForStage(forms: any[], stageStr: string): number {
  if (!forms || forms.length === 0) return -1;
  const stage = String(stageStr);
  const labelOf = (f: any) => ((f && (f.label || f.name)) || "").toLowerCase();
  const find = (re: RegExp) => forms.findIndex((f) => re.test(labelOf(f)));
  if (stage === "1") {
    const i = find(/\b1st\b/);
    if (i >= 0) return i;
  }
  if (stage === "2") {
    const i = find(/\b2nd\b|\b1st&2nd\b|\b1st\s*&\s*2nd\b/);
    if (i >= 0) return i;
  }
  if (stage === "3") {
    const i = find(/\b3rd\b/);
    if (i >= 0) return i;
  }
  if (stage === "4") {
    const i = find(/\b4th\b|\bfinal\b/);
    if (i >= 0) return i;
  }
  if (stage === "4") {
    const i = find(/\b3rd\b/);
    if (i >= 0) return i;
  }
  if (stage === "2") {
    const i = find(/\b1st\b/);
    if (i >= 0) return i;
  }
  return 0;
}
