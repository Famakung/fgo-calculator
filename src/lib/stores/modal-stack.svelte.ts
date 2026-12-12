/**
 * Modal focus stack and background scroll lock.
 *
 * One ordered stack of open dialogs. The topmost owns Escape and Tab, so a detail modal stacked on
 * top of the changelog keeps the changelog open when Escape closes only the detail. Focus returns to
 * the element that opened a modal when it closes. `bindModalScrollLock` swallows wheel / touchmove
 * gestures outside a modal's own scrolling list so the page behind it stays put.
 */

/** Every modal's own scrolling list; a gesture inside one scrolls the list, elsewhere is swallowed. */
export const MODAL_SCROLL_AREAS =
  ".servant-picker-grid, .cefilter-modal-body, .ceoverlap-scroll, #servantInfoModalBody, .changelog-body";

export interface ModalEntry {
  id: string;
  el: HTMLElement;
  openerEl: HTMLElement | null;
  onClose: () => void;
}

const stack: ModalEntry[] = [];
let _boundDoc: Document | null = null;

const FOCUSABLE_SELECTOR =
  'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';
const TEXT_INPUT_SELECTOR =
  'input[type="search"]:not([disabled]), input[type="text"]:not([disabled]), input:not([type]):not([disabled])';

function focusNoScroll(el: HTMLElement | null | undefined): void {
  if (!el || typeof el.focus !== "function") return;
  try {
    el.focus({ preventScroll: true });
  } catch (_e) {
    el.focus();
  }
}

function isVisibleFocusable(el: HTMLElement): boolean {
  if (!el || (el as HTMLButtonElement).disabled) return false;
  if (el.hidden || el.closest?.("[hidden]")) return false;
  if (typeof el.getClientRects === "function" && el.getClientRects().length === 0) return false;
  if (typeof window !== "undefined" && typeof window.getComputedStyle === "function") {
    const style = window.getComputedStyle(el);
    if (style && (style.display === "none" || style.visibility === "hidden")) return false;
  }
  return true;
}

function getFocusableElements(modal: HTMLElement): HTMLElement[] {
  if (!modal || typeof modal.querySelectorAll !== "function") return [];
  return [...modal.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)].filter(isVisibleFocusable);
}

function focusModalContainer(modal: HTMLElement): void {
  const container = modal.querySelector<HTMLElement>(".servant-modal-content") || modal;
  if (!container) return;
  if (!container.hasAttribute("tabindex")) container.setAttribute("tabindex", "-1");
  focusNoScroll(container);
}

function focusModalInitial(modal: HTMLElement): void {
  if (!modal) return;
  const textInputs =
    typeof modal.querySelectorAll === "function"
      ? [...modal.querySelectorAll<HTMLElement>(TEXT_INPUT_SELECTOR)].filter(isVisibleFocusable)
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

function _top(): ModalEntry | null {
  return stack.length > 0 ? stack[stack.length - 1] : null;
}

/* True only while this modal is the topmost open one: a modal stacked above it owns Escape and Tab. */
function _isTop(id: string): boolean {
  return stack.length > 0 && stack[stack.length - 1].id === id;
}

function _onKeydown(e: KeyboardEvent): void {
  const top = _top();
  if (!top) return;
  if (e.key === "Escape") {
    top.onClose();
    return;
  }
  if (e.key !== "Tab") return;
  const modal = top.el;
  const focusables = getFocusableElements(modal);
  if (focusables.length === 0) {
    e.preventDefault();
    focusModalContainer(modal);
    return;
  }
  const first = focusables[0];
  const last = focusables[focusables.length - 1];
  const active = document.activeElement as HTMLElement | null;
  const inside = typeof modal.contains === "function" ? modal.contains(active) : false;
  if (e.shiftKey) {
    if (!inside || active === first || active === modal || active === modal.querySelector(".servant-modal-content")) {
      e.preventDefault();
      focusNoScroll(last);
    }
  } else if (!inside || active === last) {
    e.preventDefault();
    focusNoScroll(first);
  }
}

function _ensureBound(): void {
  if (typeof document === "undefined" || _boundDoc === document) return;
  if (typeof document.addEventListener !== "function") return;
  _boundDoc = document;
  document.addEventListener("keydown", _onKeydown, { capture: true });
}

export const modalStack = {
  open(entry: ModalEntry): void {
    _ensureBound();
    const idx = stack.findIndex((m) => m.id === entry.id);
    if (idx !== -1) stack.splice(idx, 1);
    stack.push(entry);
    focusModalInitial(entry.el);
  },

  close(id: string, { restoreFocus = true }: { restoreFocus?: boolean } = {}): void {
    const idx = stack.findIndex((m) => m.id === id);
    if (idx === -1) return;
    const [entry] = stack.splice(idx, 1);
    if (restoreFocus && entry.openerEl && entry.openerEl.isConnected) {
      focusNoScroll(entry.openerEl);
    }
  },

  isTop(id: string): boolean {
    return _isTop(id);
  },
};

/**
 * Lock the page behind a modal. Returns a cleanup that removes both listeners, for a Svelte `$effect`.
 * A gesture inside one of `MODAL_SCROLL_AREAS` is left to scroll the list itself.
 */
export function bindModalScrollLock(modal: HTMLElement): () => void {
  const blockBackgroundScroll = (e: Event): void => {
    if (!modal.classList?.contains("open")) return;
    const target = e.target as Element | null;
    if (target?.closest?.(MODAL_SCROLL_AREAS)) return;
    e.preventDefault();
  };
  modal.addEventListener("wheel", blockBackgroundScroll, { passive: false });
  modal.addEventListener("touchmove", blockBackgroundScroll, { passive: false });
  return () => {
    modal.removeEventListener("wheel", blockBackgroundScroll);
    modal.removeEventListener("touchmove", blockBackgroundScroll);
  };
}
