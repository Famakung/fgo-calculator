<script lang="ts">
  import { bondState } from "$stores/bond.svelte";
  import { BOND_CONSTANTS, QUEST_FAMILIES, QUEST_TIERS, GRAND_CLASSES, GRAND_DIFFICULTIES } from "$core/constants";
  import { Quest } from "$core/domain";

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
    <div class="card-title">Select Quest</div>
    <div class="bond-quest-tabs" id="bondQuestTabs" role="tablist" aria-label="Quest Type">
      {#each families as family (family.key)}
        <button
          type="button"
          class="tab-btn bond-quest-tab-btn"
          class:active={bondState.questMain === family.key}
          data-quest-family={family.key}
          role="tab"
          aria-selected={bondState.questMain === family.key}
          aria-label={family.key === "rb" ? "Raid Boss/Bleached Earth" : undefined}
          title={family.key === "rb" ? "Raid Boss/Bleached Earth" : undefined}
          onclick={() => bondState.setQuestFamily(family.key)}
          onkeydown={familyKeydown}
        >
          {family.key === "rb" ? "Raid / Bleached" : family.name}
        </button>
      {/each}
    </div>

    <div class="bond-quest-panel bond-quest-panel--free" data-quest-panel="fq">
      <div class="bond-quest-grid">
        <div class="bond-quest-field">
          <label class="bond-quest-field-label" for="customApPerRun">AP / Run</label>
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
          <label class="bond-quest-field-label" for="freeQuestRecLv">REC Lv.</label>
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
        <span class="bond-quest-field-label" id="freeQuestTierLabel">Plus / Star</span>
        <div class="bond-tier-pills" id="freeQuestTierPills" role="radiogroup" aria-labelledby="freeQuestTierLabel">
          {#each tiers as tier (tier.key)}
            <button
              type="button"
              class="bond-tier-pill"
              class:active={bondState.customTier === tier.key}
              role="radio"
              data-value={tier.key}
              aria-label={tier.label}
              aria-checked={bondState.customTier === tier.key}
              tabindex={bondState.customTier === tier.key ? 0 : -1}
              onclick={() => bondState.setCustomTier(tier.key)}
              onkeydown={(e) => pillKeydown(e, (v) => bondState.setCustomTier(v))}
            >
              {tier.label}
            </button>
          {/each}
        </div>
      </div>
    </div>

    <div class="bond-quest-panel bond-quest-panel--raid" data-quest-panel="rb">
      <div class="bond-quest-grid">
        <div class="bond-quest-field">
          <label class="bond-quest-field-label" for="raidApPerRun">AP / Run</label>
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
          <label class="bond-quest-field-label" for="raidRecLv">REC Lv.</label>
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
        <span class="bond-quest-field-label" id="raidTierLabel">Plus / Star</span>
        <div class="bond-tier-pills" id="raidTierPills" role="radiogroup" aria-labelledby="raidTierLabel">
          {#each tiers as tier (tier.key)}
            <button
              type="button"
              class="bond-tier-pill"
              class:active={bondState.raidTier === tier.key}
              role="radio"
              data-value={tier.key}
              aria-label={tier.label}
              aria-checked={bondState.raidTier === tier.key}
              tabindex={bondState.raidTier === tier.key ? 0 : -1}
              onclick={() => bondState.setRaidTier(tier.key)}
              onkeydown={(e) => pillKeydown(e, (v) => bondState.setRaidTier(v))}
            >
              {tier.label}
            </button>
          {/each}
        </div>
      </div>
    </div>

    <div class="bond-quest-panel bond-quest-panel--grand" data-quest-panel="gd">
      <div class="bond-quest-field bond-quest-field--full">
        <label class="bond-quest-field-label" for="bondGrandClassSelect">Class</label>
        <select
          class="select-field bond-quest-select"
          id="bondGrandClassSelect"
          value={bondState.questClass}
          onchange={(e) => bondState.setQuestClass(e.currentTarget.value)}
        >
          {#each grandClasses as cls (cls.key)}
            <option value={cls.key}>{cls.name}</option>
          {/each}
        </select>
      </div>
      <div class="bond-quest-field bond-quest-field--full">
        <span class="bond-quest-field-label" id="grandDiffLabel">REC Lv.</span>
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
        <dt class="bond-quest-summary-label">AP / Run</dt>
        <dd class="bond-quest-summary-value" id="bondSummaryAp">{summary.ap}</dd>
      </div>
      <div class="bond-quest-summary-item">
        <dt class="bond-quest-summary-label">REC Lv.</dt>
        <dd class="bond-quest-summary-value" id="bondSummaryRecLv">{summary.rec}</dd>
      </div>
      <div class="bond-quest-summary-item bond-quest-summary-item--highlight">
        <dt class="bond-quest-summary-label">Bond / Run</dt>
        <dd class="bond-quest-summary-value bond-quest-summary-value--accent" id="bondSummaryBond">
          {summary.bond.toLocaleString()}
        </dd>
      </div>
    </dl>
  </div>
</div>
