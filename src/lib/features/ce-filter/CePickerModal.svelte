<script lang="ts">
  import Modal from "#ui/Modal.svelte";
  import { SvelteSet } from "svelte/reactivity";
  import { TraitCEs, getCeLocaleVersion } from "#stores/ce-data.svelte";
  import { ceFilterState } from "#stores/ce-filter.svelte";
  import { assetUrl } from "#core/asset-url";
  import { DEBOUNCE_MS } from "#core/constants";
  import { tr } from "#stores/app.svelte";

  /* A reactive set so a mark toggles in place; the modal re-seeds it from the caller's list on open. */
  const tempSelected = new SvelteSet<string>();
  let searchQuery = $state("");
  let failedCEs = $state<string[]>([]);
  let wasOpen = false;

  /* Legacy re-seeds the marks from the caller's list on every open and clears the search. */
  $effect(() => {
    if (ceFilterState.cePickerOpen && !wasOpen) {
      tempSelected.clear();
      for (const id of ceFilterState.selectedCEs) tempSelected.add(id);
      searchQuery = "";
    } else if (!ceFilterState.cePickerOpen && wasOpen && searchTimer) {
      clearTimeout(searchTimer);
      searchTimer = null;
    }
    wasOpen = ceFilterState.cePickerOpen;
  });

  const localeTick = $derived(getCeLocaleVersion());

  const cEs = $derived.by(() => {
    void getCeLocaleVersion();
    const q = searchQuery.toLowerCase().trim();
    if (!q) return TraitCEs;
    return TraitCEs.filter((c) =>
      c._search ? c._search.includes(q) : c.id.toLowerCase().includes(q) || c.name.toLowerCase().includes(q),
    );
  });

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

  /* Pre-intersect the selected CEs' matching entry sets once per selection change (smallest set
     first), so each CE tile checks overlap in O(min(|entries|, |intersection|)) instead of scanning
     every candidate entry against an array of selected IDs. */
  const selectedIntersection = $derived.by<Set<number> | null>(() => {
    void ceFilterState.matrixVersion;
    if (tempSelected.size === 0) return null;
    const index = ceFilterState._ceMatchEntriesIndex;
    const sets: Set<number>[] = [];
    for (const selId of tempSelected) {
      const s = index[selId];
      if (!s || s.size === 0) return new Set();
      sets.push(s);
    }
    if (sets.length === 1) return sets[0];
    sets.sort((a, b) => a.size - b.size);
    const [smallest, ...rest] = sets;
    const matched: number[] = [];
    for (const idx of smallest) {
      if (rest.every((s) => s.has(idx))) matched.push(idx);
    }
    return new Set(matched);
  });

  /* A CE is dimmed when no servant is shared with every selected CE: no index entry on the CE itself
     dims it, and a selected CE with no index leaves nothing to overlap with. A selected CE is never dimmed. */
  function noMatch(ceId: string): boolean {
    if (tempSelected.has(ceId)) return false;
    const intersection = selectedIntersection;
    if (intersection === null) return false;
    if (intersection.size === 0) return true;
    const entries = ceFilterState._ceMatchEntriesIndex[ceId];
    if (!entries || entries.size === 0) return true;
    const [smaller, larger] = entries.size <= intersection.size ? [entries, intersection] : [intersection, entries];
    for (const idx of smaller) {
      if (larger.has(idx)) return false;
    }
    return true;
  }

  function toggle(ceId: string) {
    if (tempSelected.has(ceId)) tempSelected.delete(ceId);
    else tempSelected.add(ceId);
  }

  function markFailed(id: string) {
    if (!failedCEs.includes(id)) failedCEs = [...failedCEs, id];
  }

  function close() {
    ceFilterState.cePickerOpen = false;
  }

  function ok() {
    ceFilterState.setSelectedCEs([...tempSelected]);
    ceFilterState.cePickerOpen = false;
  }
</script>

<Modal open={ceFilterState.cePickerOpen} id="ceFilterModal" labelledBy="ceFilterModalTitle" onClose={close}>
  <div class="servant-modal-header">
    <span class="ascension-modal-title" id="ceFilterModalTitle" data-i18n="ceFilter.craftEssences">
      {tr("ceFilter.craftEssences")}
    </span>
    <button
      class="servant-modal-close"
      id="ceFilterModalClose"
      type="button"
      aria-label={tr("filter.close")}
      onclick={close}
    >
      ✕
    </button>
  </div>
  <input
    type="text"
    class="search-filter"
    id="ceFilterPickerSearch"
    aria-label={tr("ceFilter.ceSearchAria")}
    placeholder={tr("servantInfo.searchPlaceholder")}
    data-i18n-placeholder="servantInfo.searchPlaceholder"
    autocomplete="off"
    value={searchQuery}
    oninput={onSearchInput}
  />
  <div class="servant-picker-grid grid-sm servant-picker-grid--ce" id="ceFilterPickerGrid">
    {#each cEs as ce (`${ce.id}:${localeTick}`)}
      <div
        class="servant-picker-item ce-filter-picker-item"
        class:selected={tempSelected.has(ce.id)}
        class:ce-filter-picker-item--no-match={noMatch(ce.id)}
        data-ce-id={ce.id}
        role="button"
        tabindex="0"
        onclick={() => toggle(ce.id)}
        onkeydown={(e) => {
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            toggle(ce.id);
          }
        }}
      >
        <div class="ce-filter-check">✓</div>
        {#if failedCEs.includes(ce.id)}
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
    {/each}
  </div>
  <div class="cefilter-modal-footer">
    <div class="cefilter-modal-footer-left">
      <button
        type="button"
        class="cefilter-footer-btn"
        id="ceFilterDefaultBtn"
        data-i18n="filter.default"
        onclick={() => tempSelected.clear()}
      >
        {tr("filter.default")}
      </button>
    </div>
    <div class="cefilter-modal-footer-right">
      <button
        type="button"
        class="cefilter-footer-btn"
        id="ceFilterCancelBtn"
        data-i18n="filter.cancel"
        onclick={close}
      >
        {tr("filter.cancel")}
      </button>
      <button
        type="button"
        class="cefilter-footer-btn cefilter-footer-btn--primary"
        id="ceFilterOkBtn"
        data-i18n="filter.ok"
        onclick={ok}
      >
        {tr("filter.ok")}
      </button>
    </div>
  </div>
</Modal>
