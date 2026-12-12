import { DEBOUNCE_MS, CLASS_GROUPS } from "./constants.js";
import { Validator, ServantFilters } from "./domain.js";
import { FilterSections, FilterModalController } from "./filter-sections.js";
import { ServantData } from "./data.js";
import { CEData, CEById, refreshCELocale } from "./ce-data.js";
import { DOMFactory, debounce } from "./presentation.js";
import { ServantSelect, CEFilterStore } from "./ce-servant-select.js";
import { ceFilterRenderMethods } from "./ce-filter/results-render.js";
import { isTabStylesheetLoaded, loadTabStylesheet } from "./tab-styles.js";
import { onLanguageChange } from "./i18n.js";

/* The #cefilterMode select's option values; a stored mode outside this list is ignored. */
const CE_MODES = ["all", "any", "custom"];

export const CEFilterApp = {
  state: {
    subTab: "ce",
    selectedCEs: [],
    mode: "all",
    searchQuery: "",
    classFilters: [],
    rarityFilters: [],
    /* Class (Group) narrows the class row instead of replacing it; the two alignment rows and the
       sub-attribute row are independent ANDed filters like those two. None of these four are persisted —
       like the rest of the rows, they reset on refresh. */
    groupClassFilters: [],
    aliFilters: [],
    subAliFilters: [],
    subAttrFilters: [],
    genderFilters: [],
    matchCounts: [],
    matchCustomCounts: [],
    sortBy: "id",
    sortOrder: "asc",
    currentPage: 1,
  },

  _allCEMatchesCache: null,
  _lastCEFiltered: null,
  _initialized: false,
  _debouncedRender: null,
  _callbacks: null,

  // The same width staircase as the LCP preload in BaseLayout.astro's head script — keep the two in step.
  _getCols() {
    const w = window.innerWidth;
    return w >= 1120 ? 6 : w >= 940 ? 5 : w >= 760 ? 4 : w >= 580 ? 3 : 2;
  },

  _getPageSize() {
    return this._getCols() * 5;
  },

  init(callbacks) {
    if (this._initialized) return;
    this._initialized = true;
    this._callbacks = callbacks || {};
    this._debouncedRender = debounce(() => this.render(), 50);
    this._loadPicks();

    const addBtn = document.getElementById("cefilterAddBtn");
    const modeSelect = document.getElementById("cefilterMode");
    const sortBySelect = document.getElementById("cefilterSortBy");
    const sortOrderToggle = document.getElementById("cefilterSortOrderToggle");

    if (addBtn) {
      addBtn.addEventListener("click", () => {
        if (this._callbacks.openFilterPicker) this._callbacks.openFilterPicker();
      });
    }

    const clearBtn = document.getElementById("cefilterClearBtn");
    if (clearBtn) clearBtn.addEventListener("click", () => this.clearAllCEs());

    if (modeSelect) {
      modeSelect.value = this.state.mode;
      modeSelect.addEventListener("change", () => {
        this.state.mode = modeSelect.value;
        this.state.currentPage = 1;
        modeSelect.blur();
        this.render();
      });
    }

    if (sortBySelect) {
      sortBySelect.value = this.state.sortBy;
      sortBySelect.addEventListener("change", () => {
        this.state.sortBy = sortBySelect.value;
        this.state.currentPage = 1;
        sortBySelect.blur();
        this.renderResults(this._lastCEFiltered);
      });
    }

    const updateSortOrderUI = () => {
      const isDesc = this.state.sortOrder === "desc";
      if (sortOrderToggle) {
        sortOrderToggle.dataset.order = this.state.sortOrder;
        const label = isDesc ? "Sort descending" : "Sort ascending";
        sortOrderToggle.setAttribute("aria-label", label);
        sortOrderToggle.title = label;
        const iconSpan = sortOrderToggle.querySelector(".cefilter-sort-order-icon");
        if (iconSpan) iconSpan.textContent = isDesc ? "\u25BC" : "\u25B2";
      }
    };

    if (sortOrderToggle) {
      updateSortOrderUI();
      sortOrderToggle.addEventListener("click", () => {
        this.state.sortOrder = this.state.sortOrder === "asc" ? "desc" : "asc";
        updateSortOrderUI();
        this.state.currentPage = 1;
        this.renderResults(this._lastCEFiltered);
      });
    }

    const warmSelectors = () => {
      this._callbacks.warmSelectors?.();
    };
    [addBtn, document.getElementById("cefilterServantAddBtn"), document.getElementById("cefilterResults")].forEach(
      (el) => {
        if (!el) return;
        el.addEventListener("pointerenter", warmSelectors, { once: true });
        el.addEventListener("focusin", warmSelectors, { once: true });
        el.addEventListener("pointerdown", warmSelectors, { once: true });
      },
    );

    // Search input
    const searchInput = document.getElementById("cefilterSearchInput");
    if (searchInput) {
      searchInput.value = this.state.searchQuery || "";
      const debouncedSearch = debounce((query) => {
        this.state.searchQuery = query;
        this.state.currentPage = 1;
        this.render();
      }, DEBOUNCE_MS);
      searchInput.addEventListener("input", (e) => {
        debouncedSearch(e.target.value);
      });
    }

    // Filter modal toggle
    const filterBtn = document.getElementById("cefilterFilterBtn");
    const filterModal = document.getElementById("cefilterFilterModal");
    const filterModalClose = document.getElementById("cefilterFilterModalClose");

    if (filterBtn) {
      filterBtn.addEventListener("click", () => this._openFilterModal());
    }

    if (filterModalClose) {
      filterModalClose.addEventListener("click", () => this._cancelFilterModal());
    }

    if (filterModal) {
      document.addEventListener("keydown", (e) => {
        if (e.key === "Escape" && filterModal.classList.contains("open")) {
          this._cancelFilterModal();
        }
      });
    }

    const defaultBtn = document.getElementById("cefilterFilterDefaultBtn");
    if (defaultBtn) {
      defaultBtn.addEventListener("click", () => this._defaultFilterModal());
    }

    const selectAllBtn = document.getElementById("cefilterFilterSelectAllBtn");
    if (selectAllBtn) {
      selectAllBtn.addEventListener("click", () => this._selectAllFilterModal());
    }

    const cancelBtn = document.getElementById("cefilterFilterCancelBtn");
    if (cancelBtn) {
      cancelBtn.addEventListener("click", () => this._cancelFilterModal());
    }

    const okBtn = document.getElementById("cefilterFilterOkBtn");
    if (okBtn) {
      okBtn.addEventListener("click", () => this._okFilterModal());
    }

    const subtabs = document.getElementById("cefilterSubtabs");
    if (subtabs) {
      subtabs.addEventListener("click", (e) => {
        const btn = e.target.closest(".cefilter-subtab-btn");
        if (btn) this._switchSubTab(btn.dataset.subtab);
      });
    }

    ServantSelect.init({
      getEntries: () => this.computeAllCEMatches(),
      onSelectCE: (ceId) => this.selectCEFromCombo(ceId),
      openServantPicker: (opts) => this._callbacks.openServantPicker?.(opts),
    });

    this._renderFilterRows();

    onLanguageChange(() => {
      refreshCELocale();
      this._renderFilterRows();
      if (this.state.subTab === "ce") this.render();
      else ServantSelect.render();
    });

    // Render immediately (synchronous computation) for faster first paint. Going through
    // _switchSubTab also restores the saved sub-tab — the markup ships with "ce" visible.
    this._switchSubTab(this.state.subTab);
  },

  selectCEFromCombo(ceId) {
    if (!ceId) return;
    if (!this.state.selectedCEs.includes(ceId)) {
      this.state.selectedCEs.push(ceId);
      this.state.currentPage = 1;
    }
    // _switchSubTab renders, so the CE side paints once with the new selection.
    this._switchSubTab("ce");
  },

  /* Changelog new-CE jump: clear whatever was picked and select exactly this one CE, then show it.
     _switchSubTab renders, so the CE side paints once with the new selection (like selectCEFromCombo). */
  selectSingleCE(ceId) {
    const id = String(ceId);
    if (!CEById.has(id)) return false;
    this.state.selectedCEs = [id];
    this.state.currentPage = 1;
    this._switchSubTab("ce");
    return true;
  },

  _switchSubTab(sub) {
    if (sub !== "ce" && sub !== "servant") return;
    const changed = this.state.subTab !== sub;
    this.state.subTab = sub;
    // The head script sets this before the body parses; keep it in step with the panels' `hidden`.
    document.documentElement.dataset.subtab = sub;
    // init() calls this on the saved value, so only a real change is worth a write.
    if (changed) CEFilterStore.write({ subTab: sub });

    document.querySelectorAll(".cefilter-subtab-btn").forEach((btn) => {
      const active = btn.dataset.subtab === sub;
      btn.classList.toggle("active", active);
      btn.setAttribute("aria-pressed", active ? "true" : "false");
    });

    // Each sub-tab owns one panel in the controls card and one in the results card.
    ["ce", "servant"].forEach((name) => {
      document.querySelectorAll(`.cefilter-subpanel[data-subpanel="${name}"]`).forEach((panel) => {
        panel.hidden = name !== sub;
      });
    });

    if (sub === "ce") this.render();
    else ServantSelect.render();
  },

  render() {
    /* Every pick change ends in render(), so this is the only save point — the list is also mutated
       from main.js (picker onApply) and from card badges, which would each need a call otherwise. */
    this._saveState();
    this.renderChips();
    this.buildCustomCountFilter();

    const allMatches = this.computeAllCEMatches();
    this._finishRender(allMatches);
  },

  /* Picks plus the match mode: mode alone would restore chips under "any" that the user left
     filtered by "all". matchCustomCounts, class/rarity filters, search and paging still reset. */
  _saveState() {
    CEFilterStore.write({ cePicks: this.state.selectedCEs, ceMode: this.state.mode });
  },

  _loadPicks() {
    const stored = CEFilterStore.read();
    const rawPicks = Array.isArray(stored.cePicks) ? stored.cePicks.map((id) => CEData.migrateId(id)) : [];
    this.state.selectedCEs = Validator.validatePicks(rawPicks).filter((id) => CEById.has(id));
    this.state.mode = CE_MODES.includes(stored.ceMode) ? stored.ceMode : this.state.mode;
    this.state.subTab = stored.subTab === "servant" ? "servant" : "ce";
  },

  _hydrateMatchResults({ results, index }) {
    results.forEach((entry) => {
      if (!(entry.matchingCEIds instanceof Set)) {
        entry.matchingCEIds = new Set(entry.matchingCEIds);
      }
    });
    this._allCEMatchesCache = results;
    this._ceMatchEntriesIndex = {};
    for (const ceId in index) {
      this._ceMatchEntriesIndex[ceId] = index[ceId] instanceof Set ? index[ceId] : new Set(index[ceId]);
    }
    return results;
  },

  _finishRender(allMatches) {
    const ceFiltered = this.filterByCEs(allMatches);
    this._lastCEFiltered = ceFiltered;
    this.renderResults(ceFiltered);
  },

  /* Search, then every Filter Settings row at once: a row with nothing selected is no filter, and a row
     with something selected must be met by the traits of the ascension this card actually shows. */
  _applyFilters(entries) {
    let filtered = entries;
    const query = (this.state.searchQuery || "").toLowerCase().trim();
    if (query) {
      filtered = filtered.filter((s) =>
        s.servant._search
          ? s.servant._search.includes(query)
          : s.servant.id.toLowerCase().includes(query) ||
            s.servant.name.toLowerCase().includes(query) ||
            ServantData.getAllNames(s.servant.id).some((n) => n.toLowerCase().includes(query)),
      );
    }
    const matcher = ServantFilters.compile(this.state);
    return filtered.filter((s) => matcher(ServantData.getEntryTraitSet(s)));
  },

  _computeAvail(base) {
    const avail = {
      class: new Set(),
      rarity: new Set(),
      ali: new Set(),
      subAli: new Set(),
      subAttr: new Set(),
      gender: new Set(),
      count: new Set(),
    };
    (base || []).forEach((entry) => {
      avail.count.add(entry.matchingCEs.length);
      let hasGBE = false;
      this._traitsOf(entry).forEach((t) => {
        if (t.startsWith("01")) avail.class.add(t);
        else if (t.startsWith("04")) avail.rarity.add(t);
        else if (t.startsWith("00")) avail.gender.add(t);
        else if (t.startsWith("02")) avail.subAttr.add(t);
        else if (t === "0300" || t === "0301" || t === "0302") avail.ali.add(t);
        else if (ServantFilters.GBE.includes(t)) {
          avail.subAli.add(t);
          hasGBE = true;
        }
      });
      if (!hasGBE) avail.subAli.add(ServantFilters.SUB_ALI_OTHER);
    });
    return avail;
  },

  /* The eight modal sections, in modal order, on the page the results grid is showing.
     Renders only when the filter modal is actually open. */
  _renderFilterRows(customFilters = null) {
    const filterModal = document.getElementById("cefilterFilterModal");
    if (!filterModal || (!filterModal.classList.contains("open") && !customFilters)) return;

    const filterState = customFilters || this.draftFilters || this.state;
    const base = this._lastCEFiltered || [];
    const avail = this._computeAvail(base);

    const toggle = (key) => (ids) => {
      if (this.draftFilters) {
        this.draftFilters[key] = ids;
        if (key === "groupClassFilters") {
          this._renderFilterRows(this.draftFilters);
        }
      } else {
        this.state[key] = ids;
        this.state.currentPage = 1;
        this._debouncedRender();
      }
    };

    FilterModalController.renderStandardRows("cefilter", filterState, toggle, { avail });

    const maxCeCount = Math.max(5, ...(this._allCEMatchesCache || []).map((r) => r.matchingCEs.length));
    const ceCountChips = [];
    for (let n = 0; n <= maxCeCount; n++) {
      ceCountChips.push({ id: n, value: n, label: n + " CE", count: true });
    }
    const hasCount = (chip) => avail.count.size === 0 || avail.count.has(chip.id);
    FilterSections.renderRow(
      document.getElementById("cefilterMatchCount"),
      ceCountChips,
      filterState.matchCounts,
      toggle("matchCounts"),
      { disabled: (chip) => !hasCount(chip) },
    );
  },

  filterByCEs(results) {
    const selectedCEObjs = this.state.selectedCEs.map((id) => CEById.get(id)).filter((ce) => ce != null);

    if (selectedCEObjs.length === 0) return results;

    const selectedIds = new Set(selectedCEObjs.map((c) => c.id));
    if (this.state.mode === "all") {
      return results.filter((entry) => selectedCEObjs.every((sel) => entry.matchingCEIds.has(sel.id)));
    }
    if (this.state.mode === "any") {
      return results.filter((entry) => entry.matchingCEs.some((m) => selectedIds.has(m.id)));
    }
    // "custom" mode — filter by how many selected CEs match
    const matchCustomCounts = this.state.matchCustomCounts;
    const customCountSet = new Set(matchCustomCounts);
    return results.filter((entry) => {
      const matchedCount = selectedCEObjs.filter((sel) => entry.matchingCEIds.has(sel.id)).length;
      if (matchCustomCounts.length > 0) {
        return customCountSet.has(matchedCount);
      }
      return matchedCount > 0;
    });
  },

  buildCustomCountFilter() {
    const container = document.getElementById("cefilterCustomCount");
    if (!container) return;

    const ceCount = this.state.selectedCEs.length;
    const isCustom = this.state.mode === "custom";

    if (!isCustom || ceCount < 2) {
      container.replaceChildren();
      container.classList.remove("visible");
      this.state.matchCustomCounts = [];
      return;
    }

    container.classList.add("visible");
    container.replaceChildren();

    const maxCount = ceCount;

    // Remove stale selections
    this.state.matchCustomCounts = this.state.matchCustomCounts.filter((n) => n >= 1 && n <= maxCount);

    const selected = new Set(this.state.matchCustomCounts);

    for (let n = 1; n <= maxCount; n++) {
      const btn = DOMFactory.el("div", "ce-count-btn" + (selected.has(n) ? " active" : ""), {
        role: "button",
        tabindex: "0",
        "aria-pressed": String(selected.has(n)),
      });
      btn.textContent = n;
      const toggleCount = () => {
        if (selected.has(n)) {
          selected.delete(n);
        } else {
          selected.add(n);
        }
        this.state.matchCustomCounts = [...selected];
        this.state.currentPage = 1;
        this._debouncedRender();
      };
      btn.addEventListener("click", toggleCount);
      btn.addEventListener("keydown", (e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          toggleCount();
        }
      });
      container.appendChild(btn);
    }
  },

  _openFilterModal() {
    const filterModal = document.getElementById("cefilterFilterModal");
    if (!filterModal) return;
    this.draftFilters = FilterModalController.clone(this.state, ["matchCounts"]);
    this._renderFilterRows(this.draftFilters);
    if (isTabStylesheetLoaded("modals")) {
      filterModal.classList.add("open");
    } else {
      void loadTabStylesheet("modals").then(() => {
        if (this.draftFilters) filterModal.classList.add("open");
      });
    }
  },

  _cancelFilterModal() {
    this.draftFilters = null;
    const filterModal = document.getElementById("cefilterFilterModal");
    if (filterModal) filterModal.classList.remove("open");
  },

  _okFilterModal() {
    if (this.draftFilters) {
      Object.assign(this.state, this.draftFilters);
      this.draftFilters = null;
    }
    this.state.currentPage = 1;
    this.render();
    const filterModal = document.getElementById("cefilterFilterModal");
    if (filterModal) filterModal.classList.remove("open");
  },

  _defaultFilterModal() {
    if (!this.draftFilters) return;
    this.draftFilters = { ...FilterModalController.createInitial(), matchCounts: [] };
    this._renderFilterRows(this.draftFilters);
  },

  _selectAllFilterModal() {
    if (!this.draftFilters) return;
    const base = this._lastCEFiltered || [];
    const avail = this._computeAvail(base);

    this.draftFilters = FilterModalController.selectAll(avail, (res) => {
      const maxCeCount = Math.max(5, ...(this._allCEMatchesCache || []).map((r) => r.matchingCEs.length));
      const allCounts = [];
      for (let n = 0; n <= maxCeCount; n++) allCounts.push(n);
      res.matchCounts = allCounts.filter((n) => avail.count.size === 0 || avail.count.has(n));
    });
    this._renderFilterRows(this.draftFilters);
  },

  /* Bulk empty of the selected CEs — the same contract as ServantSelect.clearAll(): the label
     carries the count, and clearing re-paginates instead of stranding the old page. */
  clearAllCEs() {
    if (this.state.selectedCEs.length === 0) return;
    this.state.selectedCEs = [];
    this.state.currentPage = 1;
    this.render();
  },

  renderChips() {
    const container = document.getElementById("cefilterChips");
    if (!container) return;
    container.replaceChildren();

    const clearBtn = document.getElementById("cefilterClearBtn");
    if (clearBtn) {
      const count = this.state.selectedCEs.length;
      clearBtn.hidden = count === 0;
      clearBtn.textContent = count > 0 ? `Clear all (${count})` : "Clear all";
    }

    if (this.state.selectedCEs.length === 0) {
      return;
    }

    this.state.selectedCEs.forEach((ceId) => {
      const ce = CEById.get(ceId);
      if (!ce) return;

      const chip = DOMFactory.el("div", ["cefilter-chip", "flex-row"]);

      const img = DOMFactory.createLazyImg(ce.thumbImage, null, { alt: ce.name });
      DOMFactory.addSimpleFallback(img, "cefilter-match-badge-fallback", ce.id);
      chip.appendChild(img);

      const removeBtn = DOMFactory.el("button", ["cefilter-chip-remove", "flex-row"], {
        type: "button",
        "aria-label": `Remove ${ce.name}`,
      });
      removeBtn.textContent = "\u2715";
      removeBtn.addEventListener("click", () => {
        this.state.selectedCEs = this.state.selectedCEs.filter((id) => id !== ceId);
        this.state.currentPage = 1;
        this.render();
      });
      chip.appendChild(removeBtn);

      container.appendChild(chip);
    });
  },

  _pruneActiveFilters(avail) {
    if (avail.class?.size > 0) {
      const groups = new Set(CLASS_GROUPS.filter((g) => g.classes.some((id) => avail.class.has(id))).map((g) => g.key));
      this.state.classFilters = this.state.classFilters.filter((id) => avail.class.has(id));
      this.state.groupClassFilters = this.state.groupClassFilters.filter((k) => groups.has(k));
    }
    const prune = (key, set) => {
      if (set?.size > 0) this.state[key] = this.state[key].filter((v) => set.has(v));
    };
    prune("rarityFilters", avail.rarity);
    prune("aliFilters", avail.ali);
    prune("subAliFilters", avail.subAli);
    prune("subAttrFilters", avail.subAttr);
    prune("genderFilters", avail.gender);
    prune("matchCounts", avail.count);
  },

  ...ceFilterRenderMethods,
};
