import { DOMFactory } from "../presentation.js";
import { buildCaptureFilename, buildMarkdownFilename } from "./formatters.js";
import { buildServantMarkdown } from "./markdown-export.js";

const CAPTURE_MENU_LABELS = {
  np: "Save NP as Image",
  skill: "Save Skill as Image",
  passive: "Save Passive as Image",
  append: "Save Append as Image",
  bondCE: "Save Bond CE as Image",
};

let _menuCleanup = null;
let _menuOwner = null;
let _menuEl = null;
let _statusEl = null;
let _statusTimer = null;

export const detailModalCaptureMethods = {
  _attachCaptureMenu(card) {
    card.tabIndex = -1;
    card.addEventListener("contextmenu", (e) => this._openCaptureMenu(e, card));
  },

  _attachProfileMarkdownMenu(card, svt, displayName) {
    card.tabIndex = -1;
    card.addEventListener("contextmenu", (e) => {
      this._openCaptureMenu(e, card, [
        { label: "Save as Markdown", onSelect: () => this._saveProfileAsMarkdown(svt, displayName) },
        { label: "Copy as Markdown", onSelect: () => this._copyProfileAsMarkdown(svt, displayName) },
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
      this._setCaptureStatus("Could not save markdown. Try again.");
    }
  },

  async _copyProfileAsMarkdown(svt, displayName) {
    this._setCaptureStatus("");
    const markdown = buildServantMarkdown(svt, { displayName });
    if (navigator.clipboard && typeof navigator.clipboard.writeText === "function") {
      try {
        await navigator.clipboard.writeText(markdown);
        this._setCaptureStatus("Markdown copied.");
        return;
      } catch (err) {
        console.error("Clipboard write failed", err);
      }
    }
    this._setCaptureStatus(
      this._copyTextFallback(markdown) ? "Markdown copied." : "Could not copy markdown. Try again.",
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
              label: CAPTURE_MENU_LABELS[owner && owner._slot && owner._slot.type] || "Save as Image",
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
      if (ev.key !== "Escape") return;
      ev.preventDefault();
      ev.stopPropagation();
      this._closeCaptureMenu();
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

  async _saveCardAsPng(card) {
    if (card.classList.contains("f-capture-busy")) return;
    this._setCaptureStatus("");
    card.classList.add("f-capture-busy");
    card.setAttribute("aria-busy", "true");
    try {
      const { domToPng } = await import("modern-screenshot");
      const cs = window.getComputedStyle(card);
      const width = parseFloat(cs.width) || card.offsetWidth;
      const height = parseFloat(cs.height) || card.offsetHeight;
      const scale = Math.max(1, Math.min(2, 4096 / Math.max(width, height)));
      const url = await domToPng(card, {
        width,
        height,
        scale,
        timeout: 10000,
        font: false,
        backgroundColor: cs.backgroundColor,
        onCloneNode: (clone) => {
          if (!clone || typeof clone.querySelectorAll !== "function") return;
          const props = [
            "width",
            "height",
            "min-width",
            "min-height",
            "inline-size",
            "block-size",
            "min-inline-size",
            "min-block-size",
          ];
          clone.querySelectorAll("*").forEach((el) => {
            if (el.tagName === "IMG" || !el.style) return;
            props.forEach((p) => el.style.removeProperty(p));
          });
          clone.querySelectorAll(".f-option-btn").forEach((el) => el.style.setProperty("white-space", "nowrap"));
          this._freezeSwapLayers(clone);
        },
      });
      const svt = (this._modalState && this._modalState.svt) || {};
      const title =
        (card._refs && card._refs.titleText && card._refs.titleText.textContent) ||
        (card._slot && card._slot.type) ||
        "card";
      const a = document.createElement("a");
      a.href = url;
      a.download = buildCaptureFilename(svt.collectionNo, svt.name, title);
      document.body.appendChild(a);
      a.click();
      a.remove();
      if (url.startsWith("blob:")) setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (err) {
      console.error("Capture failed", err);
      this._setCaptureStatus("Could not save image. Try again.");
    } finally {
      card.classList.remove("f-capture-busy");
      card.removeAttribute("aria-busy");
    }
  },
};
