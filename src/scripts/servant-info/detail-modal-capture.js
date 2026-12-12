import { DOMFactory } from "../presentation.js";
import { resolveServantName, t } from "../i18n.js";
import { annotateRankUpEffects, getVariantByTier } from "./effect-diff.js";
import { buildCaptureFilename, buildMarkdownFilename, getFormDisplayLabel, parseSkillOptions } from "./formatters.js";
import { buildServantMarkdown } from "./markdown-export.js";
import { findVerticalInkBounds, computeTrimmedHeight } from "./capture-trim.js";

// Canonical card width so PNG exports are identical across mobile, tablet and desktop viewports.
const CAPTURE_FRAME_WIDTH = 616;

// Extra canvas height past the measured frame so the pixel trim never crops real ink when the wrapper's own trailing
// whitespace exceeds the frozen height; clamped below the shared 4096px canvas cap.
const CAPTURE_HEIGHT_HEADROOM = 64;

const CAPTURE_MENU_KEYS = {
  np: "servantInfo.capture.saveNp",
  skill: "servantInfo.capture.saveSkill",
  passive: "servantInfo.capture.savePassive",
  append: "servantInfo.capture.saveAppend",
  bondCE: "servantInfo.capture.saveBondCe",
};

let _menuCleanup = null;
let _menuOwner = null;
let _menuEl = null;
let _statusEl = null;
let _statusTimer = null;

export const detailModalCaptureMethods = {
  _attachCaptureMenu(card) {
    card.tabIndex = -1;
    card.addEventListener("contextmenu", (e) => {
      const type = card._slot && card._slot.type;
      if (type === "skill" || type === "np") {
        const items = [
          {
            label: t(type === "np" ? "servantInfo.capture.saveNp" : "servantInfo.capture.saveSkill"),
            onSelect: () => this._saveCardAsPng(card),
          },
          {
            label: t(
              type === "np" ? "servantInfo.capture.saveNpWithServant" : "servantInfo.capture.saveSkillWithServant",
            ),
            onSelect: () => this._saveCardWithServantAsPng(card),
          },
        ];
        // Built per open: Rank Up toggles change the active tier's form count live (e.g. Jekyll 0 -> 2 forms).
        const info = this._getActiveSlotFormsInfo(card, this._modalState);
        if (info && info.count > 1) {
          items.push(
            {
              label: t(
                info.noun === "Ascensions"
                  ? "servantInfo.capture.saveAllAscensions"
                  : "servantInfo.capture.saveAllForms",
              ),
              onSelect: () => this._saveAllFormsCardAsPng(card, false),
            },
            {
              label: t(
                info.noun === "Ascensions"
                  ? "servantInfo.capture.saveAllAscensionsWithServant"
                  : "servantInfo.capture.saveAllFormsWithServant",
              ),
              onSelect: () => this._saveAllFormsCardAsPng(card, true),
            },
          );
        }
        // A slot can show both an above-title form bar and below-title choice pills (e.g. Flora skill_3); both menus fit.
        if (this._getActiveSlotChoicesInfo(card, this._modalState)) {
          items.push(
            {
              label: t("servantInfo.capture.saveAllChoices"),
              onSelect: () => this._saveAllChoicesCardAsPng(card, false),
            },
            {
              label: t("servantInfo.capture.saveAllChoicesWithServant"),
              onSelect: () => this._saveAllChoicesCardAsPng(card, true),
            },
          );
        }
        this._openCaptureMenu(e, card, items);
        return;
      }
      this._openCaptureMenu(e, card);
    });
  },

  // Enumerate the forms rendered by card at its active tier: global servant forms, per-slot ascension forms,
  // or NP device/mode forms. Returns null when the slot has no multi-form variant to stack.
  _getActiveSlotFormsInfo(card, modalState) {
    const slot = card && card._slot;
    if (!slot || !slot.variantsByTier) return null;
    const activeTier = slot.activeTier === undefined ? 0 : slot.activeTier;
    const variant = getVariantByTier(slot, activeTier);
    if (!variant) return null;

    const isServantForm = Boolean(modalState) && this._slotHasServantForms(slot, modalState);
    const tierForms = Array.isArray(variant.forms) ? variant.forms : [];
    if (tierForms.length <= 1) {
      return { activeTier, variant, forms: tierForms, count: tierForms.length, noun: null };
    }

    // NP device/mode pills (same-name forms) render below the title, so they belong to the All Choices export.
    if (!isServantForm && slot.type === "np" && !this._isNpAscensionOrFormBase(variant)) {
      return { activeTier, variant, forms: tierForms, count: 1, noun: null };
    }

    const servantForms = modalState && modalState.servantForms;
    const forms = isServantForm && servantForms && servantForms.length > 1 ? servantForms : tierForms;
    const formBar = card._refs && card._refs.formBar;
    const isAscension =
      !isServantForm &&
      ((formBar && formBar.getAttribute("data-ascension-form") === "true") ||
        tierForms.some((f) => f.isAscension || /ascension/i.test(f.label || "")));
    return { activeTier, variant, forms, count: forms.length, noun: isAscension ? "Ascensions" : "Forms" };
  },

  // Enumerate the below-title choice pills the card renders at its active tier: NP device/mode forms (A), the active
  // NP form's persisted sub-options (B), or inline parsed effect options (C). Returns null when there is no choice.
  _getActiveSlotChoicesInfo(card, modalState) {
    const slot = card && card._slot;
    if (!slot || !slot.variantsByTier) return null;
    const activeTier = slot.activeTier === undefined ? 0 : slot.activeTier;
    const variant = getVariantByTier(slot, activeTier);
    if (!variant) return null;
    const state = modalState || {};
    const isServantForm = Boolean(modalState) && this._slotHasServantForms(slot, state);
    const forms = Array.isArray(variant.forms) ? variant.forms : [];
    const toChoice = (entry, label) => ({
      label,
      effects: entry.effects || [],
      metaLines: entry.metaLines || [],
    });
    // Attach the per-tier effect history each choice needs so the export can run annotateRankUpEffects and keep the
    // live "▲" Rank Up markers. Single-tier slots stay untouched (no history, raw effects rendered).
    const withTierHistory = (choices, resolveTierEffects) =>
      choices.map((c, i) => {
        const tierEffects = resolveTierEffects(c, i);
        return tierEffects && tierEffects.length > 1 ? { ...c, tierEffects } : c;
      });

    // A: same-name NP device/mode forms become the below-title pill bar.
    if (!isServantForm && slot.type === "np" && forms.length > 1 && !this._isNpAscensionOrFormBase(variant)) {
      return {
        source: "npForms",
        choices: withTierHistory(
          forms.map((f) => toChoice(f, getFormDisplayLabel(f, { svtId: state.svt?.id }))),
          (c, i) => this._buildNpTierEffectsHistory(slot, variant, forms[i], null, null, state),
        ),
      };
    }

    // B: the active NP form's sub-options (e.g. Mash Paladin arts/buster).
    const activeForm = isServantForm
      ? this._findFormEntry(variant, state.activeFormIndex || 0, state).formEntry
      : forms.length > 0
        ? forms[
            Math.min(
              Math.max(
                0,
                parseInt(slot.type === "np" ? card.dataset.activeNpForm : card.dataset.activeSkillForm, 10) || 0,
              ),
              forms.length - 1,
            )
          ]
        : variant;
    if (activeForm && Array.isArray(activeForm.options) && activeForm.options.length >= 2) {
      return {
        source: "npOptions",
        choices: withTierHistory(
          activeForm.options.map((o) => toChoice(o, getFormDisplayLabel(o, { svtId: state.svt?.id }))),
          (c, i) => this._buildNpTierEffectsHistory(slot, variant, activeForm, i, activeForm.options[i], state),
        ),
      };
    }

    // C: inline options the effect renderer parses out of the active form's/variant's raw effect lines.
    const rawEffects =
      activeForm && Array.isArray(activeForm.effects) && activeForm.effects.length > 0
        ? activeForm.effects
        : variant.effects || [];
    const parsed = parseSkillOptions(rawEffects);
    if (!parsed.hasOptions || parsed.options.length < 2) return null;
    const inlineChoices = parsed.options.map((o) => ({ label: o.label, effects: o.effects || [] }));
    const hasServantForms = isServantForm && state.servantForms && state.servantForms.length > 1;
    const formIdxForTier = hasServantForms
      ? state.activeFormIndex || 0
      : parseInt(card.dataset.activeSkillForm, 10) || 0;
    const activeFormLabel = activeForm && activeForm.label ? activeForm.label : "";
    const tiersUpToActive = this._getTiersUpToActive(slot, activeTier, formIdxForTier, state);
    // Resolve the literal effect lines a tier renders, so an outer pill and a nested sub-pill drive
    // _selectOptionEffectsForTier with identical inputs.
    const tierRawEffectsFor = (tier) => {
      const v = getVariantByTier(slot, tier);
      const f = this._resolveSkillFormEntryForTier(v, formIdxForTier, hasServantForms, activeFormLabel, state);
      return f && Array.isArray(f.effects) && f.effects.length > 0 ? f.effects : (v && v.effects) || [];
    };
    // Depth-2 nested choices ("Choice inside Choice / Chance", e.g. Beni-Enma skill_1 1st Time -> 95%/5%).
    // npForms/npOptions carry no nested cases in the current dataset, so only the inline source gets subChoices.
    const withSubChoices = (choices) =>
      choices.map((choice, choiceIdx) => {
        const sub = parseSkillOptions(choice.effects || []);
        if (!sub.hasOptions || sub.options.length < 2) return choice;
        return {
          ...choice,
          subChoices: sub.options.map((s, si) => {
            const subEntry = { label: s.label, effects: s.effects || [] };
            if (tiersUpToActive.length > 1) {
              subEntry.tierEffects = tiersUpToActive.map((tier) =>
                this._selectOptionEffectsForTier(
                  tierRawEffectsFor(tier),
                  choice.label || "",
                  choiceIdx,
                  s.label || "",
                  si,
                ),
              );
            }
            return subEntry;
          }),
        };
      });
    if (tiersUpToActive.length <= 1) return { source: "inline", choices: withSubChoices(inlineChoices) };
    return {
      source: "inline",
      choices: withSubChoices(
        withTierHistory(inlineChoices, (choice, choiceIdx) =>
          tiersUpToActive.map((tier) =>
            this._selectOptionEffectsForTier(tierRawEffectsFor(tier), choice.label || "", choiceIdx, "", 0),
          ),
        ),
      ),
    };
  },

  _attachProfileMarkdownMenu(card, svt, displayName) {
    card.tabIndex = -1;
    card.addEventListener("contextmenu", (e) => {
      this._openCaptureMenu(e, card, [
        { label: t("servantInfo.capture.saveMarkdown"), onSelect: () => this._saveProfileAsMarkdown(svt, displayName) },
        { label: t("servantInfo.capture.copyMarkdown"), onSelect: () => this._copyProfileAsMarkdown(svt, displayName) },
      ]);
    });
  },

  async _saveProfileAsMarkdown(svt, displayName) {
    this._setCaptureStatus("");
    try {
      const blob = new Blob([buildServantMarkdown(svt, { displayName })], { type: "text/markdown;charset=utf-8" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = buildMarkdownFilename(svt, displayName);
      document.body.appendChild(a);
      a.click();
      a.remove();
      // Defer revoke: revoking synchronously can cancel the download in Safari/Firefox.
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (err) {
      console.error("Markdown export failed", err);
      this._setCaptureStatus(t("servantInfo.capture.saveMarkdownError"));
    }
  },

  async _copyProfileAsMarkdown(svt, displayName) {
    this._setCaptureStatus("");
    const markdown = buildServantMarkdown(svt, { displayName });
    if (navigator.clipboard && typeof navigator.clipboard.writeText === "function") {
      try {
        await navigator.clipboard.writeText(markdown);
        this._setCaptureStatus(t("servantInfo.capture.markdownCopied"));
        return;
      } catch (err) {
        console.error("Clipboard write failed", err);
      }
    }
    this._setCaptureStatus(
      this._copyTextFallback(markdown)
        ? t("servantInfo.capture.markdownCopied")
        : t("servantInfo.capture.copyMarkdownError"),
    );
  },

  _copyTextFallback(text) {
    const area = DOMFactory.el("textarea", "f-capture-clipboard-fallback", {
      name: "capture-clipboard",
      "aria-hidden": "true",
      tabindex: "-1",
    });
    area.value = text;
    area.style.position = "fixed";
    area.style.top = "0";
    area.style.left = "0";
    area.style.opacity = "0";
    area.setAttribute("readonly", "");
    document.body.appendChild(area);
    try {
      area.focus({ preventScroll: true });
      area.select();
      return document.execCommand("copy");
    } catch (err) {
      console.error("Clipboard fallback failed", err);
      return false;
    } finally {
      area.remove();
    }
  },

  _captureStatus() {
    if (!_statusEl) {
      _statusEl = DOMFactory.el("div", "f-capture-status", { role: "status", "aria-live": "polite" });
      document.body.appendChild(_statusEl);
    }
    return _statusEl;
  },

  _setCaptureStatus(message) {
    const status = this._captureStatus();
    if (_statusTimer) {
      clearTimeout(_statusTimer);
      _statusTimer = null;
    }
    status.textContent = message;
    if (message) {
      _statusTimer = setTimeout(() => {
        if (status.textContent === message) status.textContent = "";
        _statusTimer = null;
      }, 3500);
    }
  },

  _openCaptureMenu(e, owner, items) {
    e.preventDefault();
    this._closeCaptureMenu();

    const menu = DOMFactory.el("div", "f-capture-menu", { role: "menu" });
    const entries =
      Array.isArray(items) && items.length > 0
        ? items
        : [
            {
              label: t(CAPTURE_MENU_KEYS[owner && owner._slot && owner._slot.type] || "servantInfo.capture.saveImage"),
              onSelect: () => this._saveCardAsPng(owner),
            },
          ];
    entries.forEach(({ label, onSelect }) => {
      const item = DOMFactory.el("button", "f-capture-menu-item", { type: "button", role: "menuitem" });
      item.textContent = label;
      item.addEventListener("click", () => {
        this._closeCaptureMenu();
        onSelect();
      });
      menu.appendChild(item);
    });
    document.body.appendChild(menu);

    // clientX/clientY are unzoomed, but position:fixed resolves inside html { zoom }; divide to land under the cursor.
    const rect = menu.getBoundingClientRect();
    const zoom = parseFloat(window.getComputedStyle(document.documentElement).zoom) || 1;
    const left = Math.max(0, Math.min(e.clientX, window.innerWidth - rect.width - 4));
    const top = Math.max(0, Math.min(e.clientY, window.innerHeight - rect.height - 4));
    menu.style.left = `${left / zoom}px`;
    menu.style.top = `${top / zoom}px`;

    const onPointerDown = (ev) => {
      if (!menu.contains(ev.target)) this._closeCaptureMenu();
    };
    const onKeyDown = (ev) => {
      if (ev.key === "Escape") {
        ev.preventDefault();
        ev.stopPropagation();
        this._closeCaptureMenu();
        return;
      }
      if (ev.key !== "ArrowDown" && ev.key !== "ArrowUp") return;
      const items = Array.from(menu.querySelectorAll(".f-capture-menu-item"));
      if (items.length < 2) return;
      ev.preventDefault();
      const current = items.indexOf(document.activeElement);
      const step = ev.key === "ArrowDown" ? 1 : -1;
      items[(current + step + items.length) % items.length].focus();
    };
    const close = () => this._closeCaptureMenu();
    document.addEventListener("pointerdown", onPointerDown, true);
    document.addEventListener("keydown", onKeyDown, true);
    document.addEventListener("scroll", close, true);
    window.addEventListener("resize", close);
    window.addEventListener("blur", close);
    _menuEl = menu;
    _menuOwner = owner;
    _menuCleanup = () => {
      document.removeEventListener("pointerdown", onPointerDown, true);
      document.removeEventListener("keydown", onKeyDown, true);
      document.removeEventListener("scroll", close, true);
      window.removeEventListener("resize", close);
      window.removeEventListener("blur", close);
      menu.remove();
    };

    const firstItem = menu.querySelector(".f-capture-menu-item");
    if (firstItem) firstItem.focus();
  },

  _closeCaptureMenu() {
    if (!_menuCleanup) return;
    const menu = _menuEl;
    const owner = _menuOwner;
    const restoreFocus = Boolean(menu && owner && owner.isConnected && menu.contains(document.activeElement));
    const fn = _menuCleanup;
    _menuCleanup = null;
    _menuEl = null;
    _menuOwner = null;
    fn();
    if (restoreFocus) owner.focus({ preventScroll: true });
  },

  // Capture clones mid-crossfade can ghost; pin the canonical layer and hide the alternate.
  _freezeSwapLayers(root) {
    if (!root || typeof root.querySelectorAll !== "function") return;
    root.querySelectorAll(".servant-swap-a").forEach((el) => {
      if (!el.style) return;
      el.style.opacity = "1";
      el.style.animation = "none";
    });
    root.querySelectorAll(".servant-swap-b").forEach((el) => {
      if (!el.style) return;
      el.style.opacity = "0";
      el.style.animation = "none";
    });
  },

  _prepareCaptureClone(clone) {
    if (!clone || typeof clone.querySelectorAll !== "function") return;
    // Strip inline sizing on both axes (physical + logical): inlined widths force early wrap under html { zoom },
    // and an inlined height freezes the HTML-measured height into the SVG foreignObject, which leaves a phantom
    // blank band when the reflowed clone wraps fewer lines (e.g. differing system/CJK font metrics). IMG elements
    // and min-* floors stay, so no element collapses.
    const props = ["width", "inline-size", "height", "block-size"];
    clone.querySelectorAll("*").forEach((el) => {
      if (el.tagName === "IMG" || !el.style) return;
      props.forEach((p) => el.style.removeProperty(p));
    });
    clone.querySelectorAll(".f-option-btn").forEach((el) => el.style.setProperty("white-space", "nowrap"));
    this._freezeSwapLayers(clone);
  },

  // Scrub a detached clone so it never leaks duplicate ids, busy/focus state into the export.
  _scrubCaptureClone(node) {
    if (!node) return;
    if (typeof node.removeAttribute === "function") {
      node.removeAttribute("id");
      node.removeAttribute("aria-busy");
    }
    if (node.classList) node.classList.remove("f-capture-busy");
    if (typeof node.querySelectorAll === "function") {
      node.querySelectorAll("[id]").forEach((el) => el.removeAttribute("id"));
      // Wrapper sits offscreen (left: -99999px), so lazy imgs never load and modern-screenshot's
      // waitUntilLoad stalls to the timeout. Eager the clone so media fetches immediately.
      node.querySelectorAll("img").forEach((el) => {
        el.loading = "eager";
        el.setAttribute("loading", "eager");
      });
    }
  },

  _captureTitle(card) {
    return (
      (card._refs && card._refs.titleText && card._refs.titleText.textContent) ||
      (card._slot && card._slot.type) ||
      "card"
    );
  },

  _captureSurfaceColor(card) {
    const candidates = [
      document.getElementById("servantInfoModalBody"),
      document.querySelector("#servantInfoModal .servant-modal-content"),
    ];
    for (const el of candidates) {
      if (!el) continue;
      const bg = window.getComputedStyle(el).backgroundColor;
      if (bg && bg !== "transparent" && bg !== "rgba(0, 0, 0, 0)") return bg;
    }
    return window.getComputedStyle(card).backgroundColor;
  },

  // Shared busy guard, capture and download for single-card and composite exports.
  async _exportNodeAsPng(card, node, { width, height, backgroundColor, title }) {
    if (card.classList.contains("f-capture-busy")) return;
    this._setCaptureStatus("");
    card.classList.add("f-capture-busy");
    card.setAttribute("aria-busy", "true");
    const activeEl = document.activeElement;
    const focusToRestore = activeEl && card.contains(activeEl) ? activeEl : null;
    if (focusToRestore && typeof focusToRestore.blur === "function") focusToRestore.blur();
    let canvas = null;
    let trimmed = null;
    try {
      const { domToCanvas } = await import("modern-screenshot");
      const scale = Math.max(1, Math.min(2, 4096 / Math.max(width, height)));
      const canvasCssHeight = Math.min(Math.floor(4096 / scale), height + CAPTURE_HEIGHT_HEADROOM);
      canvas = await domToCanvas(node, {
        width,
        height: canvasCssHeight,
        scale,
        timeout: 3000,
        font: false,
        backgroundColor,
        onCloneNode: (clone) => this._prepareCaptureClone(clone),
      });
      // Pixel-exact vertical trim: measure rendered ink instead of trusting the frozen text height, so a reflow
      // shortfall cannot leave a blank band. Any failure keeps the untrimmed canvas so export never breaks.
      let finalCanvas = canvas;
      try {
        const ctx = canvas.getContext("2d", { willReadFrequently: true });
        if (ctx) {
          const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height);
          const bounds = findVerticalInkBounds(imageData.data, canvas.width, canvas.height);
          const targetHeight = computeTrimmedHeight(canvas.height, bounds, canvas.height);
          if (targetHeight > 0 && targetHeight < canvas.height) {
            trimmed = document.createElement("canvas");
            trimmed.width = canvas.width;
            trimmed.height = targetHeight;
            trimmed
              .getContext("2d")
              .drawImage(canvas, 0, 0, canvas.width, targetHeight, 0, 0, canvas.width, targetHeight);
            finalCanvas = trimmed;
          }
        }
      } catch (err) {
        console.error("Capture trim failed", err);
      }
      /* Encode the final surface once: a blob URL in real browsers (no base64 string in memory), and
         toDataURL only when toBlob is missing or yields null (test mocks). */
      let url = null;
      if (typeof finalCanvas.toBlob === "function") {
        const blob = await new Promise((resolve) => finalCanvas.toBlob(resolve, "image/png"));
        if (blob) url = URL.createObjectURL(blob);
      }
      if (!url) url = finalCanvas.toDataURL("image/png");
      const svt = (this._modalState && this._modalState.svt) || {};
      const svtName =
        (this._modalState && this._modalState.displayName) ||
        resolveServantName(svt.id, svt.name, svt.originalName || "");
      const a = document.createElement("a");
      a.href = url;
      a.download = buildCaptureFilename(svt.collectionNo, svtName, title);
      document.body.appendChild(a);
      a.click();
      a.remove();
      if (url.startsWith("blob:")) setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (err) {
      console.error("Capture failed", err);
      this._setCaptureStatus(t("servantInfo.capture.saveImageError"));
    } finally {
      card.classList.remove("f-capture-busy");
      card.removeAttribute("aria-busy");
      if (focusToRestore && focusToRestore.isConnected && typeof focusToRestore.focus === "function") {
        focusToRestore.focus({ preventScroll: true });
      }
      /* Release the backing stores now: a full-card bitmap is megabytes, and the canvases are dead here. */
      if (canvas) {
        canvas.width = 0;
        canvas.height = 0;
      }
      if (trimmed) {
        trimmed.width = 0;
        trimmed.height = 0;
      }
    }
  },

  async _saveCardAsPng(card) {
    await this._captureCardNodes(card, [card], this._captureTitle(card));
  },

  // Stack the live hero above the card in the same offscreen frame; falls back to a card-only capture when no hero is mounted.
  async _saveCardWithServantAsPng(card) {
    const modalBody = document.getElementById("servantInfoModalBody");
    const hero = modalBody && modalBody.querySelector(".servant-info-hero");
    if (!hero) {
      await this._saveCardAsPng(card);
      return;
    }
    await this._captureCardNodes(
      card,
      [hero, card],
      t("servantInfo.capture.titleWithServant", { title: this._captureTitle(card) }),
    );
  },

  // Stack one detached card per form/ascension, built through a throwaway state copy so the live modal never mutates.
  async _saveAllFormsCardAsPng(card, includeServant) {
    const modalState = this._modalState || {};
    const info = this._getActiveSlotFormsInfo(card, modalState);
    if (!info || info.count <= 1) {
      if (includeServant) await this._saveCardWithServantAsPng(card);
      else await this._saveCardAsPng(card);
      return;
    }
    const slot = card._slot;
    const { activeTier, forms, noun } = info;
    const variantCards = forms.map((form, i) => {
      const formIdx = form && form.index !== undefined ? form.index : i;
      // Lock the viewed tier per form so Mash/Jekyll's tier-dependent form counts cannot render out of bounds.
      const slotCopy = {
        ...slot,
        activeTier,
        activeTierByForm: { ...(slot.activeTierByForm || {}), [formIdx]: activeTier },
      };
      const stateCopy = {
        ...modalState,
        activeFormIndex: formIdx,
        slotCards: [],
        profileCard: null,
        heroRefs: null,
        sgController: null,
        _skipCaptureMenu: true,
      };
      return this._buildSlotCard(slotCopy, stateCopy);
    });

    const discriminator = t(
      noun === "Ascensions" ? "servantInfo.capture.titleAllAscensions" : "servantInfo.capture.titleAllForms",
      { title: this._captureTitle(card) },
    );
    let nodes = variantCards;
    let title = discriminator;
    if (includeServant) {
      const modalBody = document.getElementById("servantInfoModalBody");
      const hero = modalBody && modalBody.querySelector(".servant-info-hero");
      if (hero) {
        nodes = [hero, ...variantCards];
        title = t("servantInfo.capture.titleWithServant", { title: discriminator });
      }
    }
    await this._captureCardNodes(card, nodes, title);
  },

  // Stack every below-title choice into one card: header once, then a divider, pill bar, NP meta and effects per choice.
  async _saveAllChoicesCardAsPng(card, includeServant) {
    const info = this._getActiveSlotChoicesInfo(card, this._modalState);
    if (!info) {
      if (includeServant) await this._saveCardWithServantAsPng(card);
      else await this._saveCardAsPng(card);
      return;
    }
    const choiceCard = this._buildAllChoicesCard(card, info);
    const discriminator = t("servantInfo.capture.titleAllChoices", { title: this._captureTitle(card) });
    let nodes = [choiceCard];
    let title = discriminator;
    if (includeServant) {
      const modalBody = document.getElementById("servantInfoModalBody");
      const hero = modalBody && modalBody.querySelector(".servant-info-hero");
      if (hero) {
        nodes = [hero, choiceCard];
        title = t("servantInfo.capture.titleWithServant", { title: discriminator });
      }
    }
    await this._captureCardNodes(card, nodes, title);
  },

  _buildAllChoicesCard(card, info) {
    const box = DOMFactory.el("div", "f-section-box");
    box._slot = { type: "choices" };

    // Mixed form+choice slots keep their above-title form bar; below-title slots render it hidden, so skip it.
    const liveFormBar = card.querySelector && card.querySelector(".f-form-selector-bar");
    if (liveFormBar && !liveFormBar.hidden) box.appendChild(liveFormBar.cloneNode(true));

    const liveHeader = card.querySelector && card.querySelector(".f-section-header");
    box.appendChild(liveHeader ? liveHeader.cloneNode(true) : DOMFactory.el("div", "f-section-header"));
    box.appendChild(DOMFactory.el("div", "f-section-separator", { "aria-hidden": "true" }));

    // Each choice renders its full annotated effects under its own pill bar, matching the live tab 1:1 (no hoisting).
    const choices = info.choices;
    const resolveEffects = (entry) =>
      entry.tierEffects?.length > 1 ? annotateRankUpEffects(entry.tierEffects) : entry.effects;

    const buildPills = (labels, activeIdx) => {
      const bar = DOMFactory.el("div", "f-option-selector-bar");
      const group = DOMFactory.el("div", "f-option-btn-group");
      labels.forEach((label, idx) => {
        const pill = DOMFactory.el("span", ["f-option-btn", ...(idx === activeIdx ? ["active"] : [])]);
        pill.textContent = label;
        group.appendChild(pill);
      });
      bar.appendChild(group);
      return bar;
    };
    const appendEffects = (effects) => {
      const host = DOMFactory.el("div", "f-effects-container");
      box.appendChild(host);
      this._renderEffectsList(host, effects);
    };
    const appendMeta = (choice) => {
      const lines = choice.metaLines || [];
      if (lines.length === 0) return;
      const meta = DOMFactory.el("div", "f-np-meta");
      lines.forEach((line) => {
        const badge = DOMFactory.el("span", "f-hit-badge");
        badge.textContent = line;
        meta.appendChild(badge);
      });
      box.appendChild(meta);
    };

    // Layout B: a nested choice expands to one sequential block per sub-option, each carrying BOTH the outer pill
    // bar and the inner sub-pill bar (stacked, no separator between them) so every sub-option's effects read own.
    const outerLabels = choices.map((c) => c.label);
    let blockIdx = 0;
    const appendBlock = (render) => {
      if (blockIdx > 0) box.appendChild(DOMFactory.el("div", "f-section-separator", { "aria-hidden": "true" }));
      blockIdx += 1;
      render();
    };
    choices.forEach((choice, idx) => {
      const subs = Array.isArray(choice.subChoices) && choice.subChoices.length >= 2 ? choice.subChoices : null;
      if (subs) {
        subs.forEach((sub, si) => {
          appendBlock(() => {
            box.appendChild(buildPills(outerLabels, idx));
            box.appendChild(
              buildPills(
                subs.map((s) => s.label),
                si,
              ),
            );
            appendMeta(choice);
            appendEffects(resolveEffects(sub));
          });
        });
        return;
      }
      appendBlock(() => {
        box.appendChild(buildPills(outerLabels, idx));
        appendMeta(choice);
        appendEffects(resolveEffects(choice));
      });
    });
    return box;
  },

  // Single-card and composite exports share one offscreen frame, so every PNG carries the same gap-sized outer margin.
  async _captureCardNodes(card, nodes, title) {
    if (card.classList.contains("f-capture-busy")) return;
    const backgroundColor = this._captureSurfaceColor(card);
    const wrapper = DOMFactory.el("div", "f-capture-composite");
    wrapper.style.width = `${CAPTURE_FRAME_WIDTH}px`;
    wrapper.style.backgroundColor = backgroundColor;
    nodes.forEach((node) => {
      const clone = node.cloneNode(true);
      this._scrubCaptureClone(clone);
      wrapper.appendChild(clone);
    });
    document.body.appendChild(wrapper);
    try {
      const rect = wrapper.getBoundingClientRect();
      await this._exportNodeAsPng(card, wrapper, {
        width: wrapper.offsetWidth || rect.width,
        height: wrapper.offsetHeight || rect.height,
        backgroundColor,
        title,
      });
    } finally {
      wrapper.remove();
    }
  },
};
