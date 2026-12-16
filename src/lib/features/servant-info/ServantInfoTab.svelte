<script lang="ts">
  import type { Component } from "svelte";
  import { appState, tr } from "#stores/app.svelte";
  import { DEBOUNCE_MS, MAX_SEARCH, servantInfoState as st } from "#stores/servant-info.svelte";
  import { ServantData, getIndexVersion, getLocaleVersion } from "#stores/data.svelte";
  import { ServantFilters, ServantSort } from "#core/servant-filters";
  import { assetUrl } from "#core/asset-url";
  import "../../../styles/04-servant-info.css";

  /* Matches the SSR placeholder grid so the first paint has no layout shift. */
  const BLANK_SLOTS = Array.from({ length: 30 }, (_, i) => i);

  let DetailModal: Component | null = $state(null);
  let FilterModal: Component<any> | null = $state(null);
  let filterModalLoading = false;
  let detailModalLoading = false;
  let failedIds = $state<string[]>([]);
  /* True once this tab has actually been active on the client: keeps hidden SSR placeholders intact
     and prevents hidden-tab filtering or portrait fetches when the user lands on another tab. */
  let hasActivated = $state(false);

  /* The index is a plain (non-reactive) array, so reading index + locale versions makes this recompute
     only when the index loads or names re-localize, never when traits or bond-growth load. */
  const servants = $derived.by(() => {
    void getIndexVersion();
    void getLocaleVersion();
    return ServantData.servants;
  });
  const indexReady = $derived(servants.length > 0);
  const gridReady = $derived(indexReady && hasActivated);

  const cols = $derived(st.cols);
  const pageSize = $derived(cols * 5);

  const matched = $derived.by(() => {
    if (!hasActivated) return [];
    const query = (st.searchQuery || "").toLowerCase().trim();
    const matcher = st.hasActiveFilters() ? ServantFilters.compile(st.filters) : null;
    return servants.filter((s: any) => {
      if (query && !(s._search || "").includes(query)) return false;
      if (matcher && !matcher(ServantData.getAllTraitSet(s.id), ServantData.getNpTagSet(s.id))) return false;
      return true;
    });
  });

  const filtered = $derived(
    matched.length
      ? ServantSort.sorted(
          matched,
          st.sortBy,
          st.sortOrder,
          (s: any) => s.collectionNo || s.id,
          (s: any) => ServantData.getAllTraits(s.id),
        )
      : matched,
  );

  const totalPages = $derived(Math.max(1, Math.ceil(filtered.length / pageSize)));
  const page = $derived(Math.min(Math.max(1, st.currentPage), totalPages));
  const pageSlice = $derived(filtered.slice((page - 1) * pageSize, (page - 1) * pageSize + pageSize));

  /* The page can shrink under the current one after a filter or a search; pull the state back in. */
  $effect(() => {
    if (st.currentPage !== page) st.currentPage = page;
  });

  $effect(() => {
    if (!appState.clientReady) return;
    if (appState.activeTab !== "servantinfo" && appState.pendingNav?.type !== "servant") return;
    hasActivated = true;
    void ServantData.loadIndex().catch(() => {});
  });

  $effect(() => {
    st.updateCols(window.innerWidth);
    const onResize = () => st.updateCols(window.innerWidth);
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  });

  let searchTimer: ReturnType<typeof setTimeout> | null = null;
  function onSearchInput(e: Event) {
    const raw = (e.currentTarget as HTMLInputElement).value.slice(0, MAX_SEARCH);
    if (searchTimer) clearTimeout(searchTimer);
    searchTimer = setTimeout(() => {
      searchTimer = null;
      st.searchQuery = raw;
      st.currentPage = 1;
    }, DEBOUNCE_MS);
  }
  $effect(() => () => {
    if (searchTimer) clearTimeout(searchTimer);
  });

  function markFailed(id: string) {
    if (!failedIds.includes(id)) failedIds = [...failedIds, id];
  }

  /* The changelog jump: a row carries an svtId (and the dress's costumeId), so resolve it against
     the index and reuse the card's own open path. */
  $effect(() => {
    const nav = appState.pendingNav;
    if (!nav || nav.type !== "servant") return;
    const { svtId, costumeId, openerEl } = nav;
    appState.clearPendingNav();
    void st.openById(svtId, openerEl ?? null, { costumeId: costumeId ?? null });
  });

  /* The detail modal is a big module (capture engine + modern-screenshot); fetch it on first open. */
  $effect(() => {
    if (st.detailOpen && !DetailModal && !detailModalLoading) {
      detailModalLoading = true;
      void import("./ServantDetailModal.svelte")
        .then((m) => {
          DetailModal = m.default;
        })
        .catch((e) => {
          console.warn("ServantDetailModal failed to load", e);
          st.closeDetail();
        })
        .finally(() => {
          detailModalLoading = false;
        });
    }
  });

  /* The filter dialog is only needed once its button opens it; fetch it on first open. */
  $effect(() => {
    if (st.filterModalOpen && !FilterModal && !filterModalLoading) {
      filterModalLoading = true;
      void import("#ui/FilterSettingsModal.svelte")
        .then((m) => {
          FilterModal = m.default;
        })
        .catch((e) => {
          console.warn("FilterSettingsModal failed to load", e);
          st.filterModalOpen = false;
        })
        .finally(() => {
          filterModalLoading = false;
        });
    }
  });

  const sortLabel = $derived(st.sortOrder === "desc" ? tr("servantInfo.sortDesc") : tr("servantInfo.sortAsc"));
</script>

<div class="card">
  <div class="card-inner">
    <div class="card-title cefilter-results-header">
      <span data-i18n="servantInfo.title">{tr("servantInfo.title")}</span>
    </div>
    <div class="cefilter-search-container">
      <input
        type="text"
        class="search-filter cefilter-search-input"
        id="servantInfoSearchInput"
        aria-label={tr("servantInfo.searchAria")}
        placeholder={tr("servantInfo.searchPlaceholder")}
        data-i18n-placeholder="servantInfo.searchPlaceholder"
        value={st.searchQuery}
        maxlength={MAX_SEARCH}
        autocomplete="off"
        oninput={onSearchInput}
      />
    </div>
    <div class="cefilter-sort-row">
      <button
        type="button"
        class="cefilter-filter-btn"
        class:active={st.hasActiveFilters()}
        id="servantInfoFilterBtn"
        aria-haspopup="dialog"
        aria-label={tr("servantInfo.filterBtnAria")}
        data-i18n="servantInfo.filterBtn"
        onclick={() => (st.filterModalOpen = true)}
      >
        {tr("servantInfo.filterBtn")}
      </button>
      <select
        class="select-field cefilter-sort-select"
        id="servantInfoSortSelect"
        aria-label={tr("servantInfo.sortByAria")}
        value={st.sortBy}
        onchange={(e) => {
          st.sortBy = (e.currentTarget as HTMLSelectElement).value as "id" | "rarity" | "class";
          st.currentPage = 1;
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
        id="servantInfoSortDirBtn"
        data-order={st.sortOrder}
        aria-label={sortLabel}
        title={sortLabel}
        onclick={() => {
          st.sortOrder = st.sortOrder === "asc" ? "desc" : "asc";
          st.currentPage = 1;
        }}
      >
        <span class="cefilter-sort-order-icon">{st.sortOrder === "desc" ? "▼" : "▲"}</span>
      </button>
    </div>

    {#snippet pagination(id: string)}
      <div class="cefilter-pagination" {id}>
        <button
          type="button"
          class="cefilter-page-btn"
          aria-label={tr("servantInfo.prevPage")}
          disabled={page <= 1}
          onclick={() => (st.currentPage = page - 1)}
        >
          ‹
        </button>
        <span class="cefilter-page-indicator">{gridReady ? `${page} / ${totalPages}` : "1 / –"}</span>
        <button
          type="button"
          class="cefilter-page-btn"
          aria-label={tr("servantInfo.nextPage")}
          disabled={page >= totalPages}
          onclick={() => (st.currentPage = page + 1)}
        >
          ›
        </button>
      </div>
    {/snippet}

    {@render pagination("servantInfoPaginationTop")}

    <div class="cefilter-results-grid grid" id="servantInfoResults" data-hydrated={gridReady ? "1" : undefined}>
      {#if !gridReady}
        {#each BLANK_SLOTS as slot (slot)}
          <div class="cefilter-servant-card servant-info-card servant-info-card-placeholder" aria-hidden="true">
            <div class="servant-info-portrait-slot"></div>
            <div class="cefilter-servant-name">&nbsp;</div>
          </div>
        {/each}
      {:else if pageSlice.length === 0}
        <div class="servant-info-empty">{tr("servantInfo.emptySearch")}</div>
      {:else}
        {#each pageSlice as s, idx (`${s.id}:${getLocaleVersion()}`)}
          {@const isActive = appState.activeTab === "servantinfo"}
          {@const isPriority = isActive && page === 1 && idx < cols}
          {@const isEager = isActive && idx < cols * 2}
          <div
            class="cefilter-servant-card servant-info-card"
            role="button"
            tabindex="0"
            aria-label={tr("servantInfo.viewServantAria", { name: s.name })}
            data-svt-id={s.id}
            onclick={(e) => void st.openDetail(s, e.currentTarget as HTMLElement)}
            onkeydown={(e) => {
              if (e.key === "Enter" || e.key === " ") {
                e.preventDefault();
                void st.openDetail(s, e.currentTarget as HTMLElement);
              }
            }}
          >
            <div class="servant-info-portrait-slot">
              {#if failedIds.includes(s.id)}
                <div class="servant-slot-portrait-fallback">{s.id}</div>
              {:else if s.altImage}
                <div class="servant-swap-wrap">
                  <img
                    class="servant-slot-portrait servant-swap-a"
                    src={assetUrl(s.image)}
                    alt={s.name}
                    loading={isEager ? "eager" : "lazy"}
                    decoding="async"
                    fetchpriority={isPriority ? "high" : undefined}
                    onerror={() => markFailed(s.id)}
                  />
                  <img
                    class="servant-slot-portrait servant-swap-b"
                    src={assetUrl(s.altImage)}
                    alt={s.name}
                    aria-hidden="true"
                    loading={isEager ? "eager" : "lazy"}
                    decoding="async"
                  />
                </div>
              {:else}
                <img
                  class="servant-slot-portrait"
                  src={assetUrl(s.image)}
                  alt={s.name}
                  loading={isEager ? "eager" : "lazy"}
                  decoding="async"
                  fetchpriority={isPriority ? "high" : undefined}
                  onerror={() => markFailed(s.id)}
                />
              {/if}
            </div>
            {#if s.altName}
              <div class="cefilter-servant-name servant-swap-name">
                <span class="servant-swap-a">{s.name}</span><span class="servant-swap-b" aria-hidden="true">
                  {s.altName}
                </span>
              </div>
            {:else}
              <div class="cefilter-servant-name">{s.name}</div>
            {/if}
          </div>
        {/each}
      {/if}
    </div>

    {@render pagination("servantInfoPaginationBottom")}
  </div>
</div>

{#if FilterModal}
  <FilterModal
    open={st.filterModalOpen}
    prefix="servantInfo"
    filters={st.filters}
    showNpFilters={true}
    onApply={(next) =>
      st.applyFilters({
        ...next,
        npTypeFilters: next.npTypeFilters ?? [],
        npEffectFilters: next.npEffectFilters ?? [],
      })}
    onClose={() => (st.filterModalOpen = false)}
  />
{/if}

{#if DetailModal}
  <DetailModal />
{/if}
