import { isTabStylesheetLoaded, loadTabStylesheet } from "../tab-styles.js";

const _modalRevealSeq = new WeakMap();

export function cancelModalReveal(modal) {
  if (!modal) return;
  _modalRevealSeq.set(modal, (_modalRevealSeq.get(modal) || 0) + 1);
}

export function revealModalWithStyles(modal, onReveal) {
  if (!modal) return;
  const seq = (_modalRevealSeq.get(modal) || 0) + 1;
  _modalRevealSeq.set(modal, seq);
  if (isTabStylesheetLoaded("modals")) {
    onReveal();
    return;
  }
  void loadTabStylesheet("modals").then(() => {
    if (_modalRevealSeq.get(modal) === seq) {
      onReveal();
    }
  });
}

/* Longest search the servant picker keeps. Names top out well under this, so it only trims a paste someone
   has no hope of matching, and the box itself is left free to hold what the player typed. */
export const MAX_SEARCH = 40;

/* Every modal's own scrolling list. A wheel/touchmove gesture that lands inside one of these scrolls the
   list; every other gesture over an open `.servant-modal` is swallowed so the page behind it stays put. */
export const MODAL_SCROLL_AREAS =
  ".servant-picker-grid, .cefilter-modal-body, .ceoverlap-scroll, #servantInfoModalBody, .changelog-body";

/* Background scroll lock, shared by the static `.servant-modal` elements and the lazily-appended
   `#changelogModal`. A closed overlay is `display: none`, so the non-passive listeners never see a
   gesture while normal pages scroll — no cost to compositor scrolling. The WeakSet makes a duplicate
   bind a no-op. `overscroll-behavior: contain` (BaseLayout / 05-modals.css) covers a list whose gesture
   reaches its end. */
const _scrollLockBound = new WeakSet();

export function bindModalScrollLock(modal) {
  if (!modal || _scrollLockBound.has(modal)) return;
  _scrollLockBound.add(modal);
  const blockBackgroundScroll = (e) => {
    if (!modal.classList?.contains("open")) return;
    if (e.target?.closest?.(MODAL_SCROLL_AREAS)) return;
    e.preventDefault();
  };
  modal.addEventListener("wheel", blockBackgroundScroll, { passive: false });
  modal.addEventListener("touchmove", blockBackgroundScroll, { passive: false });
}

const FOCUSABLE_SELECTOR =
  'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';
const TEXT_INPUT_SELECTOR =
  'input[type="search"]:not([disabled]), input[type="text"]:not([disabled]), input:not([type]):not([disabled])';

function focusNoScroll(el) {
  if (!el || typeof el.focus !== "function") return;
  try {
    el.focus({ preventScroll: true });
  } catch {
    el.focus();
  }
}

function isVisibleFocusable(el) {
  if (!el || el.disabled) return false;
  if (el.hidden || el.closest?.("[hidden]")) return false;
  if (typeof el.getClientRects === "function" && el.getClientRects().length === 0) return false;
  if (typeof window !== "undefined" && typeof window.getComputedStyle === "function") {
    const style = window.getComputedStyle(el);
    if (style && (style.display === "none" || style.visibility === "hidden")) return false;
  }
  return true;
}

function getFocusableElements(modal) {
  if (!modal || typeof modal.querySelectorAll !== "function") return [];
  return [...modal.querySelectorAll(FOCUSABLE_SELECTOR)].filter(isVisibleFocusable);
}

function focusModalContainer(modal) {
  const container = modal?.querySelector?.(".servant-modal-content") || modal;
  if (!container) return;
  if (!container.hasAttribute?.("tabindex")) container.setAttribute?.("tabindex", "-1");
  focusNoScroll(container);
}

function focusModalInitial(modal) {
  if (!modal) return;
  const textInputs =
    typeof modal.querySelectorAll === "function"
      ? [...modal.querySelectorAll(TEXT_INPUT_SELECTOR)].filter(isVisibleFocusable)
      : [];
  if (textInputs.length > 0) {
    focusNoScroll(textInputs[0]);
    return;
  }
  const focusables = getFocusableElements(modal);
  if (focusables.length > 0) {
    focusNoScroll(focusables[0]);
    return;
  }
  focusModalContainer(modal);
}

export const ModalFocus = {
  _stack: [],
  _boundDoc: null,

  _ensureBound() {
    if (typeof document === "undefined" || this._boundDoc === document) return;
    if (typeof document.addEventListener !== "function") return;
    this._boundDoc = document;
    document.addEventListener("keydown", (e) => this._onKeydown(e));
  },

  open(modal) {
    if (!modal) return;
    this._ensureBound();
    const existingIdx = this._stack.findIndex((entry) => entry.modal === modal);
    let opener = null;
    if (existingIdx !== -1) {
      opener = this._stack[existingIdx].opener;
      this._stack.splice(existingIdx, 1);
    } else {
      const active = document.activeElement;
      if (
        active &&
        active !== document.body &&
        active !== document.documentElement &&
        !(typeof modal.contains === "function" && modal.contains(active))
      ) {
        opener = active;
      }
    }
    this._stack.push({ modal, opener });
    if (isTabStylesheetLoaded("modals")) {
      focusModalInitial(modal);
    } else {
      void loadTabStylesheet("modals").then(() => {
        if (modal.classList?.contains("open") && this._stack[this._stack.length - 1]?.modal === modal) {
          focusModalInitial(modal);
        }
      });
    }
  },

  close(modal, { restore = true } = {}) {
    if (!modal) return;
    let idx = -1;
    for (let i = this._stack.length - 1; i >= 0; i--) {
      if (this._stack[i].modal === modal) {
        idx = i;
        break;
      }
    }
    if (idx === -1) return;
    const [entry] = this._stack.splice(idx, 1);
    if (restore && entry.opener && entry.opener.isConnected !== false && !entry.opener.disabled) {
      focusNoScroll(entry.opener);
    }
  },

  _topOpenModal() {
    for (let i = this._stack.length - 1; i >= 0; i--) {
      const modal = this._stack[i].modal;
      if (modal?.classList?.contains("open")) return modal;
    }
    return null;
  },

  /* True only while this modal is the topmost open one: a modal stacked above it owns Escape and Tab. */
  isTop(modal) {
    return this._topOpenModal() === modal;
  },

  _onKeydown(e) {
    if (e.key !== "Tab") return;
    const modal = this._topOpenModal();
    if (!modal) return;
    const focusables = getFocusableElements(modal);
    if (focusables.length === 0) {
      e.preventDefault();
      focusModalContainer(modal);
      return;
    }
    const first = focusables[0];
    const last = focusables[focusables.length - 1];
    const active = document.activeElement;
    const inside = typeof modal.contains === "function" ? modal.contains(active) : false;
    if (e.shiftKey) {
      if (
        !inside ||
        active === first ||
        active === modal ||
        active === modal.querySelector?.(".servant-modal-content")
      ) {
        e.preventDefault();
        focusNoScroll(last);
      }
    } else if (!inside || active === last) {
      e.preventDefault();
      focusNoScroll(first);
    }
  },
};

export function bindClickableItem(item, onActivate) {
  item.setAttribute("role", "button");
  item.setAttribute("tabindex", "0");
  item.addEventListener("click", onActivate);
  item.addEventListener("keydown", (e) => {
    if (e.key === "Enter" || e.key === " ") {
      if (e.key === " ") e.preventDefault();
      onActivate(e);
    }
  });
}
