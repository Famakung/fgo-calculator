<script lang="ts">
  import { bondState } from "#stores/bond.svelte";
  import { BOND_CONSTANTS, QUEST_FAMILIES, QUEST_TIERS, GRAND_CLASSES, GRAND_DIFFICULTIES } from "#core/constants";
  import { Quest } from "#core/domain";
  import { appState, tr } from "#stores/app.svelte";

  function grandClassName(cls: (typeof GRAND_CLASSES)[number]): string {
    void appState.langVersion;
    return cls.name;
  }

  const families = QUEST_FAMILIES;
  const tiers = QUEST_TIERS;
  const grandClasses = GRAND_CLASSES;
  const grandDiffs = GRAND_DIFFICULTIES;

  /* The live summary strip: the AP, REC Lv. and Bond/Run the current quest choice pays, computed the
     same way `calculate()` prices a run. */
  const summary = $derived.by(() => {
    const main = bondState.questMain;
    if (main === "gd") {
      const diff = grandDiffs.find((d) => d.key === bondState.questDiff) || grandDiffs[0];
      return {
        ap: Quest.apPerRun({ questMain: "gd" }),
        rec: diff.lv.replace(/^Lv\./, ""),
        bond: Quest.bondPerRun({ questMain: "gd", questDiff: bondState.questDiff }),
      };
    }
    if (main === "rb") {
      return {
        ap: bondState.raidAp,
        rec: `${bondState.raidRecLv}${bondState.raidTier || ""}`,
        bond: Quest.raidQuestBond(bondState.raidRecLv, bondState.raidTier),
      };
    }
    return {
      ap: bondState.customAp,
      rec: `${bondState.customRecLv}${bondState.customTier || ""}`,
      bond: Quest.freeQuestBond(bondState.customRecLv, bondState.customTier),
    };
  });

  /* Roving-tabindex pill group: the arrow keys move focus to the neighbour (wrapping) and pick it. */
  function pillKeydown(e: KeyboardEvent, select: (value: string) => void) {
    if (e.key !== "ArrowLeft" && e.key !== "ArrowRight" && e.key !== "ArrowUp" && e.key !== "ArrowDown") return;
    e.preventDefault();
    const btn = e.currentTarget as HTMLElement;
    const group = btn.parentElement;
    if (!group) return;
    const btns = Array.from(group.querySelectorAll<HTMLElement>(".bond-tier-pill"));
    const idx = btns.indexOf(btn);
    if (idx === -1) return;
    const delta = e.key === "ArrowRight" || e.key === "ArrowDown" ? 1 : -1;
    const next = (idx + delta + btns.length) % btns.length;
    const value = btns[next].dataset.value;
    if (value !== undefined) select(value);
    btns[next].focus();
  }

  /* Family tabs: Left/Right move focus and switch the quest family, wrapping at the ends. */
  function familyKeydown(e: KeyboardEvent) {
    if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
    e.preventDefault();
    const idx = families.findIndex((f) => f.key === bondState.questMain);
    const delta = e.key === "ArrowRight" ? 1 : -1;
    const next = (idx + delta + families.length) % families.length;
    bondState.setQuestFamily(families[next].key);
    const tabs = (e.currentTarget as HTMLElement).parentElement?.querySelectorAll<HTMLElement>(".bond-quest-tab-btn");
    tabs?.[next]?.focus();
  }

  function writeBack(e: Event, value: number) {
    (e.currentTarget as HTMLInputElement).value = String(value);
  }
</script>

<div class="card">
  <div class="card-inner bond-quest-card-inner">
    <div class="card-title" data-i18n="bond.selectQuest">{tr("bond.selectQuest")}</div>
    <div class="bond-quest-tabs" id="bondQuestTabs" role="tablist" aria-label={tr("bond.questTypeAria")}>
      {#each families as family (family.key)}
        <button
          type="button"
          class="tab-btn bond-quest-tab-btn"
          class:active={bondState.questMain === family.key}
          data-quest-family={family.key}
          role="tab"
          aria-selected={bondState.questMain === family.key}
          aria-label={family.key === "rb" ? tr("bond.quest.rbFull") : undefined}
          title={family.key === "rb" ? tr("bond.quest.rbFull") : undefined}
          data-i18n={family.key === "rb" ? "bond.quest.rb" : family.key === "fq" ? "bond.quest.fq" : "bond.quest.gd"}
          onclick={() => bondState.setQuestFamily(family.key)}
          onkeydown={familyKeydown}
        >
          {family.key === "rb" ? tr("bond.quest.rb") : family.key === "fq" ? tr("bond.quest.fq") : tr("bond.quest.gd")}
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
            value={bondState.customAp}
            oninput={(e) => bondState.setCustomAp(e.currentTarget.value)}
            onchange={(e) => {
              bondState.setCustomAp(e.currentTarget.value, true);
              writeBack(e, bondState.customAp);
            }}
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
            value={bondState.customRecLv}
            oninput={(e) => bondState.setCustomRecLv(e.currentTarget.value)}
            onchange={(e) => {
              bondState.setCustomRecLv(e.currentTarget.value, true);
              writeBack(e, bondState.customRecLv);
            }}
          />
        </div>
      </div>
      <div class="bond-quest-field bond-quest-field--full">
        <span class="bond-quest-field-label" id="freeQuestTierLabel" data-i18n="bond.plusStar">
          {tr("bond.plusStar")}
        </span>
        <div class="bond-tier-pills" id="freeQuestTierPills" role="radiogroup" aria-labelledby="freeQuestTierLabel">
          {#each tiers as tier (tier.key)}
            <button
              type="button"
              class="bond-tier-pill"
              class:active={bondState.customTier === tier.key}
              role="radio"
              data-value={tier.key}
              aria-label={tier.key === "" ? tr("bond.tierNone") : tier.label}
              aria-checked={bondState.customTier === tier.key}
              tabindex={bondState.customTier === tier.key ? 0 : -1}
              onclick={() => bondState.setCustomTier(tier.key)}
              onkeydown={(e) => pillKeydown(e, (v) => bondState.setCustomTier(v))}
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
            value={bondState.raidAp}
            oninput={(e) => bondState.setRaidAp(e.currentTarget.value)}
            onchange={(e) => {
              bondState.setRaidAp(e.currentTarget.value, true);
              writeBack(e, bondState.raidAp);
            }}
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
            value={bondState.raidRecLv}
            oninput={(e) => bondState.setRaidRecLv(e.currentTarget.value)}
            onchange={(e) => {
              bondState.setRaidRecLv(e.currentTarget.value, true);
              writeBack(e, bondState.raidRecLv);
            }}
          />
        </div>
      </div>
      <div class="bond-quest-field bond-quest-field--full">
        <span class="bond-quest-field-label" id="raidTierLabel" data-i18n="bond.plusStar">{tr("bond.plusStar")}</span>
        <div class="bond-tier-pills" id="raidTierPills" role="radiogroup" aria-labelledby="raidTierLabel">
          {#each tiers as tier (tier.key)}
            <button
              type="button"
              class="bond-tier-pill"
              class:active={bondState.raidTier === tier.key}
              role="radio"
              data-value={tier.key}
              aria-label={tier.key === "" ? tr("bond.tierNone") : tier.label}
              aria-checked={bondState.raidTier === tier.key}
              tabindex={bondState.raidTier === tier.key ? 0 : -1}
              onclick={() => bondState.setRaidTier(tier.key)}
              onkeydown={(e) => pillKeydown(e, (v) => bondState.setRaidTier(v))}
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
        <select
          class="select-field bond-quest-select"
          id="bondGrandClassSelect"
          value={bondState.questClass}
          onchange={(e) => bondState.setQuestClass(e.currentTarget.value)}
        >
          {#each grandClasses as cls (cls.key)}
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
          {#each grandDiffs as diff (diff.key)}
            <button
              type="button"
              class="bond-tier-pill"
              class:active={bondState.questDiff === diff.key}
              role="radio"
              data-value={diff.key}
              aria-label={diff.lv}
              aria-checked={bondState.questDiff === diff.key}
              tabindex={bondState.questDiff === diff.key ? 0 : -1}
              onclick={() => bondState.setQuestDiff(diff.key)}
              onkeydown={(e) => pillKeydown(e, (v) => bondState.setQuestDiff(v))}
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
        <dd class="bond-quest-summary-value" id="bondSummaryAp">{summary.ap}</dd>
      </div>
      <div class="bond-quest-summary-item">
        <dt class="bond-quest-summary-label" data-i18n="bond.recLv">{tr("bond.recLv")}</dt>
        <dd class="bond-quest-summary-value" id="bondSummaryRecLv">{summary.rec}</dd>
      </div>
      <div class="bond-quest-summary-item bond-quest-summary-item--highlight">
        <dt class="bond-quest-summary-label" data-i18n="bond.bondPerRun">{tr("bond.bondPerRun")}</dt>
        <dd class="bond-quest-summary-value bond-quest-summary-value--accent" id="bondSummaryBond">
          {summary.bond.toLocaleString()}
        </dd>
      </div>
    </dl>
  </div>
</div>
