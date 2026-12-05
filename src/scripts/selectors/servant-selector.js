import { ServantData } from "../data.js";
import { DEBOUNCE_MS } from "../constants.js";
import { ServantSort, ServantFilters } from "../domain.js";
import { FilterModalController } from "../filter-sections.js";
import { DOMFactory, debounce } from "../presentation.js";
import { MAX_SEARCH, ModalFocus, bindClickableItem, revealModalWithStyles, cancelModalReveal } from "./modal-a11y.js";
import { createVirtualGrid } from "./virtual-grid.js";

/* ============================================
   SERVANT SELECTOR MODAL
   ============================================ */
export const ServantSelector = {
  activeSlotIndex: null,
  pendingSlot: false,
  _skipAscension: false,
  _multi: false,
  _selectedIds: new Set(),
  classFilters: [],
  /* Set by a Grand Duel quest: the party is limited to these class ids, so the grid is pre-filtered to
     them and the class row offers nothing outside them — greyed, never absent. null = no bound. */
  lockedClasses: null,
  rarityFilters: [],
  /* The other four Filter Settings rows. Like class and rarity they are kept across a close and a reopen
     for the page, are never saved, and are ANDed with it by ServantFilters.match. */
  groupClassFilters: [],
  aliFilters: [],
  subAliFilters: [],
  subAttrFilters: [],
  genderFilters: [],
  _searchQuery: "",
  /* Sort sits with the rest of the picker row: kept for the page, blank after a refresh, and never saved. */
  sortBy: "id",
  sortOrder: "asc",
  _callbacks: null,
  _virtualGrid: null,

  _listenersBound: false,

  _bindFilterModalEvents() {
    const bind = (id, fn) => {
      const el = document.getElementById(id);
      if (el) el.addEventListener("click", fn);
    };
    bind("servantPickerFilterBtn", () => this._openFilterModal());
    bind("servantFilterModalClose", () => this._cancelFilterModal());
    bind("servantFilterDefaultBtn", () => this._defaultFilterModal());
    bind("servantFilterSelectAllBtn", () => this._selectAllFilterModal());
    bind("servantFilterCancelBtn", () => this._cancelFilterModal());
    bind("servantFilterOkBtn", () => this._okFilterModal());
  },

  _bindFooterEvents() {
    const bind = (id, fn) => {
      const el = document.getElementById(id);
      if (el) el.addEventListener("click", fn);
    };
    bind("servantModalDefaultBtn", () => this._defaultMulti());
    bind("servantModalSelectAllBtn", () => this._selectAllMulti());
    bind("servantModalCancelBtn", () => this.close());
    bind("servantModalOkBtn", () => this._okMulti());
  },

  _bindSearchAndSort() {
    const searchInput = document.getElementById("servantPickerSearch");
    if (searchInput) {
      const debounced = debounce((q) => {
        this._searchQuery = q.slice(0, MAX_SEARCH);
        this.filter();
      }, DEBOUNCE_MS);
      searchInput.addEventListener("input", (e) => debounced(e.target.value));
    }
    const sortSelect = document.getElementById("servantPickerSortBy");
    if (sortSelect) {
      sortSelect.addEventListener("change", () => {
        this.sortBy = sortSelect.value;
        sortSelect.blur();
        this.filter();
      });
    }
  },

  _bindOrderAndModal() {
    const orderBtn = document.getElementById("servantPickerSortOrder");
    if (orderBtn) {
      orderBtn.addEventListener("click", () => {
        this.sortOrder = this.sortOrder === "asc" ? "desc" : "asc";
        this._paintSortOrder();
        this.filter();
      });
      this._paintSortOrder();
    }
    const closeBtn = document.getElementById("servantModalClose");
    if (closeBtn) closeBtn.addEventListener("click", () => this.close());
    document.addEventListener("keydown", (e) => this._handleKeydown(e));
  },

  _handleKeydown(e) {
    if (e.key !== "Escape") return;
    const subModal = document.getElementById("servantFilterModal");
    if (subModal?.classList.contains("open")) {
      this._cancelFilterModal();
      return;
    }
    const ascModal = document.getElementById("ascensionModal");
    if (ascModal?.classList.contains("open")) {
      AscensionSelector.close();
      return;
    }
    const modal = document.getElementById("servantModal");
    if (modal?.classList.contains("open")) {
      this.close();
    }
  },

  // Called by both the Bond tab and the Bond Gain CE's Servant Select sub-tab: the modal is
  // shared, and its close controls must work whichever tab opens it first.
  init() {
    if (this._listenersBound) return;
    this._listenersBound = true;
    this._bindFilterModalEvents();
    this._bindFooterEvents();
    this._bindSearchAndSort();
    this._bindOrderAndModal();
  },

  _paintSortOrder() {
    const btn = document.getElementById("servantPickerSortOrder");
    if (!btn) return;
    const isDesc = this.sortOrder === "desc";
    const label = isDesc ? "Sort descending" : "Sort ascending";
    btn.dataset.order = this.sortOrder;
    btn.setAttribute("aria-label", label);
    btn.setAttribute("title", label);
    const icon = btn.querySelector(".cefilter-sort-order-icon");
    if (icon) icon.textContent = isDesc ? "▼" : "▲";
  },

  _resolveLockChanged(newLock) {
    if ((this.lockedClasses === null) !== (newLock === null)) return true;
    if (!this.lockedClasses || !newLock) return false;
    return this.lockedClasses.length !== newLock.length || !this.lockedClasses.every((id, i) => id === newLock[i]);
  },

  open(slotIndex, pending = false, callbacks = null, options = {}) {
    this.activeSlotIndex = slotIndex;
    this.pendingSlot = pending;
    this._callbacks = callbacks;
    // The Servant Select sub-tab unions every ascension's traits, so it never needs an ascension pick.
    this._skipAscension = options.skipAscension === true;
    // Multi keeps the modal open and marks items like the CE picker does.
    this._multi = options.multi === true;
    this._selectedIds = new Set(this._multi ? options.selected : []);
    const footer = document.getElementById("servantModalFooter");
    if (footer) footer.hidden = !this._multi;
    const newLock = Array.isArray(options.lockClasses) && options.lockClasses.length ? options.lockClasses : null;
    if (this._resolveLockChanged(newLock)) this.resetFilters();
    this.lockedClasses = newLock;
    this.syncPickerControls();
    const modal = document.getElementById("servantModal");
    if (modal) {
      revealModalWithStyles(modal, () => {
        modal.classList.add("open");
        this.renderGrid(this.getFilteredServants());
        ModalFocus.open(modal);
      });
    } else {
      this.renderGrid(this.getFilteredServants());
    }
  },

  resetFilters() {
    this.classFilters = [];
    this.rarityFilters = [];
    this.groupClassFilters = [];
    this.aliFilters = [];
    this.subAliFilters = [];
    this.subAttrFilters = [];
    this.genderFilters = [];
    this.draftFilters = null;
    this._searchQuery = "";
    const searchInput = document.getElementById("servantPickerSearch");
    if (searchInput) searchInput.value = "";
    const modal = document.getElementById("servantModal");
    if (modal && modal.classList.contains("open")) {
      this.syncPickerControls();
      this.filter();
    }
  },

  close() {
    // If this was a pending add and no servant was picked, remove the slot
    if (this.pendingSlot && this.activeSlotIndex !== null) {
      this._callbacks?.onPendingRemove?.(this.activeSlotIndex);
    }
    // Sub-modals belong to this one: never leave them sitting over the tab behind.
    const subModal = document.getElementById("servantFilterModal");
    if (subModal) {
      subModal.classList.remove("open");
      ModalFocus.close(subModal, { restore: false });
    }
    const ascModal = document.getElementById("ascensionModal");
    if (ascModal) {
      ascModal.classList.remove("open");
      ModalFocus.close(ascModal, { restore: false });
    }
    const modal = document.getElementById("servantModal");
    if (modal) {
      cancelModalReveal(modal);
      modal.classList.remove("open");
      ModalFocus.close(modal);
    }
    this._virtualGrid?.destroy();
    const footer = document.getElementById("servantModalFooter");
    if (footer) footer.hidden = true;
    this.activeSlotIndex = null;
    this.pendingSlot = false;
  },

  _defaultMulti() {
    this._selectedIds.clear();
    const items = document.querySelectorAll("#servantPickerGrid .servant-picker-item.selected");
    items.forEach((item) => item.classList.remove("selected"));
  },

  _selectAllMulti() {
    const filtered = this.getFilteredServants();
    filtered.forEach((s) => this._selectedIds.add(s.id));
    const items = document.querySelectorAll("#servantPickerGrid .servant-picker-item");
    items.forEach((item) => item.classList.add("selected"));
  },

  _okMulti() {
    this._callbacks?.onApply?.([...this._selectedIds]);
    this.close();
  },

  _handleMultiItemClick(item, servantId) {
    if (this._selectedIds.has(servantId)) {
      this._selectedIds.delete(servantId);
      item.classList.remove("selected");
    } else {
      this._selectedIds.add(servantId);
      item.classList.add("selected");
    }
    if (!this._callbacks?.onApply) {
      this._callbacks?.onToggle?.(this.activeSlotIndex, servantId, this._selectedIds.has(servantId));
    }
  },

  _handleSingleItemClick(servant) {
    const wasPending = this.pendingSlot;
    if (servant.hasAscensions && !this._skipAscension) {
      const idx = this.activeSlotIndex;
      AscensionSelector.open(servant, idx, this._callbacks, {
        pending: wasPending,
        pickerOptions: {
          lockClasses: this.lockedClasses,
          skipAscension: this._skipAscension,
          multi: this._multi,
          selected: this._selectedIds,
        },
      });
    } else {
      this.pendingSlot = false;
      this._callbacks?.onSelect?.(this.activeSlotIndex, servant.id, null);
      this.close();
    }
  },

  _buildPickerImg(servant) {
    if (servant.altImage) {
      return DOMFactory.createSwapImg({
        src: servant.image,
        altSrc: servant.altImage,
        attrs: { alt: servant.name },
        fallbackId: servant.id,
      });
    }
    const img = DOMFactory.createLazyImg(servant.image, null, { alt: servant.name });
    DOMFactory.addAscensionFallback(img, servant.id);
    return img;
  },

  _createGridItem(servant, index, total) {
    const classes = this._multi
      ? ["servant-picker-item", "ce-filter-picker-item", ...(this._selectedIds.has(servant.id) ? ["selected"] : [])]
      : "servant-picker-item";
    const item = DOMFactory.el("div", classes);
    if (this._multi) DOMFactory.appendCheckMark(item);
    item.appendChild(this._buildPickerImg(servant));
    const name = DOMFactory.el("div", "servant-picker-name");
    DOMFactory.fillSwapName(name, servant.name, servant.altName);
    item.appendChild(name);
    bindClickableItem(item, () =>
      this._multi ? this._handleMultiItemClick(item, servant.id) : this._handleSingleItemClick(servant),
    );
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

  renderGrid(servants) {
    const grid = document.getElementById("servantPickerGrid");
    if (!grid) return;
    if (this._virtualGrid && this._virtualGrid.container !== grid) {
      this._virtualGrid.destroy();
      this._virtualGrid = null;
    }
    if (!this._virtualGrid) {
      this._virtualGrid = createVirtualGrid({
        container: grid,
        itemHeight: 136,
        renderItem: (servant, index, total) => this._createGridItem(servant, index, total),
      });
    }
    this._virtualGrid.setItems(servants);
  },

  filter() {
    this.renderGrid(this.getFilteredServants());
  },

  getFilteredServants() {
    let result = ServantData.servants;
    const query = this._searchQuery.toLowerCase().trim();
    if (query) {
      result = result.filter((s) =>
        s._search
          ? s._search.includes(query)
          : s.id.toLowerCase().includes(query) ||
            ServantData.getAllNames(s.id).some((n) => n.toLowerCase().includes(query)),
      );
    }
    const matcher = ServantFilters.compile(this);
    result = result.filter((s) => matcher(ServantData.getAllTraitSet(s.id)));
    return ServantSort.sorted(result, this.sortBy, this.sortOrder);
  },

  /* The controls live in the page, so an open() only reads the player's row back into them. What it does
     rebuild is the two rows the filter sub-modal shows: a Grand Duel group decides which classes exist
     there, and a pick made while another quest was active must not show as active now. */
  syncPickerControls() {
    const searchInput = document.getElementById("servantPickerSearch");
    if (searchInput) searchInput.value = this._searchQuery;

    /* A Grand Duel choice that names exactly one class has nothing to sort by class — that class is the
       whole party, and the class row can only ever show it greyed but selectable-in-effect — so the option
       goes grey and a remembered "class" sort falls back to ID. The three Extra groups span several
       classes, so theirs stay usable. */
    const singleClass = Boolean(this.lockedClasses) && this.lockedClasses.length === 1;
    const sortSelect = document.getElementById("servantPickerSortBy");
    if (sortSelect) {
      const classOption = sortSelect.querySelector('option[value="class"]');
      if (classOption) {
        if (singleClass) classOption.setAttribute("disabled", "");
        else classOption.removeAttribute("disabled");
      }
      if (singleClass && this.sortBy === "class") this.sortBy = "id";
      sortSelect.value = this.sortBy;
    }
    this._paintSortOrder();

    this._renderFilterRows();
  },

  /* The six rows, rebuilt on every open so what shows as active is what is in force for the quest that
     opened the picker. The class row is always built: outside the group or the quest's lock its chips are
     greyed rather than absent, so the row cannot be escaped by a stale pick and comes back whole when the
     group is cleared. */
  _renderFilterRows(customFilters = null) {
    const filterState = customFilters || this.draftFilters || this;
    const toggle = (key) => (ids) => {
      if (this.draftFilters) {
        this.draftFilters[key] = ids;
        if (key === "groupClassFilters") {
          this._renderFilterRows(this.draftFilters);
        }
      } else {
        this[key] = ids;
        this.filter();
      }
    };

    FilterModalController.renderStandardRows("servant", filterState, toggle, {
      lockedClasses: this.lockedClasses,
    });
  },

  _openFilterModal() {
    const subModal = document.getElementById("servantFilterModal");
    if (!subModal) return;
    this.draftFilters = FilterModalController.clone(this);
    this._renderFilterRows(this.draftFilters);
    subModal.classList.add("open");
    ModalFocus.open(subModal);
  },

  _cancelFilterModal() {
    this.draftFilters = null;
    this._renderFilterRows();
    const subModal = document.getElementById("servantFilterModal");
    if (subModal) {
      subModal.classList.remove("open");
      ModalFocus.close(subModal);
    }
  },

  _okFilterModal() {
    if (this.draftFilters) {
      Object.assign(this, this.draftFilters);
      this.draftFilters = null;
    }
    this.filter();
    const subModal = document.getElementById("servantFilterModal");
    if (subModal) {
      subModal.classList.remove("open");
      ModalFocus.close(subModal);
    }
  },

  _defaultFilterModal() {
    if (!this.draftFilters) return;
    this.draftFilters = FilterModalController.createInitial();
    this._renderFilterRows(this.draftFilters);
  },

  _selectAllFilterModal() {
    if (!this.draftFilters) return;
    this.draftFilters = FilterModalController.selectAll({}, (res) => {
      const scope = ServantFilters.rowScope(res.groupClassFilters, this.lockedClasses);
      if (scope) res.classFilters = res.classFilters.filter((id) => scope.includes(id));
    });
    this._renderFilterRows(this.draftFilters);
  },
};

/* ============================================
   ASCENSION SELECTOR MODAL
   ============================================ */
export const AscensionSelector = {
  servant: null,
  slotIndex: null,
  _callbacks: null,
  _options: null,

  init() {
    const closeBtn = document.getElementById("ascensionModalClose");

    if (closeBtn) {
      closeBtn.addEventListener("click", () => this.close());
    }

    document.addEventListener("keydown", (e) => {
      const modal = document.getElementById("ascensionModal");
      const parentModal = document.getElementById("servantModal");
      if (e.key !== "Escape" || !modal?.classList.contains("open")) return;
      if (!parentModal?.classList.contains("open")) {
        this.close();
      }
    });
  },

  open(servant, slotIndex, callbacks = null, options = null) {
    this.servant = servant;
    this.slotIndex = slotIndex;
    this._callbacks = callbacks;
    this._options = options || {};
    const modal = document.getElementById("ascensionModal");
    const title = document.getElementById("ascensionModalTitle");

    if (title) title.textContent = servant.name;
    this.renderGrid();
    if (modal) {
      modal.classList.add("open");
      ModalFocus.open(modal);
    }
  },

  close() {
    const modal = document.getElementById("ascensionModal");
    if (modal) {
      modal.classList.remove("open");
      ModalFocus.close(modal);
    }
    this.servant = null;
    this.slotIndex = null;
    this._options = null;
    this._callbacks = null;
  },

  back() {
    this.close();
  },

  _createAscensionItem(asc) {
    const item = DOMFactory.el("div", "servant-picker-item");
    const labelText = ServantData.getAscensionLabel(this.servant.id, asc);
    const imgSrc = ServantData.getImageForAscension(this.servant.id, asc);
    const img = DOMFactory.createLazyImg(imgSrc, null, { alt: labelText });
    DOMFactory.addSimpleFallback(img, "servant-slot-portrait-fallback", this.servant.id);
    const label = DOMFactory.el("div", "servant-picker-name");
    label.textContent = labelText;
    item.appendChild(img);
    item.appendChild(label);
    bindClickableItem(item, () => {
      ServantSelector.pendingSlot = false;
      this._callbacks?.onSelect?.(this.slotIndex, this.servant.id, asc);
      this.close();
      ServantSelector.close();
    });
    return item;
  },

  renderGrid() {
    const grid = document.getElementById("ascensionPickerGrid");
    if (!grid || !this.servant) return;
    const options = ServantData.getAscensionOptions(this.servant.id);
    const frag = document.createDocumentFragment();
    options.forEach((asc) => frag.appendChild(this._createAscensionItem(asc)));
    grid.replaceChildren(frag);
  },
};
