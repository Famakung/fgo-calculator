import { IMAGE_VERSION } from "../constants.js";
import { DOMFactory } from "../presentation.js";
import {
  formatNumber,
  formatServantNo,
  getRarityStars,
  getRarityBadgeClass,
  resolveClassIconKey,
  getFormDisplayLabel,
  translateOptionLabel,
} from "./formatters.js";
import { getTargetStageForAscensionForm, getVariantByTier } from "./effect-diff.js";

export const detailModalHeroMethods = {
  _buildSaintGraphCard(entries, name, modalState) {
    const card = DOMFactory.el("div", "f-section-box");
    const isMash = Boolean(
      modalState &&
      modalState.svt &&
      (Number(modalState.svt.id) === 800100 || Number(modalState.svt.collectionNo) === 1),
    );
    const distinctForms = [...new Set(entries.map((e) => e.form).filter((f) => f !== undefined))].sort((a, b) => a - b);
    const hasIsolatedFormTabs = Boolean(modalState) && !isMash && distinctForms.length > 1;

    let activeFormIdx = hasIsolatedFormTabs
      ? distinctForms.includes(modalState.activeFormIndex)
        ? modalState.activeFormIndex
        : distinctForms[0]
      : null;
    let activeEntries = hasIsolatedFormTabs ? entries.filter((e) => e.form === activeFormIdx) : entries;
    let idx = 0;

    let formBtnGroup = null;
    const updateSgFormButtons = () => {
      if (!formBtnGroup) return;
      formBtnGroup.querySelectorAll(".f-option-btn").forEach((b) => {
        const isActive = parseInt(b.dataset.globalIdx, 10) === activeFormIdx;
        b.classList.toggle("active", isActive);
        b.setAttribute("aria-pressed", String(isActive));
      });
    };

    if (hasIsolatedFormTabs) {
      const formBar = DOMFactory.el("div", "f-form-selector-bar", { "data-servant-form": "true" });
      formBtnGroup = DOMFactory.el("div", "f-option-btn-group");
      const formConfig = modalState.svt.formatted?.formConfig || modalState.svt.formConfig;
      distinctForms.forEach((f) => {
        const sf = modalState.servantForms && modalState.servantForms.find((item) => item.index === f);
        const fc = formConfig && formConfig[String(f)];
        const rawLabel = (sf && sf.label) || (fc && (fc.label || fc.name)) || `Form ${f}`;
        const isActive = f === activeFormIdx;
        const btn = DOMFactory.el("button", ["f-option-btn", ...(isActive ? ["active"] : [])], {
          type: "button",
          "aria-pressed": String(isActive),
          "data-global-idx": String(f),
        });
        btn.textContent = translateOptionLabel(rawLabel);
        btn.addEventListener("click", () => {
          if (f === activeFormIdx) return;
          this._syncAllCardsToForm(modalState, f, true);
        });
        formBtnGroup.appendChild(btn);
      });
      formBar.appendChild(formBtnGroup);
      card.appendChild(formBar);
    }

    const header = DOMFactory.el("div", "f-section-header");
    const title = DOMFactory.el("span", "f-section-title");
    title.textContent = "Saint Graph";
    header.appendChild(title);
    card.appendChild(header);
    card.appendChild(DOMFactory.el("div", "f-section-separator", { "aria-hidden": "true" }));

    const viewer = DOMFactory.el("div", "f-sg-viewer");
    const wrap = DOMFactory.el("div", "f-sg-stage-wrap");
    const slot = DOMFactory.el("div", "f-sg-slot");
    let img = null;
    let currentSrc = "";
    const caption = DOMFactory.el("div", "f-sg-caption", { "aria-live": "polite" });
    const errorEl = DOMFactory.el("div", "f-sg-error");
    errorEl.hidden = true;

    const prefetchedSg = new Set();
    const prefetchNextSg = () => {
      if (typeof Image !== "function" || navigator?.connection?.saveData) return;
      const nextEntry = activeEntries[idx + 1];
      if (!nextEntry?.file) return;
      const nextUrl = `saint_graphs/${nextEntry.file}?v=${IMAGE_VERSION}`;
      if (prefetchedSg.has(nextUrl)) return;
      prefetchedSg.add(nextUrl);
      const pre = new Image();
      pre.decoding = "async";
      pre.src = nextUrl;
    };

    const mountImg = (src, alt) => {
      const nextImg = DOMFactory.el("img", "f-sg-img", {
        width: "512",
        height: "724",
        fetchpriority: "high",
        decoding: "async",
        alt,
        src,
      });
      nextImg.decoding = "async";
      nextImg.addEventListener(
        "load",
        () => {
          if (nextImg === img) prefetchNextSg();
        },
        { once: true },
      );
      nextImg.addEventListener("error", () => {
        if (nextImg !== img) return;
        slot.hidden = true;
        nextImg.hidden = true;
        errorEl.textContent = "Saint Graph image not available locally.";
        errorEl.hidden = false;
      });
      img = nextImg;
      slot.replaceChildren(nextImg);
    };

    let prev = null;
    let next = null;

    const update = (syncOut = true) => {
      const currentTotal = activeEntries.length;
      if (currentTotal === 0) return;
      idx = Math.max(0, Math.min(currentTotal - 1, idx));
      const entry = activeEntries[idx];
      const fallbackLabel =
        ["1st Ascension", "2nd Ascension", "3rd Ascension", "Final Ascension"][idx] || `Stage ${idx + 1}`;
      const label = translateOptionLabel(entry.label || fallbackLabel);
      const nextSrc = `saint_graphs/${entry.file}?v=${IMAGE_VERSION}`;
      const alt = `${name} — ${label}`;
      caption.textContent = label;
      errorEl.hidden = true;
      slot.hidden = false;
      if (currentSrc !== nextSrc) {
        currentSrc = nextSrc;
        mountImg(nextSrc, alt);
      } else if (img) {
        img.hidden = false;
        img.setAttribute("alt", alt);
      }
      if (modalState) {
        const activeFormHasSg = entries.some((e) => e.form === modalState.activeFormIndex);
        const activeFormOverride =
          modalState.activeFormIndex > 0 && !activeFormHasSg ? modalState.activeFormIndex : null;
        this._applyStageIdentity(modalState, entry, activeFormOverride);
        if (entry.form !== undefined) modalState.lastSgIdxByForm[entry.form] = idx;
        if (syncOut && !modalState.isSyncingSg) {
          modalState.isSyncingSg = true;
          try {
            if (entry.form !== undefined && entry.form !== modalState.activeFormIndex && activeFormHasSg) {
              this._syncAllCardsToForm(modalState, entry.form, false);
            }
            const targetStage = entry.ascensionStage || (entry.kind === "costume" ? "1" : null);
            if (targetStage) {
              this._setServantAscensionStage(modalState, targetStage, false);
            }
          } finally {
            modalState.isSyncingSg = false;
          }
        }
      }
      const activeEl = document.activeElement;
      if (prev) {
        const atStart = idx <= 0;
        prev.classList.toggle("f-sg-nav-btn--hidden", atStart);
        prev.disabled = atStart;
        prev.setAttribute("aria-hidden", atStart ? "true" : "false");
        prev.tabIndex = atStart ? -1 : 0;
        if (atStart && activeEl === prev) {
          if (next && !next.disabled) {
            next.focus();
          } else {
            const closeBtn = document.getElementById("servantInfoModalClose");
            if (closeBtn) closeBtn.focus();
          }
        }
      }
      if (next) {
        const atEnd = idx >= currentTotal - 1;
        next.classList.toggle("f-sg-nav-btn--hidden", atEnd);
        next.disabled = atEnd;
        next.setAttribute("aria-hidden", atEnd ? "true" : "false");
        next.tabIndex = atEnd ? -1 : 0;
        if (atEnd && activeEl === next) {
          if (prev && !prev.disabled) {
            prev.focus();
          } else {
            const closeBtn = document.getElementById("servantInfoModalClose");
            if (closeBtn) closeBtn.focus();
          }
        }
      }
    };

    const step = (delta) => {
      const nextIdx = Math.max(0, Math.min(activeEntries.length - 1, idx + delta));
      if (nextIdx === idx) return;
      idx = nextIdx;
      update();
    };

    if (modalState) {
      const goTo = (target) => {
        if (target >= 0 && target !== idx) idx = target;
        update(false);
      };
      modalState.sgController = {
        step,
        stepToForm: (formIdx) => {
          if (hasIsolatedFormTabs) {
            if (distinctForms.includes(formIdx)) {
              activeFormIdx = formIdx;
              activeEntries = entries.filter((e) => e.form === activeFormIdx);
              const remembered = modalState.lastSgIdxByForm[activeFormIdx];
              idx = remembered !== undefined ? Math.max(0, Math.min(activeEntries.length - 1, remembered)) : 0;
              updateSgFormButtons();
              update(false);
            } else {
              updateSgFormButtons();
              this._applyStageIdentity(modalState, activeEntries[idx], formIdx);
            }
            return;
          }
          const remembered = modalState.lastSgIdxByForm[formIdx];
          const target = remembered !== undefined ? remembered : entries.findIndex((e) => e.form === formIdx);
          if (target >= 0) {
            goTo(target);
          } else {
            this._applyStageIdentity(modalState, entries[idx], formIdx);
          }
        },
        stepToAscension: (stageStr) =>
          goTo(activeEntries.findIndex((e) => e.kind === "ascension" && e.ascensionStage === String(stageStr))),
        getCurrentEntry: () => activeEntries[idx],
      };
    }

    if (entries.length > 1) {
      prev = DOMFactory.el("button", ["f-option-btn", "f-sg-nav-btn"], {
        type: "button",
        "aria-label": "Previous stage",
      });
      prev.textContent = "‹";
      prev.addEventListener("click", () => step(-1));
      next = DOMFactory.el("button", ["f-option-btn", "f-sg-nav-btn"], {
        type: "button",
        "aria-label": "Next stage",
      });
      next.textContent = "›";
      next.addEventListener("click", () => step(1));
      wrap.append(prev, slot, next);
    } else {
      wrap.appendChild(slot);
    }

    viewer.append(wrap, caption, errorEl);
    card.appendChild(viewer);
    update(false);
    return card;
  },

  _resolveSingleSlotTitle(slot, variant, sgEntry) {
    if (!variant) return "";
    if (slot && slot.type === "np") {
      return sgEntry && sgEntry.npName ? `Noble Phantasm (${sgEntry.npName})` : variant.cleanTitle;
    }
    if (slot && slot.type === "skill") {
      const override = sgEntry && sgEntry.skillNames && sgEntry.skillNames[slot.slotKey];
      if (override) {
        const numMatch = variant.cleanTitle.match(/^Skill\s+(\d+)/i);
        return numMatch ? `Skill ${numMatch[1]} (${override})` : `${variant.cleanTitle} (${override})`;
      }
      return variant.cleanTitle;
    }
    if (slot && slot.type === "append") {
      return variant.cleanTitle || "Append Skills";
    }
    return variant.cleanTitle;
  },

  _applyStageSlotNames(modalState, entry) {
    if (!modalState || !Array.isArray(modalState.slotCards)) return;
    modalState.slotCards.forEach((card) => {
      const slot = card._slot;
      if (!slot || !card._refs || !card._refs.titleText) return;
      const activeVariant = getVariantByTier(slot, slot.activeTier);
      if (!activeVariant) return;
      if (this._slotHasServantForms(slot, modalState)) return;
      if (
        Array.isArray(activeVariant.forms) &&
        (activeVariant.forms.length > 1 ||
          (activeVariant.forms.length === 1 && activeVariant.forms[0] && activeVariant.forms[0].name))
      ) {
        return;
      }
      card._refs.titleText.textContent = this._resolveSingleSlotTitle(slot, activeVariant, entry);
    });
  },

  _applyStageIdentity(modalState, entry, activeFormOverride = null) {
    if (modalState) {
      modalState.activeSgEntry = entry || null;
      this._applyStageSlotNames(modalState, entry);
    }
    const refs = modalState.heroRefs;
    if (!refs) return;
    const formIdx =
      activeFormOverride !== null && activeFormOverride !== undefined
        ? activeFormOverride
        : entry && entry.form !== undefined
          ? entry.form
          : modalState.activeFormIndex;
    const formConfig = modalState.svt.formatted?.formConfig || modalState.svt.formConfig;
    const formRule = formConfig && formConfig[String(formIdx)];
    const allowFormName = Boolean(formRule && formRule.changeName === true);
    const displayName = (entry && entry.name) || (allowFormName && formRule.name) || refs.baseName;
    const jpName = (entry && entry.originalName) || (allowFormName && formRule.originalName) || refs.baseOriginalName;
    refs.nameEl.textContent = displayName;
    refs.jpEl.textContent = jpName;
    refs.jpEl.hidden = !jpName || jpName === displayName;
    if (refs.titleEl) {
      refs.titleEl.textContent = `${formatServantNo(modalState.svt.collectionNo, modalState.svt.id)} ${displayName}`;
    }
    const portrait = refs.portraitEl;
    if (!portrait) return;
    let targetFace;
    if (formRule && formRule.faces) {
      const stageKey = String((entry && (entry.ascensionStage || entry.key)) || "1");
      targetFace = formRule.faces[stageKey] || formRule.faces["1"] || null;
    } else {
      targetFace = (entry && entry.face) || null;
    }
    const targetImgSrc = targetFace ? `servants/${targetFace}?v=${IMAGE_VERSION}` : refs.baseImgSrc;
    if (portrait.getAttribute("src") !== targetImgSrc) {
      if (refs.portraitFallbackEl) {
        refs.portraitFallbackEl.hidden = true;
        refs.portraitFallbackEl.style.display = "none";
      }
      portrait.hidden = false;
      portrait.style.display = "";
      portrait.dataset.fallbackTried = "";
      portrait.setAttribute("src", targetImgSrc);
    }
    portrait.setAttribute("alt", displayName);
    portrait.setAttribute("data-stage-face", targetFace ? "1" : "0");
  },

  _buildHero(svt, baseServant, modalState) {
    const hero = DOMFactory.el("div", "servant-info-hero");
    const imgSrc = (baseServant && baseServant.image) || `servants/${svt.id}/000.webp?v=${IMAGE_VERSION}`;

    const portraitEl = DOMFactory.el("img", "servant-info-portrait", {
      alt: svt.name || "",
    });
    const portraitFallbackEl = DOMFactory.el("div", "servant-slot-portrait-fallback");
    portraitFallbackEl.textContent = String(svt.id);
    portraitFallbackEl.hidden = true;
    portraitFallbackEl.style.display = "none";
    portraitEl.addEventListener("error", () => {
      if (portraitEl.dataset.fallbackTried !== "1" && portraitEl.getAttribute("src") !== imgSrc) {
        portraitEl.dataset.fallbackTried = "1";
        portraitEl.setAttribute("src", imgSrc);
        return;
      }
      portraitEl.hidden = true;
      portraitEl.style.display = "none";
      portraitFallbackEl.hidden = false;
      portraitFallbackEl.style.display = "";
    });
    portraitEl.setAttribute("src", imgSrc);
    hero.append(portraitEl, portraitFallbackEl);

    const meta = DOMFactory.el("div", "servant-info-meta");
    const badges = DOMFactory.el("div", "servant-info-badges");

    const noBadge = DOMFactory.el("span", "badge-no");
    noBadge.textContent = formatServantNo(svt.collectionNo, svt.id);
    badges.appendChild(noBadge);

    const classBadge = DOMFactory.el("span", "badge-class");
    const classIconEl = DOMFactory.el("img", null, {
      alt: "",
      width: "16",
      height: "16",
    });
    classIconEl.style.marginRight = "4px";
    classIconEl.addEventListener("error", () => {
      classIconEl.hidden = true;
      classIconEl.style.display = "none";
    });
    const iconKey = resolveClassIconKey(svt.className);
    if (iconKey) {
      classIconEl.setAttribute("src", `icons/classes/${iconKey}.webp`);
    } else {
      classIconEl.hidden = true;
      classIconEl.style.display = "none";
    }
    classBadge.appendChild(classIconEl);
    const classText = DOMFactory.el("span");
    classText.textContent = svt.className || "-";
    classBadge.appendChild(classText);
    if (!svt.className) {
      classBadge.hidden = true;
      classBadge.style.display = "none";
    }
    badges.appendChild(classBadge);

    const rarityBadge = DOMFactory.el("span", ["badge-rarity", getRarityBadgeClass(svt.rarity)]);
    rarityBadge.textContent = getRarityStars(svt.rarity);
    badges.appendChild(rarityBadge);

    if (svt.cost !== undefined && svt.cost !== null && svt.cost !== "") {
      const costBadge = DOMFactory.el("span", "badge-class");
      costBadge.textContent = `Cost ${svt.cost}`;
      badges.appendChild(costBadge);
    }

    meta.appendChild(badges);

    const nameEl = DOMFactory.el("div", "servant-info-name");
    nameEl.textContent = svt.name || (baseServant && baseServant.name) || "";
    meta.appendChild(nameEl);

    const jpEl = DOMFactory.el("div", "servant-info-jp");
    if (svt.originalName && svt.originalName !== svt.name) {
      jpEl.textContent = svt.originalName;
    } else {
      jpEl.hidden = true;
    }
    meta.appendChild(jpEl);

    hero.appendChild(meta);
    if (modalState) {
      modalState.heroRefs = {
        classText,
        classIconEl,
        rarityBadge,
        classBadge,
        nameEl,
        jpEl,
        portraitEl,
        portraitFallbackEl,
        baseName: svt.name || (baseServant && baseServant.name) || "",
        baseOriginalName: svt.originalName || "",
        baseImgSrc: imgSrc,
        titleEl: null,
      };
    }
    return hero;
  },

  _parseProfileBlocksByStage(blocks, fallbackValue) {
    const byStage = { 1: fallbackValue, 2: fallbackValue, 3: fallbackValue };
    if (!Array.isArray(blocks) || blocks.length === 0) return byStage;
    let currentStages = null;
    for (const rawItem of blocks) {
      const item = String(rawItem || "").trim();
      if (!item) continue;
      const tagMatch = item.match(/^\[(.+)\]$/);
      if (tagMatch) {
        const hdr = tagMatch[1].toLowerCase();
        const stages = [];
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
  },

  _normalizeProfileForms(svt, profile) {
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
      }));
      const hasBracketedBlock =
        normalized.length === 1 &&
        [profile.attributeBlocks, profile.alignmentBlocks, profile.genderBlocks].some(
          (arr) => Array.isArray(arr) && arr.some((line) => /^\[.+\]$/.test(String(line || "").trim())),
        );
      if (hasBracketedBlock) {
        const base = normalized[0];
        const alignByStage = this._parseProfileBlocksByStage(profile.alignmentBlocks, base.alignment);
        const attrByStage = this._parseProfileBlocksByStage(profile.attributeBlocks, base.subAttr);
        const genderByStage = this._parseProfileBlocksByStage(profile.genderBlocks, base.gender);
        const stageTuple = (s) => `${alignByStage[s]}\0${attrByStage[s]}\0${genderByStage[s]}`;
        const t1 = stageTuple("1");
        const t2 = stageTuple("2");
        const t3 = stageTuple("3");
        const groups =
          t1 === t2 && t2 === t3
            ? null
            : t1 === t2
              ? [
                  { label: "1st&2nd Ascension", stage: "1" },
                  { label: "3rd Ascension", stage: "3" },
                ]
              : t1 === t3
                ? [
                    { label: "1st&3rd Ascension", stage: "1" },
                    { label: "2nd Ascension", stage: "2" },
                  ]
                : t2 === t3
                  ? [
                      { label: "1st Ascension", stage: "1" },
                      { label: "2nd&3rd Ascension", stage: "2" },
                    ]
                  : [
                      { label: "1st Ascension", stage: "1" },
                      { label: "2nd Ascension", stage: "2" },
                      { label: "3rd Ascension", stage: "3" },
                    ];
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
      },
    ];
  },

  _resolveServantFormsList(formConfig, formsToUse, isServantFormProfile, slots) {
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
      const seen = new Set();
      const uniqueForms = [];
      for (const slot of slots) {
        const variants = slot.variantsByTier ? Object.values(slot.variantsByTier) : [];
        for (const v of variants) {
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
  },

  _buildProfileCard(svt, formsToUse, isAscensionProfile, isServantFormProfile, modalState) {
    const card = DOMFactory.el("div", "f-section-box");
    const activeForm = formsToUse[0];
    const hasMultipleForms = formsToUse.length > 1;
    const hasMultipleClasses = formsToUse.some(
      (f) => f.className && f.className.toLowerCase() !== formsToUse[0].className.toLowerCase(),
    );

    let formBtnGroup = null;
    if (hasMultipleForms) {
      const formBar = DOMFactory.el("div", "f-form-selector-bar");
      if (isServantFormProfile) formBar.setAttribute("data-servant-form", "true");
      else if (isAscensionProfile) formBar.setAttribute("data-ascension-form", "true");

      formBtnGroup = DOMFactory.el("div", "f-option-btn-group");
      formsToUse.forEach((f, i) => {
        const btn = DOMFactory.el("button", ["f-option-btn", ...(i === 0 ? ["active"] : [])], {
          type: "button",
          "aria-pressed": String(i === 0),
          "data-form-idx": String(i),
          "data-global-idx": String(f.globalFormIndex !== undefined ? f.globalFormIndex : i),
          "data-form-label": f.label || "",
        });
        btn.textContent = getFormDisplayLabel(f);
        formBtnGroup.appendChild(btn);
      });
      formBar.appendChild(formBtnGroup);
      card.appendChild(formBar);
    }

    const header = DOMFactory.el("div", "f-section-header");
    const title = DOMFactory.el("span", "f-section-title");
    title.textContent = "Profile & Status";
    header.appendChild(title);
    card.appendChild(header);
    card.appendChild(DOMFactory.el("div", "f-section-separator", { "aria-hidden": "true" }));

    const table = DOMFactory.el("div", "f-profile-table");
    const makeRow = (labelText, initialVal, hidden = false) => {
      const row = DOMFactory.el("div", "f-table-row");
      if (hidden) {
        row.hidden = true;
        row.style.display = "none";
      }
      const lbl = DOMFactory.el("span", "f-table-label");
      lbl.textContent = labelText;
      const val = DOMFactory.el("span", "f-table-val");
      val.textContent = initialVal;
      row.append(lbl, val);
      table.appendChild(row);
      return val;
    };

    const classVal = makeRow("Class", activeForm.className || "", !hasMultipleClasses);
    const alignVal = makeRow("Alignment", activeForm.alignment || "Unknown");
    const subAttrVal = makeRow("Sub-Attribute", activeForm.subAttr || "Unknown");
    const genderVal = makeRow("Gender", activeForm.gender || "Unknown");
    const rarityVal = makeRow("Rarity", getRarityStars(activeForm.rarity));
    const paintRarity = (r) => {
      const num = parseInt(r, 10) || 0;
      rarityVal.className = `f-table-val ${num > 0 ? "f-rarity-stars" : ""}`;
      rarityVal.textContent = getRarityStars(num);
    };
    paintRarity(activeForm.rarity);
    card.appendChild(table);

    const statsGrid = DOMFactory.el("div", "f-stats-grid");
    const makeStatCol = (heading) => {
      const col = DOMFactory.el("div", "f-stat-col");
      const titleSpan = DOMFactory.el("span", "f-stat-title");
      titleSpan.textContent = heading;
      const numSpan = DOMFactory.el("span", "f-stat-numbers");
      col.append(titleSpan, numSpan);
      statsGrid.appendChild(col);
      return numSpan;
    };
    const hpVal = makeStatCol("HP (Base \u2022 Max)");
    const atkVal = makeStatCol("ATK (Base \u2022 Max)");
    const paintStat = (el, base, max) => {
      const baseText = document.createTextNode(`${formatNumber(base)} / `);
      const maxStrong = DOMFactory.el("strong");
      maxStrong.textContent = formatNumber(max);
      el.replaceChildren(baseText, maxStrong);
    };
    paintStat(hpVal, activeForm.hpBase, activeForm.hpMax);
    paintStat(atkVal, activeForm.atkBase, activeForm.atkMax);
    card.appendChild(statsGrid);

    const deckBar = DOMFactory.el("div", "f-deck-bar");
    const deckLabel = DOMFactory.el("span", "f-table-label");
    deckLabel.textContent = "Cards:";
    const deckContainer = DOMFactory.el("div", "f-profile-deck-container");
    const hitsContainer = DOMFactory.el("div", "f-profile-hits-container");
    deckBar.append(deckLabel, deckContainer, hitsContainer);

    const paintDeck = (deckStr, hitsArr) => {
      deckBar.hidden = !deckStr;
      deckBar.style.display = deckStr ? "" : "none";
      const dFrag = document.createDocumentFragment();
      for (const ch of deckStr || "") {
        const chip = DOMFactory.el("span", ["deck-card-chip", `card-${ch}`]);
        chip.textContent = ch;
        dFrag.appendChild(chip);
      }
      deckContainer.replaceChildren(dFrag);

      const hFrag = document.createDocumentFragment();
      (hitsArr || []).forEach((h) => {
        const badge = DOMFactory.el("span", "f-hit-badge");
        badge.textContent = h;
        hFrag.appendChild(badge);
      });
      hitsContainer.replaceChildren(hFrag);
    };
    paintDeck(activeForm.cardDeck, activeForm.hits);
    card.appendChild(deckBar);

    const applyFormProfile = (f) => {
      if (f.className) {
        classVal.textContent = f.className;
        if (modalState.heroRefs) {
          modalState.heroRefs.classText.textContent = f.className;
          modalState.heroRefs.classBadge.hidden = false;
          modalState.heroRefs.classBadge.style.display = "";
          const iconEl = modalState.heroRefs.classIconEl;
          if (iconEl) {
            const iconKey = resolveClassIconKey(f.className);
            if (iconKey) {
              const iconSrc = `icons/classes/${iconKey}.webp`;
              if (iconEl.getAttribute("src") !== iconSrc) iconEl.setAttribute("src", iconSrc);
              iconEl.hidden = false;
              iconEl.style.display = "";
            } else {
              iconEl.hidden = true;
              iconEl.style.display = "none";
            }
          }
        }
      }
      alignVal.textContent = f.alignment || "Unknown";
      subAttrVal.textContent = f.subAttr || "Unknown";
      genderVal.textContent = f.gender || "Unknown";
      paintRarity(f.rarity !== undefined ? f.rarity : svt.rarity);
      paintStat(hpVal, f.hpBase, f.hpMax);
      paintStat(atkVal, f.atkBase, f.atkMax);
      paintDeck(f.cardDeck, f.hits);
    };

    card._applyFormIdx = (idx) => {
      if (!formBtnGroup || !formsToUse[idx]) return;
      formBtnGroup.querySelectorAll(".f-option-btn").forEach((b) => {
        const isActive = parseInt(b.dataset.formIdx, 10) === idx;
        b.classList.toggle("active", isActive);
        b.setAttribute("aria-pressed", String(isActive));
      });
      applyFormProfile(formsToUse[idx]);
    };

    card._formsToUse = formsToUse;

    if (formBtnGroup) {
      formBtnGroup.addEventListener("click", (e) => {
        const btn = e.target.closest(".f-option-btn");
        if (!btn || btn.classList.contains("active")) return;
        const idx = parseInt(btn.dataset.formIdx, 10);
        if (isNaN(idx) || !formsToUse[idx]) return;

        card._applyFormIdx(idx);

        if (isServantFormProfile && !modalState.isSyncingForms) {
          const clickedForm = formsToUse[idx];
          const targetGlobalIdx = clickedForm.globalFormIndex !== undefined ? clickedForm.globalFormIndex : idx;
          this._syncAllCardsToForm(modalState, targetGlobalIdx);
        } else if (isAscensionProfile && !modalState.isSyncingAscension) {
          this._setServantAscensionStage(modalState, getTargetStageForAscensionForm(formsToUse[idx].label));
        }
      });
    }

    if (typeof this._attachProfileMarkdownMenu === "function") {
      this._attachProfileMarkdownMenu(card, svt, modalState && modalState.displayName);
    }

    return card;
  },
};
