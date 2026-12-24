/**
 * Bond Gain CE tab store (Svelte 5 runes).
 *
 * Ported from the legacy `src/scripts/ce-filter-app.js`, `ce-servant-select.js` and
 * `ce-filter/results-render.js`. Owns both sub-tabs (Craft Essence Select and Servant Select), the
 * Filter Settings draft, and the CE overlap modal. The CE match matrix is computed once from
 * `#core/ce-matcher` after the servant index and traits load, and kept in a plain non-reactive
 * cache (`_allCEMatchesCache`) so the ~500 entries are never wrapped in a Svelte proxy; a
 * `matrixVersion` counter is what tells reactive consumers the cache is ready.
 */
import { CLASS_GROUPS, CEFILTER_STORAGE_KEY } from "#core/constants";
import { Validator } from "#core/domain";
import { computeCEMatchMatrix } from "#core/ce-matcher";
import { ServantFilters, ServantSort } from "#core/servant-filters";
import {
  cancelOverlapCompute,
  cancelSharedCECompute,
  computeServantOverlapGroups,
  computeSharedCEGroups,
} from "#core/workers/combo-client";
import { CEById, CEData, TraitCEs, TraitNames } from "#stores/ce-data.svelte";
import { ServantData } from "#stores/data.svelte";

export type CeMode = "all" | "any" | "custom";
export type CeSubTab = "ce" | "servant";
export type CeSortKey = "id" | "rarity" | "class";
export type SortOrder = "asc" | "desc";

/* The #cefilterMode select's option values; a stored mode outside this list is ignored. */
const CE_MODES: CeMode[] = ["all", "any", "custom"];

export interface CeFilterSettings {
  rarityFilters: string[];
  classFilters: string[];
  groupClassFilters: string[];
  aliFilters: string[];
  subAliFilters: string[];
  subAttrFilters: string[];
  genderFilters: string[];
  matchCounts: string[];
}

function emptySettings(): CeFilterSettings {
  return {
    rarityFilters: [],
    classFilters: [],
    groupClassFilters: [],
    aliFilters: [],
    subAliFilters: [],
    subAttrFilters: [],
    genderFilters: [],
    matchCounts: [],
  };
}

/* Both Bond Gain CE sub-tabs share the one key, so every write is read-modify-write: a blind
   setItem of a single field erases the other sub-tab's picks on the next refresh. */
export const CEFilterStore = {
  read(): Record<string, any> {
    let raw: string | null;
    try {
      raw = localStorage.getItem(CEFILTER_STORAGE_KEY);
    } catch (_e) {
      return {};
    }
    if (!raw) return {};
    try {
      const parsed = JSON.parse(raw);
      return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
    } catch (_e) {
      try {
        localStorage.setItem(`${CEFILTER_STORAGE_KEY}_corrupt_backup`, raw);
      } catch (_) {
        /* storage full or unavailable; the parse failure is the useful signal */
      }
      return {};
    }
  },

  write(patch: Record<string, any>): void {
    try {
      localStorage.setItem(CEFILTER_STORAGE_KEY, JSON.stringify({ ...CEFilterStore.read(), ...patch, _v: 1 }));
      localStorage.removeItem?.(`${CEFILTER_STORAGE_KEY}_corrupt_backup`);
    } catch (_e) {
      /* private mode / quota — nothing to recover */
    }
  },
};

export class CeFilterState {
  subTab = $state<CeSubTab>("ce");
  selectedCEs = $state.raw<string[]>([]);
  mode = $state<CeMode>("all");
  matchCustomCounts = $state.raw<number[]>([]);
  searchQuery = $state("");
  sortBy = $state<CeSortKey>("id");
  sortOrder = $state<SortOrder>("asc");
  currentPage = $state(1);
  cols = $state(6);
  filters = $state<CeFilterSettings>(emptySettings());
  filterModalOpen = $state(false);
  cePickerOpen = $state(false);

  /* Servant Select sub-tab */
  pickedServantIds = $state.raw<string[]>([]);
  servantPickerOpen = $state(false);
  comboCols = $state(3);
  comboPage = $state(1);
  comboGroups = $state.raw<any[]>([]);
  comboUnshared = $state.raw<string[]>([]);
  comboTruncated = $state(false);
  comboLoading = $state(false);

  /* CE overlap modal */
  overlapOpen = $state(false);
  overlapEntry = $state.raw<any>(null);
  overlapGroups = $state.raw<any[]>([]);
  overlapLoading = $state(false);
  overlapFilters = $state<CeFilterSettings>(emptySettings());
  overlapFilterModalOpen = $state(false);

  /* Bumps once the CE match matrix is in `_allCEMatchesCache`. */
  matrixVersion = $state(0);

  /* Non-reactive: the matrix is large, the request counters only guard races, and the raw pick list
     is hydrated against the servant index later (the store is constructed before it loads). */
  _allCEMatchesCache: any[] | null = null;
  _ceMatchEntriesIndex: Record<string, Set<number>> = {};
  _rawServantPicks: any[] = [];
  _picksHydrated = false;
  _comboReqId = 0;
  _overlapReqId = 0;

  constructor() {
    this._loadFromStorage();
    this._applySubTabAttribute();
    /* A cold refresh straight onto Servant Select has no CE match matrix yet; show the skeleton until
       `recomputeCombos()` settles. */
    if (this.subTab === "servant") this.comboLoading = true;
  }

  _loadFromStorage(): void {
    const stored = CEFilterStore.read();
    const rawPicks = Array.isArray(stored.cePicks) ? stored.cePicks.map((id: any) => CEData.migrateId(id)) : [];
    this.selectedCEs = Validator.validatePicks(rawPicks).filter((id: string) => CEById.has(id));
    this.mode = CE_MODES.includes(stored.ceMode) ? (stored.ceMode as CeMode) : this.mode;
    this.subTab = stored.subTab === "servant" ? "servant" : "ce";
    this._rawServantPicks = Array.isArray(stored.servantPicks) ? stored.servantPicks : [];
  }

  /* `<html data-subtab>` is what the shipped CSS uses to hide the non-active sub-panel before the tab
     script parses; keep it in step with the store, and remove it for the default "ce". */
  _applySubTabAttribute(): void {
    if (typeof document === "undefined") return;
    if (this.subTab === "servant") document.documentElement.dataset.subtab = "servant";
    else delete document.documentElement.dataset.subtab;
  }

  _saveCEState(): void {
    CEFilterStore.write({ cePicks: this.selectedCEs, ceMode: this.mode });
  }

  _saveServantPicks(): void {
    CEFilterStore.write({ servantPicks: this.pickedServantIds });
  }

  /* --- Craft Essence Select -------------------------------------------------------------- */

  _normalizeCeSelection(): void {
    const count = this.selectedCEs.length;
    if (count < 2 && this.mode !== "all") this.mode = "all";
    if (this.mode !== "custom" || count < 2) {
      if (this.matchCustomCounts.length > 0) this.matchCustomCounts = [];
    } else {
      const pruned = this.matchCustomCounts.filter((n) => n >= 1 && n <= count);
      if (pruned.length !== this.matchCustomCounts.length) this.matchCustomCounts = pruned;
    }
  }

  setSelectedCEs(ids: string[]): void {
    this.selectedCEs = [...new Set((ids || []).filter((id) => CEById.has(id)))];
    this._normalizeCeSelection();
    this.currentPage = 1;
    this._saveCEState();
  }

  toggleCE(ceId: string): void {
    if (!ceId) return;
    if (this.selectedCEs.includes(ceId)) this.selectedCEs = this.selectedCEs.filter((id) => id !== ceId);
    else this.selectedCEs = [...this.selectedCEs, ceId];
    this._normalizeCeSelection();
    this.currentPage = 1;
    this._saveCEState();
  }

  clearCEs(): void {
    if (this.selectedCEs.length === 0) return;
    this.selectedCEs = [];
    this._normalizeCeSelection();
    this.currentPage = 1;
    this._saveCEState();
  }

  setMode(mode: CeMode): void {
    if (!CE_MODES.includes(mode)) return;
    this.mode = mode;
    if (mode !== "custom" && this.matchCustomCounts.length > 0) this.matchCustomCounts = [];
    this.currentPage = 1;
    this._saveCEState();
  }

  toggleCustomCount(n: number): void {
    this.matchCustomCounts = this.matchCustomCounts.includes(n)
      ? this.matchCustomCounts.filter((v) => v !== n)
      : [...this.matchCustomCounts, n];
    this.currentPage = 1;
  }

  /* Changelog new-CE jump: clear whatever was picked and select exactly this one CE, then show it. */
  selectSingleCE(ceId: string): boolean {
    const id = String(ceId);
    if (!CEById.has(id)) return false;
    this.setSelectedCEs([id]);
    this.matchCustomCounts = [];
    this.setSubTab("ce");
    return true;
  }

  setSubTab(sub: CeSubTab): void {
    if (sub !== "ce" && sub !== "servant") return;
    const changed = this.subTab !== sub;
    this.subTab = sub;
    this._applySubTabAttribute();
    if (changed) CEFilterStore.write({ subTab: sub });
    if (sub === "servant") void this.recomputeCombos();
    else this.comboLoading = false;
  }

  /* --- Servant Select -------------------------------------------------------------------- */

  _hydrateServantPicks(): void {
    const migrated = this._rawServantPicks.map((id: any) => ServantData.migrateId(id));
    this.pickedServantIds = Validator.validatePicks(migrated).filter(
      (id: string) => ServantData.getServant(id) != null,
    );
    this._picksHydrated = true;
  }

  setPickedServants(ids: string[]): void {
    this._picksHydrated = true;
    this.pickedServantIds = [...new Set((ids || []).filter(Boolean))];
    this._saveServantPicks();
    void this.recomputeCombos();
  }

  removePickedServant(id: string): void {
    this._picksHydrated = true;
    this.pickedServantIds = this.pickedServantIds.filter((picked) => picked !== id);
    this._saveServantPicks();
    void this.recomputeCombos();
  }

  clearPickedServants(): void {
    const hadUnhydrated = !this._picksHydrated && this._rawServantPicks.length > 0;
    this._picksHydrated = true;
    this._rawServantPicks = [];
    if (this.pickedServantIds.length === 0 && !hadUnhydrated) return;
    this.pickedServantIds = [];
    this._saveServantPicks();
    void this.recomputeCombos();
  }

  _effectivePickedIds(entries: any[]): string[] {
    /* A plain clone: the worker `postMessage` must never see the `$state` Proxy, or it throws
       `DataCloneError`. */
    if (this.pickedServantIds.length > 0) return [...this.pickedServantIds];
    return [...new Set((entries || []).map((e) => e?.servant?.id).filter(Boolean))] as string[];
  }

  async recomputeCombos(): Promise<void> {
    if (!this._allCEMatchesCache) return;
    this.comboPage = 1;
    const reqId = ++this._comboReqId;
    cancelSharedCECompute();
    const entries = this._allCEMatchesCache || [];
    const effectiveIds = this._effectivePickedIds(entries);
    this.comboLoading = true;
    const { stale, result } = await computeSharedCEGroups(entries, effectiveIds);
    if (stale || reqId !== this._comboReqId || !result) {
      if (reqId === this._comboReqId) this.comboLoading = false;
      return;
    }
    this.comboGroups = result.groups || [];
    this.comboUnshared = result.unshared || [];
    this.comboTruncated = Boolean(result.truncated);
    this.comboLoading = false;
  }

  /* --- CE overlap modal ------------------------------------------------------------------ */

  async openOverlap(entry: any): Promise<void> {
    if (!entry) return;
    const reqId = ++this._overlapReqId;
    cancelOverlapCompute();
    this.overlapEntry = entry;
    this.overlapGroups = [];
    this.overlapOpen = true;
    this.overlapLoading = true;
    const allMatches = this._allCEMatchesCache || [];
    const { stale, result } = await computeServantOverlapGroups(allMatches, entry);
    if (stale || reqId !== this._overlapReqId || !this.overlapOpen) {
      if (reqId === this._overlapReqId) this.overlapLoading = false;
      return;
    }
    this.overlapGroups = result || [];
    this.overlapLoading = false;
  }

  closeOverlap(): void {
    this._overlapReqId++;
    cancelOverlapCompute();
    this.overlapOpen = false;
    this.overlapFilterModalOpen = false;
    this.overlapEntry = null;
    this.overlapGroups = [];
    this.overlapLoading = false;
  }

  /* --- Match matrix ---------------------------------------------------------------------- */

  _hydrateMatchResults({ results, index }: { results: any[]; index: Record<string, any[]> }): any[] {
    results.forEach((entry) => {
      if (!(entry.matchingCEIds instanceof Set)) entry.matchingCEIds = new Set(entry.matchingCEIds);
    });
    this._allCEMatchesCache = results;
    this._ceMatchEntriesIndex = {};
    for (const ceId in index) {
      this._ceMatchEntriesIndex[ceId] = index[ceId] instanceof Set ? index[ceId] : new Set(index[ceId]);
    }
    return results;
  }

  computeAllCEMatches(): any[] {
    if (this._allCEMatchesCache) return this._allCEMatchesCache;
    return this._hydrateMatchResults(computeCEMatchMatrix(ServantData.servants, TraitCEs, TraitNames));
  }

  /* Load the servant index + traits, hydrate the persisted servant picks, then build the CE match
     matrix once. Safe to call repeatedly; the matrix is only computed the first time. */
  async ensureLoaded(): Promise<void> {
    await Promise.all([ServantData.loadIndex(), ServantData.loadFullTraits()]);
    if (!this._picksHydrated) this._hydrateServantPicks();
    if (!this._allCEMatchesCache) {
      this.computeAllCEMatches();
      this.matrixVersion += 1;
    }
    /* A cold refresh straight onto the Servant sub-tab never ran the picker that would normally
       compute the shared-CE groups; do it here once the matrix exists. */
    if (this.subTab === "servant") void this.recomputeCombos();
  }

  /* --- Results pipeline ------------------------------------------------------------------ */

  filterByCEs(results: any[]): any[] {
    const selectedCEObjs = this.selectedCEs.map((id) => CEById.get(id)).filter((ce) => ce != null);
    if (selectedCEObjs.length === 0) return results;

    const selectedIds = new Set(selectedCEObjs.map((c) => c!.id));
    if (this.mode === "all") {
      return results.filter((entry) => selectedCEObjs.every((sel) => entry.matchingCEIds.has(sel!.id)));
    }
    if (this.mode === "any") {
      return results.filter((entry) => entry.matchingCEs.some((m: any) => selectedIds.has(m.id)));
    }
    /* "custom" mode — filter by how many selected CEs match */
    const matchCustomCounts = this.matchCustomCounts;
    const customCountSet = new Set(matchCustomCounts);
    return results.filter((entry) => {
      const matchedCount = selectedCEObjs.filter((sel) => entry.matchingCEIds.has(sel!.id)).length;
      if (matchCustomCounts.length > 0) return customCountSet.has(matchedCount);
      return matchedCount > 0;
    });
  }

  _traitsOf(entry: any): string[] {
    return ServantData.getEntryTraits(entry);
  }

  /* Search, then every Filter Settings row at once: a row with nothing selected is no filter, and a row
     with something selected must be met by the traits of the ascension this card actually shows. */
  _applyFilters(entries: any[]): any[] {
    let filtered = entries;
    const query = (this.searchQuery || "").toLowerCase().trim();
    if (query) {
      filtered = filtered.filter((s) =>
        s.servant._search
          ? s.servant._search.includes(query)
          : s.servant.id.toLowerCase().includes(query) ||
            s.servant.name.toLowerCase().includes(query) ||
            ServantData.getAllNames(s.servant.id).some((n: string) => n.toLowerCase().includes(query)),
      );
    }
    const matcher = ServantFilters.compile(this.filters);
    return filtered.filter((s) => matcher(ServantData.getEntryTraitSet(s), null));
  }

  sortEntries(entries: any[]): any[] {
    return ServantSort.sorted(
      entries,
      this.sortBy,
      this.sortOrder,
      (entry: any) => (entry.servant && entry.servant.collectionNo) || entry.servant.id,
      (entry: any) => this._traitsOf(entry),
    );
  }

  _computeAvail(base: any[]): Record<string, Set<string>> {
    const avail: Record<string, Set<string>> = {
      class: new Set(),
      rarity: new Set(),
      ali: new Set(),
      subAli: new Set(),
      subAttr: new Set(),
      gender: new Set(),
      count: new Set(),
    };
    (base || []).forEach((entry) => {
      avail.count.add(String(entry.matchingCEs.length));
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
  }

  /* Drop any active filter that the current CE selection left with no matching servant, so the modal
     never shows a row as in force while every result is hidden by it. Batched into one write. */
  _pruneActiveFilters(avail: Record<string, Set<string>>): void {
    let nextFilters: CeFilterSettings | null = null;
    const assign = (key: keyof CeFilterSettings, next: string[]) => {
      const cur = this.filters[key];
      if (cur.length === next.length && cur.every((v, i) => v === next[i])) return;
      if (!nextFilters) nextFilters = { ...this.filters };
      nextFilters[key] = next;
    };
    if (avail.class?.size > 0) {
      const groups = new Set(CLASS_GROUPS.filter((g) => g.classes.some((id) => avail.class.has(id))).map((g) => g.key));
      assign(
        "classFilters",
        this.filters.classFilters.filter((id) => avail.class.has(id)),
      );
      assign(
        "groupClassFilters",
        this.filters.groupClassFilters.filter((k) => groups.has(k)),
      );
    }
    const prune = (key: keyof CeFilterSettings, set?: Set<string>) => {
      if (set?.size)
        assign(
          key,
          this.filters[key].filter((v) => set.has(v)),
        );
    };
    prune("rarityFilters", avail.rarity);
    prune("aliFilters", avail.ali);
    prune("subAliFilters", avail.subAli);
    prune("subAttrFilters", avail.subAttr);
    prune("genderFilters", avail.gender);
    prune("matchCounts", avail.count);
    if (nextFilters) this.filters = nextFilters;
  }
}

export const ceFilterState = new CeFilterState();
