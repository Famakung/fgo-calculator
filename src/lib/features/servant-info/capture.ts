/**
 * Servant Info detail-modal capture engine.
 *
 * Ported from the legacy `detail-modal-capture.js`. Builds PNG exports (single card, card + hero,
 * all forms, all choices) and Markdown exports off the live DOM, cloning the rendered nodes into one
 * offscreen frame so every export shares the same 616px width. All DOM is built with `createElement`
 * + `textContent`; no HTML string is ever parsed.
 */
import { assetUrl } from "#core/asset-url";
import { resolveServantName, t } from "#core/i18n";
import { annotateRankUpEffects, getVariantByTier } from "#core/servant-info/effect-diff";
import { parseEffectTokens, type EffectToken } from "#core/servant-info/effect-tokens";
import {
  EMPTY_EFFECTS_FALLBACK,
  buildCaptureFilename,
  buildMarkdownFilename,
  getFormDisplayLabel,
  parseSkillOptions,
} from "#core/servant-info/formatters";
import { computeTrimmedHeight, findBandInkRow, findVerticalInkBounds } from "#core/servant-info/capture-trim";
import {
  buildNpTierEffectsHistory,
  findFormEntry,
  getTiersUpToActive,
  isNpAscensionOrFormBase,
  resolveSkillFormEntryForTier,
  selectOptionEffectsForTier,
  slotHasServantForms,
  type SlotViewState,
} from "./detail-view";

const CAPTURE_FRAME_WIDTH = 616;
const CAPTURE_HEIGHT_HEADROOM = 64;
const TRIM_BAND_HEIGHT = 128;

const CAPTURE_MENU_KEYS: Record<string, string> = {
  np: "servantInfo.capture.saveNp",
  skill: "servantInfo.capture.saveSkill",
  passive: "servantInfo.capture.savePassive",
  append: "servantInfo.capture.saveAppend",
  bondCE: "servantInfo.capture.saveBondCe",
};

export interface CaptureCtx extends SlotViewState {
  displayName: string;
}

let _menuCleanup: (() => void) | null = null;
let _menuOwner: HTMLElement | null = null;
let _menuEl: HTMLElement | null = null;
let _statusEl: HTMLElement | null = null;
let _statusTimer: ReturnType<typeof setTimeout> | null = null;

export function setCaptureStatusEl(el: HTMLElement | null): void {
  _statusEl = el;
  if (!el && _statusTimer) {
    clearTimeout(_statusTimer);
    _statusTimer = null;
  }
}

export function setCaptureStatus(message: string): void {
  if (!_statusEl) return;
  if (_statusTimer) {
    clearTimeout(_statusTimer);
    _statusTimer = null;
  }
  _statusEl.textContent = message;
  if (message) {
    _statusTimer = setTimeout(() => {
      if (_statusEl && _statusEl.textContent === message) _statusEl.textContent = "";
      _statusTimer = null;
    }, 3500);
  }
}

/* ============================================
   EFFECT LINE RENDERING (detached DOM)
   ============================================ */

function appendParsedTokens(container: HTMLElement, tokens: EffectToken[]): void {
  for (const tok of tokens) {
    if (tok.t === "text") {
      container.appendChild(document.createTextNode(tok.v));
    } else if (tok.t === "demerit") {
      const tag = document.createElement("span");
      tag.className = "f-demerit-tag";
      tag.textContent = t("servantInfo.modal.demerit");
      container.appendChild(tag);
    } else if (tok.t === "rankup") {
      const mark = document.createElement("span");
      mark.className = `f-rankup-mark f-rankup-mark--${tok.tier}`;
      mark.textContent = "\u25b2";
      container.appendChild(mark);
    } else if (tok.t === "icon") {
      const img = document.createElement("img");
      img.className = "f-buff-icon";
      img.src = assetUrl(`buff_icons/${tok.stem}.webp`);
      img.alt = "";
      img.width = 24;
      img.height = 24;
      img.loading = "lazy";
      img.decoding = "async";
      img.addEventListener("error", () => {
        img.hidden = true;
      });
      container.appendChild(img);
    } else if (tok.t === "overcharge") {
      const note = document.createElement("em");
      note.className = "f-overcharge-note";
      note.appendChild(document.createTextNode("<"));
      appendParsedTokens(note, tok.kids);
      note.appendChild(document.createTextNode(">"));
      container.appendChild(note);
    } else if (tok.t === "scaling") {
      const note = document.createElement("em");
      note.className = "f-overcharge-note";
      if (tok.hasIcon) {
        note.appendChild(document.createTextNode("<"));
        appendParsedTokens(note, tok.kids);
        note.appendChild(document.createTextNode(">"));
      } else {
        note.textContent = tok.token;
      }
      container.appendChild(note);
    } else if (tok.t === "note") {
      const note = document.createElement("span");
      note.className = "f-effect-note";
      note.appendChild(document.createTextNode("<"));
      appendParsedTokens(note, tok.kids);
      note.appendChild(document.createTextNode(">"));
      container.appendChild(note);
    }
  }
}

function appendEffectTokens(container: HTMLElement, text: unknown): void {
  appendParsedTokens(container, parseEffectTokens(text));
}

export function renderEffectsListDom(container: HTMLElement, effects: any[], emptyFallback?: string): void {
  const list = effects || [];
  if (list.length === 0) {
    const empty = document.createElement("div");
    empty.className = "f-table-val";
    empty.textContent = emptyFallback || t("servantInfo.modal.emptyEffects");
    container.replaceChildren(empty);
    return;
  }
  const ul = document.createElement("ul");
  ul.className = "f-bullet-list";
  list.forEach((eff) => {
    const li = document.createElement("li");
    li.className = "f-bullet-item";
    appendEffectTokens(li, eff);
    ul.appendChild(li);
  });
  container.replaceChildren(ul);
}

/* ============================================
   CAPTURE MENU
   ============================================ */

export function closeCaptureMenu(): void {
  if (!_menuCleanup) return;
  const menu = _menuEl;
  const owner = _menuOwner;
  const restoreFocus = Boolean(menu && owner && owner.isConnected && menu.contains(document.activeElement));
  const fn = _menuCleanup;
  _menuCleanup = null;
  _menuEl = null;
  _menuOwner = null;
  fn();
  if (restoreFocus && owner) owner.focus({ preventScroll: true });
}

export function openCaptureMenu(
  e: MouseEvent,
  owner: HTMLElement,
  items?: { label: string; onSelect: () => void }[],
): void {
  e.preventDefault();
  closeCaptureMenu();

  const menu = document.createElement("div");
  menu.className = "f-capture-menu";
  menu.setAttribute("role", "menu");
  const slotType = (owner as any)._slot && (owner as any)._slot.type;
  const entries =
    Array.isArray(items) && items.length > 0
      ? items
      : [
          {
            label: t(CAPTURE_MENU_KEYS[slotType] || "servantInfo.capture.saveImage"),
            onSelect: () => {
              const ctx = (owner as any)._captureCtx as CaptureCtx | undefined;
              if (ctx) void saveCardAsPng(owner, ctx);
            },
          },
        ];
  entries.forEach(({ label, onSelect }) => {
    const item = document.createElement("button");
    item.type = "button";
    item.className = "f-capture-menu-item";
    item.setAttribute("role", "menuitem");
    item.textContent = label;
    item.addEventListener("click", () => {
      closeCaptureMenu();
      onSelect();
    });
    menu.appendChild(item);
  });
  document.body.appendChild(menu);

  const rect = menu.getBoundingClientRect();
  const zoom = parseFloat(window.getComputedStyle(document.documentElement).zoom) || 1;
  const left = Math.max(0, Math.min(e.clientX, window.innerWidth - rect.width - 4));
  const top = Math.max(0, Math.min(e.clientY, window.innerHeight - rect.height - 4));
  menu.style.left = `${left / zoom}px`;
  menu.style.top = `${top / zoom}px`;

  const onPointerDown = (ev: Event) => {
    if (!menu.contains(ev.target as Node)) closeCaptureMenu();
  };
  const onKeyDown = (ev: KeyboardEvent) => {
    if (ev.key === "Escape") {
      ev.preventDefault();
      ev.stopPropagation();
      closeCaptureMenu();
      return;
    }
    if (ev.key !== "ArrowDown" && ev.key !== "ArrowUp") return;
    const list = Array.from(menu.querySelectorAll<HTMLElement>(".f-capture-menu-item"));
    if (list.length < 2) return;
    ev.preventDefault();
    const current = list.indexOf(document.activeElement as HTMLElement);
    const step = ev.key === "ArrowDown" ? 1 : -1;
    list[(current + step + list.length) % list.length].focus();
  };
  const close = () => closeCaptureMenu();
  document.addEventListener("pointerdown", onPointerDown, true);
  /* Window capture runs before the modal stack's document-capture Escape handler, so
     `stopPropagation()` here keeps the detail modal open when the menu closes. */
  window.addEventListener("keydown", onKeyDown, true);
  document.addEventListener("scroll", close, true);
  window.addEventListener("resize", close);
  window.addEventListener("blur", close);
  _menuEl = menu;
  _menuOwner = owner;
  _menuCleanup = () => {
    document.removeEventListener("pointerdown", onPointerDown, true);
    window.removeEventListener("keydown", onKeyDown, true);
    document.removeEventListener("scroll", close, true);
    window.removeEventListener("resize", close);
    window.removeEventListener("blur", close);
    menu.remove();
  };

  const firstItem = menu.querySelector<HTMLElement>(".f-capture-menu-item");
  if (firstItem) firstItem.focus();
}

/* ============================================
   SLOT CAPTURE MENU (skill / np)
   ============================================ */

export function attachSlotCapture(card: HTMLElement, slot: any, ctx: CaptureCtx): () => void {
  card.tabIndex = -1;
  (card as any)._slot = slot;
  (card as any)._captureCtx = ctx;
  const onContextMenu = (e: MouseEvent) => {
    const liveSlot = (card as any)._slot;
    const type = liveSlot && liveSlot.type;
    if (type === "skill" || type === "np") {
      const items = [
        {
          label: t(type === "np" ? "servantInfo.capture.saveNp" : "servantInfo.capture.saveSkill"),
          onSelect: () => void saveCardAsPng(card, ctx),
        },
        {
          label: t(
            type === "np" ? "servantInfo.capture.saveNpWithServant" : "servantInfo.capture.saveSkillWithServant",
          ),
          onSelect: () => void saveCardWithServantAsPng(card, ctx),
        },
      ];
      const info = getActiveSlotFormsInfo(card, ctx);
      if (info && info.count > 1) {
        items.push(
          {
            label: t(
              info.noun === "Ascensions" ? "servantInfo.capture.saveAllAscensions" : "servantInfo.capture.saveAllForms",
            ),
            onSelect: () => void saveAllFormsCardAsPng(card, ctx, false),
          },
          {
            label: t(
              info.noun === "Ascensions"
                ? "servantInfo.capture.saveAllAscensionsWithServant"
                : "servantInfo.capture.saveAllFormsWithServant",
            ),
            onSelect: () => void saveAllFormsCardAsPng(card, ctx, true),
          },
        );
      }
      if (getActiveSlotChoicesInfo(card, ctx)) {
        items.push(
          {
            label: t("servantInfo.capture.saveAllChoices"),
            onSelect: () => void saveAllChoicesCardAsPng(card, ctx, false),
          },
          {
            label: t("servantInfo.capture.saveAllChoicesWithServant"),
            onSelect: () => void saveAllChoicesCardAsPng(card, ctx, true),
          },
        );
      }
      openCaptureMenu(e, card, items);
      return;
    }
    openCaptureMenu(e, card);
  };
  card.addEventListener("contextmenu", onContextMenu);
  return () => {
    card.removeEventListener("contextmenu", onContextMenu);
    if (_menuOwner === card) closeCaptureMenu();
    delete (card as any)._slot;
    delete (card as any)._captureCtx;
  };
}

function getActiveSlotFormsInfo(card: HTMLElement, ctx: CaptureCtx) {
  const slot = (card as any)._slot;
  if (!slot || !slot.variantsByTier) return null;
  const activeTier = slot.activeTier === undefined ? 0 : slot.activeTier;
  const variant = getVariantByTier(slot, activeTier);
  if (!variant) return null;

  const isServantForm = Boolean(ctx) && slotHasServantForms(slot, ctx);
  const tierForms = Array.isArray(variant.forms) ? variant.forms : [];
  if (tierForms.length <= 1) return { activeTier, variant, forms: tierForms, count: tierForms.length, noun: null };
  if (!isServantForm && slot.type === "np" && !isNpAscensionOrFormBase(variant)) {
    return { activeTier, variant, forms: tierForms, count: 1, noun: null };
  }
  const servantForms = ctx.servantForms;
  const forms = isServantForm && servantForms && servantForms.length > 1 ? servantForms : tierForms;
  const formBar = card.querySelector(".f-form-selector-bar");
  const isAscension =
    !isServantForm &&
    ((formBar && formBar.getAttribute("data-ascension-form") === "true") ||
      tierForms.some((f: any) => f.isAscension || /ascension/i.test(f.label || "")));
  return { activeTier, variant, forms, count: forms.length, noun: isAscension ? "Ascensions" : "Forms" };
}

function getActiveSlotChoicesInfo(card: HTMLElement, ctx: CaptureCtx) {
  const slot = (card as any)._slot;
  if (!slot || !slot.variantsByTier) return null;
  const activeTier = slot.activeTier === undefined ? 0 : slot.activeTier;
  const variant = getVariantByTier(slot, activeTier);
  if (!variant) return null;
  const state = ctx;
  const isServantForm = Boolean(ctx) && slotHasServantForms(slot, state);
  const forms = Array.isArray(variant.forms) ? variant.forms : [];
  const toChoice = (entry: any, label: string) => ({
    label,
    effects: entry.effects || [],
    metaLines: entry.metaLines || [],
  });
  const withTierHistory = (choices: any[], resolveTierEffects: (c: any, i: number) => any[] | null) =>
    choices.map((c, i) => {
      const tierEffects = resolveTierEffects(c, i);
      return tierEffects && tierEffects.length > 1 ? { ...c, tierEffects } : c;
    });

  if (!isServantForm && slot.type === "np" && forms.length > 1 && !isNpAscensionOrFormBase(variant)) {
    return {
      source: "npForms",
      choices: withTierHistory(
        forms.map((f: any) => toChoice(f, getFormDisplayLabel(f, { svtId: state.svt?.id }))),
        (_c, i) => buildNpTierEffectsHistory(slot, variant, forms[i], null, null, state),
      ),
    };
  }

  const activeForm = isServantForm
    ? findFormEntry(variant, state.activeFormIndex || 0, state).formEntry
    : forms.length > 0
      ? forms[
          Math.min(
            Math.max(
              0,
              parseInt(
                slot.type === "np" ? card.dataset.activeNpForm || "0" : card.dataset.activeSkillForm || "0",
                10,
              ) || 0,
            ),
            forms.length - 1,
          )
        ]
      : variant;
  if (activeForm && Array.isArray(activeForm.options) && activeForm.options.length >= 2) {
    return {
      source: "npOptions",
      choices: withTierHistory(
        activeForm.options.map((o: any) => toChoice(o, getFormDisplayLabel(o, { svtId: state.svt?.id }))),
        (_c, i) => buildNpTierEffectsHistory(slot, variant, activeForm, i, activeForm.options[i], state),
      ),
    };
  }

  const rawEffects =
    activeForm && Array.isArray(activeForm.effects) && activeForm.effects.length > 0
      ? activeForm.effects
      : variant.effects || [];
  const parsed = parseSkillOptions(rawEffects);
  if (!parsed.hasOptions || parsed.options.length < 2) return null;
  const inlineChoices = parsed.options.map((o: any) => ({ label: o.label, effects: o.effects || [] }));
  const hasServantForms = isServantForm && !!state.servantForms && state.servantForms.length > 1;
  const formIdxForTier = hasServantForms
    ? state.activeFormIndex || 0
    : parseInt(card.dataset.activeSkillForm || "0", 10) || 0;
  const activeFormLabel = activeForm && activeForm.label ? activeForm.label : "";
  const tiersUpToActive = getTiersUpToActive(slot, activeTier, formIdxForTier, state);
  const tierRawEffectsFor = (tier: number) => {
    const v = getVariantByTier(slot, tier);
    const f = resolveSkillFormEntryForTier(v, formIdxForTier, hasServantForms, activeFormLabel, state);
    return f && Array.isArray(f.effects) && f.effects.length > 0 ? f.effects : (v && v.effects) || [];
  };
  const withSubChoices = (choices: any[]) =>
    choices.map((choice, choiceIdx) => {
      const sub = parseSkillOptions(choice.effects || []);
      if (!sub.hasOptions || sub.options.length < 2) return choice;
      return {
        ...choice,
        subChoices: sub.options.map((s: any, si: number) => {
          const subEntry: any = { label: s.label, effects: s.effects || [] };
          if (tiersUpToActive.length > 1) {
            subEntry.tierEffects = tiersUpToActive.map((tier) =>
              selectOptionEffectsForTier(tierRawEffectsFor(tier), choice.label || "", choiceIdx, s.label || "", si),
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
          selectOptionEffectsForTier(tierRawEffectsFor(tier), choice.label || "", choiceIdx, "", 0),
        ),
      ),
    ),
  };
}

/* ============================================
   PROFILE MARKDOWN MENU
   ============================================ */

export function attachProfileMarkdownMenu(card: HTMLElement, svt: any, displayName: string): () => void {
  card.tabIndex = -1;
  const handler = (e: MouseEvent) => {
    openCaptureMenu(e, card, [
      { label: t("servantInfo.capture.saveMarkdown"), onSelect: () => void saveProfileAsMarkdown(svt, displayName) },
      { label: t("servantInfo.capture.copyMarkdown"), onSelect: () => void copyProfileAsMarkdown(svt, displayName) },
    ]);
  };
  card.addEventListener("contextmenu", handler);
  return () => card.removeEventListener("contextmenu", handler);
}

async function saveProfileAsMarkdown(svt: any, displayName: string): Promise<void> {
  setCaptureStatus("");
  try {
    const { buildServantMarkdown } = await import("#core/servant-info/markdown-export");
    const blob = new Blob([buildServantMarkdown(svt, { displayName })], { type: "text/markdown;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = buildMarkdownFilename(svt, displayName);
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  } catch (err) {
    console.error("Markdown export failed", err);
    setCaptureStatus(t("servantInfo.capture.saveMarkdownError"));
  }
}

async function copyProfileAsMarkdown(svt: any, displayName: string): Promise<void> {
  setCaptureStatus("");
  let markdown: string;
  try {
    const { buildServantMarkdown } = await import("#core/servant-info/markdown-export");
    markdown = buildServantMarkdown(svt, { displayName });
  } catch (err) {
    console.error("Markdown export failed", err);
    setCaptureStatus(t("servantInfo.capture.copyMarkdownError"));
    return;
  }
  if (navigator.clipboard && typeof navigator.clipboard.writeText === "function") {
    try {
      await navigator.clipboard.writeText(markdown);
      setCaptureStatus(t("servantInfo.capture.markdownCopied"));
      return;
    } catch (err) {
      console.error("Clipboard write failed", err);
    }
  }
  setCaptureStatus(
    copyTextFallback(markdown) ? t("servantInfo.capture.markdownCopied") : t("servantInfo.capture.copyMarkdownError"),
  );
}

function copyTextFallback(text: string): boolean {
  const area = document.createElement("textarea");
  area.className = "f-capture-clipboard-fallback";
  area.name = "capture-clipboard";
  area.setAttribute("aria-hidden", "true");
  area.tabIndex = -1;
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
}

/* ============================================
   EXPORT PIPELINE
   ============================================ */

function freezeSwapLayers(root: HTMLElement): void {
  root.querySelectorAll<HTMLElement>(".servant-swap-a").forEach((el) => {
    if (!el.style) return;
    el.style.opacity = "1";
    el.style.animation = "none";
  });
  root.querySelectorAll<HTMLElement>(".servant-swap-b").forEach((el) => {
    if (!el.style) return;
    el.style.opacity = "0";
    el.style.animation = "none";
  });
}

function prepareCaptureClone(clone: HTMLElement): void {
  if (!clone || typeof clone.querySelectorAll !== "function") return;
  const props = ["width", "inline-size", "height", "block-size"];
  clone.querySelectorAll<HTMLElement>("*").forEach((el) => {
    if (el.tagName === "IMG" || !el.style || el.style.length === 0) return;
    for (let i = 0; i < props.length; i++) el.style.removeProperty(props[i]);
  });
  clone.querySelectorAll<HTMLElement>(".f-option-btn").forEach((el) => el.style.setProperty("white-space", "nowrap"));
  freezeSwapLayers(clone);
}

function scrubCaptureClone(node: HTMLElement): void {
  if (!node) return;
  node.removeAttribute("id");
  node.removeAttribute("aria-busy");
  if (node.classList) node.classList.remove("f-capture-busy");
  node.querySelectorAll<HTMLElement>("[id]").forEach((el) => el.removeAttribute("id"));
  node.querySelectorAll<HTMLImageElement>("img").forEach((el) => {
    el.loading = "eager";
    el.setAttribute("loading", "eager");
  });
}

function captureTitle(card: HTMLElement): string {
  return (
    card.querySelector(".f-title-text")?.textContent || ((card as any)._slot && (card as any)._slot.type) || "card"
  );
}

function captureSurfaceColor(card: HTMLElement): string {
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
}

function findCanvasVerticalInkBounds(
  ctx2d: CanvasRenderingContext2D,
  width: number,
  height: number,
  tolerance = 2,
): { top: number; bottom: number } {
  if (width <= 0 || height <= 0) return { top: -1, bottom: -1 };
  if (height <= TRIM_BAND_HEIGHT) {
    const data = ctx2d.getImageData(0, 0, width, height).data;
    return findVerticalInkBounds(data, width, height, tolerance);
  }
  let bgR = 0;
  let bgG = 0;
  let bgB = 0;
  let top = -1;
  for (let y = 0; y < height; y += TRIM_BAND_HEIGHT) {
    const bandH = Math.min(TRIM_BAND_HEIGHT, height - y);
    const data = ctx2d.getImageData(0, y, width, bandH).data;
    if (y === 0) {
      bgR = data[0];
      bgG = data[1];
      bgB = data[2];
    }
    const row = findBandInkRow(data, width, bandH, bgR, bgG, bgB, tolerance, false);
    if (row >= 0) {
      top = y + row;
      break;
    }
  }
  if (top < 0) return { top: -1, bottom: -1 };
  let bottom = top;
  for (let yEnd = height; yEnd > top; yEnd -= TRIM_BAND_HEIGHT) {
    const bandTop = Math.max(top, yEnd - TRIM_BAND_HEIGHT);
    const bandH = yEnd - bandTop;
    const data = ctx2d.getImageData(0, bandTop, width, bandH).data;
    const row = findBandInkRow(data, width, bandH, bgR, bgG, bgB, tolerance, true);
    if (row >= 0) {
      bottom = bandTop + row;
      break;
    }
  }
  return { top, bottom };
}

async function exportNodeAsPng(
  card: HTMLElement,
  node: HTMLElement,
  opts: { width: number; height: number; backgroundColor: string; title: string; ctx: CaptureCtx },
): Promise<void> {
  if (card.classList.contains("f-capture-busy")) return;
  setCaptureStatus("");
  card.classList.add("f-capture-busy");
  card.setAttribute("aria-busy", "true");
  const activeEl = document.activeElement as HTMLElement | null;
  const focusToRestore = activeEl && card.contains(activeEl) ? activeEl : null;
  if (focusToRestore && typeof focusToRestore.blur === "function") focusToRestore.blur();
  let canvas: HTMLCanvasElement | null = null;
  let trimmed: HTMLCanvasElement | null = null;
  try {
    const { domToCanvas } = await import("modern-screenshot");
    const scale = Math.max(1, Math.min(2, 4096 / Math.max(opts.width, opts.height)));
    const canvasCssHeight = Math.min(Math.floor(4096 / scale), opts.height + CAPTURE_HEIGHT_HEADROOM);
    canvas = await domToCanvas(node, {
      width: opts.width,
      height: canvasCssHeight,
      scale,
      timeout: 3000,
      font: false,
      backgroundColor: opts.backgroundColor,
      onCloneNode: (clone: Node) => prepareCaptureClone(clone as HTMLElement),
    });
    let finalCanvas = canvas;
    try {
      const ctx2d = canvas.getContext("2d", { willReadFrequently: true });
      if (ctx2d) {
        const bounds = findCanvasVerticalInkBounds(ctx2d, canvas.width, canvas.height);
        const targetHeight = computeTrimmedHeight(canvas.height, bounds, canvas.height);
        if (targetHeight > 0 && targetHeight < canvas.height) {
          trimmed = document.createElement("canvas");
          trimmed.width = canvas.width;
          trimmed.height = targetHeight;
          trimmed
            .getContext("2d")!
            .drawImage(canvas, 0, 0, canvas.width, targetHeight, 0, 0, canvas.width, targetHeight);
          finalCanvas = trimmed;
        }
      }
    } catch (err) {
      console.error("Capture trim failed", err);
    }
    let url: string | null = null;
    if (typeof finalCanvas.toBlob === "function") {
      const blob = await new Promise<Blob | null>((resolve) => finalCanvas.toBlob(resolve, "image/png"));
      if (blob) url = URL.createObjectURL(blob);
    }
    if (!url) url = finalCanvas.toDataURL("image/png");
    const svt = opts.ctx.svt || {};
    const svtName = opts.ctx.displayName || resolveServantName(svt.id, svt.name, svt.originalName || "");
    const a = document.createElement("a");
    a.href = url;
    a.download = buildCaptureFilename(svt.collectionNo, svtName, opts.title);
    document.body.appendChild(a);
    a.click();
    a.remove();
    if (url.startsWith("blob:")) setTimeout(() => URL.revokeObjectURL(url as string), 1000);
  } catch (err) {
    console.error("Capture failed", err);
    setCaptureStatus(t("servantInfo.capture.saveImageError"));
  } finally {
    card.classList.remove("f-capture-busy");
    card.removeAttribute("aria-busy");
    if (focusToRestore && focusToRestore.isConnected && typeof focusToRestore.focus === "function") {
      focusToRestore.focus({ preventScroll: true });
    }
    if (canvas) {
      canvas.width = 0;
      canvas.height = 0;
    }
    if (trimmed) {
      trimmed.width = 0;
      trimmed.height = 0;
    }
  }
}

async function captureCardNodes(
  card: HTMLElement,
  nodes: HTMLElement[],
  title: string,
  ctx: CaptureCtx,
): Promise<void> {
  if (card.classList.contains("f-capture-busy")) return;
  const backgroundColor = captureSurfaceColor(card);
  const wrapper = document.createElement("div");
  wrapper.className = "f-capture-composite";
  wrapper.style.width = `${CAPTURE_FRAME_WIDTH}px`;
  wrapper.style.backgroundColor = backgroundColor;
  nodes.forEach((node) => {
    const clone = node.cloneNode(true) as HTMLElement;
    scrubCaptureClone(clone);
    wrapper.appendChild(clone);
  });
  document.body.appendChild(wrapper);
  try {
    const rect = wrapper.getBoundingClientRect();
    await exportNodeAsPng(card, wrapper, {
      width: wrapper.offsetWidth || rect.width,
      height: wrapper.offsetHeight || rect.height,
      backgroundColor,
      title,
      ctx,
    });
  } finally {
    wrapper.remove();
  }
}

function modalHero(): HTMLElement | null {
  const body = document.getElementById("servantInfoModalBody");
  return body ? body.querySelector<HTMLElement>(".servant-info-hero") : null;
}

async function saveCardAsPng(card: HTMLElement, ctx: CaptureCtx): Promise<void> {
  await captureCardNodes(card, [card], captureTitle(card), ctx);
}

async function saveCardWithServantAsPng(card: HTMLElement, ctx: CaptureCtx): Promise<void> {
  const hero = modalHero();
  if (!hero) {
    await saveCardAsPng(card, ctx);
    return;
  }
  await captureCardNodes(
    card,
    [hero, card],
    t("servantInfo.capture.titleWithServant", { title: captureTitle(card) }),
    ctx,
  );
}

async function buildDetachedSlotCards(
  slot: any,
  ctx: CaptureCtx,
  activeTier: number,
  forms: any[],
): Promise<{ nodes: HTMLElement[]; cleanup: () => void }> {
  const { mount, unmount, flushSync } = await import("svelte");
  const { default: SlotCard } = await import("./SlotCard.svelte");
  const holders: { holder: HTMLElement; comp: any }[] = [];
  const nodes: HTMLElement[] = [];
  forms.forEach((form, i) => {
    const formIdx = form && form.index !== undefined ? form.index : i;
    const slotCopy = {
      ...slot,
      activeTier,
      activeTierByForm: { ...(slot.activeTierByForm || {}), [formIdx]: activeTier },
    };
    const holder = document.createElement("div");
    const comp = mount(SlotCard, {
      target: holder,
      props: {
        slot: slotCopy,
        viewState: { ...ctx, activeFormIndex: formIdx, activeAscensionStage: null },
        capture: false,
        initialTier: activeTier,
        initialForm: formIdx,
      },
    });
    holders.push({ holder, comp });
    nodes.push((holder.firstElementChild as HTMLElement) || holder);
  });
  flushSync();
  return {
    nodes,
    cleanup: () => holders.forEach((h) => unmount(h.comp)),
  };
}

async function saveAllFormsCardAsPng(card: HTMLElement, ctx: CaptureCtx, includeServant: boolean): Promise<void> {
  const info = getActiveSlotFormsInfo(card, ctx);
  if (!info || info.count <= 1) {
    if (includeServant) await saveCardWithServantAsPng(card, ctx);
    else await saveCardAsPng(card, ctx);
    return;
  }
  const slot = (card as any)._slot;
  const { activeTier, forms, noun } = info;
  const { nodes: variantCards, cleanup } = await buildDetachedSlotCards(slot, ctx, activeTier, forms);
  const discriminator = t(
    noun === "Ascensions" ? "servantInfo.capture.titleAllAscensions" : "servantInfo.capture.titleAllForms",
    {
      title: captureTitle(card),
    },
  );
  let nodes = variantCards;
  let title = discriminator;
  if (includeServant) {
    const hero = modalHero();
    if (hero) {
      nodes = [hero, ...variantCards];
      title = t("servantInfo.capture.titleWithServant", { title: discriminator });
    }
  }
  try {
    await captureCardNodes(card, nodes, title, ctx);
  } finally {
    cleanup();
  }
}

function buildAllChoicesCard(card: HTMLElement, info: any): HTMLElement {
  const box = document.createElement("div");
  box.className = "f-section-box";

  const liveFormBar = card.querySelector(".f-form-selector-bar") as HTMLElement | null;
  if (liveFormBar && !liveFormBar.hidden) box.appendChild(liveFormBar.cloneNode(true));

  const liveHeader = card.querySelector(".f-section-header");
  if (liveHeader) box.appendChild(liveHeader.cloneNode(true));
  else {
    const header = document.createElement("div");
    header.className = "f-section-header";
    box.appendChild(header);
  }
  const sep = document.createElement("div");
  sep.className = "f-section-separator";
  sep.setAttribute("aria-hidden", "true");
  box.appendChild(sep);

  const choices = info.choices;
  const resolveEffects = (entry: any) =>
    entry.tierEffects?.length > 1 ? annotateRankUpEffects(entry.tierEffects) : entry.effects;

  const buildPills = (labels: string[], activeIdx: number) => {
    const bar = document.createElement("div");
    bar.className = "f-option-selector-bar";
    const group = document.createElement("div");
    group.className = "f-option-btn-group";
    labels.forEach((label, idx) => {
      const pill = document.createElement("span");
      pill.className = `f-option-btn${idx === activeIdx ? " active" : ""}`;
      pill.textContent = label;
      group.appendChild(pill);
    });
    bar.appendChild(group);
    return bar;
  };
  const appendEffects = (effects: any[]) => {
    const host = document.createElement("div");
    host.className = "f-effects-container";
    box.appendChild(host);
    renderEffectsListDom(host, effects);
  };
  const appendMeta = (choice: any) => {
    const lines = choice.metaLines || [];
    if (lines.length === 0) return;
    const meta = document.createElement("div");
    meta.className = "f-np-meta";
    lines.forEach((line: string) => {
      const badge = document.createElement("span");
      badge.className = "f-hit-badge";
      badge.textContent = line;
      meta.appendChild(badge);
    });
    box.appendChild(meta);
  };

  const outerLabels = choices.map((c: any) => c.label);
  let blockIdx = 0;
  const appendBlock = (render: () => void) => {
    if (blockIdx > 0) {
      const sep2 = document.createElement("div");
      sep2.className = "f-section-separator";
      sep2.setAttribute("aria-hidden", "true");
      box.appendChild(sep2);
    }
    blockIdx += 1;
    render();
  };
  choices.forEach((choice: any, idx: number) => {
    const subs = Array.isArray(choice.subChoices) && choice.subChoices.length >= 2 ? choice.subChoices : null;
    if (subs) {
      subs.forEach((sub: any, si: number) => {
        appendBlock(() => {
          box.appendChild(buildPills(outerLabels, idx));
          box.appendChild(
            buildPills(
              subs.map((s: any) => s.label),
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
}

async function saveAllChoicesCardAsPng(card: HTMLElement, ctx: CaptureCtx, includeServant: boolean): Promise<void> {
  const info = getActiveSlotChoicesInfo(card, ctx);
  if (!info) {
    if (includeServant) await saveCardWithServantAsPng(card, ctx);
    else await saveCardAsPng(card, ctx);
    return;
  }
  const choiceCard = buildAllChoicesCard(card, info);
  const discriminator = t("servantInfo.capture.titleAllChoices", { title: captureTitle(card) });
  let nodes = [choiceCard];
  let title = discriminator;
  if (includeServant) {
    const hero = modalHero();
    if (hero) {
      nodes = [hero, choiceCard];
      title = t("servantInfo.capture.titleWithServant", { title: discriminator });
    }
  }
  await captureCardNodes(card, nodes, title, ctx);
}

export { EMPTY_EFFECTS_FALLBACK };
