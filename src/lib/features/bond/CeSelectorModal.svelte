<script lang="ts">
  import Modal from "#ui/Modal.svelte";
  import VirtualGrid from "#ui/VirtualGrid.svelte";
  import { bondState } from "#stores/bond.svelte";
  import { CEList, getCeLocaleVersion } from "#stores/ce-data.svelte";
  import { assetUrl } from "#core/asset-url";
  import { DEBOUNCE_MS } from "#core/constants";
  import { tr } from "#stores/app.svelte";

  let searchQuery = $state("");
  let failedIds = $state<string[]>([]);
  let filterCollapsed = $state(true);
  let wasOpen = false;

  /* Legacy re-seeds the search, collapses the filter and clears the broken-image marks on every open. */
  $effect(() => {
    if (bondState.cePickerTarget && !wasOpen) {
      searchQuery = "";
      filterCollapsed = true;
      failedIds = [];
    }
    wasOpen = bondState.cePickerTarget !== null;
  });

  /* The index is a plain array, so `getCeLocaleVersion()` is what makes this recompute after a load or a
     locale refresh. */
  const filteredCEs = $derived.by(() => {
    void getCeLocaleVersion();
    const q = searchQuery.toLowerCase().trim();
    if (!q) return CEList;
    return CEList.filter((c) =>
      c._search ? c._search.includes(q) : c.id.toLowerCase().includes(q) || c.name.toLowerCase().includes(q),
    );
  });

  const subOptions = $derived.by(() => {
    void getCeLocaleVersion();
    const target = bondState.ceSubTarget;
    return target && target.groupCE ? target.groupCE.options || [] : [];
  });

  const localeTick = $derived(getCeLocaleVersion());

  let searchTimer: ReturnType<typeof setTimeout> | null = null;
  function onSearchInput(e: Event) {
    const raw = (e.currentTarget as HTMLInputElement).value;
    if (searchTimer) clearTimeout(searchTimer);
    searchTimer = setTimeout(() => {
      searchTimer = null;
      searchQuery = raw;
    }, DEBOUNCE_MS);
  }
  $effect(() => () => {
    if (searchTimer) clearTimeout(searchTimer);
  });

  function markFailed(id: string) {
    if (!failedIds.includes(id)) failedIds = [...failedIds, id];
  }

  function pick(ce: any) {
    if (ce.isGroup && ce.options?.length) bondState.openCeSubPicker(ce);
    else bondState.pickCE(ce.id, null);
  }

  /* A grouped option's own name repeats the series name, so the picker shows only the part after ": ". */
  function subLabel(name: string) {
    const idx = name.indexOf(": ");
    return idx !== -1 ? name.slice(idx + 2) : name;
  }
</script>

<Modal
  open={Boolean(bondState.cePickerTarget)}
  id="ceModal"
  labelledBy="ceModalTitle"
  onClose={() => bondState.closeCePicker()}
>
  <div class="servant-modal-header">
    <span class="ascension-modal-title" id="ceModalTitle" data-i18n="bond.selectCe">{tr("bond.selectCe")}</span>
    <button
      class="servant-modal-close"
      id="ceModalClose"
      type="button"
      aria-label={tr("filter.close")}
      onclick={() => bondState.closeCePicker()}
    >
      ✕
    </button>
  </div>

  <div id="ceFilterArea">
    <div class="filter" class:collapsed={filterCollapsed}>
      <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
      <div class="filter-header" onclick={() => (filterCollapsed = !filterCollapsed)}>
        <span data-i18n="bond.filters">{tr("bond.filters")}</span>
        <span class="filter-arrow">▼</span>
      </div>
      <div class="filter-content">
        <input
          type="text"
          class="search-filter"
          name="bond-ce-search"
          aria-label={tr("ceFilter.ceSearchAria")}
          placeholder={tr("servantInfo.searchPlaceholder")}
          data-i18n-placeholder="servantInfo.searchPlaceholder"
          autocomplete="off"
          value={searchQuery}
          oninput={onSearchInput}
        />
        <div class="filter-group"></div>
      </div>
    </div>
  </div>

  <VirtualGrid
    items={filteredCEs}
    id="cePickerGrid"
    className="servant-picker-grid grid-sm servant-picker-grid--ce"
    role="list"
    ariaLabelledby="ceModalTitle"
    itemHeight={136}
    minColWidth={130}
    keyOf={(ce: any) => `${ce.id}:${localeTick}`}
  >
    {#snippet children(ce: any, index: number)}
      <div class="servant-picker-listitem" role="listitem" aria-setsize={filteredCEs.length} aria-posinset={index + 1}>
        <div
          class="servant-picker-item"
          role="button"
          tabindex="0"
          onclick={() => pick(ce)}
          onkeydown={(e) => {
            if (e.key === "Enter" || e.key === " ") {
              e.preventDefault();
              pick(ce);
            }
          }}
        >
          {#if failedIds.includes(ce.id)}
            <div class="servant-slot-portrait-fallback">{ce.id}</div>
          {:else}
            <img
              src={assetUrl(ce.image)}
              alt={ce.name}
              loading="lazy"
              decoding="async"
              onerror={() => markFailed(ce.id)}
            />
          {/if}
          <div class="servant-picker-name">{ce.name}</div>
        </div>
      </div>
    {/snippet}
  </VirtualGrid>
</Modal>

<Modal
  open={Boolean(bondState.ceSubTarget)}
  id="ceSubModal"
  labelledBy="ceSubModalTitle"
  onClose={() => bondState.closeCeSubPicker()}
>
  {#if bondState.ceSubTarget}
    <div class="servant-modal-header">
      <span class="ascension-modal-title" id="ceSubModalTitle">{bondState.ceSubTarget.groupCE.name}</span>
      <button
        class="servant-modal-close"
        id="ceSubModalClose"
        type="button"
        aria-label={tr("filter.close")}
        onclick={() => bondState.closeCeSubPicker()}
      >
        ✕
      </button>
    </div>
    <div class="servant-picker-grid grid-sm servant-picker-grid--ce" id="ceSubPickerGrid">
      {#each subOptions as opt (`${opt.id}:${localeTick}`)}
        <div
          class="servant-picker-item"
          role="button"
          tabindex="0"
          onclick={() => bondState.pickCESubOption(opt.id)}
          onkeydown={(e) => {
            if (e.key === "Enter" || e.key === " ") {
              e.preventDefault();
              bondState.pickCESubOption(opt.id);
            }
          }}
        >
          {#if failedIds.includes(opt.id)}
            <div class="servant-slot-portrait-fallback">{opt.id}</div>
          {:else}
            <img
              src={assetUrl(opt.image)}
              alt={opt.name}
              loading="lazy"
              decoding="async"
              onerror={() => markFailed(opt.id)}
            />
          {/if}
          <div class="servant-picker-name">{subLabel(opt.name)}</div>
        </div>
      {/each}
    </div>
  {/if}
</Modal>
