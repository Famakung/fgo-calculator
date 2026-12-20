<script lang="ts">
  import {
    BOND_CONSTANTS,
    GRAND_CLASSES,
    GRAND_DIFFICULTIES,
    QUEST_FAMILIES,
    QUEST_TIERS,
    SERVANT_MAX_SLOTS,
  } from "#core/constants";
  import { assetUrl } from "#core/asset-url";
  import { appState, tr } from "#stores/app.svelte";
  import "../../../styles/01-bond.css";

  function grandClassName(cls: (typeof GRAND_CLASSES)[number]): string {
    void appState.langVersion;
    return cls.name;
  }

  const FRONTLINE_SIZE = BOND_CONSTANTS.FRONTLINE_SIZE;
  const SLOTS = Array.from({ length: SERVANT_MAX_SLOTS }, (_, i) => i);
  const DEFAULT_FQ_BOND = (
    BOND_CONSTANTS.DEFAULT_REC_LV * BOND_CONSTANTS.FREE_QUEST_BOND_PER_LV +
    BOND_CONSTANTS.FREE_QUEST_BOND_BASE
  ).toLocaleString();
</script>

<div>
  <div class="card">
    <div class="card-inner bond-quest-card-inner">
      <div class="card-title" data-i18n="bond.selectQuest">{tr("bond.selectQuest")}</div>
      <div class="bond-quest-tabs" id="bondQuestTabs" role="tablist" aria-label={tr("bond.questTypeAria")}>
        {#each QUEST_FAMILIES as family (family.key)}
          <button
            type="button"
            class="tab-btn bond-quest-tab-btn"
            class:active={family.key === "fq"}
            data-quest-family={family.key}
            role="tab"
            aria-selected={family.key === "fq"}
            aria-label={family.key === "rb" ? tr("bond.quest.rbFull") : undefined}
            title={family.key === "rb" ? tr("bond.quest.rbFull") : undefined}
            data-i18n={family.key === "rb" ? "bond.quest.rb" : family.key === "fq" ? "bond.quest.fq" : "bond.quest.gd"}
          >
            {family.key === "rb"
              ? tr("bond.quest.rb")
              : family.key === "fq"
                ? tr("bond.quest.fq")
                : tr("bond.quest.gd")}
          </button>
        {/each}
      </div>

      <div class="bond-quest-panel bond-quest-panel--free" data-quest-panel="fq">
        <div class="bond-quest-grid">
          <div class="bond-quest-field">
            <label class="bond-quest-field-label" for="customApPerRun" data-i18n="bond.apPerRun">
              {tr("bond.apPerRun")}
            </label>
            <input
              type="number"
              class="input-field bond-quest-input"
              id="customApPerRun"
              min="0"
              max="999"
              inputmode="numeric"
              value={BOND_CONSTANTS.DEFAULT_CUSTOM_AP}
            />
          </div>
          <div class="bond-quest-field">
            <label class="bond-quest-field-label" for="freeQuestRecLv" data-i18n="bond.recLv">{tr("bond.recLv")}</label>
            <input
              type="number"
              class="input-field bond-quest-input"
              id="freeQuestRecLv"
              min={BOND_CONSTANTS.MIN_REC_LV}
              max={BOND_CONSTANTS.MAX_REC_LV}
              inputmode="numeric"
              value={BOND_CONSTANTS.DEFAULT_REC_LV}
            />
          </div>
        </div>
        <div class="bond-quest-field bond-quest-field--full">
          <span class="bond-quest-field-label" id="freeQuestTierLabel" data-i18n="bond.plusStar">
            {tr("bond.plusStar")}
          </span>
          <div class="bond-tier-pills" id="freeQuestTierPills" role="radiogroup" aria-labelledby="freeQuestTierLabel">
            {#each QUEST_TIERS as tier (tier.key)}
              <button
                type="button"
                class="bond-tier-pill"
                class:active={tier.key === ""}
                role="radio"
                data-value={tier.key}
                aria-label={tier.key === "" ? tr("bond.tierNone") : tier.label}
                aria-checked={tier.key === ""}
                tabindex={tier.key === "" ? 0 : -1}
              >
                {tier.key === "" ? tr("bond.tierNone") : tier.label}
              </button>
            {/each}
          </div>
        </div>
      </div>

      <div class="bond-quest-panel bond-quest-panel--raid" data-quest-panel="rb">
        <div class="bond-quest-grid">
          <div class="bond-quest-field">
            <label class="bond-quest-field-label" for="raidApPerRun" data-i18n="bond.apPerRun">
              {tr("bond.apPerRun")}
            </label>
            <input
              type="number"
              class="input-field bond-quest-input"
              id="raidApPerRun"
              min="0"
              max="999"
              inputmode="numeric"
              value={BOND_CONSTANTS.DEFAULT_RAID_AP}
            />
          </div>
          <div class="bond-quest-field">
            <label class="bond-quest-field-label" for="raidRecLv" data-i18n="bond.recLv"> {tr("bond.recLv")}</label>
            <input
              type="number"
              class="input-field bond-quest-input"
              id="raidRecLv"
              min={BOND_CONSTANTS.MIN_REC_LV}
              max={BOND_CONSTANTS.MAX_REC_LV}
              inputmode="numeric"
              value={BOND_CONSTANTS.DEFAULT_RAID_REC_LV}
            />
          </div>
        </div>
        <div class="bond-quest-field bond-quest-field--full">
          <span class="bond-quest-field-label" id="raidTierLabel" data-i18n="bond.plusStar">{tr("bond.plusStar")}</span>
          <div class="bond-tier-pills" id="raidTierPills" role="radiogroup" aria-labelledby="raidTierLabel">
            {#each QUEST_TIERS as tier (tier.key)}
              <button
                type="button"
                class="bond-tier-pill"
                class:active={tier.key === ""}
                role="radio"
                data-value={tier.key}
                aria-label={tier.key === "" ? tr("bond.tierNone") : tier.label}
                aria-checked={tier.key === ""}
                tabindex={tier.key === "" ? 0 : -1}
              >
                {tier.key === "" ? tr("bond.tierNone") : tier.label}
              </button>
            {/each}
          </div>
        </div>
      </div>

      <div class="bond-quest-panel bond-quest-panel--grand" data-quest-panel="gd">
        <div class="bond-quest-field bond-quest-field--full">
          <label class="bond-quest-field-label" for="bondGrandClassSelect" data-i18n="filter.class">
            {tr("filter.class")}
          </label>
          <select class="select-field bond-quest-select" id="bondGrandClassSelect" value={GRAND_CLASSES[0].key}>
            {#each GRAND_CLASSES as cls (cls.key)}
              <option
                value={cls.key}
                data-i18n={cls.key === "all" ? "bond.classAll" : cls.key === "extra" ? "bond.classExtra" : undefined}
              >
                {grandClassName(cls)}
              </option>
            {/each}
          </select>
        </div>
        <div class="bond-quest-field bond-quest-field--full">
          <span class="bond-quest-field-label" id="grandDiffLabel" data-i18n="bond.recLv">{tr("bond.recLv")}</span>
          <div
            class="bond-tier-pills bond-tier-pills--grand"
            id="bondGrandDiffPills"
            role="radiogroup"
            aria-labelledby="grandDiffLabel"
          >
            {#each GRAND_DIFFICULTIES as diff (diff.key)}
              <button
                type="button"
                class="bond-tier-pill"
                class:active={diff.key === GRAND_DIFFICULTIES[0].key}
                role="radio"
                data-value={diff.key}
                aria-label={diff.lv}
                aria-checked={diff.key === GRAND_DIFFICULTIES[0].key}
                tabindex={diff.key === GRAND_DIFFICULTIES[0].key ? 0 : -1}
              >
                {diff.lv.replace(/^Lv\./, "")}
              </button>
            {/each}
          </div>
        </div>
      </div>

      <dl class="bond-quest-summary" id="bondQuestSummary" aria-live="polite">
        <div class="bond-quest-summary-item">
          <dt class="bond-quest-summary-label" data-i18n="bond.apPerRun">{tr("bond.apPerRun")}</dt>
          <dd class="bond-quest-summary-value" id="bondSummaryAp">{BOND_CONSTANTS.DEFAULT_CUSTOM_AP}</dd>
        </div>
        <div class="bond-quest-summary-item">
          <dt class="bond-quest-summary-label" data-i18n="bond.recLv">{tr("bond.recLv")}</dt>
          <dd class="bond-quest-summary-value" id="bondSummaryRecLv">{BOND_CONSTANTS.DEFAULT_REC_LV}</dd>
        </div>
        <div class="bond-quest-summary-item bond-quest-summary-item--highlight">
          <dt class="bond-quest-summary-label" data-i18n="bond.bondPerRun">{tr("bond.bondPerRun")}</dt>
          <dd class="bond-quest-summary-value bond-quest-summary-value--accent" id="bondSummaryBond">
            {DEFAULT_FQ_BOND}
          </dd>
        </div>
      </dl>
    </div>
  </div>

  <div class="card">
    <div class="card-inner">
      <div class="card-title" data-i18n="bond.partySetup">{tr("bond.partySetup")}</div>
      <div class="servant-grid grid" id="servantGrid">
        <div class="bond-group-label bond-group-label--frontline" data-i18n="bond.startingMember">
          {tr("bond.startingMember")}
        </div>
        {#each SLOTS as i (i)}
          {#if i === FRONTLINE_SIZE}
            <div class="bond-group-label bond-group-label--backline" data-i18n="bond.subMember">
              {tr("bond.subMember")}
            </div>
          {/if}
          {@const isFrontline = i < FRONTLINE_SIZE}
          <div
            class="servant-slot servant-add-slot"
            class:servant-slot--frontline={isFrontline}
            class:servant-slot--backline={!isFrontline}
            data-slot-index={i}
            role="button"
            tabindex="0"
          >
            <div class="servant-slot-portrait-fallback">+</div>
            <div>
              <div class="servant-slot-name" data-i18n="bond.addServant">{tr("bond.addServant")}</div>
            </div>
          </div>
        {/each}
      </div>

      <div class="bond-card-actions">
        <div class="bond-max-ap">
          <img
            class="bond-max-ap-img"
            src={assetUrl("icons/100_bordered.webp")}
            alt={tr("bond.maxAp")}
            width="142"
            height="155"
            loading="lazy"
            decoding="async"
          />
          <div class="bond-input-box bond-max-ap-box">
            <label class="bond-input-box-label" for="maxApInput" data-i18n="bond.maxAp"> {tr("bond.maxAp")}</label>
            <input
              class="bond-input-box-field bond-max-ap-input"
              id="maxApInput"
              type="number"
              min="1"
              max="999"
              step="1"
              inputmode="numeric"
              value={BOND_CONSTANTS.DEFAULT_MAX_AP}
            />
          </div>
        </div>

        <div class="bond-teapot">
          <img
            class="bond-teapot-img"
            src={assetUrl("icons/teapot.webp")}
            alt={tr("bond.teapot")}
            width="142"
            height="155"
            loading="lazy"
            decoding="async"
          />
          <div class="bond-input-box bond-teapot-box">
            <label class="bond-input-box-label" for="teapotCountInput" data-i18n="bond.teapot">
              {tr("bond.teapot")}
            </label>
            <input
              class="bond-input-box-field bond-teapot-input"
              id="teapotCountInput"
              type="number"
              min="0"
              max="9999"
              step="1"
              inputmode="numeric"
              value="0"
            />
          </div>
          <label class="bond-teapot-switch" for="teapotToggle">
            <input type="checkbox" id="teapotToggle" aria-label={tr("bond.useTeapotAria")} checked={false} />
            <span class="bond-teapot-slider" aria-hidden="true"></span>
          </label>
        </div>

        <button class="calculate-btn" id="bondCalculateBtn" type="button" data-i18n="bond.calculateBtn">
          {tr("bond.calculateBtn")}
        </button>
      </div>
    </div>
  </div>

  <div class="results" id="bondResults">
    <div class="card results-card">
      <div class="card-inner">
        <div class="card-title" data-i18n="bond.resultsTitle">{tr("bond.resultsTitle")}</div>
        <div id="bondResultContent"></div>
      </div>
    </div>
  </div>
</div>
