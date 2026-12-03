import { DOMFactory } from "../presentation.js";
import { buildCaptureFilename } from "./formatters.js";

const CAPTURE_MENU_LABELS = {
  np: "Save NP as Image",
  skill: "Save Skill as Image",
  passive: "Save Passive as Image",
  append: "Save Append as Image",
};

let _menuCleanup = null;
let _menuOwner = null;
let _menuEl = null;
let _statusEl = null;

export const detailModalCaptureMethods = {
  _attachCaptureMenu(card) {
    card.tabIndex = -1;
    card.addEventListener("contextmenu", (e) => this._openCaptureMenu(e, card));
  },

  _captureStatus() {
    if (!_statusEl) {
      _statusEl = DOMFactory.el("div", "f-capture-status", { role: "status", "aria-live": "polite" });
      document.body.appendChild(_statusEl);
    }
    return _statusEl;
  },

  _openCaptureMenu(e, card) {
    e.preventDefault();
    this._closeCaptureMenu();

    const type = card._slot && card._slot.type;
    const menu = DOMFactory.el("div", "f-capture-menu", { role: "menu" });
    const item = DOMFactory.el("button", "f-capture-menu-item", { type: "button", role: "menuitem" });
    item.textContent = CAPTURE_MENU_LABELS[type] || "Save as Image";
    menu.appendChild(item);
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
    _menuOwner = card;
    _menuCleanup = () => {
      document.removeEventListener("pointerdown", onPointerDown, true);
      document.removeEventListener("keydown", onKeyDown, true);
      document.removeEventListener("scroll", close, true);
      window.removeEventListener("resize", close);
      window.removeEventListener("blur", close);
      menu.remove();
    };

    item.addEventListener("click", () => {
      this._closeCaptureMenu();
      this._saveCardAsPng(card);
    });
    item.focus();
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

  async _saveCardAsPng(card) {
    if (card.classList.contains("f-capture-busy")) return;
    const status = this._captureStatus();
    status.textContent = "";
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
    } catch (err) {
      console.error("Capture failed", err);
      status.textContent = "Could not save image. Try again.";
    } finally {
      card.classList.remove("f-capture-busy");
      card.removeAttribute("aria-busy");
    }
  },
};
