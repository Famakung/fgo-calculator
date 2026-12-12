import { DEBOUNCE_MS, NP_TYPE_FILTERS, NP_EFFECT_FILTERS } from "./constants.js";
import { getLanguage, getServantInfoUrl, onLanguageChange, resolveServantName, t } from "./i18n.js";
import { ServantData, fetchJsonWithRetry } from "./data.js";
import { ServantFilters, ServantSort } from "./servant-filters.js";
import { FilterSections, FilterModalController } from "./filter-sections.js";
import { DOMFactory, createProgressiveLoader, debounce, formatServantNo } from "./presentation.js";
import { dataUrl } from "./asset-url.js";
import { isTabStylesheetLoaded, loadTabStylesheet } from "./tab-styles.js";
import { ModalFocus } from "./selectors/modal-a11y.js";

const INFO_CACHE_MAX = 24;
let _detailModalPromise = null;

function loadDetailModalMethods() {
  return (_detailModalPromise ||= import("./servant-info/detail-modal-loader.js"));
}

/* ============================================
   SERVANT INFO GRID & LIGHTWEIGHT CONTROLLER
   ============================================ */
export const ServantInfoGrid = {
  _portraitLoader: createProgressiveLoader(6),
  state: {
    searchQuery: "",
    classFilters: [],
    rarityFilters: [],
    groupClassFilters: [],
    aliFilters: [],
    subAliFilters: [],
    subAttrFilters: [],
    genderFilters: [],
    npTypeFilters: [],
    npEffectFilters: [],
    sortBy: "id",
    sortOrder: "desc",
    currentPage: 1,
  },

  _initialized: false,
  _lastFiltered: [],
  _draftFilters: null,
  _infoCache: new Map(),
  _activeRequestId: 0,
  _modalOpener: null,
  _modalState: null,
  _detailHelpers: null,

  _getCols() {
    const w = window.innerWidth;
    return w >= 1120 ? 6 : w >= 940 ? 5 : w >= 760 ? 4 : w >= 580 ? 3 : 2;
  },

  _getPageSize() {
    return this._getCols() * 5;
  },

  init() {
    if (this._initialized) return;
    this._initialized = true;

    this._bindControls();
    this._bindFilterModal();
    this._bindDetailModal();
    onLanguageChange(() => {
      this._updateSortDirUI?.();
      this.render();
      const filterModal = document.getElementById("servantInfoFilterModal");
      if (filterModal?.classList.contains("open")) {
        this._renderFilterModalRows?.();
      }
      const detailModal = document.getElementById("servantInfoModal");
      if (detailModal?.classList.contains("open") && this._modalState?.baseServant) {
        void this._openDetailModal(this._modalState.baseServant, this._modalOpener, { preserveOpen: true });
      }
    });
    this.render();
  },

  /* Changelog jump: a row carries only an svtId, so resolve it against the loaded index and reuse
     the card's own open path (which also loads the modal stylesheet and binds the close button).
     An openerEl (the clicked changelog row) is where focus returns on close; without one, the tab. */
  async openById(svtId, openerEl, options) {
    const servant = ServantData.getServant(String(svtId));
    if (!servant) return false;
    await this._openDetailModal(servant, openerEl || document.getElementById("tab-servantinfo"), options);
    return true;
  },

  _bindControls() {
    const searchInput = document.getElementById("servantInfoSearchInput");
    const sortSelect = document.getElementById("servantInfoSortSelect");
    const sortDirBtn = document.getElementById("servantInfoSortDirBtn");

    if (searchInput) {
      searchInput.value = this.state.searchQuery;
      const debouncedSearch = debounce((query) => {
        this.state.searchQuery = query;
        this.state.currentPage = 1;
        this.render();
      }, DEBOUNCE_MS);
      searchInput.addEventListener("input", (e) => debouncedSearch(e.target.value));
    }

    if (sortSelect) {
      sortSelect.value = this.state.sortBy;
      sortSelect.addEventListener("change", () => {
        this.state.sortBy = sortSelect.value;
        this.state.currentPage = 1;
        sortSelect.blur();
        this.render();
      });
    }

    const updateSortDirUI = () => {
      if (!sortDirBtn) return;
      const isDesc = this.state.sortOrder === "desc";
      const label = isDesc ? t("servantInfo.sortDesc") : t("servantInfo.sortAsc");
      sortDirBtn.dataset.order = this.state.sortOrder;
      sortDirBtn.setAttribute("aria-label", label);
      sortDirBtn.title = label;
      const iconSpan = sortDirBtn.querySelector(".cefilter-sort-order-icon");
      if (iconSpan) iconSpan.textContent = isDesc ? "\u25BC" : "\u25B2";
      else sortDirBtn.textContent = isDesc ? "\u25BC" : "\u25B2";
    };

    this._updateSortDirUI = updateSortDirUI;
    if (sortDirBtn) {
      updateSortDirUI();
      sortDirBtn.addEventListener("click", () => {
        this.state.sortOrder = this.state.sortOrder === "asc" ? "desc" : "asc";
        updateSortDirUI();
        this.state.currentPage = 1;
        this.render();
      });
    }
  },

  _bindFilterModal() {
    const filterBtn = document.getElementById("servantInfoFilterBtn");
    const modal = document.getElementById("servantInfoFilterModal");
    const closeBtn = document.getElementById("servantInfoFilterModalClose");
    const defaultBtn = document.getElementById("servantInfoFilterDefaultBtn");
    const selectAllBtn = document.getElementById("servantInfoFilterSelectAllBtn");
    const cancelBtn = document.getElementById("servantInfoFilterCancelBtn");
    const okBtn = document.getElementById("servantInfoFilterOkBtn");

    if (filterBtn) filterBtn.addEventListener("click", () => this._openFilterModal());
    if (closeBtn) closeBtn.addEventListener("click", () => this._cancelFilterModal());
    if (defaultBtn) defaultBtn.addEventListener("click", () => this._defaultFilterModal());
    if (selectAllBtn) selectAllBtn.addEventListener("click", () => this._selectAllFilterModal());
    if (cancelBtn) cancelBtn.addEventListener("click", () => this._cancelFilterModal());
    if (okBtn) okBtn.addEventListener("click", () => this._okFilterModal());
    if (modal) {
      modal.addEventListener("click", (e) => {
        if (e.target === modal) this._cancelFilterModal();
      });
      document.addEventListener("keydown", (e) => {
        if (e.key === "Escape" && modal.classList.contains("open")) {
          this._cancelFilterModal();
        }
      });
    }
  },

  _bindDetailModal() {
    const modal = document.getElementById("servantInfoModal");
    const closeBtn = document.getElementById("servantInfoModalClose");
    if (!modal) return;

    if (closeBtn) closeBtn.addEventListener("click", () => this._closeDetailModal());
    modal.addEventListener("click", (e) => {
      if (e.target === modal) this._closeDetailModal();
    });
    document.addEventListener("keydown", (e) => {
      if (!modal.classList.contains("open")) return;
      const filterModal = document.getElementById("servantInfoFilterModal");
      if (filterModal && filterModal.classList.contains("open")) return;
      if (e.key === "Escape") {
        this._closeDetailModal();
        return;
      }
      if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
        const tag = e.target && e.target.tagName;
        if (tag === "INPUT" || tag === "SELECT" || tag === "TEXTAREA" || (e.target && e.target.isContentEditable)) {
          return;
        }
        const sgCtrl = this._modalState && this._modalState.sgController;
        if (sgCtrl && typeof sgCtrl.step === "function") {
          e.preventDefault();
          sgCtrl.step(e.key === "ArrowRight" ? 1 : -1);
        }
      }
    });
  },

  _openFilterModal() {
    const modal = document.getElementById("servantInfoFilterModal");
    if (!modal) return;
    this._draftFilters = FilterModalController.clone(this.state, ["npTypeFilters", "npEffectFilters"]);
    this._renderFilterRows(this._draftFilters);
    if (isTabStylesheetLoaded("modals")) {
      modal.classList.add("open");
    } else {
      void loadTabStylesheet("modals").then(() => {
        if (this._draftFilters) modal.classList.add("open");
      });
    }
  },

  _cancelFilterModal() {
    this._draftFilters = null;
    const modal = document.getElementById("servantInfoFilterModal");
    if (modal) modal.classList.remove("open");
  },

  _defaultFilterModal() {
    if (!this._draftFilters) return;
    this._draftFilters = { ...FilterModalController.createInitial(), npTypeFilters: [], npEffectFilters: [] };
    this._renderFilterRows(this._draftFilters);
  },

  _selectAllFilterModal() {
    if (!this._draftFilters) return;
    this._draftFilters = FilterModalController.selectAll({}, (res) => {
      const scope = ServantFilters.rowScope(res.groupClassFilters);
      if (scope) res.classFilters = res.classFilters.filter((id) => scope.includes(id));
      res.npTypeFilters = NP_TYPE_FILTERS.map((c) => c.id);
      res.npEffectFilters = NP_EFFECT_FILTERS.map((c) => c.id);
    });
    this._renderFilterRows(this._draftFilters);
  },

  _okFilterModal() {
    if (this._draftFilters) {
      Object.assign(this.state, this._draftFilters);
      this._draftFilters = null;
    }
    this.state.currentPage = 1;
    const modal = document.getElementById("servantInfoFilterModal");
    if (modal) modal.classList.remove("open");
    this.render();
  },

  _renderFilterRows(customFilters = null) {
    const filterState = customFilters || this._draftFilters || this.state;
    const toggle = (key) => (ids) => {
      if (this._draftFilters) {
        this._draftFilters[key] = ids;
        if (key === "groupClassFilters") this._renderFilterRows(this._draftFilters);
      } else {
        this.state[key] = ids;
        this.state.currentPage = 1;
        this.render();
      }
    };
    FilterModalController.renderStandardRows("servantInfo", filterState, toggle);
    FilterSections.renderRow(
      document.getElementById("servantInfoNpTypeFilter"),
      NP_TYPE_FILTERS,
      filterState.npTypeFilters,
      toggle("npTypeFilters"),
      { word: true },
    );
    FilterSections.renderRow(
      document.getElementById("servantInfoNpEffectFilter"),
      NP_EFFECT_FILTERS,
      filterState.npEffectFilters,
      toggle("npEffectFilters"),
      { word: true },
    );
  },

  _hasActiveFilters() {
    return [...FilterModalController.STANDARD_KEYS, "npTypeFilters", "npEffectFilters"].some(
      (key) => (this.state[key] || []).length > 0,
    );
  },

  _updateFilterBtn() {
    const filterBtn = document.getElementById("servantInfoFilterBtn");
    if (filterBtn) filterBtn.classList.toggle("active", this._hasActiveFilters());
  },

  _filterServants() {
    const query = (this.state.searchQuery || "").toLowerCase().trim();
    const hasFilter = this._hasActiveFilters();
    const matcher = hasFilter ? ServantFilters.compile(this.state) : null;

    return ServantData.servants.filter((servant) => {
      if (query) {
        const matchesQuery = servant._search
          ? servant._search.includes(query)
          : servant.id.toLowerCase().includes(query) ||
            servant.name.toLowerCase().includes(query) ||
            ServantData.getAllNames(servant.id).some((n) => n.toLowerCase().includes(query));
        if (!matchesQuery) return false;
      }
      if (matcher && !matcher(ServantData.getAllTraitSet(servant.id), ServantData.getNpTagSet(servant.id)))
        return false;
      return true;
    });
  },

  render() {
    this._updateFilterBtn();
    const filtered = ServantSort.sorted(
      this._filterServants(),
      this.state.sortBy,
      this.state.sortOrder,
      (s) => s.collectionNo || s.id,
      (s) => ServantData.getAllTraits(s.id),
    );
    this._lastFiltered = filtered;
    this._renderPage();
  },

  _renderPage() {
    const filtered = this._lastFiltered || [];
    const grid = document.getElementById("servantInfoResults");
    if (!grid) return;

    const pageSize = this._getPageSize();
    const totalPages = Math.max(1, Math.ceil(filtered.length / pageSize));
    if (this.state.currentPage > totalPages) this.state.currentPage = totalPages;

    const pageStart = (this.state.currentPage - 1) * pageSize;
    const pageSlice = filtered.slice(pageStart, pageStart + pageSize);
    const isFirstPage = this.state.currentPage === 1;
    const cols = this._getCols();
    const eagerCount = cols * 2;

    const frag = document.createDocumentFragment();
    const queue = [];
    if (pageSlice.length === 0) {
      const empty = DOMFactory.el("div", "servant-info-empty");
      empty.textContent = t("servantInfo.emptySearch");
      frag.appendChild(empty);
    } else {
      pageSlice.forEach((servant, idx) => {
        const { card, loadTask } = this._buildCard(servant, isFirstPage && idx < cols, idx < eagerCount);
        frag.appendChild(card);
        if (loadTask) queue.push(loadTask);
      });
    }

    grid.replaceChildren(frag);
    grid.dataset.hydrated = "1";
    this._renderPagination(totalPages);
    this._portraitLoader.start(queue);
  },

  _buildCard(servant, isPriority, isEager = true) {
    const card = DOMFactory.el("div", ["cefilter-servant-card", "servant-info-card"], {
      role: "button",
      tabindex: "0",
      "aria-label": t("servantInfo.viewServantAria", { name: servant.name }),
    });

    const slot = DOMFactory.el("div", "servant-info-portrait-slot");
    let imgA;
    let imgB = null;
    if (servant.altImage) {
      const wrap = DOMFactory.el("div", "servant-swap-wrap");
      imgA = DOMFactory.el("img", ["servant-slot-portrait", "servant-swap-a"], { alt: servant.name });
      imgB = DOMFactory.el("img", ["servant-slot-portrait", "servant-swap-b"], {
        alt: servant.name,
        "aria-hidden": "true",
      });
      imgA.loading = isEager ? "eager" : "lazy";
      imgB.loading = isEager ? "eager" : "lazy";
      imgA.decoding = "async";
      imgB.decoding = "async";
      if (isPriority) imgA.fetchPriority = "high";
      DOMFactory.addAscensionFallback(imgA, servant.id);
      if (!isEager) {
        imgA.src = servant.image;
        imgB.src = servant.altImage;
      }
      wrap.appendChild(imgA);
      wrap.appendChild(imgB);
      slot.appendChild(wrap);
    } else {
      imgA = DOMFactory.el("img", "servant-slot-portrait", { alt: servant.name });
      imgA.loading = isEager ? "eager" : "lazy";
      imgA.decoding = "async";
      if (isPriority) imgA.fetchPriority = "high";
      DOMFactory.addAscensionFallback(imgA, servant.id);
      if (!isEager) imgA.src = servant.image;
      slot.appendChild(imgA);
    }
    card.appendChild(slot);

    const nameEl = DOMFactory.el("div", "cefilter-servant-name");
    if (servant.altName) DOMFactory.fillSwapName(nameEl, servant.name, servant.altName);
    else nameEl.textContent = servant.name;
    card.appendChild(nameEl);

    const open = () => this._openDetailModal(servant, card);
    card.addEventListener("click", open);
    card.addEventListener("keydown", (e) => {
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        open();
      }
    });

    return {
      card,
      loadTask: isEager ? { img: imgA, src: servant.image, altImg: imgB, altSrc: servant.altImage || null } : null,
    };
  },

  _renderPagination(totalPages) {
    ["servantInfoPaginationTop", "servantInfoPaginationBottom"].forEach((id) => {
      const container = document.getElementById(id);
      if (!container) return;

      const currentPage = this.state.currentPage;
      const frag = document.createDocumentFragment();

      const prevBtn = DOMFactory.el("button", "cefilter-page-btn", {
        type: "button",
        "aria-label": t("servantInfo.prevPage"),
      });
      prevBtn.textContent = "\u2039";
      if (currentPage <= 1) prevBtn.disabled = true;
      else {
        prevBtn.addEventListener("click", () => {
          this.state.currentPage = currentPage - 1;
          this._renderPage();
        });
      }
      frag.appendChild(prevBtn);

      const indicator = DOMFactory.el("span", "cefilter-page-indicator");
      indicator.textContent = `${currentPage} / ${totalPages}`;
      frag.appendChild(indicator);

      const nextBtn = DOMFactory.el("button", "cefilter-page-btn", {
        type: "button",
        "aria-label": t("servantInfo.nextPage"),
      });
      nextBtn.textContent = "\u203a";
      if (currentPage >= totalPages) nextBtn.disabled = true;
      else {
        nextBtn.addEventListener("click", () => {
          this.state.currentPage = currentPage + 1;
          this._renderPage();
        });
      }
      frag.appendChild(nextBtn);

      container.replaceChildren(frag);
    });
  },

  _cacheSet(svtId, data) {
    if (this._infoCache.has(svtId)) {
      this._infoCache.delete(svtId);
    } else if (this._infoCache.size >= INFO_CACHE_MAX) {
      const oldestKey = this._infoCache.keys().next().value;
      if (oldestKey !== undefined) this._infoCache.delete(oldestKey);
    }
    this._infoCache.set(svtId, data);
  },

  async _ensureDetailModalLoaded() {
    const mod = await loadDetailModalMethods();
    if (!this._detailHelpers) {
      this._detailHelpers = {
        getMatchingButtonForStage: mod.getMatchingButtonForStage,
        getVariantByTier: mod.getVariantByTier,
      };
      Object.assign(this, mod.detailModalHeroMethods, mod.detailModalCombatMethods, mod.detailModalCaptureMethods);
    }
    return this._detailHelpers;
  },

  async _openDetailModal(servant, openerEl, { preserveOpen = false, costumeId = null } = {}) {
    const modal = document.getElementById("servantInfoModal");
    const titleEl = document.getElementById("servantInfoModalTitle");
    const bodyEl = document.getElementById("servantInfoModalBody");
    if (!modal || !bodyEl) return;

    const keepOpen = Boolean(preserveOpen && modal.classList.contains("open"));
    const prevFormIdx = keepOpen ? this._modalState?.activeFormIndex || 0 : 0;
    const prevScrollTop = keepOpen ? bodyEl.scrollTop : 0;
    if (!keepOpen) {
      this._modalOpener = openerEl || document.activeElement;
    }
    const reqId = ++this._activeRequestId;
    const noStr = formatServantNo(servant.collectionNo, servant.id);

    if (titleEl) titleEl.textContent = `${noStr} ${servant.name}`;

    if (!keepOpen) {
      const loadingEl = DOMFactory.el("div", "servant-info-loading");
      loadingEl.textContent = t("servantInfo.loading", { name: servant.name });
      bodyEl.replaceChildren(loadingEl);
      if (!isTabStylesheetLoaded("modals")) {
        await loadTabStylesheet("modals");
        if (reqId !== this._activeRequestId) return;
      }
      modal.classList.add("open");
      /* Register with the shared focus stack so Tab is trapped here and, when it is stacked over the
         changelog, Escape closes this modal rather than the one below. */
      ModalFocus.open(modal);

      const closeBtn = document.getElementById("servantInfoModalClose");
      if (closeBtn) closeBtn.focus();
    }

    const svtId = String(servant.id);
    const lang = getLanguage();
    const cacheKey = `${lang}:${svtId}`;
    const fetchInfo = async () => {
      try {
        return await fetchJsonWithRetry(dataUrl(getServantInfoUrl(svtId)));
      } catch (err) {
        if (lang !== "en") {
          return fetchJsonWithRetry(dataUrl(`servant_info/${encodeURIComponent(svtId)}.json`));
        }
        throw err;
      }
    };
    try {
      const [, data] = await Promise.all([
        this._ensureDetailModalLoaded(),
        this._infoCache.has(cacheKey) ? Promise.resolve(this._infoCache.get(cacheKey)) : fetchInfo(),
      ]);
      this._cacheSet(cacheKey, data);
      if (reqId !== this._activeRequestId || !modal.classList.contains("open")) return;
      this._renderDetailModal(data, servant, bodyEl, titleEl, keepOpen ? null : costumeId);
      if (keepOpen) {
        if (prevFormIdx > 0 && this._modalState?.servantForms?.some((f) => f.index === prevFormIdx)) {
          this._syncAllCardsToForm(this._modalState, prevFormIdx, true);
        }
        bodyEl.scrollTop = prevScrollTop;
      }
    } catch (_err) {
      if (reqId !== this._activeRequestId || !modal.classList.contains("open")) return;
      await this._ensureDetailModalLoaded().catch(() => {});
      this._renderFallbackModal(servant, bodyEl);
    }
  },

  _closeDetailModal() {
    const modal = document.getElementById("servantInfoModal");
    if (!modal) return;
    this._activeRequestId++;
    this._modalState = null;
    if (typeof this._closeCaptureMenu === "function") this._closeCaptureMenu();
    modal.classList.remove("open");
    // restore: false — the manual focus below returns to the recorded opener (card or changelog row).
    ModalFocus.close(modal, { restore: false });
    if (this._modalOpener && this._modalOpener.isConnected && typeof this._modalOpener.focus === "function") {
      this._modalOpener.focus();
    }
    this._modalOpener = null;
    /* Drop the rendered detail DOM so decoded Saint Graph bitmaps, portraits and the closures that
       captured modalState/svt are collectable right away. A reopen rebuilds the body. */
    const bodyEl = document.getElementById("servantInfoModalBody");
    if (bodyEl) bodyEl.replaceChildren();
  },

  _renderFallbackModal(servant, bodyEl) {
    const frag = document.createDocumentFragment();
    if (typeof this._buildHero === "function") {
      frag.appendChild(
        this._buildHero({
          id: servant.id,
          collectionNo: servant.collectionNo,
          name: servant.name,
          originalName: "",
          className: "",
          rarity: ServantSort.rarity(ServantData.getAllTraits(servant.id)),
        }),
      );
    }
    const msg = DOMFactory.el("div", "servant-info-empty");
    msg.textContent = t("servantInfo.fallbackEmpty");
    frag.appendChild(msg);
    bodyEl.replaceChildren(frag);
  },

  _renderDetailModal(svt, baseServant, bodyEl, titleEl, initialCostumeId = null) {
    const displayName = resolveServantName(
      svt.id,
      (baseServant && baseServant.name) || svt.name,
      svt.originalName || (baseServant && baseServant.originalName) || "",
    );
    const noStr = formatServantNo(svt.collectionNo, svt.id);
    if (titleEl) titleEl.textContent = `${noStr} ${displayName}`;

    const formatted = svt.formatted || {};
    const formConfig = formatted.formConfig || svt.formConfig || null;
    const modalState = {
      svt,
      baseServant,
      displayName,
      activeFormIndex: 0,
      servantForms: null,
      profileCard: null,
      slotCards: [],
      heroRefs: null,
      isSyncingForms: false,
      isSyncingAscension: false,
      isSyncingSg: false,
      sgController: null,
      activeSgEntry: null,
      lastSgIdxByForm: {},
    };
    this._modalState = modalState;

    const formsToUse = this._normalizeProfileForms(svt, formatted.profile);
    const isAscensionProfile = formsToUse.some(
      (f) =>
        /^(1st|2nd|3rd|4th|final|ascension\s+\d)/i.test(f.label) && !/spiritron\s+dress|all\s+ascension/i.test(f.label),
    );
    const isServantFormProfile = !isAscensionProfile && formsToUse.length > 1;

    modalState.servantForms = this._resolveServantFormsList(
      formConfig,
      formsToUse,
      isServantFormProfile,
      formatted.slots,
    );

    const frag = document.createDocumentFragment();
    const heroEl = this._buildHero(svt, baseServant, modalState);
    if (modalState.heroRefs) modalState.heroRefs.titleEl = titleEl || null;
    frag.appendChild(heroEl);

    const cardsWrap = DOMFactory.el("div", "servant-info-cards");
    if (Array.isArray(svt.saintGraphs) && svt.saintGraphs.length > 0) {
      cardsWrap.appendChild(
        this._buildSaintGraphCard(svt.saintGraphs, svt.name || baseServant.name || "", modalState, initialCostumeId),
      );
    }
    const profileCard = this._buildProfileCard(svt, formsToUse, isAscensionProfile, isServantFormProfile, modalState);
    modalState.profileCard = profileCard;
    cardsWrap.appendChild(profileCard);

    if (Array.isArray(svt.bondCEs) && svt.bondCEs.length > 0) {
      cardsWrap.appendChild(this._buildBondCeCard(svt.bondCEs));
    }

    const slots = Array.isArray(formatted.slots) ? formatted.slots : [];
    slots.forEach((rawSlot) => {
      const slot = { ...rawSlot, activeTierByForm: {}, activeTier: 0 };
      const slotCard = this._buildSlotCard(slot, modalState);
      modalState.slotCards.push(slotCard);
      cardsWrap.appendChild(slotCard);
    });

    frag.appendChild(cardsWrap);
    bodyEl.replaceChildren(frag);
    /* A dress jump landed the carousel on a costume before the cards existed; now that they do, run
       the same form/ascension sync a manual step would (e.g. a dress on another combat form). */
    if (initialCostumeId != null) modalState.sgController?.resync?.();
  },

  _syncAllCardsToForm(modalState, formIdx, syncSg = true) {
    if (modalState.isSyncingForms) return;
    const nextIdx = Math.max(0, parseInt(formIdx, 10) || 0);
    modalState.activeFormIndex = nextIdx;
    if (syncSg && modalState.sgController && !modalState.isSyncingSg) {
      modalState.sgController.stepToForm(nextIdx);
    }
    modalState.isSyncingForms = true;

    try {
      const profileCard = modalState.profileCard;
      if (profileCard && profileCard._formsToUse) {
        const formsList = modalState.servantForms;
        const currentForm = formsList && formsList[nextIdx];
        const currentLabel = (currentForm ? currentForm.label || "" : "").toLowerCase();
        let matchIdx = profileCard._formsToUse.findIndex((f) => {
          if (f.globalFormIndex !== undefined && f.globalFormIndex === nextIdx) return true;
          const fLabel = (f.label || "").trim().toLowerCase();
          return (
            fLabel === currentLabel ||
            (currentLabel.includes("paladin") && fLabel.includes("paladin")) ||
            (currentLabel.includes("ortinax") && fLabel.includes("ortinax"))
          );
        });
        if (matchIdx < 0 && !currentLabel.includes("ortinax") && nextIdx < profileCard._formsToUse.length) {
          matchIdx = nextIdx;
        }
        if (matchIdx < 0) {
          matchIdx = profileCard._formsToUse.findIndex((f) => {
            const fLabel = (f.label || "").trim().toLowerCase();
            return fLabel.includes("all ascension") || fLabel === "default";
          });
        }
        if (matchIdx < 0) matchIdx = 0;
        profileCard._applyFormIdx(matchIdx);
      }

      const getVariant = this._detailHelpers?.getVariantByTier;
      modalState.slotCards.forEach((card) => {
        const slot = card._slot;
        if (!this._slotHasServantForms(slot, modalState)) return;
        const validTiers = this._getSupportedTiersForForm(slot, nextIdx, modalState);
        const maxEffectiveTier = Math.max(...validTiers);
        let activeTier = slot.activeTierByForm[nextIdx];
        if (activeTier === undefined || !validTiers.includes(activeTier)) {
          activeTier = maxEffectiveTier;
          slot.activeTierByForm[nextIdx] = activeTier;
        }
        slot.activeTier = activeTier;
        this._updateCardStrengthenUI(card, slot, nextIdx, modalState);

        const variant = getVariant ? getVariant(slot, activeTier) : null;
        if (slot.type === "np") {
          this._renderNpContent(card, variant, String(nextIdx), modalState);
        } else {
          this._renderSkillContent(card, variant, String(nextIdx), card.dataset.activeOption || "0", modalState);
        }
      });
    } finally {
      modalState.isSyncingForms = false;
    }
  },

  _setServantAscensionStage(modalState, stageStr, syncSg = true) {
    if (modalState.isSyncingAscension) return;
    if (syncSg && modalState.sgController && !modalState.isSyncingSg) {
      modalState.sgController.stepToAscension(stageStr);
    }
    modalState.isSyncingAscension = true;
    try {
      const modalBody = document.getElementById("servantInfoModalBody");
      const getMatchBtn = this._detailHelpers?.getMatchingButtonForStage;
      if (!modalBody || !getMatchBtn) return;
      modalBody
        .querySelectorAll('.f-form-selector-bar[data-ascension-form="true"] .f-option-btn-group')
        .forEach((group) => {
          const targetBtn = getMatchBtn(group, stageStr);
          if (targetBtn && !targetBtn.classList.contains("active")) {
            targetBtn.click();
          }
        });
    } finally {
      modalState.isSyncingAscension = false;
    }
  },
};
