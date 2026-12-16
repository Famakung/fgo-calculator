<script lang="ts">
  import { EVENT_SERVERS, TIERS } from "#core/constants";
  import { tr } from "#stores/app.svelte";
  import "../../../styles/03-event-shop.css";

  function capitalize(text: string): string {
    return text ? text.charAt(0).toUpperCase() + text.slice(1) : text;
  }
</script>

<div class="card" id="eventSelectCard">
  <div class="card-inner">
    <div class="card-title" data-i18n="eventShop.selectEvent">{tr("eventShop.selectEvent")}</div>
    <div class="input-row">
      <label class="input-label" for="eventServerSelect" data-i18n="eventShop.server">{tr("eventShop.server")}</label>
      <select class="select-field" id="eventServerSelect" value="JP">
        {#each EVENT_SERVERS as server (server)}
          <option value={server}>{server}</option>
        {/each}
      </select>
    </div>
    <div class="input-row">
      <label class="input-label" for="eventSelect" data-i18n="eventShop.event">{tr("eventShop.event")}</label>
      <select class="select-field" id="eventSelect" disabled tabindex={-1} value="">
        <option value="" disabled>&nbsp;</option>
      </select>
    </div>
    <div class="input-row">
      <label class="input-label" for="questTypeSelect" data-i18n="eventShop.quest">{tr("eventShop.quest")}</label>
      <select class="select-field" id="questTypeSelect" disabled tabindex={-1} value="free">
        <option value="free" data-i18n="eventShop.freeQuest">{tr("eventShop.freeQuest")}</option>
        <option value="raid" disabled data-i18n="eventShop.raidBoss">{tr("eventShop.raidBoss")}</option>
      </select>
    </div>
  </div>
</div>

<div class="card">
  <div class="card-inner">
    <div class="card-title" data-i18n="eventShop.dropRatesTitle">{tr("eventShop.dropRatesTitle")}</div>
    <div class="farm-grid" id="farmGrid">
      {#each TIERS as tier (tier)}
        <div class="quest-drops-item farm-card farm-card--pre" data-tier={tier}>
          <div class="farm-card-title"><span class="farm-card-icon"></span></div>
          <div class="farm-card-body">
            <select
              class="select-field farm-quest-select"
              name={`farm-quest-placeholder-${tier}`}
              aria-label={tr("eventShop.farmQuestAria")}
              disabled
            ></select>
            <div class="farm-stat farm-quest-name"></div>
            <div class="farm-stat"></div>
            <div class="drop-line"><span class="mini-icon"></span></div>
            <div class="drop-line"><span class="mini-icon"></span></div>
          </div>
        </div>
      {/each}
      <div class="quest-drops-item farm-card farm-card--combo farm-card--pre farm-card--pre-combo">
        <div class="farm-card-title farm-card-title--icons">
          <span class="farm-card-icon"></span>
          <span class="farm-card-icon"></span>
          <span class="farm-card-icon"></span>
        </div>
        <div class="farm-card-body">
          <select
            class="select-field farm-quest-select"
            name="farm-quest-placeholder-combo"
            aria-label={tr("eventShop.farmQuestAria")}
            disabled
          ></select>
          <div class="farm-stat farm-quest-name"></div>
          <div class="farm-stat"></div>
          <div class="farm-combo-drops">
            <div class="drop-line"><span class="mini-icon"></span></div>
            <div class="drop-line"><span class="mini-icon"></span></div>
            <div class="drop-line"><span class="mini-icon"></span></div>
          </div>
        </div>
      </div>
    </div>
  </div>
</div>

<div class="card">
  <div class="card-inner">
    <div class="card-title" data-i18n="eventShop.shopRequirementsTitle">{tr("eventShop.shopRequirementsTitle")}</div>
    <div class="materials-grid grid" id="materialsGrid">
      {#each TIERS as tier (tier)}
        {@const name = capitalize(tier)}
        <div class="material-card" data-tier={tier}>
          <div class="material-icon-wrapper">
            <div class="material-icon" id={`${tier}Icon`}>
              <div class="icon-fallback" data-tier={tier}>{name.charAt(0)}</div>
            </div>
          </div>
          <div class="material-name" title={name}>
            <span class="farm-quest-name-text">{name}</span>
          </div>
          <div class="material-input-box">
            <label class="material-input-box-label" for={`${tier}Need`} data-i18n="eventShop.required">
              {tr("eventShop.required")}
            </label>
            <input
              class="material-input-box-field"
              type="number"
              id={`${tier}Need`}
              min="0"
              max="999999"
              step="1"
              inputmode="numeric"
              value="0"
            />
          </div>
          <div class="material-input-box">
            <label class="material-input-box-label" for={`${tier}Have`} data-i18n="eventShop.held">
              {tr("eventShop.held")}
            </label>
            <input
              class="material-input-box-field"
              type="number"
              id={`${tier}Have`}
              min="0"
              max="999999"
              step="1"
              inputmode="numeric"
              value="0"
            />
          </div>
        </div>
      {/each}
    </div>

    <div class="bonus-ce-grid grid" id="bonusCeGrid"></div>

    <div class="bond-card-actions bond-card-actions--end">
      <div class="material-input-box eshop-ce-equip-box" id="ceBonusEquipWrap" hidden>
        <label class="material-input-box-label" for="ceBonusEquipInput" data-i18n="eventShop.ceBonusEquip">
          {tr("eventShop.ceBonusEquip")}
        </label>
        <input
          class="material-input-box-field"
          type="number"
          id="ceBonusEquipInput"
          min="1"
          max="6"
          step="1"
          inputmode="numeric"
          value="6"
        />
      </div>
      <button class="calculate-btn" id="calculateBtn" type="button" aria-busy={false} data-i18n="bond.calculateBtn">
        {tr("bond.calculateBtn")}
      </button>
    </div>
  </div>
</div>

<div class="results" id="results" aria-live="polite">
  <div class="card results-card">
    <div class="card-inner"></div>
  </div>
</div>
