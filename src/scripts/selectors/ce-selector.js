import { CEList } from "../ce-data.js";
import { DOMFactory, CollapsibleFactory } from "../presentation.js";
import { ModalFocus, bindClickableItem, revealModalWithStyles, cancelModalReveal } from "./modal-a11y.js";
import { createVirtualGrid } from "./virtual-grid.js";

/* ============================================
   CE SELECTOR MODAL
   ============================================ */
export const CESelector = {
  activeSlotIndex: null,
  pendingSlot: false,
  _searchQuery: "",
  _callbacks: null,
  _virtualGrid: null,

  init() {
    const closeBtn = document.getElementById("ceModalClose");

    if (closeBtn) {
      closeBtn.addEventListener("click", () => this.close());
    }
    document.addEventListener("keydown", (e) => this._handleKeydown(e));
  },

  _handleKeydown(e) {
    if (e.key !== "Escape") return;
    const subModal = document.getElementById("ceSubModal");
    if (subModal?.classList.contains("open")) {
      CESubSelector.close();
      return;
    }
    const modal = document.getElementById("ceModal");
    if (modal?.classList.contains("open")) {
      this.close();
    }
  },

  open(slotIndex, pending = false, callbacks = null) {
    this.activeSlotIndex = slotIndex;
    this.pendingSlot = pending;
    this._callbacks = callbacks;
    this._searchQuery = "";

    this.buildFilterArea();
    const modal = document.getElementById("ceModal");
    if (modal) {
      revealModalWithStyles(modal, () => {
        modal.classList.add("open");
        this.renderGrid(CEList);
        ModalFocus.open(modal);
      });
    } else {
      this.renderGrid(CEList);
    }
  },

  close() {
    if (this.pendingSlot && this.activeSlotIndex !== null) {
      this._callbacks?.onPendingRemove?.(this.activeSlotIndex);
    }
    const subModal = document.getElementById("ceSubModal");
    if (subModal) {
      subModal.classList.remove("open");
      ModalFocus.close(subModal, { restore: false });
    }
    const modal = document.getElementById("ceModal");
    if (modal) {
      cancelModalReveal(modal);
      modal.classList.remove("open");
      ModalFocus.close(modal);
    }
    this._virtualGrid?.destroy();
    this.activeSlotIndex = null;
    this.pendingSlot = false;
  },

  _createCEItem(ce, index, total) {
    const item = DOMFactory.el("div", "servant-picker-item");

    const img = DOMFactory.createLazyImg(ce.image, null, { alt: ce.name });
    DOMFactory.addSimpleFallback(img, "servant-slot-portrait-fallback", ce.id);

    const name = DOMFactory.el("div", "servant-picker-name");
    name.textContent = ce.name;
    item.appendChild(img);
    item.appendChild(name);

    bindClickableItem(item, () => {
      if (ce.isGroup) {
        const idx = this.activeSlotIndex;
        CESubSelector.open(ce, idx, this._callbacks);
        return;
      }
      this.pendingSlot = false;
      this._callbacks?.onSelect?.(this.activeSlotIndex, ce.id, null);
      this.close();
    });

    /* The interactive item is a button, and aria-setsize/aria-posinset are only valid on listitem, so the
       list semantics live on a wrapper cell. */
    const cell = DOMFactory.el("div", "servant-picker-listitem", {
      role: "listitem",
      "aria-setsize": String(total),
      "aria-posinset": String(index + 1),
    });
    cell.appendChild(item);
    return cell;
  },

  renderGrid(ces) {
    const grid = document.getElementById("cePickerGrid");
    if (!grid) return;
    if (this._virtualGrid && this._virtualGrid.container !== grid) {
      this._virtualGrid.destroy();
      this._virtualGrid = null;
    }
    if (!this._virtualGrid) {
      this._virtualGrid = createVirtualGrid({
        container: grid,
        itemHeight: 136,
        renderItem: (ce, index, total) => this._createCEItem(ce, index, total),
      });
    }
    this._virtualGrid.setItems(ces);
  },

  filter() {
    const q = this._searchQuery.toLowerCase().trim();
    if (!q) {
      this.renderGrid(CEList);
      return;
    }
    const filtered = CEList.filter((c) =>
      c._search ? c._search.includes(q) : c.id.toLowerCase().includes(q) || c.name.toLowerCase().includes(q),
    );
    this.renderGrid(filtered);
  },

  buildFilterArea() {
    const container = document.getElementById("ceFilterArea");
    if (!container) return;
    CollapsibleFactory.populateFilterArea(container, this._searchQuery, (query) => {
      this._searchQuery = query;
      this.filter();
    });
  },
};

/* ============================================
   CE SUB-SELECTOR (GROUP OPTIONS)
   ============================================ */
export const CESubSelector = {
  groupCE: null,
  activeSlotIndex: null,
  _callbacks: null,
  _selected: false,

  init() {
    const closeBtn = document.getElementById("ceSubModalClose");

    if (closeBtn) {
      closeBtn.addEventListener("click", () => this.close());
    }

    document.addEventListener("keydown", (e) => {
      const modal = document.getElementById("ceSubModal");
      const parentModal = document.getElementById("ceModal");
      if (e.key !== "Escape" || !modal?.classList.contains("open")) return;
      if (!parentModal?.classList.contains("open")) {
        this.close();
      }
    });
  },

  open(groupCE, slotIndex, callbacks = null) {
    this.groupCE = groupCE;
    this.activeSlotIndex = slotIndex;
    this._callbacks = callbacks;
    this._selected = false;
    const modal = document.getElementById("ceSubModal");
    const title = document.getElementById("ceSubModalTitle");

    if (title) title.textContent = groupCE.name;
    this.renderGrid();
    if (modal) {
      modal.classList.add("open");
      ModalFocus.open(modal);
    }
  },

  close() {
    const modal = document.getElementById("ceSubModal");
    if (modal) {
      modal.classList.remove("open");
      ModalFocus.close(modal);
    }
    this.groupCE = null;
    this.activeSlotIndex = null;
    this._callbacks = null;
    this._selected = false;
  },

  back() {
    this.close();
  },

  _createSubItem(opt) {
    const item = DOMFactory.el("div", "servant-picker-item");
    const img = DOMFactory.createLazyImg(opt.image, null, { alt: opt.name });
    DOMFactory.addSimpleFallback(img, "servant-slot-portrait-fallback", opt.id);
    const label = DOMFactory.el("div", "servant-picker-name");
    const colonIdx = opt.name.indexOf(": ");
    label.textContent = colonIdx !== -1 ? opt.name.substring(colonIdx + 2) : opt.name;
    item.appendChild(img);
    item.appendChild(label);
    bindClickableItem(item, () => {
      this._selected = true;
      CESelector.pendingSlot = false;
      this._callbacks?.onSelect?.(this.activeSlotIndex, this.groupCE.id, opt.id);
      this.close();
      CESelector.close();
    });
    return item;
  },

  renderGrid() {
    const grid = document.getElementById("ceSubPickerGrid");
    if (!grid || !this.groupCE) return;
    const options = this.groupCE.options || [];
    const frag = document.createDocumentFragment();
    options.forEach((opt) => frag.appendChild(this._createSubItem(opt)));
    grid.replaceChildren(frag);
  },
};
