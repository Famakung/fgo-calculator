<script lang="ts">
  import Modal from "#ui/Modal.svelte";
  import ComboCard from "./ComboCard.svelte";
  import FilterSettingsModal from "#ui/FilterSettingsModal.svelte";
  import { ceFilterState } from "#stores/ce-filter.svelte";
  import { ServantData, getLocaleVersion } from "#stores/data.svelte";
  import { ServantFilters } from "#core/servant-filters";
  import { tr } from "#stores/app.svelte";

  const localeTick = $derived(getLocaleVersion());

  const hasActiveOverlapFilters = $derived.by(() => {
    const f = ceFilterState.overlapFilters;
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

  /* The title names the form the card was matched on: an ascension name when the card shows one, else
     the base name plus its alternate for the swap animation. */
  const title = $derived.by(() => {
    void localeTick;
    const entry = ceFilterState.overlapEntry;
    if (!entry?.servant) return { name: "", altName: null as string | null };
    const imgAsc =
      !entry.baseMatchesAll && entry.matchedAscensions?.length
        ? entry.primaryAscension || entry.matchedAscensions[0]
        : null;
    const name = imgAsc
      ? ServantData.getAscensionName(entry.servant.id, imgAsc) || entry.servant.name
      : entry.servant.name;
    const altName = !imgAsc ? entry.servant.altName : null;
    return { name, altName };
  });

  const visibleCards = $derived.by(() => {
    const matcher = ServantFilters.compile(ceFilterState.overlapFilters);
    const out: any[] = [];
    for (const group of ceFilterState.overlapGroups || []) {
      const filteredMembers = (group.otherMembers || []).filter((entry: any) =>
        matcher(ServantData.getEntryTraitSet(entry), null),
      );
      if (filteredMembers.length > 0) out.push({ ceIds: group.ceIds, otherMembers: filteredMembers });
    }
    return out;
  });

  const emptyNote = $derived(
    (ceFilterState.overlapGroups || []).length > 0 ? tr("ceFilter.overlapNoFilterMatch") : tr("ceFilter.overlapEmpty"),
  );
</script>

<Modal
  open={ceFilterState.overlapOpen}
  id="ceOverlapModal"
  labelledBy="ceOverlapTitle"
  onClose={() => ceFilterState.closeOverlap()}
>
  <div class="servant-modal-header">
    <span class="ascension-modal-title" id="ceOverlapTitle" class:servant-swap-name={title.altName}>
      {#if title.altName}<span class="servant-swap-a">{title.name}</span><span
          class="servant-swap-b"
          aria-hidden="true"
        >
          {title.altName}
        </span>{:else}{title.name}{/if}
    </span>
    <button
      class="servant-modal-close"
      id="ceOverlapClose"
      type="button"
      aria-label={tr("filter.close")}
      onclick={() => ceFilterState.closeOverlap()}
    >
      ✕
    </button>
  </div>
  <div class="cefilter-sort-row" id="ceOverlapFilterArea">
    <button
      type="button"
      class="cefilter-filter-btn"
      class:active={hasActiveOverlapFilters}
      id="ceOverlapFilterBtn"
      aria-haspopup="dialog"
      aria-label={tr("servantInfo.filterBtnAria")}
      data-i18n="servantInfo.filterBtn"
      onclick={() => (ceFilterState.overlapFilterModalOpen = true)}
    >
      {tr("servantInfo.filterBtn")}
    </button>
  </div>
  <div class="ceoverlap-scroll">
    <div class="cefilter-combo-grid" id="ceOverlapGrid">
      {#if visibleCards.length === 0 && !ceFilterState.overlapLoading}
        <div class="ceoverlap-empty">{emptyNote}</div>
      {:else}
        {#each visibleCards as card, index (card.ceIds.join(",") + ":" + index + ":" + localeTick)}
          <ComboCard group={card} membersKey="otherMembers" />
        {/each}
      {/if}
    </div>
  </div>
</Modal>

<FilterSettingsModal
  open={ceFilterState.overlapFilterModalOpen}
  prefix="ceOverlap"
  filters={ceFilterState.overlapFilters}
  onApply={(next) => (ceFilterState.overlapFilters = { ...next, matchCounts: next.matchCounts ?? [] })}
  onClose={() => (ceFilterState.overlapFilterModalOpen = false)}
/>
