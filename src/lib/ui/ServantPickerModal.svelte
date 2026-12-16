<script lang="ts">
  import Modal from "#ui/Modal.svelte";
  import VirtualGrid from "#ui/VirtualGrid.svelte";
  import FilterSettingsModal from "#ui/FilterSettingsModal.svelte";
  import { DEBOUNCE_MS, MAX_SEARCH } from "#core/constants";
  import { assetUrl } from "#core/asset-url";
  import { ServantFilters, ServantSort } from "#core/servant-filters";
  import { ServantData, getIndexVersion, getLocaleVersion } from "#stores/data.svelte";
  import { tr } from "#stores/app.svelte";

  /* The six Filter Settings rows the picker keeps for the page: never saved, like the legacy picker. */
  interface PickerFilters {
    rarityFilters: string[];
    classFilters: string[];
    groupClassFilters: string[];
    aliFilters: string[];
    subAliFilters: string[];
    subAttrFilters: string[];
    genderFilters: string[];
  }

  function emptyFilters(): PickerFilters {
    return {
      rarityFilters: [],
      classFilters: [],
      groupClassFilters: [],
      aliFilters: [],
      subAliFilters: [],
      subAttrFilters: [],
      genderFilters: [],
    };
  }

  const {
    open,
    multi = false,
    selected = [],
    lockClasses = null,
    onSelectSingle,
    onApplyMulti,
    onClose,
  }: {
    open: boolean;
    multi?: boolean;
    selected?: string[];
    lockClasses?: string[] | null;
    onSelectSingle?: (servant: any) => boolean | void;
    onApplyMulti?: (ids: string[]) => void;
    onClose: () => void;
  } = $props();

  /* A Grand Duel party lock: the picked class's `Quest.classIds`, or null for "all" / no lock. */
  const lockedClasses = $derived(lockClasses && lockClasses.length ? lockClasses : null);

  let searchQuery = $state("");
  let sortBy = $state<"id" | "rarity" | "class">("id");
  let sortOrder = $state<"asc" | "desc">("asc");
  let filters = $state<PickerFilters>(emptyFilters());
  let filterOpen = $state(false);
  let pickedIds = $state<string[]>([]);
  let failedIds = $state<string[]>([]);
  const pickedSet = $derived(new Set(pickedIds));
  const failedSet = $derived(new Set(failedIds));

  /* Legacy re-seeds the marks from the caller's list on every open, and keeps the search / sort / filters. */
  let wasOpen = false;
  $effect(() => {
    if (open && !wasOpen) {
      pickedIds = [...selected];
      failedIds = [];
    } else if (!open && wasOpen && searchTimer) {
      clearTimeout(searchTimer);
      searchTimer = null;
    }
    wasOpen = open;
  });

  /* The index is a plain (non-reactive) array, so reading index + locale versions makes this recompute
     after the load or a locale refresh lands without churning on unrelated traits/bond loads. */
  const servants = $derived.by(() => {
    void getIndexVersion();
    void getLocaleVersion();
    return ServantData.servants;
  });

  const localeTick = $derived(getLocaleVersion());

  const matched = $derived.by(() => {
    if (!open) return [];
    let result = servants;
    const query = searchQuery.toLowerCase().trim();
    if (query) {
      result = result.filter((s: any) =>
        s._search
          ? s._search.includes(query)
          : String(s.id).toLowerCase().includes(query) ||
            ServantData.getAllNames(s.id).some((n) => n.toLowerCase().includes(query)),
      );
    }
    const matcher = ServantFilters.compile({ ...filters, lockedClasses });
    return result.filter((s: any) => matcher(ServantData.getAllTraitSet(s.id), null));
  });

  const filtered = $derived(matched.length ? ServantSort.sorted(matched, sortBy, sortOrder) : matched);

  /* A changed party lock drops filters picked under the old one, like the legacy picker's resetFilters. */
  let lockKey = "";
  $effect(() => {
    const key = lockedClasses ? lockedClasses.join(",") : "";
    if (key === lockKey) return;
    lockKey = key;
    filters = emptyFilters();
  });

  let searchTimer: ReturnType<typeof setTimeout> | null = null;
  function onSearchInput(e: Event) {
    const raw = (e.currentTarget as HTMLInputElement).value.slice(0, MAX_SEARCH);
    if (searchTimer) clearTimeout(searchTimer);
    searchTimer = setTimeout(() => {
      searchTimer = null;
      searchQuery = raw;
    }, DEBOUNCE_MS);
  }
  $effect(() => () => {
    if (searchTimer) clearTimeout(searchTimer);
  });

  const sortLabel = $derived(sortOrder === "desc" ? tr("servantInfo.sortDesc") : tr("servantInfo.sortAsc"));

  function markFailed(id: string) {
    if (!failedSet.has(id)) failedIds = [...failedIds, id];
  }

  function handleItemClick(servant: any) {
    if (multi) {
      pickedIds = pickedSet.has(servant.id) ? pickedIds.filter((id) => id !== servant.id) : [...pickedIds, servant.id];
      return;
    }
    /* A single-select caller that returns `true` keeps this modal open — the Bond tab stacks the
       ascension picker on top and only closes after the ascension is chosen. */
    if (onSelectSingle?.(servant) === true) return;
    onClose();
  }
</script>

<Modal {open} id="servantModal" labelledBy="servantModalTitle" {onClose}>
  <div class="servant-modal-header">
    <span class="ascension-modal-title" id="servantModalTitle" data-i18n="picker.selectServant">
      {tr("picker.selectServant")}
    </span>
    <button
      class="servant-modal-close"
      id="servantModalClose"
      type="button"
      aria-label={tr("filter.close")}
      onclick={onClose}
    >
      ✕
    </button>
  </div>
  <div class="cefilter-search-container">
    <input
      type="text"
      class="search-filter cefilter-search-input"
      id="servantPickerSearch"
      aria-label={tr("servantInfo.searchAria")}
      placeholder={tr("servantInfo.searchPlaceholder")}
      data-i18n-placeholder="servantInfo.searchPlaceholder"
      autocomplete="off"
      value={searchQuery}
      maxlength={MAX_SEARCH}
      oninput={onSearchInput}
    />
  </div>
  <div class="cefilter-sort-row">
    <button
      type="button"
      class="cefilter-filter-btn"
      id="servantPickerFilterBtn"
      aria-haspopup="dialog"
      aria-label={tr("servantInfo.filterBtnAria")}
      data-i18n="servantInfo.filterBtn"
      onclick={() => (filterOpen = true)}
    >
      {tr("servantInfo.filterBtn")}
    </button>
    <select
      class="select-field cefilter-sort-select"
      id="servantPickerSortBy"
      aria-label={tr("servantInfo.sortByAria")}
      value={sortBy}
      onchange={(e) => {
        sortBy = (e.currentTarget as HTMLSelectElement).value as "id" | "rarity" | "class";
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
      id="servantPickerSortOrder"
      data-order={sortOrder}
      aria-label={sortLabel}
      title={sortLabel}
      onclick={() => (sortOrder = sortOrder === "asc" ? "desc" : "asc")}
    >
      <span class="cefilter-sort-order-icon">{sortOrder === "desc" ? "▼" : "▲"}</span>
    </button>
  </div>

  <VirtualGrid
    items={filtered}
    id="servantPickerGrid"
    className="servant-picker-grid grid-sm servant-picker-grid--servant"
    role="list"
    ariaLabelledby="servantModalTitle"
    itemHeight={136}
    minColWidth={130}
    keyOf={(s: any) => `${s.id}:${localeTick}`}
  >
    {#snippet children(servant: any, index: number)}
      <div class="servant-picker-listitem" role="listitem" aria-setsize={filtered.length} aria-posinset={index + 1}>
        <div
          class={multi
            ? `servant-picker-item ce-filter-picker-item${pickedSet.has(servant.id) ? " selected" : ""}`
            : "servant-picker-item"}
          role="button"
          tabindex="0"
          onclick={() => handleItemClick(servant)}
          onkeydown={(e) => {
            if (e.key === "Enter" || e.key === " ") {
              e.preventDefault();
              handleItemClick(servant);
            }
          }}
        >
          {#if multi}
            <div class="ce-filter-check">✓</div>
          {/if}
          {#if failedSet.has(servant.id)}
            <div class="servant-slot-portrait-fallback">{servant.id}</div>
          {:else if servant.altImage}
            <div class="servant-swap-wrap">
              <img
                class="servant-swap-a"
                src={assetUrl(servant.image)}
                alt={servant.name}
                loading="lazy"
                decoding="async"
                onerror={() => markFailed(servant.id)}
              />
              <img
                class="servant-swap-b"
                src={assetUrl(servant.altImage)}
                alt={servant.name}
                aria-hidden="true"
                loading="lazy"
                decoding="async"
              />
            </div>
          {:else}
            <img
              src={assetUrl(servant.image)}
              alt={servant.name}
              loading="lazy"
              decoding="async"
              onerror={() => markFailed(servant.id)}
            />
          {/if}
          {#if servant.altName}
            <div class="servant-picker-name servant-swap-name">
              <span class="servant-swap-a">{servant.name}</span><span class="servant-swap-b" aria-hidden="true">
                {servant.altName}
              </span>
            </div>
          {:else}
            <div class="servant-picker-name">{servant.name}</div>
          {/if}
        </div>
      </div>
    {/snippet}
  </VirtualGrid>

  <div class="cefilter-modal-footer" id="servantModalFooter" hidden={!multi}>
    <div class="cefilter-modal-footer-left">
      <button
        type="button"
        class="cefilter-footer-btn"
        id="servantModalDefaultBtn"
        data-i18n="filter.default"
        onclick={() => (pickedIds = [])}
      >
        {tr("filter.default")}
      </button>
      <button
        type="button"
        class="cefilter-footer-btn"
        id="servantModalSelectAllBtn"
        data-i18n="filter.selectAll"
        onclick={() => (pickedIds = [...new Set([...pickedIds, ...filtered.map((s: any) => s.id)])])}
      >
        {tr("filter.selectAll")}
      </button>
    </div>
    <div class="cefilter-modal-footer-right">
      <button
        type="button"
        class="cefilter-footer-btn"
        id="servantModalCancelBtn"
        data-i18n="filter.cancel"
        onclick={onClose}
      >
        {tr("filter.cancel")}
      </button>
      <button
        type="button"
        class="cefilter-footer-btn cefilter-footer-btn--primary"
        id="servantModalOkBtn"
        data-i18n="filter.ok"
        onclick={() => {
          onApplyMulti?.([...pickedIds]);
          onClose();
        }}
      >
        {tr("filter.ok")}
      </button>
    </div>
  </div>
</Modal>

<FilterSettingsModal
  open={filterOpen}
  prefix="servant"
  {filters}
  {lockedClasses}
  onApply={(next) => (filters = next)}
  onClose={() => (filterOpen = false)}
/>
