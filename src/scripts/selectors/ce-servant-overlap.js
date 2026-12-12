import { ServantData } from "../data.js";
import { ServantFilters } from "../domain.js";
import { FilterModalController } from "../filter-sections.js";
import { DOMFactory } from "../presentation.js";
import { ComboCardRenderer } from "../combo-card-renderer.js";
import { ModalFocus } from "./modal-a11y.js";
import { isTabStylesheetLoaded, loadTabStylesheet } from "../tab-styles.js";
import { computeServantOverlapGroups, cancelComboCompute } from "../workers/combo-client.js";

/* ============================================
   CE SERVANT OVERLAP MODAL
   ============================================ */

export const CEServantOverlap = {
  _modal: null,
  _subModal: null,
  _getCEMatches: null,
  _groups: [],
  _listenersBound: false,
  _overlapRequestId: 0,
  draftFilters: null,
  filterState: {
    rarityFilters: [],
    classFilters: [],
    groupClassFilters: [],
    aliFilters: [],
    subAliFilters: [],
    subAttrFilters: [],
    genderFilters: [],
  },

  init(getCEMatches) {
    if (this._listenersBound) {
      this._getCEMatches = getCEMatches;
      return;
    }
    this._listenersBound = true;

    const modal = document.getElementById("ceOverlapModal");
    const closeBtn = document.getElementById("ceOverlapClose");
    const subModal = document.getElementById("ceOverlapFilterModal");
    const subCloseBtn = document.getElementById("ceOverlapFilterModalClose");
    const filterBtn = document.getElementById("ceOverlapFilterBtn");

    if (closeBtn) {
      closeBtn.addEventListener("click", () => this.close());
    }
    if (filterBtn) {
      filterBtn.addEventListener("click", () => this._openFilterModal());
    }
    if (subCloseBtn) {
      subCloseBtn.addEventListener("click", () => this._cancelFilterModal());
    }

    const defaultBtn = document.getElementById("ceOverlapFilterDefaultBtn");
    if (defaultBtn) {
      defaultBtn.addEventListener("click", () => this._defaultFilterModal());
    }
    const selectAllBtn = document.getElementById("ceOverlapFilterSelectAllBtn");
    if (selectAllBtn) {
      selectAllBtn.addEventListener("click", () => this._selectAllFilterModal());
    }
    const cancelBtn = document.getElementById("ceOverlapFilterCancelBtn");
    if (cancelBtn) {
      cancelBtn.addEventListener("click", () => this._cancelFilterModal());
    }
    const okBtn = document.getElementById("ceOverlapFilterOkBtn");
    if (okBtn) {
      okBtn.addEventListener("click", () => this._okFilterModal());
    }

    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape") {
        if (this._subModal && this._subModal.classList.contains("open")) {
          this._cancelFilterModal();
          return;
        }
        if (this._modal && this._modal.classList.contains("open")) {
          this.close();
        }
      }
    });

    this._modal = modal;
    this._subModal = subModal;
    this._getCEMatches = getCEMatches;
  },

  _resolveDisplayName(entry) {
    const imgAsc =
      !entry.baseMatchesAll && entry.matchedAscensions && entry.matchedAscensions.length > 0
        ? entry.primaryAscension || entry.matchedAscensions[0]
        : null;
    const name = imgAsc
      ? ServantData.getAscensionName(entry.servant.id, imgAsc) || entry.servant.name
      : entry.servant.name;
    const altName = !imgAsc ? entry.servant.altName : null;
    return { name, altName };
  },

  async open(entry) {
    if (!this._modal || !entry) return;
    const reqId = ++this._overlapRequestId;
    cancelComboCompute();
    const titleEl = document.getElementById("ceOverlapTitle");
    if (titleEl) {
      const { name, altName } = this._resolveDisplayName(entry);
      DOMFactory.fillSwapName(titleEl, name, altName);
    }
    this._groups = [];
    const grid = document.getElementById("ceOverlapGrid");
    if (grid) grid.replaceChildren();
    if (!isTabStylesheetLoaded("modals")) {
      await loadTabStylesheet("modals");
      if (reqId !== this._overlapRequestId) return;
    }
    this._modal.classList.add("open");
    ModalFocus.open(this._modal);

    const allMatches = this._getCEMatches ? this._getCEMatches() : [];
    const { stale, result } = await computeServantOverlapGroups(allMatches, entry);
    if (stale || reqId !== this._overlapRequestId || !this._modal.classList.contains("open")) return;
    this._groups = result || [];
    this.renderGrid();
  },

  close() {
    this._overlapRequestId++;
    cancelComboCompute();
    if (this._subModal) {
      this._subModal.classList.remove("open");
      ModalFocus.close(this._subModal, { restore: false });
    }
    if (this._modal) {
      this._modal.classList.remove("open");
      ModalFocus.close(this._modal);
    }
    /* Release the rendered combo groups and cards while hidden; open() re-fetches and re-renders. */
    this._groups = [];
    const grid = document.getElementById("ceOverlapGrid");
    if (grid) grid.replaceChildren();
  },

  _openFilterModal() {
    if (!this._subModal) return;
    this.draftFilters = FilterModalController.clone(this.filterState);
    this._renderFilterRows(this.draftFilters);
    this._subModal.classList.add("open");
    ModalFocus.open(this._subModal);
  },

  _cancelFilterModal() {
    this.draftFilters = null;
    if (this._subModal) {
      this._subModal.classList.remove("open");
      ModalFocus.close(this._subModal);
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
      const scope = ServantFilters.rowScope(res.groupClassFilters);
      if (scope) res.classFilters = res.classFilters.filter((id) => scope.includes(id));
    });
    this._renderFilterRows(this.draftFilters);
  },

  _okFilterModal() {
    if (this.draftFilters) {
      Object.assign(this.filterState, this.draftFilters);
      this.draftFilters = null;
    }
    if (this._subModal) {
      this._subModal.classList.remove("open");
      ModalFocus.close(this._subModal);
    }
    this.renderGrid();
  },

  _renderFilterRows(customFilters = null) {
    const filterState = customFilters || this.draftFilters || this.filterState;
    const toggle = (key) => (ids) => {
      if (this.draftFilters) {
        this.draftFilters[key] = ids;
        if (key === "groupClassFilters") {
          this._renderFilterRows(this.draftFilters);
        }
      } else {
        this.filterState[key] = ids;
        this.renderGrid();
      }
    };
    FilterModalController.renderStandardRows("ceOverlap", filterState, toggle);
  },

  renderGrid() {
    const grid = document.getElementById("ceOverlapGrid");
    if (!grid) return;
    grid.replaceChildren();

    const matcher = ServantFilters.compile(this.filterState);
    const visibleCards = [];
    (this._groups || []).forEach((group) => {
      const filteredMembers = (group.otherMembers || []).filter((entry) =>
        matcher(ServantData.getEntryTraitSet(entry)),
      );
      if (filteredMembers.length > 0) {
        visibleCards.push({
          ceIds: group.ceIds,
          otherMembers: filteredMembers,
        });
      }
    });

    if (visibleCards.length === 0) {
      const msg = DOMFactory.el("div", "ceoverlap-empty");
      msg.textContent =
        this._groups && this._groups.length > 0
          ? "No other servants match selected filter."
          : "No other servants share these CEs.";
      grid.appendChild(msg);
      return;
    }

    const frag = document.createDocumentFragment();
    visibleCards.forEach((group) => {
      frag.appendChild(this._buildCard(group));
    });
    grid.replaceChildren(frag);
  },

  _buildCard(group) {
    return ComboCardRenderer.buildCard(group, { membersKey: "otherMembers" });
  },
};
