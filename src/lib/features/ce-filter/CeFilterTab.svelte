<script lang="ts">
  import { onMount, type Component } from "svelte";
  import { appState, tr } from "#stores/app.svelte";
  import { ceFilterState } from "#stores/ce-filter.svelte";
  import { CEById, getCeLocaleVersion } from "#stores/ce-data.svelte";
  import { ServantData, getLocaleVersion } from "#stores/data.svelte";
  import { assetUrl } from "#core/asset-url";
  import { DEBOUNCE_MS, MAX_SEARCH } from "#core/constants";
  import ComboCard from "./ComboCard.svelte";

  /* Matches the SSR placeholder grid so the first paint has no layout shift. */
  const BLANK_SLOTS = Array.from({ length: 30 }, (_, i) => i);
  /* Servant Select skeleton while the CE match matrix builds. */
  const COMBO_PLACEHOLDER_SLOTS = Array.from({ length: 6 }, (_, i) => i);

  let CePicker: Component | null = $state(null);
  let CeOverlap: Component | null = $state(null);
  let ServantPicker: Component<any> | null = $state(null);
  let FilterModal: Component<any> | null = $state(null);
  let cePickerLoading = false;
  let ceOverlapLoading = false;
  let servantPickerLoading = false;
  let filterModalLoading = false;

  let failedCEs = $state<string[]>([]);
  let failedServants = $state<string[]>([]);

  function markCEFailed(id: string) {
    if (!failedCEs.includes(id)) failedCEs = [...failedCEs, id];
  }
  function markServantFailed(id: string) {
    if (!failedServants.includes(id)) failedServants = [...failedServants, id];
  }

  /* Locale refreshes re-resolve servant and CE names in place, so a read of both counters is what makes
     the rendered text recompute; the results grids are keyed on it so names inside them rebuild. */
  const localeTick = $derived(getCeLocaleVersion() + getLocaleVersion());

  /* The matrix is a plain (non-reactive) cache; `matrixVersion` is what makes this recompute once built. */
  const matrix = $derived.by(() => {
    void ceFilterState.matrixVersion;
    return ceFilterState._allCEMatchesCache || [];
  });
  const indexReady = $derived(matrix.length > 0);

  const base = $derived(ceFilterState.filterByCEs(matrix));
  const avail = $derived(ceFilterState._computeAvail(base));
  $effect(() => {
    ceFilterState._pruneActiveFilters(avail);
  });

  const matched = $derived.by(() => {
    let list = ceFilterState._applyFilters(base);
    const counts = ceFilterState.filters.matchCounts;
    if (counts.length > 0) {
      const set = new Set(counts.map(Number));
      list = list.filter((s: any) => set.has(s.matchingCEs.length));
    }
    return list;
  });

  const filtered = $derived(ceFilterState.sortEntries(matched));

  const cols = $derived(ceFilterState.cols);
  const pageSize = $derived(cols * 5);
  const totalPages = $derived(Math.max(1, Math.ceil(filtered.length / pageSize)));
  const page = $derived(Math.min(Math.max(1, ceFilterState.currentPage), totalPages));
  const pageSlice = $derived(filtered.slice((page - 1) * pageSize, (page - 1) * pageSize + pageSize));

  /* The page can shrink under the current one after a filter or a search; pull the state back in. */
  $effect(() => {
    if (ceFilterState.currentPage !== page) ceFilterState.currentPage = page;
  });

  const comboPageSize = $derived(ceFilterState.comboCols * 5);
  const comboTotalPages = $derived(Math.max(1, Math.ceil(ceFilterState.comboGroups.length / comboPageSize)));
  const comboPage = $derived(Math.min(Math.max(1, ceFilterState.comboPage), comboTotalPages));
  const comboSlice = $derived(
    ceFilterState.comboGroups.slice((comboPage - 1) * comboPageSize, (comboPage - 1) * comboPageSize + comboPageSize),
  );
  $effect(() => {
    if (ceFilterState.comboPage !== comboPage) ceFilterState.comboPage = comboPage;
  });

  /* Store mutators (`setSelectedCEs`, `toggleCE`, `clearCEs`, `setMode`) normalize `mode` and
     `matchCustomCounts` atomically; normalize any legacy stored `<2 CEs + non-all mode` once on mount. */
  const customVisible = $derived(ceFilterState.mode === "custom" && ceFilterState.selectedCEs.length >= 2);
  const customCounts = $derived(Array.from({ length: ceFilterState.selectedCEs.length }, (_, i) => i + 1));
  onMount(() => {
    if (ceFilterState.selectedCEs.length < 2 && ceFilterState.mode !== "all") {
      ceFilterState.setMode("all");
    } else {
      ceFilterState._normalizeCeSelection();
    }
  });

  /* The mode row is a legacy inline `display` flip; with a style-src CSP the element owns it via CSSOM. */
  let modeRowEl = $state<HTMLDivElement | null>(null);
  $effect(() => {
    if (modeRowEl) modeRowEl.style.display = ceFilterState.selectedCEs.length >= 2 ? "flex" : "none";
  });

  const countChips = $derived.by(() => {
    const max = Math.max(5, ...matrix.map((r: any) => r.matchingCEs.length));
    const out: { id: number; value: number; label: string }[] = [];
    for (let n = 0; n <= max; n++) out.push({ id: n, value: n, label: `${n} CE` });
    return out;
  });

  const hasActiveFilters = $derived.by(() => {
    const f = ceFilterState.filters;
    return (
      f.rarityFilters.length > 0 ||
      f.classFilters.length > 0 ||
      f.groupClassFilters.length > 0 ||
      f.aliFilters.length > 0 ||
      f.subAliFilters.length > 0 ||
      f.subAttrFilters.length > 0 ||
      f.genderFilters.length > 0 ||
      f.matchCounts.length > 0
    );
  });

  const comboEmptyNote = $derived.by(() => {
    if (!indexReady || ceFilterState.comboLoading) return "";
    const picked = ceFilterState.pickedServantIds.length;
    const groupCount = ceFilterState.comboGroups.length;
    if (picked === 1) return tr("ceFilter.comboNeedMore");
    if (groupCount > 0 || ceFilterState.comboTruncated) return "";
    return picked === 0 ? tr("ceFilter.comboEmpty") : tr("ceFilter.comboEmptySelected");
  });

  const comboUnsharedText = $derived.by(() => {
    if (ceFilterState.pickedServantIds.length < 2 || ceFilterState.comboUnshared.length === 0) return "";
    const names = ceFilterState.comboUnshared.map((id) => ServantData.getServant(id)?.name || id);
    return tr("ceFilter.comboUnshared", { names: names.join(", ") });
  });

  const sortLabel = $derived(
    ceFilterState.sortOrder === "desc" ? tr("servantInfo.sortDesc") : tr("servantInfo.sortAsc"),
  );

  function selectCEFromCombo(ceId: string) {
    if (!ceId) return;
    if (!ceFilterState.selectedCEs.includes(ceId)) ceFilterState.toggleCE(ceId);
    ceFilterState.setSubTab("ce");
  }

  /* The portrait is only an action when the card matched at least one CE; otherwise it stays inert. */
  function openOverlap(entry: any) {
    if (entry.matchingCEs.length > 0) void ceFilterState.openOverlap(entry);
  }
  function onPortraitKey(e: KeyboardEvent, entry: any) {
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      openOverlap(entry);
    }
  }

  let searchTimer: ReturnType<typeof setTimeout> | null = null;
  function onSearchInput(e: Event) {
    const raw = (e.currentTarget as HTMLInputElement).value.slice(0, MAX_SEARCH);
    if (searchTimer) clearTimeout(searchTimer);
    searchTimer = setTimeout(() => {
      searchTimer = null;
      ceFilterState.searchQuery = raw;
      ceFilterState.currentPage = 1;
    }, DEBOUNCE_MS);
  }
  $effect(() => () => {
    if (searchTimer) clearTimeout(searchTimer);
  });

  $effect(() => {
    if (!appState.clientReady) return;
    if (appState.activeTab !== "cefilter" && appState.pendingNav?.type !== "ce") return;
    void ceFilterState.ensureLoaded();
  });

  /* The grid columns are the window staircase; the combo grid instead measures its own container, which
     collapses to 0 while the CE sub-panel is the visible one (so the window fallback applies there). */
  let comboResultsEl = $state<HTMLDivElement | null>(null);
  function updateCols() {
    const w = window.innerWidth;
    const nextCols = w >= 1120 ? 6 : w >= 940 ? 5 : w >= 760 ? 4 : w >= 580 ? 3 : 2;
    if (ceFilterState.cols !== nextCols) ceFilterState.cols = nextCols;
    const cw = ceFilterState.subTab === "servant" ? (comboResultsEl?.clientWidth ?? 0) : 0;
    const nextComboCols =
      cw > 16 ? Math.max(1, Math.floor((cw - 16 + 8) / (280 + 8))) : w >= 940 ? 3 : w >= 660 ? 2 : 1;
    if (ceFilterState.comboCols !== nextComboCols) ceFilterState.comboCols = nextComboCols;
  }
  $effect(() => {
    updateCols();
    let raf: number | null = null;
    const onResize = () => {
      if (raf !== null) return;
      raf = requestAnimationFrame(() => {
        raf = null;
        updateCols();
      });
    };
    window.addEventListener("resize", onResize);
    return () => {
      window.removeEventListener("resize", onResize);
      if (raf !== null) cancelAnimationFrame(raf);
    };
  });
  $effect(() => {
    if (ceFilterState.subTab === "servant") updateCols();
  });

  /* The changelog jump: clear whatever was picked and select exactly this one CE, then show the CE panel. */
  $effect(() => {
    const nav = appState.pendingNav;
    if (!nav || nav.type !== "ce") return;
    const ceId = nav.ceId;
    appState.clearPendingNav();
    void ceFilterState.ensureLoaded().then(() => {
      ceFilterState.selectSingleCE(ceId);
    });
  });

  /* Modals are only needed once opened; fetch each on first open. The plain in-flight guards keep a
     transient import failure retryable: the catch clears the guard and resets the store's open flag,
     so the next click re-triggers the effect. */
  $effect(() => {
    if (ceFilterState.cePickerOpen && !CePicker && !cePickerLoading) {
      cePickerLoading = true;
      void import("./CePickerModal.svelte")
        .then((m) => {
          CePicker = m.default;
        })
        .catch((e) => {
          console.warn("CePickerModal failed to load", e);
          ceFilterState.cePickerOpen = false;
        })
        .finally(() => {
          cePickerLoading = false;
        });
    }
  });

  $effect(() => {
    if (ceFilterState.overlapOpen && !CeOverlap && !ceOverlapLoading) {
      ceOverlapLoading = true;
      void import("./CeOverlapModal.svelte")
        .then((m) => {
          CeOverlap = m.default;
        })
        .catch((e) => {
          console.warn("CeOverlapModal failed to load", e);
          ceFilterState.closeOverlap();
        })
        .finally(() => {
          ceOverlapLoading = false;
        });
    }
  });

  $effect(() => {
    if (ceFilterState.servantPickerOpen && !ServantPicker && !servantPickerLoading) {
      servantPickerLoading = true;
      void import("#ui/ServantPickerModal.svelte")
        .then((m) => {
          ServantPicker = m.default;
        })
        .catch((e) => {
          console.warn("ServantPickerModal failed to load", e);
          ceFilterState.servantPickerOpen = false;
        })
        .finally(() => {
          servantPickerLoading = false;
        });
    }
  });

  $effect(() => {
    if (ceFilterState.filterModalOpen && !FilterModal && !filterModalLoading) {
      filterModalLoading = true;
      void import("#ui/FilterSettingsModal.svelte")
        .then((m) => {
          FilterModal = m.default;
        })
        .catch((e) => {
          console.warn("FilterSettingsModal failed to load", e);
          ceFilterState.filterModalOpen = false;
        })
        .finally(() => {
          filterModalLoading = false;
        });
    }
  });
</script>

<div class="card">
  <div class="card-inner">
    <div class="cefilter-subtabs" id="cefilterSubtabs">
      <button
        type="button"
        class="tab-btn cefilter-subtab-btn"
        class:active={ceFilterState.subTab === "ce"}
        data-subtab="ce"
        aria-pressed={ceFilterState.subTab === "ce"}
        data-i18n="ceFilter.subtab.ce"
        onclick={() => ceFilterState.setSubTab("ce")}
      >
        {tr("ceFilter.subtab.ce")}
      </button>
      <button
        type="button"
        class="tab-btn cefilter-subtab-btn"
        class:active={ceFilterState.subTab === "servant"}
        data-subtab="servant"
        aria-pressed={ceFilterState.subTab === "servant"}
        data-i18n="ceFilter.subtab.servant"
        onclick={() => ceFilterState.setSubTab("servant")}
      >
        {tr("ceFilter.subtab.servant")}
      </button>
    </div>

    <div class="cefilter-subpanel" data-subpanel="ce" hidden={ceFilterState.subTab !== "ce"}>
      <div class="card-title" data-i18n="ceFilter.craftEssences">{tr("ceFilter.craftEssences")}</div>
      <div class="cefilter-controls">
        <button
          class="cefilter-add-btn"
          id="cefilterAddBtn"
          type="button"
          data-i18n="ceFilter.addCe"
          onclick={() => (ceFilterState.cePickerOpen = true)}
        >
          {tr("ceFilter.addCe")}
        </button>
        <button
          class="cefilter-add-btn cefilter-add-btn--clear"
          id="cefilterClearBtn"
          type="button"
          data-i18n="ceFilter.clearAllCount"
          hidden={ceFilterState.selectedCEs.length === 0}
          onclick={() => ceFilterState.clearCEs()}
        >
          {ceFilterState.selectedCEs.length > 0
            ? tr("ceFilter.clearAllCount", { count: ceFilterState.selectedCEs.length })
            : tr("ceFilter.clearAll")}
        </button>
        <div class="cefilter-mode-row" bind:this={modeRowEl}>
          <label class="cefilter-mode-label" for="cefilterMode" data-i18n="ceFilter.matchMode">
            {tr("ceFilter.matchMode")}
          </label>
          <select
            class="select-field"
            id="cefilterMode"
            value={ceFilterState.mode}
            onchange={(e) => {
              ceFilterState.setMode((e.currentTarget as HTMLSelectElement).value as "all" | "any" | "custom");
              (e.currentTarget as HTMLSelectElement).blur();
            }}
          >
            <option value="all" data-i18n="ceFilter.mode.all">{tr("ceFilter.mode.all")}</option>
            <option value="any" data-i18n="ceFilter.mode.any">{tr("ceFilter.mode.any")}</option>
            <option value="custom" data-i18n="ceFilter.mode.custom">{tr("ceFilter.mode.custom")}</option>
          </select>
          <div id="cefilterCustomCount" class="cefilter-custom-count" class:visible={customVisible}>
            {#if customVisible}
              {#each customCounts as n (n)}
                <div
                  class="ce-count-btn"
                  class:active={ceFilterState.matchCustomCounts.includes(n)}
                  role="button"
                  tabindex="0"
                  aria-pressed={ceFilterState.matchCustomCounts.includes(n)}
                  onclick={() => ceFilterState.toggleCustomCount(n)}
                  onkeydown={(e) => {
                    if (e.key === "Enter" || e.key === " ") {
                      e.preventDefault();
                      ceFilterState.toggleCustomCount(n);
                    }
                  }}
                >
                  {n}
                </div>
              {/each}
            {/if}
          </div>
        </div>
      </div>
      <div class="cefilter-chips" id="cefilterChips">
        {#each ceFilterState.selectedCEs as ceId (`${ceId}:${localeTick}`)}
          {@const ce = CEById.get(ceId)}
          {#if ce}
            <div class="cefilter-chip flex-row">
              {#if failedCEs.includes(ceId)}
                <div class="cefilter-match-badge-fallback">{ceId}</div>
              {:else}
                <img
                  src={assetUrl(ce.thumbImage)}
                  alt={ce.name}
                  loading="lazy"
                  decoding="async"
                  onerror={() => markCEFailed(ceId)}
                />
              {/if}
              <button
                class="cefilter-chip-remove flex-row"
                type="button"
                aria-label={tr("ceFilter.removeAria", { name: ce.name })}
                onclick={() => ceFilterState.toggleCE(ceId)}
              >
                ✕
              </button>
            </div>
          {/if}
        {/each}
      </div>
    </div>

    <div class="cefilter-subpanel" data-subpanel="servant" hidden={ceFilterState.subTab !== "servant"}>
      <div class="card-title" data-i18n="servantInfo.title">{tr("servantInfo.title")}</div>
      <div class="cefilter-controls">
        <button
          class="cefilter-add-btn"
          id="cefilterServantAddBtn"
          type="button"
          data-i18n="ceFilter.addServant"
          onclick={() => (ceFilterState.servantPickerOpen = true)}
        >
          {tr("ceFilter.addServant")}
        </button>
        <button
          class="cefilter-add-btn cefilter-add-btn--clear"
          id="cefilterServantClearBtn"
          type="button"
          data-i18n="ceFilter.clearAllCount"
          hidden={ceFilterState.pickedServantIds.length === 0}
          onclick={() => ceFilterState.clearPickedServants()}
        >
          {ceFilterState.pickedServantIds.length > 0
            ? tr("ceFilter.clearAllCount", { count: ceFilterState.pickedServantIds.length })
            : tr("ceFilter.clearAll")}
        </button>
      </div>
      <div class="cefilter-chips" id="cefilterServantChips">
        {#each ceFilterState.pickedServantIds as id (`${id}:${localeTick}`)}
          {@const s = ServantData.getServant(id)}
          {#if s}
            {@const title = s.altName ? `${s.name} / ${s.altName}` : s.name}
            <div class="cefilter-chip flex-row">
              {#if failedServants.includes(id)}
                <div class="servant-slot-portrait-fallback">{id}</div>
              {:else if s.altImage}
                <div class="servant-swap-wrap">
                  <img
                    class="servant-swap-a"
                    src={assetUrl(s.image)}
                    alt={s.name}
                    {title}
                    loading="lazy"
                    decoding="async"
                    onerror={() => markServantFailed(id)}
                  />
                  <img
                    class="servant-swap-b"
                    src={assetUrl(s.altImage)}
                    alt={s.name}
                    aria-hidden="true"
                    loading="lazy"
                    decoding="async"
                  />
                </div>
              {:else}
                <img
                  src={assetUrl(s.image)}
                  alt={s.name}
                  {title}
                  loading="lazy"
                  decoding="async"
                  onerror={() => markServantFailed(id)}
                />
              {/if}
              <button
                class="cefilter-chip-remove flex-row"
                type="button"
                aria-label={tr("ceFilter.removeAria", { name: s.name })}
                onclick={() => ceFilterState.removePickedServant(id)}
              >
                ✕
              </button>
            </div>
          {/if}
        {/each}
      </div>
    </div>
  </div>
</div>

<div class="card">
  <div class="card-inner">
    <div class="cefilter-subpanel" data-subpanel="ce" hidden={ceFilterState.subTab !== "ce"}>
      <div class="card-title cefilter-results-header">
        <span data-i18n="servantInfo.title">{tr("servantInfo.title")}</span>
      </div>
      <div class="cefilter-search-container">
        <input
          type="text"
          class="search-filter cefilter-search-input"
          id="cefilterSearchInput"
          aria-label={tr("servantInfo.searchAria")}
          placeholder={tr("servantInfo.searchPlaceholder")}
          data-i18n-placeholder="servantInfo.searchPlaceholder"
          autocomplete="off"
          maxlength={MAX_SEARCH}
          value={ceFilterState.searchQuery}
          oninput={onSearchInput}
        />
      </div>
      <div class="cefilter-sort-row">
        <button
          type="button"
          class="cefilter-filter-btn"
          class:active={hasActiveFilters}
          id="cefilterFilterBtn"
          aria-haspopup="dialog"
          aria-label={tr("servantInfo.filterBtnAria")}
          data-i18n="servantInfo.filterBtn"
          onclick={() => (ceFilterState.filterModalOpen = true)}
        >
          {tr("servantInfo.filterBtn")}
        </button>
        <select
          class="select-field cefilter-sort-select"
          id="cefilterSortBy"
          aria-label={tr("servantInfo.sortByAria")}
          value={ceFilterState.sortBy}
          onchange={(e) => {
            ceFilterState.sortBy = (e.currentTarget as HTMLSelectElement).value as "id" | "rarity" | "class";
            ceFilterState.currentPage = 1;
            (e.currentTarget as HTMLSelectElement).blur();
          }}
        >
          <option value="id" data-i18n="servantInfo.sort.id">{tr("servantInfo.sort.id")}</option>
          <option value="rarity" data-i18n="servantInfo.sort.rarity">{tr("servantInfo.sort.rarity")}</option>
          <option value="class" data-i18n="servantInfo.sort.class">{tr("servantInfo.sort.class")}</option>
        </select>
        <button
          type="button"
          class="cefilter-sort-order-btn"
          id="cefilterSortOrderToggle"
          data-order={ceFilterState.sortOrder}
          aria-label={sortLabel}
          title={sortLabel}
          onclick={() => {
            ceFilterState.sortOrder = ceFilterState.sortOrder === "asc" ? "desc" : "asc";
            ceFilterState.currentPage = 1;
          }}
        >
          <span class="cefilter-sort-order-icon">{ceFilterState.sortOrder === "desc" ? "▼" : "▲"}</span>
        </button>
      </div>

      {#snippet pagination(id: string)}
        <div class="cefilter-pagination" {id}>
          <button
            type="button"
            class="cefilter-page-btn"
            aria-label={tr("servantInfo.prevPage")}
            disabled={page <= 1}
            onclick={() => (ceFilterState.currentPage = page - 1)}
          >
            ‹
          </button>
          <span class="cefilter-page-indicator">{indexReady ? `${page} / ${totalPages}` : "1 / –"}</span>
          <button
            type="button"
            class="cefilter-page-btn"
            aria-label={tr("servantInfo.nextPage")}
            disabled={page >= totalPages}
            onclick={() => (ceFilterState.currentPage = page + 1)}
          >
            ›
          </button>
        </div>
      {/snippet}

      {@render pagination("cefilterPaginationTop")}

      <div class="cefilter-results-grid grid" id="cefilterResults" data-hydrated={indexReady ? "1" : undefined}>
        {#key localeTick}
          {#if !indexReady}
            {#each BLANK_SLOTS as slot (slot)}
              <div class="cefilter-servant-card servant-info-card servant-info-card-placeholder" aria-hidden="true">
                <div class="servant-info-portrait-slot"></div>
                <div class="cefilter-servant-name">&nbsp;</div>
              </div>
            {/each}
          {:else if pageSlice.length === 0}
            <div class="servant-info-empty" data-i18n="ceFilter.noMatch">{tr("ceFilter.noMatch")}</div>
          {:else}
            {#each pageSlice as entry, idx (`${entry.servant.id}:${(entry.matchedAscensions ?? []).join(",")}`)}
              {@const d = ServantData.resolveEntryDisplay(entry, entry.matchingCEs)}
              {@const isActive = appState.activeTab === "cefilter"}
              {@const isPriority = isActive && page === 1 && idx < cols}
              {@const isEager = isActive && idx < cols * 2}
              <div class="cefilter-servant-card">
                {#if failedServants.includes(entry.servant.id)}
                  <div class="servant-slot-portrait-fallback">{entry.servant.id}</div>
                {:else if d.altImgSrc}
                  <div
                    class="servant-swap-wrap"
                    class:cefilter-portrait-clickable={entry.matchingCEs.length > 0}
                    role="button"
                    tabindex={entry.matchingCEs.length > 0 ? 0 : -1}
                    aria-label={tr("ceFilter.showSharedAria", { name: entry.servant.name })}
                    aria-disabled={entry.matchingCEs.length === 0}
                    onclick={() => openOverlap(entry)}
                    onkeydown={(e) => onPortraitKey(e, entry)}
                  >
                    <img
                      class="servant-slot-portrait servant-swap-a"
                      src={assetUrl(d.imgSrc)}
                      alt={entry.servant.name}
                      loading={isEager ? "eager" : "lazy"}
                      decoding="async"
                      fetchpriority={isPriority ? "high" : undefined}
                      onerror={() => markServantFailed(entry.servant.id)}
                    />
                    <img
                      class="servant-slot-portrait servant-swap-b"
                      src={assetUrl(d.altImgSrc)}
                      alt={entry.servant.name}
                      aria-hidden="true"
                      loading={isEager ? "eager" : "lazy"}
                      decoding="async"
                    />
                  </div>
                {:else}
                  <!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
                  <!-- svelte-ignore a11y_no_noninteractive_tabindex -->
                  <img
                    class="servant-slot-portrait"
                    class:cefilter-portrait-clickable={entry.matchingCEs.length > 0}
                    src={assetUrl(d.imgSrc)}
                    alt={entry.servant.name}
                    loading={isEager ? "eager" : "lazy"}
                    decoding="async"
                    fetchpriority={isPriority ? "high" : undefined}
                    onerror={() => markServantFailed(entry.servant.id)}
                    tabindex={entry.matchingCEs.length > 0 ? 0 : -1}
                    onclick={() => openOverlap(entry)}
                    onkeydown={(e) => onPortraitKey(e, entry)}
                  />
                {/if}
                {#if d.altDisplayName}
                  <div class="cefilter-servant-name servant-swap-name">
                    <span class="servant-swap-a">{d.displayName}</span><span class="servant-swap-b" aria-hidden="true">
                      {d.altDisplayName}
                    </span>
                  </div>
                {:else}
                  <div class="cefilter-servant-name">{d.displayName}</div>
                {/if}
                {#if d.labelParts.length > 0}
                  <div class="cefilter-ascension-label">{d.labelParts.join("\n")}</div>
                {/if}
                {#if entry.matchingCEs.length > 0}
                  <div class="ce-badges grid-micro">
                    {#each entry.matchingCEs as ce (ce.id)}
                      {#if failedCEs.includes(ce.id)}
                        <div class="cefilter-match-badge-fallback">{ce.id}</div>
                      {:else}
                        <!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
                        <!-- svelte-ignore a11y_no_noninteractive_tabindex -->
                        <img
                          class="cefilter-match-badge"
                          src={assetUrl(ce.thumbImage)}
                          alt={ce.name}
                          title={ce.name}
                          loading={isEager ? "eager" : "lazy"}
                          decoding="async"
                          tabindex="0"
                          onclick={(e) => {
                            e.stopPropagation();
                            if (!ceFilterState.selectedCEs.includes(ce.id)) ceFilterState.toggleCE(ce.id);
                          }}
                          onkeydown={(e) => {
                            if (e.key === "Enter" || e.key === " ") {
                              e.preventDefault();
                              if (!ceFilterState.selectedCEs.includes(ce.id)) ceFilterState.toggleCE(ce.id);
                            }
                          }}
                          onerror={() => markCEFailed(ce.id)}
                        />
                      {/if}
                    {/each}
                  </div>
                {/if}
              </div>
            {/each}
          {/if}
        {/key}
      </div>

      {@render pagination("cefilterPaginationBottom")}
    </div>

    <div class="cefilter-subpanel" data-subpanel="servant" hidden={ceFilterState.subTab !== "servant"}>
      <div class="card-title cefilter-results-header">
        <span data-i18n="ceFilter.sharedTitle">{tr("ceFilter.sharedTitle")}</span>
      </div>

      {#snippet comboPagination(id: string)}
        <div
          class="cefilter-pagination"
          {id}
          hidden={ceFilterState.comboGroups.length === 0 && indexReady && !ceFilterState.comboLoading}
        >
          <button
            type="button"
            class="cefilter-page-btn"
            aria-label={tr("servantInfo.prevPage")}
            disabled={ceFilterState.comboGroups.length === 0 || comboPage <= 1}
            onclick={() => (ceFilterState.comboPage = comboPage - 1)}
          >
            ‹
          </button>
          <span class="cefilter-page-indicator">
            {ceFilterState.comboGroups.length > 0 ? `${comboPage} / ${comboTotalPages}` : "1 / –"}
          </span>
          <button
            type="button"
            class="cefilter-page-btn"
            aria-label={tr("servantInfo.nextPage")}
            disabled={ceFilterState.comboGroups.length === 0 || comboPage >= comboTotalPages}
            onclick={() => (ceFilterState.comboPage = comboPage + 1)}
          >
            ›
          </button>
        </div>
      {/snippet}

      {@render comboPagination("cefilterComboPaginationTop")}
      <div class="cefilter-combo-results" id="cefilterComboResults" bind:this={comboResultsEl}>
        {#key localeTick}
          {#if ceFilterState.comboGroups.length > 0}
            <div class="cefilter-combo-grid">
              {#each comboSlice as group, index (group.ceIds.join(",") + ":" + index)}
                <ComboCard {group} onSelectCE={selectCEFromCombo} />
              {/each}
            </div>
          {:else if !indexReady || ceFilterState.comboLoading}
            <div class="cefilter-combo-grid">
              {#each COMBO_PLACEHOLDER_SLOTS as slot (slot)}
                <div
                  class="cefilter-servant-card cefilter-combo-card servant-info-card-placeholder"
                  aria-hidden="true"
                ></div>
              {/each}
            </div>
          {/if}
        {/key}
      </div>
      {@render comboPagination("cefilterComboPaginationBottom")}
      <div class="cefilter-combo-empty" id="cefilterComboEmpty" hidden={comboEmptyNote === ""}>{comboEmptyNote}</div>
      <div class="cefilter-combo-unshared" id="cefilterComboUnshared" hidden={comboUnsharedText === ""}>
        {comboUnsharedText}
      </div>
      <div class="cefilter-combo-truncated" id="cefilterComboTruncated" hidden={!ceFilterState.comboTruncated}>
        {tr("ceFilter.comboTruncated")}
      </div>
    </div>
  </div>
</div>

{#if CePicker}
  <CePicker />
{/if}
{#if CeOverlap}
  <CeOverlap />
{/if}
{#if ServantPicker}
  <ServantPicker
    open={ceFilterState.servantPickerOpen}
    multi={true}
    selected={ceFilterState.pickedServantIds}
    onApplyMulti={(ids) => ceFilterState.setPickedServants(ids)}
    onClose={() => (ceFilterState.servantPickerOpen = false)}
  />
{/if}

{#if FilterModal}
  <FilterModal
    open={ceFilterState.filterModalOpen}
    prefix="cefilter"
    filters={ceFilterState.filters}
    {avail}
    {countChips}
    showMatchCount={true}
    onApply={(next) => {
      ceFilterState.filters = { ...next, matchCounts: next.matchCounts ?? [] };
      ceFilterState.currentPage = 1;
    }}
    onClose={() => (ceFilterState.filterModalOpen = false)}
  />
{/if}
