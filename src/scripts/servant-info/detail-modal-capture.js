import { DOMFactory } from "../presentation.js";
import { buildCaptureFilename } from "./formatters.js";

let _menuCleanup = null;

export const detailModalCaptureMethods = {
  _attachCaptureMenu(card) {
    card.addEventListener("contextmenu", (e) => this._openCaptureMenu(e, card));
  },

  _openCaptureMenu(e, card) {
    e.preventDefault();
    this._closeCaptureMenu();

    const type = card._slot && card._slot.type;
    const menu = DOMFactory.el("div", "f-capture-menu", { role: "menu" });
    const item = DOMFactory.el("button", "f-capture-menu-item", { type: "button", role: "menuitem" });
    item.textContent = type === "np" ? "Save NP as Image" : "Save Skill as Image";
    menu.appendChild(item);
    document.body.appendChild(menu);

    const rect = menu.getBoundingClientRect();
    const left = Math.max(0, Math.min(e.clientX, window.innerWidth - rect.width - 4));
    const top = Math.max(0, Math.min(e.clientY, window.innerHeight - rect.height - 4));
    menu.style.left = `${left}px`;
    menu.style.top = `${top}px`;

    const onPointerDown = (ev) => {
      if (!menu.contains(ev.target)) this._closeCaptureMenu();
    };
    const onKeyDown = (ev) => {
      if (ev.key === "Escape") this._closeCaptureMenu();
    };
    const close = () => this._closeCaptureMenu();
    document.addEventListener("pointerdown", onPointerDown, true);
    document.addEventListener("keydown", onKeyDown, true);
    document.addEventListener("scroll", close, true);
    window.addEventListener("resize", close);
    window.addEventListener("blur", close);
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
    if (_menuCleanup) {
      const fn = _menuCleanup;
      _menuCleanup = null;
      fn();
    }
  },

  async _saveCardAsPng(card) {
    card.classList.add("f-capture-busy");
    try {
      const { domToPng } = await import("modern-screenshot");
      const cs = window.getComputedStyle(card);
      const width = parseFloat(cs.width) || card.offsetWidth;
      const height = parseFloat(cs.height) || card.offsetHeight;
      const url = await domToPng(card, {
        width,
        height,
        scale: 2,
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
          clone
            .querySelectorAll(".f-option-btn, .f-title-text")
            .forEach((el) => el.style.setProperty("white-space", "nowrap"));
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
      card.title = "Capture failed";
    } finally {
      card.classList.remove("f-capture-busy");
    }
  },
};
