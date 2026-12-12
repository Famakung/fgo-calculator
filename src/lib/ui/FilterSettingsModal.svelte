<script lang="ts">
  import Modal from "./Modal.svelte";
  import { tr } from "$stores/app.svelte";
  import { ServantFilters } from "$core/servant-filters";
  import { assetUrl } from "$core/asset-url";
  import {
    ALIGNMENT_GBE_FILTERS,
    ALIGNMENT_LNC_FILTERS,
    CLASS_FILTERS,
    CLASS_GROUPS,
    GENDER_FILTERS,
    NP_EFFECT_FILTERS,
    NP_TYPE_FILTERS,
    RARITY_FILTERS,
    SUB_ATTR_FILTERS,
  } from "$core/constants";

  interface FilterState {
    rarityFilters: string[];
    classFilters: string[];
    groupClassFilters: string[];
    aliFilters: string[];
    subAliFilters: string[];
    subAttrFilters: string[];
    genderFilters: string[];
    npTypeFilters?: string[];
    npEffectFilters?: string[];
    matchCounts?: string[];
  }

  interface FilterAvail {
    rarity?: Set<string>;
    class?: Set<string>;
    ali?: Set<string>;
    subAli?: Set<string>;
    subAttr?: Set<string>;
    gender?: Set<string>;
    count?: Set<number | string>;
  }

  interface CountChip {
    id: number | string;
    value: number | string;
    label: string;
  }

  const {
    open,
    prefix,
    filters,
    avail = {},
    countChips = [],
    showMatchCount = false,
    showNpFilters = false,
    lockedClasses = null,
    onApply,
    onClose,
  }: {
    open: boolean;
    prefix: "servant" | "cefilter" | "ceOverlap" | "servantInfo";
    filters: FilterState;
    avail?: FilterAvail;
    countChips?: CountChip[];
    showMatchCount?: boolean;
    showNpFilters?: boolean;
    lockedClasses?: string[] | null;
    onApply: (next: FilterState) => void;
    onClose: () => void;
  } = $props();

  const STANDARD_KEYS: (keyof FilterState)[] = [
    "rarityFilters",
    "classFilters",
    "groupClassFilters",
    "aliFilters",
    "subAliFilters",
    "subAttrFilters",
    "genderFilters",
  ];

  function clone(src: Partial<FilterState>): FilterState {
    const res = {} as FilterState;
    for (const key of STANDARD_KEYS) res[key] = [...(src[key] || [])];
    res.npTypeFilters = [...(src.npTypeFilters || [])];
    res.npEffectFilters = [...(src.npEffectFilters || [])];
    res.matchCounts = [...(src.matchCounts || [])];
    return res;
  }

  let draft = $state<FilterState>(clone({}));
  let wasOpen = false;

  /* Re-clone from the caller's state on each open so a cancelled edit never leaks into the next open. */
  $effect(() => {
    if (open && !wasOpen) draft = clone(filters);
    wasOpen = open;
  });

  const allClasses = [...CLASS_FILTERS.standard, ...CLASS_FILTERS.extra];

  function hasId(set: Set<unknown> | undefined, id: unknown): boolean {
    return !set || set.size === 0 || set.has(String(id));
  }
  const subAliId = (chip: { id?: string | null; other?: boolean }) =>
    chip.other ? ServantFilters.SUB_ALI_OTHER : String(chip.id);
  const chipValue = (chip: { id?: string | null; value?: string; other?: boolean }) =>
    chip.value !== undefined ? chip.value : chip.other ? ServantFilters.SUB_ALI_OTHER : String(chip.id);

  const hasRarity = (chip: { id: string }) => hasId(avail.rarity, chip.id);
  const hasClass = (chip: { id: string }) => hasId(avail.class, chip.id);
  const hasAli = (chip: { id: string }) => hasId(avail.ali, chip.id);
  const hasSubAli = (chip: { id?: string | null; other?: boolean }) => hasId(avail.subAli, subAliId(chip));
  const hasSubAttr = (chip: { id: string }) => hasId(avail.subAttr, chip.id);
  const hasGender = (chip: { id: string }) => hasId(avail.gender, chip.id);
  const hasGroup = (chip: { classes: string[] }) =>
    !avail.class || avail.class.size === 0 || chip.classes.some((id) => avail.class?.has(id));

  const classScope = $derived(ServantFilters.rowScope(draft.groupClassFilters, lockedClasses));
  const isClassDisabled = (chip: { id: string }) =>
    !hasClass(chip) || (classScope !== null && !classScope.includes(chip.id));
  const isGroupLocked = (chip: { classes: string[] }) =>
    Boolean(lockedClasses) && !chip.classes.some((id) => lockedClasses?.includes(id));

  function label(chip: { labelKey?: string; label?: string }): string {
    return chip.labelKey ? tr(chip.labelKey) : (chip.label ?? "");
  }

  function chipClass(baseCls: string, active: boolean, disabled: boolean, word = false): string {
    return `${baseCls}${word ? " rarity-btn--word" : ""}${active ? " active" : ""}${disabled ? ` ${baseCls}--disabled` : ""}`;
  }

  function isActive(key: keyof FilterState, value: string): boolean {
    return (draft[key] as string[] | undefined)?.includes(value) ?? false;
  }

  function toggle(key: keyof FilterState, value: string) {
    const current = (draft[key] as string[] | undefined) ?? [];
    draft[key] = current.includes(value) ? current.filter((v) => v !== value) : [...current, value];
  }

  function selectAll() {
    draft.rarityFilters = RARITY_FILTERS.filter(hasRarity).map((c) => c.id);
    draft.groupClassFilters = CLASS_GROUPS.filter(hasGroup).map((g) => g.key);
    draft.classFilters = allClasses.filter(hasClass).map((c) => c.id);
    /* A party lock clips Select-All's class picks to the classes the quest allows. */
    const scope = ServantFilters.rowScope(draft.groupClassFilters, lockedClasses);
    if (scope) draft.classFilters = draft.classFilters.filter((id) => scope.includes(id));
    draft.aliFilters = ALIGNMENT_LNC_FILTERS.filter(hasAli).map((c) => c.id);
    draft.subAliFilters = ALIGNMENT_GBE_FILTERS.filter(hasSubAli).map((c) => chipValue(c));
    draft.subAttrFilters = SUB_ATTR_FILTERS.filter(hasSubAttr).map((c) => c.id);
    draft.genderFilters = GENDER_FILTERS.filter(hasGender).map((c) => c.id);
    if (showMatchCount) {
      draft.matchCounts = countChips.filter((c) => hasId(avail.count, c.id)).map((c) => String(c.value));
    }
    if (showNpFilters) {
      draft.npTypeFilters = NP_TYPE_FILTERS.map((c) => c.id);
      draft.npEffectFilters = NP_EFFECT_FILTERS.map((c) => c.id);
    }
  }

  function reset() {
    draft = clone({});
  }

  function apply() {
    onApply(clone(draft));
    onClose();
  }
</script>

<Modal {open} id={`${prefix}FilterModal`} labelledBy={`${prefix}FilterModalTitle`} {onClose}>
  <div class="servant-modal-header">
    <span class="ascension-modal-title" id={`${prefix}FilterModalTitle`} data-i18n="filter.title">
      {tr("filter.title")}
    </span>
    <button
      class="servant-modal-close"
      id={`${prefix}FilterModalClose`}
      type="button"
      aria-label={tr("filter.close")}
      data-i18n-aria-label="filter.close"
      onclick={onClose}
    >
      ✕
    </button>
  </div>
  <div class="cefilter-modal-body">
    <div class="cefilter-modal-section">
      <div class="cefilter-modal-label" id={`${prefix}RarityLabel`} data-i18n="filter.rarity">
        {tr("filter.rarity")}
      </div>
      <div class="rarity-filter" id={`${prefix}RarityFilter`} role="group" aria-labelledby={`${prefix}RarityLabel`}>
        {#each RARITY_FILTERS as chip (chip.id)}
          <button
            type="button"
            class={chipClass("rarity-btn", isActive("rarityFilters", chip.id), !hasRarity(chip))}
            title={chip.label}
            data-trait-id={chip.id}
            aria-pressed={isActive("rarityFilters", chip.id)}
            disabled={!hasRarity(chip)}
            onclick={() => toggle("rarityFilters", chip.id)}
          >
            {chip.label}
          </button>
        {/each}
      </div>
    </div>
    <div class="cefilter-modal-divider"></div>
    <div class="cefilter-modal-section">
      <div class="cefilter-modal-label" id={`${prefix}ClassLabel`} data-i18n="filter.class">
        {tr("filter.class")}
      </div>
      <div class="class-filter" id={`${prefix}ClassFilter`} role="group" aria-labelledby={`${prefix}ClassLabel`}>
        {#each allClasses as chip (chip.id)}
          <button
            type="button"
            class={chipClass("class-btn", isActive("classFilters", chip.id), isClassDisabled(chip))}
            title={label(chip)}
            data-trait-id={chip.id}
            aria-pressed={isActive("classFilters", chip.id)}
            disabled={isClassDisabled(chip)}
            onclick={() => toggle("classFilters", chip.id)}
          >
            <img src={assetUrl(`icons/classes/${chip.icon}.webp`)} alt={label(chip)} />
          </button>
        {/each}
      </div>
    </div>
    <div class="cefilter-modal-divider"></div>
    <div class="cefilter-modal-section">
      <div class="cefilter-modal-label" id={`${prefix}GroupLabel`} data-i18n="filter.classGroup">
        {tr("filter.classGroup")}
      </div>
      <div
        class="rarity-filter cefilter-modal-row"
        id={`${prefix}GroupFilter`}
        role="group"
        aria-labelledby={`${prefix}GroupLabel`}
      >
        {#each CLASS_GROUPS as chip (chip.key)}
          <button
            type="button"
            class={chipClass(
              "ce-group-btn",
              isActive("groupClassFilters", chip.key),
              isGroupLocked(chip) || !hasGroup(chip),
            )}
            title={label(chip)}
            data-trait-id={chip.key}
            aria-pressed={isActive("groupClassFilters", chip.key)}
            disabled={isGroupLocked(chip) || !hasGroup(chip)}
            onclick={() => toggle("groupClassFilters", chip.key)}
          >
            {label(chip)}
          </button>
        {/each}
      </div>
    </div>
    <div class="cefilter-modal-divider"></div>
    <div class="cefilter-modal-section">
      <div class="cefilter-modal-label" id={`${prefix}AliLabel`} data-i18n="filter.alignmentLnc">
        {tr("filter.alignmentLnc")}
      </div>
      <div class="rarity-filter" id={`${prefix}AliFilter`} role="group" aria-labelledby={`${prefix}AliLabel`}>
        {#each ALIGNMENT_LNC_FILTERS as chip (chip.id)}
          <button
            type="button"
            class={chipClass("rarity-btn", isActive("aliFilters", chip.id), !hasAli(chip), true)}
            title={label(chip)}
            data-trait-id={chip.id}
            aria-pressed={isActive("aliFilters", chip.id)}
            disabled={!hasAli(chip)}
            onclick={() => toggle("aliFilters", chip.id)}
          >
            {label(chip)}
          </button>
        {/each}
      </div>
    </div>
    <div class="cefilter-modal-divider"></div>
    <div class="cefilter-modal-section">
      <div class="cefilter-modal-label" id={`${prefix}SubAliLabel`} data-i18n="filter.alignmentGbe">
        {tr("filter.alignmentGbe")}
      </div>
      <div class="rarity-filter" id={`${prefix}SubAliFilter`} role="group" aria-labelledby={`${prefix}SubAliLabel`}>
        {#each ALIGNMENT_GBE_FILTERS as chip (subAliId(chip))}
          <button
            type="button"
            class={chipClass("rarity-btn", isActive("subAliFilters", subAliId(chip)), !hasSubAli(chip), true)}
            title={label(chip)}
            data-trait-id={subAliId(chip)}
            aria-pressed={isActive("subAliFilters", subAliId(chip))}
            disabled={!hasSubAli(chip)}
            onclick={() => toggle("subAliFilters", subAliId(chip))}
          >
            {label(chip)}
          </button>
        {/each}
      </div>
    </div>
    <div class="cefilter-modal-divider"></div>
    <div class="cefilter-modal-section">
      <div class="cefilter-modal-label" id={`${prefix}AttrLabel`} data-i18n="filter.subAttr">
        {tr("filter.subAttr")}
      </div>
      <div class="rarity-filter" id={`${prefix}AttrFilter`} role="group" aria-labelledby={`${prefix}AttrLabel`}>
        {#each SUB_ATTR_FILTERS as chip (chip.id)}
          <button
            type="button"
            class={chipClass("rarity-btn", isActive("subAttrFilters", chip.id), !hasSubAttr(chip), true)}
            title={label(chip)}
            data-trait-id={chip.id}
            aria-pressed={isActive("subAttrFilters", chip.id)}
            disabled={!hasSubAttr(chip)}
            onclick={() => toggle("subAttrFilters", chip.id)}
          >
            {label(chip)}
          </button>
        {/each}
      </div>
    </div>
    <div class="cefilter-modal-divider"></div>
    <div class="cefilter-modal-section">
      <div class="cefilter-modal-label" id={`${prefix}GenderLabel`} data-i18n="filter.gender">
        {tr("filter.gender")}
      </div>
      <div class="rarity-filter" id={`${prefix}GenderFilter`} role="group" aria-labelledby={`${prefix}GenderLabel`}>
        {#each GENDER_FILTERS as chip (chip.id)}
          <button
            type="button"
            class={chipClass("rarity-btn", isActive("genderFilters", chip.id), !hasGender(chip), true)}
            title={label(chip)}
            data-trait-id={chip.id}
            aria-pressed={isActive("genderFilters", chip.id)}
            disabled={!hasGender(chip)}
            onclick={() => toggle("genderFilters", chip.id)}
          >
            {label(chip)}
          </button>
        {/each}
      </div>
    </div>
    {#if showMatchCount}
      <div class="cefilter-modal-divider"></div>
      <div class="cefilter-modal-section">
        <div class="cefilter-modal-label" id={`${prefix}MatchLabel`} data-i18n="filter.ceBonus">
          {tr("filter.ceBonus")}
        </div>
        <div class="ce-count-filter" id={`${prefix}MatchCount`} role="group" aria-labelledby={`${prefix}MatchLabel`}>
          {#each countChips as chip (chip.id)}
            <button
              type="button"
              class={chipClass(
                "ce-count-btn",
                isActive("matchCounts", String(chip.value)),
                !hasId(avail.count, chip.id),
              )}
              title={chip.label}
              data-trait-id={chip.value}
              aria-pressed={isActive("matchCounts", String(chip.value))}
              disabled={!hasId(avail.count, chip.id)}
              onclick={() => toggle("matchCounts", String(chip.value))}
            >
              {chip.label}
            </button>
          {/each}
        </div>
      </div>
    {/if}
    {#if showNpFilters}
      <div class="cefilter-modal-divider"></div>
      <div class="cefilter-modal-section">
        <div class="cefilter-modal-label" id={`${prefix}NpTypeLabel`} data-i18n="filter.npType">
          {tr("filter.npType")}
        </div>
        <div class="rarity-filter" id={`${prefix}NpTypeFilter`} role="group" aria-labelledby={`${prefix}NpTypeLabel`}>
          {#each NP_TYPE_FILTERS as chip (chip.id)}
            <button
              type="button"
              class={chipClass("rarity-btn", isActive("npTypeFilters", chip.id), false, true)}
              title={label(chip)}
              data-trait-id={chip.id}
              aria-pressed={isActive("npTypeFilters", chip.id)}
              onclick={() => toggle("npTypeFilters", chip.id)}
            >
              {label(chip)}
            </button>
          {/each}
        </div>
      </div>
      <div class="cefilter-modal-divider"></div>
      <div class="cefilter-modal-section">
        <div class="cefilter-modal-label" id={`${prefix}NpEffectLabel`} data-i18n="filter.npEffect">
          {tr("filter.npEffect")}
        </div>
        <div
          class="rarity-filter"
          id={`${prefix}NpEffectFilter`}
          role="group"
          aria-labelledby={`${prefix}NpEffectLabel`}
        >
          {#each NP_EFFECT_FILTERS as chip (chip.id)}
            <button
              type="button"
              class={chipClass("rarity-btn", isActive("npEffectFilters", chip.id), false, true)}
              title={label(chip)}
              data-trait-id={chip.id}
              aria-pressed={isActive("npEffectFilters", chip.id)}
              onclick={() => toggle("npEffectFilters", chip.id)}
            >
              {label(chip)}
            </button>
          {/each}
        </div>
      </div>
    {/if}
  </div>
  <div class="cefilter-modal-footer">
    <div class="cefilter-modal-footer-left">
      <button
        type="button"
        class="cefilter-footer-btn"
        id={`${prefix}FilterDefaultBtn`}
        data-i18n="filter.default"
        onclick={reset}
      >
        {tr("filter.default")}
      </button>
      <button
        type="button"
        class="cefilter-footer-btn"
        id={`${prefix}FilterSelectAllBtn`}
        data-i18n="filter.selectAll"
        onclick={selectAll}
      >
        {tr("filter.selectAll")}
      </button>
    </div>
    <div class="cefilter-modal-footer-right">
      <button
        type="button"
        class="cefilter-footer-btn"
        id={`${prefix}FilterCancelBtn`}
        data-i18n="filter.cancel"
        onclick={onClose}
      >
        {tr("filter.cancel")}
      </button>
      <button
        type="button"
        class="cefilter-footer-btn cefilter-footer-btn--primary"
        id={`${prefix}FilterOkBtn`}
        data-i18n="filter.ok"
        onclick={apply}
      >
        {tr("filter.ok")}
      </button>
    </div>
  </div>
</Modal>
