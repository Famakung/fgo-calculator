import { TraitCEs } from "../ce-data.js";
import { DEBOUNCE_MS } from "../constants.js";
import { DOMFactory, debounce } from "../presentation.js";
import { ModalFocus, bindClickableItem, revealModalWithStyles, cancelModalReveal } from "./modal-a11y.js";

/* ============================================
   BOND GAIN CE PICKER
   ============================================ */
export const CEFilterPicker = {
  tempSelected: new Set(),
  _searchQuery: "",
  _callbacks: null,
  _ceMatchEntries: null,

  init() {
    const modal = document.getElementById("ceFilterModal");
    const closeBtn = document.getElementById("ceFilterModalClose");
    const defaultBtn = document.getElementById("ceFilterDefaultBtn");
    const cancelBtn = document.getElementById("ceFilterCancelBtn");
    const okBtn = document.getElementById("ceFilterOkBtn");

    if (closeBtn) {
      closeBtn.addEventListener("click", () => this.cancel());
    }
    if (defaultBtn) {
      defaultBtn.addEventListener("click", () => this.default());
    }
    if (cancelBtn) {
      cancelBtn.addEventListener("click", () => this.cancel());
    }
    if (okBtn) {
      okBtn.addEventListener("click", () => this.ok());
    }
    if (modal) {
      document.addEventListener("keydown", (e) => {
        if (e.key === "Escape" && modal.classList.contains("open")) {
          this.cancel();
        }
      });
    }

    const searchInput = document.getElementById("ceFilterPickerSearch");
    if (searchInput) {
      const debouncedSearch = debounce((q) => {
        /* A keystroke's debounce can outlive close(); drop it rather than repopulate a hidden grid. */
        if (modal && !modal.classList.contains("open")) return;
        this._searchQuery = q;
        this.filter();
      }, DEBOUNCE_MS);
      searchInput.addEventListener("input", (e) => {
        debouncedSearch(e.target.value);
      });
    }
  },

  open(callbacks = null) {
    this._callbacks = callbacks;
    this.tempSelected = new Set(callbacks?.getSelectedCEs?.() || []);
    this._searchQuery = "";

    const searchInput = document.getElementById("ceFilterPickerSearch");
    if (searchInput) {
      searchInput.value = "";
    }

    const traitCEs = TraitCEs;

    // Use cached CE->entry index from computeAllCEMatches()
    this._callbacks?.getCEMatches?.();
    this._ceMatchEntries = this._callbacks?.getCEMatchEntries?.() || {};

    const modal = document.getElementById("ceFilterModal");
    if (modal) {
      revealModalWithStyles(modal, () => {
        this.renderGrid(traitCEs);
        modal.classList.add("open");
        ModalFocus.open(modal);
      });
    } else {
      this.renderGrid(traitCEs);
    }
  },

  close() {
    const modal = document.getElementById("ceFilterModal");
    if (modal) {
      cancelModalReveal(modal);
      modal.classList.remove("open");
      ModalFocus.close(modal);
    }
    /* Release the ~40 rendered portrait cards and the CE->entry index while hidden; open() rebuilds both. */
    const grid = document.getElementById("ceFilterPickerGrid");
    if (grid) grid.replaceChildren();
    this.tempSelected = new Set();
    this._ceMatchEntries = null;
  },

  cancel() {
    this.close();
  },

  default() {
    this.tempSelected.clear();
    const grid = document.getElementById("ceFilterPickerGrid");
    if (grid) {
      grid.querySelectorAll(".ce-filter-picker-item.selected").forEach((item) => {
        item.classList.remove("selected");
      });
    }
    this.updateNoMatchState();
  },

  ok() {
    this._callbacks?.onApply?.([...this.tempSelected]);
    this.close();
  },

  renderGrid(ces) {
    const grid = document.getElementById("ceFilterPickerGrid");
    if (!grid) return;

    const frag = document.createDocumentFragment();

    ces.forEach((ce) => {
      const isSelected = this.tempSelected.has(ce.id);
      const item = DOMFactory.el("div", "servant-picker-item ce-filter-picker-item" + (isSelected ? " selected" : ""));
      item.dataset.ceId = ce.id;

      DOMFactory.appendCheckMark(item);

      const img = DOMFactory.createLazyImg(ce.image, null, { alt: ce.name });
      DOMFactory.addSimpleFallback(img, "servant-slot-portrait-fallback", ce.id);
      item.appendChild(img);

      const name = DOMFactory.el("div", "servant-picker-name");
      name.textContent = ce.name;
      item.appendChild(name);

      bindClickableItem(item, () => {
        if (this.tempSelected.has(ce.id)) {
          this.tempSelected.delete(ce.id);
          item.classList.remove("selected");
        } else {
          this.tempSelected.add(ce.id);
          item.classList.add("selected");
        }
        this.updateNoMatchState();
      });

      frag.appendChild(item);
    });

    grid.replaceChildren(frag);
    this.updateNoMatchState();
  },

  updateNoMatchState() {
    const selectedIds = [...this.tempSelected];
    const grid = document.getElementById("ceFilterPickerGrid");
    if (!grid) return;

    // Intersect entry indices across all selected CEs
    let intersection = null;
    if (selectedIds.length > 0) {
      for (const selId of selectedIds) {
        const set = this._ceMatchEntries[selId];
        if (!set) {
          intersection = new Set();
          break;
        }
        if (!intersection) {
          intersection = new Set(set);
        } else {
          for (const idx of intersection) {
            if (!set.has(idx)) intersection.delete(idx);
          }
        }
      }
    }

    grid.querySelectorAll(".ce-filter-picker-item").forEach((item) => {
      const ceId = item.dataset.ceId;
      if (this.tempSelected.has(ceId)) {
        item.classList.remove("ce-filter-picker-item--no-match");
        return;
      }
      if (selectedIds.length === 0 || !intersection) {
        item.classList.remove("ce-filter-picker-item--no-match");
        return;
      }
      const entries = this._ceMatchEntries[ceId];
      if (!entries) {
        item.classList.add("ce-filter-picker-item--no-match");
        return;
      }
      const hasOverlap = [...intersection].some((idx) => entries.has(idx));
      item.classList.toggle("ce-filter-picker-item--no-match", !hasOverlap);
    });
  },

  filter() {
    const q = this._searchQuery.toLowerCase().trim();
    const traitCEs = TraitCEs;
    if (!q) {
      this.renderGrid(traitCEs);
      return;
    }
    const filtered = traitCEs.filter((c) =>
      c._search ? c._search.includes(q) : c.id.toLowerCase().includes(q) || c.name.toLowerCase().includes(q),
    );
    this.renderGrid(filtered);
  },
};
