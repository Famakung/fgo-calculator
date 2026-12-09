import { IMAGE_VERSION } from "../constants.js";
import { t } from "../i18n.js";
import { DOMFactory } from "../presentation.js";
import { EMPTY_EFFECTS_FALLBACK, getFormDisplayLabel, parseSkillOptions } from "./formatters.js";
import {
  appendHighlightedEffect,
  annotateRankUpEffects,
  getCooldownRankUpTiers,
  getTargetStageForAscensionForm,
  getVariantByTier,
} from "./effect-diff.js";

export const detailModalCombatMethods = {
  _slotHasServantForms(slot, modalState) {
    if (!slot || !slot.variantsByTier) return false;
    const variants = Object.values(slot.variantsByTier);
    if (!variants.some((v) => Array.isArray(v.forms) && v.forms.length > 1)) return false;
    const formConfig = modalState.svt.formatted?.formConfig || modalState.svt.formConfig;
    if (formConfig && Object.keys(formConfig).length > 1) return true;
    return variants.some(
      (v) =>
        Array.isArray(v.forms) &&
        v.forms.length > 1 &&
        v.forms.some((f) => /^If\s+|Spiritron Dress|All Ascensions/i.test(f.label || "")),
    );
  },

  _getSupportedTiersForForm(slot, formIdx, modalState) {
    if (!slot) return [0];
    const tiers = slot.tiers && slot.tiers.length > 0 ? slot.tiers : [0];
    if (!this._slotHasServantForms(slot, modalState)) return tiers;

    const numIdx = parseInt(formIdx, 10) || 0;
    const formConfig = modalState.svt.formatted?.formConfig || modalState.svt.formConfig;
    const formRule = formConfig && formConfig[String(numIdx)];
    const sfItem = modalState.servantForms && modalState.servantForms[numIdx];
    const formLabel = (formRule && formRule.label ? formRule.label : sfItem ? sfItem.label : "").toLowerCase();
    const formKey = (formRule && formRule.key ? formRule.key : sfItem ? sfItem.key : "").toLowerCase();

    const validTiers = [];
    tiers.forEach((t) => {
      const v = getVariantByTier(slot, t);
      if (!v) return;
      if (!v.forms || v.forms.length === 0) {
        validTiers.push(t);
        return;
      }
      const matches = v.forms.some((f) => {
        const lbl = (f.label || "").toLowerCase();
        return (formLabel && lbl.includes(formLabel)) || (formKey && lbl.includes(formKey));
      });
      if (matches) validTiers.push(t);
    });

    return validTiers.length > 0 ? validTiers : [0];
  },

  _findFormEntry(variant, formIdx, modalState) {
    if (!variant || !variant.forms || variant.forms.length === 0) {
      return { formEntry: variant, formEntryIdx: 0 };
    }
    const numIdx = parseInt(formIdx, 10) || 0;
    const formConfig = modalState.svt.formatted?.formConfig || modalState.svt.formConfig;
    const formRule = formConfig && formConfig[String(numIdx)];
    const sfItem = modalState.servantForms && modalState.servantForms[numIdx];
    const formLabel = (formRule && formRule.label ? formRule.label : sfItem ? sfItem.label : "").toLowerCase();
    const formKey = (formRule && formRule.key ? formRule.key : sfItem ? sfItem.key : "").toLowerCase();

    if (formLabel || formKey) {
      const foundIdx = variant.forms.findIndex((f) => {
        const lbl = (f.label || "").toLowerCase();
        return (formLabel && lbl.includes(formLabel)) || (formKey && lbl.includes(formKey));
      });
      if (foundIdx >= 0) {
        return { formEntry: variant.forms[foundIdx], formEntryIdx: foundIdx };
      }
    }

    if (variant.forms[numIdx]) {
      return { formEntry: variant.forms[numIdx], formEntryIdx: numIdx };
    }
    return { formEntry: variant.forms[0], formEntryIdx: 0 };
  },

  _buildSlotCard(slot, modalState) {
    const card = DOMFactory.el("div", "f-section-box");
    card._slot = slot;

    const currentFormIdx = modalState.activeFormIndex || 0;
    const validTiers = this._getSupportedTiersForForm(slot, currentFormIdx, modalState);
    const maxTier = Math.max(...validTiers);
    // Detached multi-form captures pre-seed activeTierByForm so a stacked card keeps the viewed tier.
    if (slot.activeTierByForm[currentFormIdx] === undefined) slot.activeTierByForm[currentFormIdx] = maxTier;
    slot.activeTier = slot.activeTierByForm[currentFormIdx];

    const formBar = DOMFactory.el("div", "f-form-selector-bar");
    formBar.hidden = true;
    formBar.style.display = "none";
    card.appendChild(formBar);

    const header = DOMFactory.el("div", "f-section-header");
    const titleWrap = DOMFactory.el("span", "f-section-title");
    const skillIconEl = DOMFactory.el("img", "f-skill-icon", {
      alt: "",
      width: "32",
      height: "32",
    });
    skillIconEl.hidden = true;
    skillIconEl.style.display = "none";
    skillIconEl.addEventListener("error", () => {
      skillIconEl.hidden = true;
      skillIconEl.style.display = "none";
    });
    const titleText = DOMFactory.el("span", "f-title-text");
    const strengthenWrap = DOMFactory.el("span", "f-strengthen-icons");
    titleWrap.append(skillIconEl, titleText, strengthenWrap);

    const cooldownText = DOMFactory.el("span", "f-cooldown-text");
    cooldownText.hidden = true;
    cooldownText.style.display = "none";
    header.append(titleWrap, cooldownText);
    card.appendChild(header);
    card.appendChild(DOMFactory.el("div", "f-section-separator", { "aria-hidden": "true" }));

    const npOptionsBar = DOMFactory.el("div", ["f-np-options-bar", "f-option-selector-bar"]);
    npOptionsBar.hidden = true;
    npOptionsBar.style.display = "none";
    card.appendChild(npOptionsBar);

    const npMetaEl = DOMFactory.el("div", "f-np-meta");
    npMetaEl.hidden = true;
    npMetaEl.style.display = "none";
    card.appendChild(npMetaEl);

    const effectsContainer = DOMFactory.el("div", "f-effects-container");
    card.appendChild(effectsContainer);

    card._refs = {
      formBar,
      skillIconEl,
      titleText,
      strengthenWrap,
      cooldownText,
      npOptionsBar,
      npMetaEl,
      effectsContainer,
    };

    this._updateCardStrengthenUI(card, slot, currentFormIdx, modalState);
    const activeVariant = getVariantByTier(slot, slot.activeTier);
    if (slot.type === "np") {
      this._renderNpContent(card, activeVariant, String(currentFormIdx), modalState);
    } else {
      this._renderSkillContent(card, activeVariant, String(currentFormIdx), "0", modalState);
    }

    if (!modalState._skipCaptureMenu && typeof this._attachCaptureMenu === "function") this._attachCaptureMenu(card);
    return card;
  },

  _updateCardStrengthenUI(card, slot, formIdx, modalState) {
    const { strengthenWrap } = card._refs;
    const sortedTiers = [...this._getSupportedTiersForForm(slot, formIdx, modalState)].sort((a, b) => a - b);
    const rankUpTiers = sortedTiers.slice(1);
    if (rankUpTiers.length === 0) {
      strengthenWrap.hidden = true;
      strengthenWrap.style.display = "none";
      strengthenWrap.replaceChildren();
      return;
    }

    strengthenWrap.hidden = false;
    strengthenWrap.style.display = "";
    const iconSrc = slot.type === "np" ? "icons/rankup_np.webp" : "icons/rankup_skill.webp";
    const frag = document.createDocumentFragment();
    rankUpTiers.forEach((tier, idx) => {
      const isColored = slot.activeTier >= tier;
      const label =
        rankUpTiers.length === 1 ? t("servantInfo.modal.rankUp") : t("servantInfo.modal.rankUpN", { n: idx + 1 });
      const btn = DOMFactory.el("button", ["f-strengthen-btn", isColored ? "active" : "inactive"], {
        type: "button",
        "aria-pressed": String(isColored),
        "aria-label": label,
        title: label,
      });
      btn.appendChild(
        DOMFactory.el("img", "f-strengthen-icon", {
          src: iconSrc,
          alt: "",
          width: "24",
          height: "24",
          decoding: "async",
        }),
      );
      btn.addEventListener("click", () => {
        const prevTier = sortedTiers[idx];
        const nextTier = slot.activeTier >= tier ? prevTier : tier;
        if (slot.activeTier === nextTier) return;
        const hasServantForms =
          this._slotHasServantForms(slot, modalState) && modalState.servantForms && modalState.servantForms.length > 1;
        const curFormIdx = modalState.activeFormIndex || 0;
        slot.activeTier = nextTier;
        slot.activeTierByForm[curFormIdx] = nextTier;
        const variant = getVariantByTier(slot, nextTier);
        if (slot.type === "np") {
          card.dataset.activeNpEffectOption = "0";
          card.dataset.activeNpEffectSubOption = "0";
          const selectedNpForm = hasServantForms ? String(curFormIdx) : card.dataset.activeNpForm || "0";
          this._renderNpContent(card, variant, selectedNpForm, modalState);
        } else {
          const selectedSkillForm = hasServantForms ? String(curFormIdx) : card.dataset.activeSkillForm || "0";
          this._renderSkillContent(card, variant, selectedSkillForm, card.dataset.activeOption || "0", modalState);
        }
        this._updateCardStrengthenUI(card, slot, curFormIdx, modalState);
      });
      frag.appendChild(btn);
    });
    strengthenWrap.replaceChildren(frag);
  },

  _renderFormSelectorButtons(formBar, buttons, onClick) {
    const group = DOMFactory.el("div", "f-option-btn-group");
    buttons.forEach(({ label, formIdx, formLabel, active }) => {
      const btn = DOMFactory.el("button", ["f-option-btn", ...(active ? ["active"] : [])], {
        type: "button",
        "aria-pressed": String(Boolean(active)),
        "data-form-idx": String(formIdx),
        "data-form-label": formLabel || "",
      });
      btn.textContent = label;
      btn.addEventListener("click", () => onClick(formIdx));
      group.appendChild(btn);
    });
    formBar.hidden = false;
    formBar.style.display = "";
    formBar.replaceChildren(group);
  },

  _renderEffectsList(effectsContainer, effects, emptyFallback = t("servantInfo.modal.emptyEffects")) {
    const list = effects || [];
    if (list.length === 0) {
      const empty = DOMFactory.el("div", "f-table-val");
      empty.textContent = emptyFallback || t("servantInfo.modal.emptyEffects");
      effectsContainer.replaceChildren(empty);
      return;
    }
    const ul = DOMFactory.el("ul", "f-bullet-list");
    list.forEach((eff) => {
      const li = DOMFactory.el("li", "f-bullet-item");
      appendHighlightedEffect(li, eff);
      ul.appendChild(li);
    });
    effectsContainer.replaceChildren(ul);
  },

  _buildBondCeCard(bondCEs) {
    const ces = (Array.isArray(bondCEs) ? bondCEs : [bondCEs]).filter((ce) => ce && ce.id);
    const card = DOMFactory.el("div", "f-section-box");
    card._slot = { type: "bondCE" };

    const header = DOMFactory.el("div", "f-section-header");
    const titleWrap = DOMFactory.el("span", "f-section-title");
    const titleText = DOMFactory.el("span", "f-title-text");
    const names = ces.map((ce) => ce.name).filter(Boolean);
    titleText.textContent = t("servantInfo.modal.bondCeTitle", { names: names.join(" / ") });
    titleWrap.appendChild(titleText);
    header.appendChild(titleWrap);
    card.appendChild(header);

    ces.forEach((bondCE) => {
      card.appendChild(DOMFactory.el("div", "f-section-separator", { "aria-hidden": "true" }));
      const body = DOMFactory.el("div", "f-bond-ce-body");
      const effects = DOMFactory.el("div", "f-bond-ce-effects");
      body.append(this._buildBondCePortrait(bondCE), effects);
      card.appendChild(body);
      this._renderEffectsList(effects, bondCE.effects, EMPTY_EFFECTS_FALLBACK.bondCE);
    });

    if (typeof this._attachCaptureMenu === "function") this._attachCaptureMenu(card);
    return card;
  },

  _buildBondCePortrait(bondCE) {
    const src = `craft_essences/${bondCE.id}.webp?v=${IMAGE_VERSION}`;
    const alt = t("servantInfo.modal.bondCeAlt", { name: bondCE.name });
    if (!bondCE.altId) {
      const img = DOMFactory.el("img", "servant-info-portrait", {
        src,
        alt,
        loading: "lazy",
        decoding: "async",
      });
      img.addEventListener("error", () => {
        img.hidden = true;
      });
      return img;
    }
    const wrap = DOMFactory.createSwapImg({
      src,
      altSrc: `craft_essences/${bondCE.altId}.webp?v=${IMAGE_VERSION}`,
      className: "servant-info-portrait",
      attrs: { alt },
    });
    wrap.querySelectorAll("img").forEach((img) => {
      img.addEventListener("error", () => {
        img.hidden = true;
      });
    });
    return wrap;
  },

  _getTiersUpToActive(slot, activeTier, formIdx, modalState) {
    const validTiers = this._getSupportedTiersForForm(slot, formIdx, modalState);
    const maxTier = Number(activeTier) || 0;
    const upTo = validTiers.filter((t) => t <= maxTier).sort((a, b) => a - b);
    return upTo.length > 0 ? upTo : [maxTier];
  },

  _resolveSkillFormEntryForTier(variant, formIdx, isServantForm, targetLabel, modalState) {
    if (!variant) return null;
    if (isServantForm) {
      return this._findFormEntry(variant, formIdx, modalState).formEntry;
    }
    if (variant.forms && variant.forms.length > 0) {
      if (targetLabel) {
        const lower = targetLabel.toLowerCase();
        const byLabel = variant.forms.find((f) => (f.label || "").toLowerCase() === lower);
        if (byLabel) return byLabel;
      }
      const idx = Math.min(Math.max(0, parseInt(formIdx, 10) || 0), variant.forms.length - 1);
      return variant.forms[idx];
    }
    return null;
  },

  _renderCooldownWithMark(cooldownText, cdText, rankUpTiers) {
    cooldownText.hidden = !cdText;
    cooldownText.style.display = cdText ? "" : "none";
    if (!cdText) {
      cooldownText.replaceChildren();
      return;
    }
    const tiers = Array.isArray(rankUpTiers) ? rankUpTiers : [];
    if (tiers.length > 0) {
      const marksWrap = DOMFactory.el("span", "f-rankup-marks");
      tiers.forEach((t) => {
        const tier = t >= 2 ? "2" : "1";
        const mark = DOMFactory.el("span", ["f-rankup-mark", `f-rankup-mark--${tier}`]);
        mark.textContent = "\u25b2";
        marksWrap.appendChild(mark);
      });
      cooldownText.replaceChildren(document.createTextNode(`${cdText} `), marksWrap);
    } else {
      cooldownText.textContent = cdText;
    }
  },

  _selectOptionEffectsForTier(rawEffects, optLabel, optIdx, subLabel, subIdx) {
    const optInfo = parseSkillOptions(rawEffects);
    if (!optInfo.hasOptions || optInfo.options.length < 2) {
      return rawEffects || [];
    }
    const lowerOpt = (optLabel || "").toLowerCase();
    // Match by label only when it is unambiguous: duplicate labels (e.g. five "20%" Chance pills) must fall back to
    // the clicked index, or every pill resolves to the first option and the selection appears stuck.
    const optLabelMatches = lowerOpt ? optInfo.options.filter((o) => (o.label || "").toLowerCase() === lowerOpt) : [];
    const matchedOpt =
      (optLabelMatches.length === 1 ? optLabelMatches[0] : null) || optInfo.options[optIdx] || optInfo.options[0];
    let branchEffects = matchedOpt ? matchedOpt.effects || [] : [];
    if (subLabel !== null && subIdx !== null) {
      const subInfo = parseSkillOptions(branchEffects);
      if (subInfo.hasOptions && subInfo.options.length >= 2) {
        const lowerSub = (subLabel || "").toLowerCase();
        const subLabelMatches = lowerSub
          ? subInfo.options.filter((o) => (o.label || "").toLowerCase() === lowerSub)
          : [];
        const matchedSub =
          (subLabelMatches.length === 1 ? subLabelMatches[0] : null) || subInfo.options[subIdx] || subInfo.options[0];
        branchEffects = matchedSub ? matchedSub.effects || [] : [];
      }
    }
    return branchEffects;
  },

  _renderOptionableEffects(
    effectsContainer,
    rawEffects,
    optState,
    onSelect,
    emptyFallback = t("servantInfo.modal.emptyEffects"),
    tierEffectsHistory = null,
  ) {
    const optInfo = parseSkillOptions(rawEffects);
    if (!optInfo.hasOptions || optInfo.options.length < 2) {
      const annotated =
        tierEffectsHistory && tierEffectsHistory.length > 1 ? annotateRankUpEffects(tierEffectsHistory) : rawEffects;
      this._renderEffectsList(effectsContainer, annotated, emptyFallback);
      return;
    }

    const parsedOpt = parseInt(optState?.option, 10);
    const activeOptIdx = !isNaN(parsedOpt) && parsedOpt >= 0 && parsedOpt < optInfo.options.length ? parsedOpt : 0;
    const currentOpt = optInfo.options[activeOptIdx] || optInfo.options[0];

    const frag = document.createDocumentFragment();
    const buildOptionBar = (options, activeIdx, onPick) => {
      const bar = DOMFactory.el("div", "f-option-selector-bar");
      const group = DOMFactory.el("div", "f-option-btn-group");
      options.forEach((opt, idx) => {
        const btn = DOMFactory.el("button", ["f-option-btn", ...(idx === activeIdx ? ["active"] : [])], {
          type: "button",
          "aria-pressed": String(idx === activeIdx),
        });
        btn.textContent = opt.label;
        btn.addEventListener("click", () => {
          if (idx !== activeIdx) onPick(idx);
        });
        group.appendChild(btn);
      });
      bar.appendChild(group);
      return bar;
    };

    frag.appendChild(buildOptionBar(optInfo.options, activeOptIdx, (idx) => onSelect(idx, 0)));

    let displayEffects = currentOpt ? currentOpt.effects : [];
    const subOptInfo = parseSkillOptions(displayEffects);
    let activeSubIdx = null;
    let activeSubLabel = null;
    if (subOptInfo.hasOptions && subOptInfo.options.length >= 2) {
      const parsedSub = parseInt(optState?.subOption, 10);
      activeSubIdx = !isNaN(parsedSub) && parsedSub >= 0 && parsedSub < subOptInfo.options.length ? parsedSub : 0;
      activeSubLabel = subOptInfo.options[activeSubIdx]?.label || null;
      frag.appendChild(buildOptionBar(subOptInfo.options, activeSubIdx, (subIdx) => onSelect(activeOptIdx, subIdx)));
      displayEffects = subOptInfo.options[activeSubIdx]?.effects || [];
    }

    if (tierEffectsHistory && tierEffectsHistory.length > 1) {
      const optionTierHistory = tierEffectsHistory.map((tierRaw) =>
        this._selectOptionEffectsForTier(tierRaw, currentOpt?.label || "", activeOptIdx, activeSubLabel, activeSubIdx),
      );
      displayEffects = annotateRankUpEffects(optionTierHistory);
    }

    if (displayEffects.length === 0) {
      const empty = DOMFactory.el("div", "f-table-val");
      empty.textContent = emptyFallback || t("servantInfo.modal.emptyEffects");
      frag.appendChild(empty);
    } else {
      const ul = DOMFactory.el("ul", "f-bullet-list");
      displayEffects.forEach((eff) => {
        const li = DOMFactory.el("li", "f-bullet-item");
        appendHighlightedEffect(li, eff);
        ul.appendChild(li);
      });
      frag.appendChild(ul);
    }
    effectsContainer.replaceChildren(frag);
  },

  _renderSkillContent(card, variant, selectedForm, selectedOption, modalState) {
    if (!variant) return;
    const { formBar, skillIconEl, titleText, cooldownText, effectsContainer } = card._refs;
    const slot = card._slot;
    const servantForms = modalState.servantForms;
    const hasServantForms = this._slotHasServantForms(slot, modalState) && servantForms && servantForms.length > 1;
    const formIdxForTier = hasServantForms ? modalState.activeFormIndex || 0 : selectedForm;
    const activeTier = variant.tier !== undefined ? variant.tier : slot.activeTier;
    const tiersUpToActive = this._getTiersUpToActive(slot, activeTier, formIdxForTier, modalState);

    let activeEffects = variant.effects || [];
    let activeFormLabel = "";
    const applyTitleAndCooldown = (activeForm) => {
      if (activeForm && activeForm.name) {
        const slotNum = slot.slotNum || (variant.cleanTitle.match(/^Skill\s+(\d+)/i) || [])[1];
        titleText.textContent = slotNum
          ? t("servantInfo.modal.skillNamed", { n: slotNum, name: activeForm.name })
          : `${variant.cleanTitle} (${activeForm.name})`;
      } else {
        titleText.textContent = variant.cleanTitle;
      }
      const cdText = (activeForm && activeForm.cooldown) || variant.cooldown;
      const tierCooldowns = tiersUpToActive.map((t) => {
        const v = getVariantByTier(slot, t);
        const f = this._resolveSkillFormEntryForTier(v, formIdxForTier, hasServantForms, activeFormLabel, modalState);
        return (f && f.cooldown) || (v && v.cooldown) || "";
      });
      this._renderCooldownWithMark(cooldownText, cdText, getCooldownRankUpTiers(tierCooldowns));
      if (skillIconEl) {
        const iconPath = slot.type === "skill" ? (activeForm && activeForm.icon) || variant.icon || null : null;
        if (iconPath) {
          const iconSrc = `${iconPath}?v=${IMAGE_VERSION}`;
          if (skillIconEl.getAttribute("src") !== iconSrc) {
            skillIconEl.setAttribute("src", iconSrc);
          }
          skillIconEl.hidden = false;
          skillIconEl.style.display = "";
        } else {
          skillIconEl.hidden = true;
          skillIconEl.style.display = "none";
        }
      }
    };

    if (hasServantForms) {
      const currentFormIdx = modalState.activeFormIndex || 0;
      card.dataset.activeSkillForm = String(currentFormIdx);
      const activeForm = this._findFormEntry(variant, currentFormIdx, modalState).formEntry;
      activeFormLabel = activeForm?.label || "";
      activeEffects = activeForm ? activeForm.effects || [] : variant.effects || [];
      applyTitleAndCooldown(activeForm);

      formBar.setAttribute("data-servant-form", "true");
      formBar.removeAttribute("data-ascension-form");
      this._renderFormSelectorButtons(
        formBar,
        servantForms.map((sf) => ({
          label: getFormDisplayLabel(sf, { svtId: modalState.svt.id }),
          formIdx: sf.index,
          formLabel: sf.label,
          active: sf.index === currentFormIdx,
        })),
        (newIdx) => {
          if (newIdx !== modalState.activeFormIndex) this._syncAllCardsToForm(modalState, newIdx);
        },
      );
    } else if (variant.forms && variant.forms.length > 0) {
      const fIdx = Math.min(Math.max(0, parseInt(selectedForm, 10) || 0), variant.forms.length - 1);
      card.dataset.activeSkillForm = String(fIdx);
      const activeForm = variant.forms[fIdx];
      activeFormLabel = activeForm?.label || "";
      activeEffects =
        activeForm && Array.isArray(activeForm.effects) && activeForm.effects.length > 0
          ? activeForm.effects
          : variant.effects || [];
      applyTitleAndCooldown(activeForm);
      if (!(activeForm && activeForm.name)) {
        titleText.textContent = this._resolveSingleSlotTitle(slot, variant, modalState.activeSgEntry);
      }

      if (variant.forms.length > 1) {
        const isAscensionForm = variant.forms.some((f) => f.isAscension || /ascension/i.test(f.label || ""));
        if (isAscensionForm) formBar.setAttribute("data-ascension-form", "true");
        else formBar.removeAttribute("data-ascension-form");
        formBar.removeAttribute("data-servant-form");

        this._renderFormSelectorButtons(
          formBar,
          variant.forms.map((f, i) => ({
            label: getFormDisplayLabel(f, { svtId: modalState.svt.id }),
            formIdx: i,
            formLabel: f.label || "",
            active: i === fIdx,
          })),
          (newIdx) => {
            if (String(newIdx) === card.dataset.activeSkillForm) return;
            this._renderSkillContent(card, variant, String(newIdx), card.dataset.activeOption || "0", modalState);
            if (isAscensionForm && variant.forms[newIdx]) {
              this._setServantAscensionStage(modalState, getTargetStageForAscensionForm(variant.forms[newIdx].label));
            }
          },
        );
      } else {
        formBar.hidden = true;
        formBar.style.display = "none";
        formBar.replaceChildren();
        formBar.removeAttribute("data-servant-form");
        formBar.removeAttribute("data-ascension-form");
      }
    } else {
      formBar.hidden = true;
      formBar.style.display = "none";
      formBar.replaceChildren();
      formBar.removeAttribute("data-servant-form");
      formBar.removeAttribute("data-ascension-form");
      applyTitleAndCooldown(null);
      titleText.textContent = this._resolveSingleSlotTitle(slot, variant, modalState.activeSgEntry);
    }

    const tierEffectsHistory =
      tiersUpToActive.length > 1
        ? tiersUpToActive.map((t) => {
            const v = getVariantByTier(slot, t);
            const f = this._resolveSkillFormEntryForTier(
              v,
              formIdxForTier,
              hasServantForms,
              activeFormLabel,
              modalState,
            );
            return f && Array.isArray(f.effects) && f.effects.length > 0 ? f.effects : (v && v.effects) || [];
          })
        : null;

    const prevOpt = card.dataset.activeOption;
    const nextOpt = String(parseInt(selectedOption, 10) || 0);
    if (prevOpt !== nextOpt) {
      card.dataset.activeSubOption = "0";
    }
    const emptyFallback = EMPTY_EFFECTS_FALLBACK[slot.type] || t("servantInfo.modal.emptyEffects");
    const renderSkillEffects = (optIdx, subIdx) => {
      card.dataset.activeOption = String(optIdx);
      card.dataset.activeSubOption = String(subIdx);
      this._renderOptionableEffects(
        effectsContainer,
        activeEffects,
        { option: optIdx, subOption: subIdx },
        renderSkillEffects,
        emptyFallback,
        tierEffectsHistory,
      );
    };
    renderSkillEffects(nextOpt, card.dataset.activeSubOption || "0");
  },

  _isNpAscensionOrFormBase(variant) {
    if (!variant || !variant.forms || variant.forms.length <= 1) return false;
    if (variant.forms.some((f) => /ascension|spiritron\s+dress|if\s+/i.test(f.label || ""))) return true;
    const distinctNames = new Set(variant.forms.map((f) => (f.name || "").trim()).filter(Boolean));
    return distinctNames.size > 1;
  },

  _renderNpSubOptions(card, variant, activeForm, optionsBar, titleText, modalState) {
    if (!activeForm || !activeForm.options || activeForm.options.length <= 1) {
      optionsBar.hidden = true;
      optionsBar.style.display = "none";
      optionsBar.replaceChildren();
      return false;
    }

    const optIdx = Math.min(Math.max(0, parseInt(card.dataset.activeNpOption, 10) || 0), activeForm.options.length - 1);
    card.dataset.activeNpOption = String(optIdx);
    const activeOpt = activeForm.options[optIdx];

    const group = DOMFactory.el("div", "f-option-btn-group");
    activeForm.options.forEach((opt, i) => {
      const btn = DOMFactory.el("button", ["f-option-btn", ...(i === optIdx ? ["active"] : [])], {
        type: "button",
        "aria-pressed": String(i === optIdx),
      });
      btn.textContent = getFormDisplayLabel(opt, { svtId: modalState.svt.id });
      btn.addEventListener("click", () => {
        if (String(i) === card.dataset.activeNpOption) return;
        card.dataset.activeNpOption = String(i);
        card.dataset.activeNpEffectOption = "0";
        card.dataset.activeNpEffectSubOption = "0";
        this._renderNpContent(card, variant, card.dataset.activeNpForm || "0", modalState);
      });
      group.appendChild(btn);
    });

    optionsBar.hidden = false;
    optionsBar.style.display = "";
    optionsBar.replaceChildren(group);

    if (activeOpt && activeOpt.name) {
      titleText.textContent = t("servantInfo.modal.npNamed", { name: activeOpt.name });
    } else {
      titleText.textContent = activeForm.name
        ? t("servantInfo.modal.npNamed", { name: activeForm.name })
        : variant.cleanTitle;
    }
    const tierEffectsHistory = this._buildNpTierEffectsHistory(
      card._slot,
      variant,
      activeForm,
      optIdx,
      activeOpt,
      modalState,
    );
    this._renderNpDetails(card, activeOpt.metaLines, activeOpt.effects, tierEffectsHistory);
    return true;
  },

  _buildNpTierEffectsHistory(slot, variant, activeForm, npOptIdx, activeOpt, modalState) {
    const activeTier = variant.tier !== undefined ? variant.tier : slot.activeTier;
    const servantForms = modalState?.servantForms;
    const hasServantForms = this._slotHasServantForms(slot, modalState) && servantForms && servantForms.length > 1;
    const formIdx = hasServantForms
      ? modalState.activeFormIndex || 0
      : activeForm
        ? variant.forms?.indexOf(activeForm)
        : 0;
    const tiersUpToActive = this._getTiersUpToActive(slot, activeTier, formIdx, modalState);
    if (tiersUpToActive.length <= 1) return null;

    const targetFormLabel = (activeForm && activeForm.label ? activeForm.label : "").toLowerCase();
    const targetOptLabel = (activeOpt && activeOpt.label ? activeOpt.label : "").toLowerCase();

    return tiersUpToActive.map((t) => {
      const v = getVariantByTier(slot, t);
      if (!v) return [];
      const f = this._resolveSkillFormEntryForTier(v, formIdx, hasServantForms, targetFormLabel, modalState);
      if (f && Array.isArray(f.options) && f.options.length > 0 && npOptIdx !== null) {
        const labelMatches = targetOptLabel
          ? f.options.filter((o) => (o.label || "").toLowerCase() === targetOptLabel)
          : [];
        const opt = (labelMatches.length === 1 ? labelMatches[0] : null) || f.options[npOptIdx] || f.options[0];
        return (opt && opt.effects) || [];
      }
      if (f && Array.isArray(f.effects) && f.effects.length > 0) return f.effects;
      return v.effects || [];
    });
  },

  _renderNpDetails(card, metaLines, effects, tierEffectsHistory = null) {
    const { npMetaEl, effectsContainer } = card._refs;
    const lines = metaLines || [];
    if (lines.length > 0) {
      const frag = document.createDocumentFragment();
      lines.forEach((m) => {
        const badge = DOMFactory.el("span", "f-hit-badge");
        badge.textContent = m;
        frag.appendChild(badge);
      });
      npMetaEl.replaceChildren(frag);
      npMetaEl.hidden = false;
      npMetaEl.style.display = "";
    } else {
      npMetaEl.replaceChildren();
      npMetaEl.hidden = true;
      npMetaEl.style.display = "none";
    }
    const renderNpEffects = (optIdx, subIdx) => {
      card.dataset.activeNpEffectOption = String(optIdx);
      card.dataset.activeNpEffectSubOption = String(subIdx);
      this._renderOptionableEffects(
        effectsContainer,
        effects,
        { option: optIdx, subOption: subIdx },
        renderNpEffects,
        EMPTY_EFFECTS_FALLBACK.np,
        tierEffectsHistory,
      );
    };
    renderNpEffects(card.dataset.activeNpEffectOption || "0", card.dataset.activeNpEffectSubOption || "0");
  },

  _renderNpContent(card, variant, selectedIndex, modalState) {
    if (!variant) return;
    const { formBar, npOptionsBar, titleText } = card._refs;
    const slot = card._slot;
    const servantForms = modalState.servantForms;
    const hasServantForms = this._slotHasServantForms(slot, modalState) && servantForms && servantForms.length > 1;

    if (hasServantForms) {
      const currentFormIdx = modalState.activeFormIndex || 0;
      if (String(currentFormIdx) !== card.dataset.activeNpForm) {
        card.dataset.activeNpEffectOption = "0";
        card.dataset.activeNpEffectSubOption = "0";
      }
      card.dataset.activeNpForm = String(currentFormIdx);
      formBar.setAttribute("data-servant-form", "true");
      formBar.removeAttribute("data-ascension-form");
      this._renderFormSelectorButtons(
        formBar,
        servantForms.map((sf) => ({
          label: getFormDisplayLabel(sf, { svtId: modalState.svt.id }),
          formIdx: sf.index,
          formLabel: sf.label,
          active: sf.index === currentFormIdx,
        })),
        (newIdx) => {
          if (newIdx !== modalState.activeFormIndex) this._syncAllCardsToForm(modalState, newIdx);
        },
      );

      const activeForm = this._findFormEntry(variant, currentFormIdx, modalState).formEntry;
      if (this._renderNpSubOptions(card, variant, activeForm, npOptionsBar, titleText, modalState)) return;

      titleText.textContent =
        activeForm && activeForm.name
          ? t("servantInfo.modal.npNamed", { name: activeForm.name })
          : this._resolveSingleSlotTitle(slot, variant, modalState.activeSgEntry);
      const tierEffectsHistory = this._buildNpTierEffectsHistory(slot, variant, activeForm, null, null, modalState);
      this._renderNpDetails(
        card,
        activeForm ? activeForm.metaLines : variant.metaLines,
        activeForm ? activeForm.effects : variant.effects,
        tierEffectsHistory,
      );
      return;
    }

    if (!variant.forms || variant.forms.length === 0) {
      formBar.hidden = true;
      formBar.style.display = "none";
      formBar.replaceChildren();
      formBar.removeAttribute("data-servant-form");
      formBar.removeAttribute("data-ascension-form");
      npOptionsBar.hidden = true;
      npOptionsBar.style.display = "none";
      npOptionsBar.replaceChildren();
      titleText.textContent = this._resolveSingleSlotTitle(slot, variant, modalState.activeSgEntry);
      const tierEffectsHistory = this._buildNpTierEffectsHistory(slot, variant, null, null, null, modalState);
      this._renderNpDetails(card, variant.metaLines, variant.effects, tierEffectsHistory);
      return;
    }

    const idx = Math.min(Math.max(0, parseInt(selectedIndex, 10) || 0), variant.forms.length - 1);
    if (String(idx) !== card.dataset.activeNpForm) {
      card.dataset.activeNpOption = "0";
      card.dataset.activeNpEffectOption = "0";
      card.dataset.activeNpEffectSubOption = "0";
    }
    card.dataset.activeNpForm = String(idx);
    const activeForm = variant.forms[idx];

    if (this._isNpAscensionOrFormBase(variant)) {
      if (variant.forms.length > 1) {
        const isAscensionForm = variant.forms.some((f) => f.isAscension || /ascension/i.test(f.label || ""));
        if (isAscensionForm) formBar.setAttribute("data-ascension-form", "true");
        else formBar.removeAttribute("data-ascension-form");
        formBar.removeAttribute("data-servant-form");

        this._renderFormSelectorButtons(
          formBar,
          variant.forms.map((f, i) => ({
            label: getFormDisplayLabel(f, { svtId: modalState.svt.id }),
            formIdx: i,
            formLabel: f.label || "",
            active: i === idx,
          })),
          (newIdx) => {
            if (String(newIdx) === card.dataset.activeNpForm) return;
            this._renderNpContent(card, variant, String(newIdx), modalState);
            if (isAscensionForm && variant.forms[newIdx]) {
              this._setServantAscensionStage(modalState, getTargetStageForAscensionForm(variant.forms[newIdx].label));
            }
          },
        );
      } else {
        formBar.hidden = true;
        formBar.style.display = "none";
        formBar.replaceChildren();
      }

      if (this._renderNpSubOptions(card, variant, activeForm, npOptionsBar, titleText, modalState)) return;
    } else {
      formBar.hidden = true;
      formBar.style.display = "none";
      formBar.replaceChildren();
      formBar.removeAttribute("data-servant-form");
      formBar.removeAttribute("data-ascension-form");

      if (variant.forms.length > 1) {
        const group = DOMFactory.el("div", "f-option-btn-group");
        variant.forms.forEach((f, i) => {
          const btn = DOMFactory.el("button", ["f-option-btn", ...(i === idx ? ["active"] : [])], {
            type: "button",
            "aria-pressed": String(i === idx),
            "data-form-idx": String(i),
            "data-form-label": f.label || "",
          });
          btn.textContent = getFormDisplayLabel(f, { svtId: modalState.svt.id });
          btn.addEventListener("click", () => {
            if (String(i) === card.dataset.activeNpForm) return;
            this._renderNpContent(card, variant, String(i), modalState);
          });
          group.appendChild(btn);
        });
        npOptionsBar.hidden = false;
        npOptionsBar.style.display = "";
        npOptionsBar.replaceChildren(group);
      } else {
        npOptionsBar.hidden = true;
        npOptionsBar.style.display = "none";
        npOptionsBar.replaceChildren();
      }
    }

    if (activeForm && activeForm.name && /^Noble Phantasm(\s+\(|$)/.test(variant.cleanTitle)) {
      titleText.textContent = t("servantInfo.modal.npNamed", { name: activeForm.name });
    } else {
      titleText.textContent = this._resolveSingleSlotTitle(slot, variant, modalState.activeSgEntry);
    }

    const tierEffectsHistory = this._buildNpTierEffectsHistory(slot, variant, activeForm, null, null, modalState);
    this._renderNpDetails(
      card,
      activeForm ? activeForm.metaLines : variant.metaLines,
      activeForm ? activeForm.effects : variant.effects,
      tierEffectsHistory,
    );
  },
};
