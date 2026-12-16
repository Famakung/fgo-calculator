<script lang="ts">
  import { tr } from "#stores/app.svelte";
  import "../../../styles/02-ce-filter.css";

  const BLANK_SLOTS = Array.from({ length: 30 }, (_, i) => i);
  const COMBO_PLACEHOLDER_SLOTS = Array.from({ length: 6 }, (_, i) => i);
</script>

<div class="card">
  <div class="card-inner">
    <div class="cefilter-subtabs" id="cefilterSubtabs">
      <button
        type="button"
        class="tab-btn cefilter-subtab-btn active"
        data-subtab="ce"
        aria-pressed="true"
        data-i18n="ceFilter.subtab.ce"
      >
        {tr("ceFilter.subtab.ce")}
      </button>
      <button
        type="button"
        class="tab-btn cefilter-subtab-btn"
        data-subtab="servant"
        aria-pressed="false"
        data-i18n="ceFilter.subtab.servant"
      >
        {tr("ceFilter.subtab.servant")}
      </button>
    </div>

    <div class="cefilter-subpanel" data-subpanel="ce">
      <div class="card-title" data-i18n="ceFilter.craftEssences">{tr("ceFilter.craftEssences")}</div>
      <div class="cefilter-controls">
        <button class="cefilter-add-btn" id="cefilterAddBtn" type="button" data-i18n="ceFilter.addCe">
          {tr("ceFilter.addCe")}
        </button>
        <button
          class="cefilter-add-btn cefilter-add-btn--clear"
          id="cefilterClearBtn"
          type="button"
          data-i18n="ceFilter.clearAllCount"
          hidden
        >
          {tr("ceFilter.clearAll")}
        </button>
        <div class="cefilter-mode-row">
          <label class="cefilter-mode-label" for="cefilterMode" data-i18n="ceFilter.matchMode">
            {tr("ceFilter.matchMode")}
          </label>
          <select class="select-field" id="cefilterMode" value="all">
            <option value="all" data-i18n="ceFilter.mode.all">{tr("ceFilter.mode.all")}</option>
            <option value="any" data-i18n="ceFilter.mode.any">{tr("ceFilter.mode.any")}</option>
            <option value="custom" data-i18n="ceFilter.mode.custom">{tr("ceFilter.mode.custom")}</option>
          </select>
          <div id="cefilterCustomCount" class="cefilter-custom-count"></div>
        </div>
      </div>
      <div class="cefilter-chips" id="cefilterChips"></div>
    </div>

    <div class="cefilter-subpanel" data-subpanel="servant" hidden>
      <div class="card-title" data-i18n="servantInfo.title">{tr("servantInfo.title")}</div>
      <div class="cefilter-controls">
        <button class="cefilter-add-btn" id="cefilterServantAddBtn" type="button" data-i18n="ceFilter.addServant">
          {tr("ceFilter.addServant")}
        </button>
        <button
          class="cefilter-add-btn cefilter-add-btn--clear"
          id="cefilterServantClearBtn"
          type="button"
          data-i18n="ceFilter.clearAllCount"
          hidden
        >
          {tr("ceFilter.clearAll")}
        </button>
      </div>
      <div class="cefilter-chips" id="cefilterServantChips"></div>
    </div>
  </div>
</div>

<div class="card">
  <div class="card-inner">
    <div class="cefilter-subpanel" data-subpanel="ce">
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
          value=""
        />
      </div>
      <div class="cefilter-sort-row">
        <button
          type="button"
          class="cefilter-filter-btn"
          id="cefilterFilterBtn"
          aria-haspopup="dialog"
          aria-label={tr("servantInfo.filterBtnAria")}
          data-i18n="servantInfo.filterBtn"
        >
          {tr("servantInfo.filterBtn")}
        </button>
        <select
          class="select-field cefilter-sort-select"
          id="cefilterSortBy"
          aria-label={tr("servantInfo.sortByAria")}
          value="id"
        >
          <option value="id" data-i18n="servantInfo.sort.id">{tr("servantInfo.sort.id")}</option>
          <option value="rarity" data-i18n="servantInfo.sort.rarity">{tr("servantInfo.sort.rarity")}</option>
          <option value="class" data-i18n="servantInfo.sort.class">{tr("servantInfo.sort.class")}</option>
        </select>
        <button
          type="button"
          class="cefilter-sort-order-btn"
          id="cefilterSortOrderToggle"
          data-order="asc"
          aria-label={tr("servantInfo.sortAsc")}
          title={tr("servantInfo.sortAsc")}
        >
          <span class="cefilter-sort-order-icon">▲</span>
        </button>
      </div>

      {#snippet pagination(id: string)}
        <div class="cefilter-pagination" {id}>
          <button type="button" class="cefilter-page-btn" aria-label={tr("servantInfo.prevPage")} disabled>‹</button>
          <span class="cefilter-page-indicator">1 / –</span>
          <button type="button" class="cefilter-page-btn" aria-label={tr("servantInfo.nextPage")} disabled>›</button>
        </div>
      {/snippet}

      {@render pagination("cefilterPaginationTop")}

      <div class="cefilter-results-grid grid" id="cefilterResults">
        {#each BLANK_SLOTS as slot (slot)}
          <div class="cefilter-servant-card servant-info-card servant-info-card-placeholder" aria-hidden="true">
            <div class="servant-info-portrait-slot"></div>
            <div class="cefilter-servant-name">&nbsp;</div>
          </div>
        {/each}
      </div>

      {@render pagination("cefilterPaginationBottom")}
    </div>

    <div class="cefilter-subpanel" data-subpanel="servant" hidden>
      <div class="card-title cefilter-results-header">
        <span data-i18n="ceFilter.sharedTitle">{tr("ceFilter.sharedTitle")}</span>
      </div>

      {#snippet comboPagination(id: string)}
        <div class="cefilter-pagination" {id}>
          <button type="button" class="cefilter-page-btn" aria-label={tr("servantInfo.prevPage")} disabled>‹</button>
          <span class="cefilter-page-indicator">1 / –</span>
          <button type="button" class="cefilter-page-btn" aria-label={tr("servantInfo.nextPage")} disabled>›</button>
        </div>
      {/snippet}

      {@render comboPagination("cefilterComboPaginationTop")}
      <div class="cefilter-combo-results" id="cefilterComboResults">
        <div class="cefilter-combo-grid">
          {#each COMBO_PLACEHOLDER_SLOTS as slot (slot)}
            <div
              class="cefilter-servant-card cefilter-combo-card servant-info-card-placeholder"
              aria-hidden="true"
            ></div>
          {/each}
        </div>
      </div>
      {@render comboPagination("cefilterComboPaginationBottom")}
      <div class="cefilter-combo-empty" id="cefilterComboEmpty" hidden></div>
      <div class="cefilter-combo-unshared" id="cefilterComboUnshared" hidden></div>
      <div class="cefilter-combo-truncated" id="cefilterComboTruncated" hidden>{tr("ceFilter.comboTruncated")}</div>
    </div>
  </div>
</div>
