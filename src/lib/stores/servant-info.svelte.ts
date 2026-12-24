/**
 * Servant Info tab store (Svelte 5 runes).
 *
 * Owns the grid controls (search, sort, pagination, filters) and the detail modal's fetch lifecycle.
 * The detail payload is kept in a non-reactive LRU (`_infoCache`) keyed by `${lang}:${svtId}`, so a
 * language switch or a reopen reuses the parsed JSON without re-fetching. Ported from the legacy
 * `ServantInfoGrid` controller in `src/scripts/servant-info-grid.js`.
 */
import { DEBOUNCE_MS } from "#core/constants";
import { dataUrl } from "#core/asset-url";
import { getLanguage, getServantInfoUrl } from "#core/i18n";
import { fetchJsonWithRetry, ServantData } from "#stores/data.svelte";

export { DEBOUNCE_MS };

/** Most recently viewed detail payloads kept in memory. */
export const INFO_CACHE_MAX = 24;
/** Longest search string accepted by the grid input. */
export { MAX_SEARCH } from "#core/constants";

export interface ServantInfoFilterState {
  classFilters: string[];
  rarityFilters: string[];
  groupClassFilters: string[];
  aliFilters: string[];
  subAliFilters: string[];
  subAttrFilters: string[];
  genderFilters: string[];
  npTypeFilters: string[];
  npEffectFilters: string[];
}

/** One combat form a servant can be viewed as; `index` is the global form index. */
export interface ServantFormRef {
  index: number;
  label: string;
  key: string;
}

function emptyFilters(): ServantInfoFilterState {
  return {
    classFilters: [],
    rarityFilters: [],
    groupClassFilters: [],
    aliFilters: [],
    subAliFilters: [],
    subAttrFilters: [],
    genderFilters: [],
    npTypeFilters: [],
    npEffectFilters: [],
  };
}

export type ServantSortKey = "id" | "rarity" | "class";
export type SortOrder = "asc" | "desc";

function getCols(width: number): number {
  return width >= 1120 ? 6 : width >= 940 ? 5 : width >= 760 ? 4 : width >= 580 ? 3 : 2;
}

class ServantInfoState {
  searchQuery = $state("");
  sortBy = $state<ServantSortKey>("id");
  sortOrder = $state<SortOrder>("desc");
  currentPage = $state(1);
  filters = $state.raw<ServantInfoFilterState>(emptyFilters());
  filterModalOpen = $state(false);
  cols = $state(6);

  detailOpen = $state(false);
  detailLoading = $state(false);
  detailError = $state(false);
  detailServant = $state.raw<any>(null);
  detailData = $state.raw<any>(null);
  detailOpener = $state.raw<HTMLElement | null>(null);
  initialCostumeId = $state<string | null>(null);
  /* Shared across the hero, the Saint Graph carousel and every slot card, so a form or ascension pick
     anywhere moves all of them at once. */
  activeFormIndex = $state(0);
  activeAscensionStage = $state<string | null>(null);
  activeSgEntry = $state.raw<any>(null);
  servantForms = $state.raw<ServantFormRef[] | null>(null);
  preserveScrollTop = $state<number | null>(null);

  /* Non-reactive: large parsed JSON must not be proxied, the request counter only guards races, and
     the Saint Graph carousel's callbacks and per-form index memory are imperative coordination. */
  _infoCache = new Map<string, any>();
  _activeReqId = 0;
  lastSgIdxByForm: Record<number, number> = {};
  sgStep: ((delta: number) => void) | null = null;
  sgStepToAscension: ((stage: string) => void) | null = null;
  /* Re-entrancy guard: SG -> slot -> SG must not loop. */
  _syncingAscension = false;

  updateCols(width: number): void {
    this.cols = getCols(width);
  }

  _cacheSet(key: string, data: any): void {
    if (this._infoCache.has(key)) {
      this._infoCache.delete(key);
    } else if (this._infoCache.size >= INFO_CACHE_MAX) {
      const oldest = this._infoCache.keys().next().value;
      if (oldest !== undefined) this._infoCache.delete(oldest);
    }
    this._infoCache.set(key, data);
  }

  _resetDetailView(): void {
    this.detailData = null;
    this.detailError = false;
    this.detailLoading = true;
    this.activeFormIndex = 0;
    this.activeAscensionStage = null;
    this.activeSgEntry = null;
    this.servantForms = null;
    this.preserveScrollTop = null;
    this.lastSgIdxByForm = {};
    this.sgStep = null;
    this.sgStepToAscension = null;
  }

  async _fetchInfo(svtId: string): Promise<any> {
    const lang = getLanguage();
    const cacheKey = `${lang}:${svtId}`;
    if (this._infoCache.has(cacheKey)) {
      const cached = this._infoCache.get(cacheKey);
      this._cacheSet(cacheKey, cached);
      return cached;
    }
    try {
      const data = await fetchJsonWithRetry(dataUrl(getServantInfoUrl(svtId)));
      this._cacheSet(cacheKey, data);
      return data;
    } catch (err) {
      if (lang !== "en") {
        /* A transient TH failure must not pin English under the Thai cache key for the session. */
        const data = await fetchJsonWithRetry(dataUrl(`servant_info/${encodeURIComponent(svtId)}.json`));
        this._cacheSet(`en:${svtId}`, data);
        return data;
      }
      throw err;
    }
  }

  async openDetail(
    servant: any,
    openerEl?: HTMLElement | null,
    { preserveOpen = false, costumeId = null }: { preserveOpen?: boolean; costumeId?: string | null } = {},
  ): Promise<void> {
    const reqId = ++this._activeReqId;
    const keepOpen = Boolean(preserveOpen && this.detailOpen);
    this.detailOpen = true;
    this.detailServant = servant;
    this.detailOpener = keepOpen ? this.detailOpener : (openerEl ?? null);
    this.initialCostumeId = keepOpen ? null : costumeId;
    if (!keepOpen) this._resetDetailView();

    const svtId = String(servant.id);
    try {
      const data = await this._fetchInfo(svtId);
      if (reqId !== this._activeReqId || !this.detailOpen) return;
      this.detailData = data;
      this.detailLoading = false;
      this.detailError = false;
    } catch (_err) {
      if (reqId !== this._activeReqId || !this.detailOpen) return;
      this.preserveScrollTop = null;
      this.detailLoading = false;
      this.detailError = true;
    }
  }

  async openById(
    svtId: string,
    openerEl?: HTMLElement | null,
    options: { costumeId?: string | null } = {},
  ): Promise<boolean> {
    await ServantData.loadIndex();
    const servant = ServantData.getServant(String(svtId));
    if (!servant) return false;
    await this.openDetail(servant, openerEl, options);
    return true;
  }

  closeDetail(): void {
    this._activeReqId++;
    this.detailOpen = false;
    this.detailLoading = false;
    this.detailData = null;
    this.detailServant = null;
    this.initialCostumeId = null;
    this.activeSgEntry = null;
    this.activeAscensionStage = null;
    this.servantForms = null;
    this.preserveScrollTop = null;
    this.sgStep = null;
    this.sgStepToAscension = null;
    this.detailOpener = null;
  }

  /* Language change while the modal is open: re-fetch in the new locale and keep the current form. */
  reloadActiveForLanguage(currentScrollTop: number): void {
    if (!this.detailOpen || !this.detailServant) return;
    this.preserveScrollTop = currentScrollTop;
    const formIdx = this.activeFormIndex;
    const p = this.openDetail(this.detailServant, this.detailOpener, { preserveOpen: true });
    const reqId = this._activeReqId;
    void p.then(() => {
      if (reqId === this._activeReqId && this.detailOpen) this.activeFormIndex = formIdx;
    });
  }

  setForm(idx: number): void {
    this.activeFormIndex = Math.max(0, parseInt(String(idx), 10) || 0);
  }

  setAscensionStage(stage: string | null, { syncSg = true }: { syncSg?: boolean } = {}): void {
    this.activeAscensionStage = stage;
    if (syncSg && stage && !this._syncingAscension) {
      this._syncingAscension = true;
      try {
        this.sgStepToAscension?.(stage);
      } finally {
        this._syncingAscension = false;
      }
    }
  }

  resetFilters(): void {
    this.filters = emptyFilters();
    this.currentPage = 1;
  }

  applyFilters(next: ServantInfoFilterState): void {
    this.filters = next;
    this.currentPage = 1;
  }

  hasActiveFilters(): boolean {
    const f = this.filters;
    return (
      f.classFilters.length > 0 ||
      f.rarityFilters.length > 0 ||
      f.groupClassFilters.length > 0 ||
      f.aliFilters.length > 0 ||
      f.subAliFilters.length > 0 ||
      f.subAttrFilters.length > 0 ||
      f.genderFilters.length > 0 ||
      f.npTypeFilters.length > 0 ||
      f.npEffectFilters.length > 0
    );
  }
}

export const servantInfoState = new ServantInfoState();
