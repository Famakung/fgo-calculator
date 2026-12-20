<script lang="ts">
  import { EventShop, Schema } from "#core/domain";
  import { TIERS } from "#core/constants";
  import { eventPlannerState } from "#stores/event-planner.svelte";
  import CurrencyIcon from "./CurrencyIcon.svelte";
  import CeIcon from "./CeIcon.svelte";
  import { scheduleSlidingNames } from "./sliding-names";
  import { appState, tr } from "#stores/app.svelte";

  /* Shop Requirements: the three tier cards (bronze/silver/gold) the modal is reached from, then the
     bonus-CE grid and the calculate bar. In event mode the tier cards wear the active event's
     currency art/name and the Required box is a read-only display of the plan's per-currency spend
     (Σ require × cost) that opens the currency's shop modal; Held writes the plan's figure for the
     currency that tier maps to. An unmapped tier keeps the generic letter badge and reads 0. With no
     active event the whole card is the legacy stub calculator: Required/Held are typed and the
     numbers live under `fgo_calculator_data`. */
  const CE_OWNED_MAX = Schema.ceOwned?.max ?? 99;

  let materialsGrid = $state<HTMLDivElement | null>(null);
  let ceGrid = $state<HTMLDivElement | null>(null);

  const activeEvent = $derived(eventPlannerState.activeEvent());
  const plan = $derived(eventPlannerState._rawActivePlan());
  const requires = $derived(plan.requires || {});
  const currencies = $derived<any[]>(activeEvent?.currencies || []);
  const needs = $derived<any>(activeEvent ? EventShop.totals(activeEvent.items, requires) : null);

  /* One view per tier: the currency it maps to (or null), the name it shows, the plan's spend, and
     the plan's held figure. The legacy stub branch reads `legacyState` instead. */
  const tierCards = $derived.by(() =>
    TIERS.map((tier) => {
      const currency = EventShop.currencyForTier(currencies, tier);
      return {
        tier,
        currency,
        mapped: Boolean(currency),
        name: currency ? currency.name : capitalize(tier),
        need: currency && needs ? needs[String(currency.id)] || 0 : 0,
        held: currency ? eventPlannerState.heldOf(currency.id) : 0,
      };
    }),
  );

  const bonusCes = $derived<any[]>(activeEvent ? sortBonusCes(activeEvent.bonusCes || [], activeEvent) : []);
  const hasBonusCes = $derived(bonusCes.length > 0);

  function capitalize(text: string): string {
    return text ? text.charAt(0).toUpperCase() + text.slice(1) : text;
  }

  function onRequiredKey(e: KeyboardEvent, currencyId: any) {
    if (e.key !== "Enter" && e.key !== " " && e.key !== "Spacebar") return;
    e.preventDefault();
    eventPlannerState.openShopModal(currencyId);
  }

  /* Align bonus CE cards with the currency column order above (bronze/3★, silver/4★, gold/5★),
     falling back to rarity ascending then id ascending when a CE is unmapped. */
  function sortBonusCes(ces: any[], snapshot: any): any[] {
    const list = snapshot?.currencies || [];
    const tierEntries: [string, number][] = [];
    TIERS.forEach((tier, idx) => {
      const currency = EventShop.currencyForTier(list, tier);
      if (currency) tierEntries.push([String(currency.id), idx]);
    });
    const tierIndex = new Map(tierEntries);
    const currencyOrder = new Map(list.map((c: any, idx: number) => [String(c.id), idx]));
    const rankOf = (ce: any): number[] => {
      let bestTier = Number.POSITIVE_INFINITY;
      let bestCurrency = Number.POSITIVE_INFINITY;
      for (const cid of Object.keys(ce.bonuses || {})) {
        if (tierIndex.has(cid)) bestTier = Math.min(bestTier, tierIndex.get(cid) as number);
        if (currencyOrder.has(cid)) bestCurrency = Math.min(bestCurrency, currencyOrder.get(cid) as number);
      }
      return [bestTier, bestCurrency, ce.rarity ?? Number.POSITIVE_INFINITY, Number(ce.id) || 0];
    };
    return [...ces].sort((a, b) => {
      const ra = rankOf(a);
      const rb = rankOf(b);
      for (let i = 0; i < ra.length; i++) if (ra[i] !== rb[i]) return ra[i] - rb[i];
      return 0;
    });
  }

  function primaryBonusSpec(ce: any): any {
    return Object.values(ce?.bonuses || {}).find(
      (spec: any) => spec && (spec.limitBreak !== undefined || spec.nonLimitBreak !== undefined),
    );
  }

  function ceInputLabel(base: string, bonus: any): string {
    return Number.isFinite(Number(bonus)) ? `${base} (+${Number(bonus)})` : base;
  }

  function commitCe(ceId: any, kind: "limitBreak" | "nonLimitBreak", input: HTMLInputElement) {
    eventPlannerState.setCeOwned(ceId, kind, input.value);
    input.value = String(eventPlannerState.ceOwnedOf(ceId)[kind]);
  }

  function commitEquipLimit(input: HTMLInputElement) {
    eventPlannerState.setCeEquipLimit(input.value);
    input.value = String(eventPlannerState.ceEquipLimit());
  }

  /* Re-measure the sliding tier and CE names only when the event snapshot or locale changes,
     coalesced into one rAF batch (typing Held/LB/NLB never changes currency or CE labels). */
  $effect(() => {
    void activeEvent;
    void appState.langVersion;
    const cleanMat = materialsGrid ? scheduleSlidingNames(materialsGrid) : null;
    const cleanCe = ceGrid ? scheduleSlidingNames(ceGrid) : null;
    return () => {
      cleanMat?.();
      cleanCe?.();
    };
  });
</script>

<div class="card">
  <div class="card-inner">
    <div class="card-title" data-i18n="eventShop.shopRequirementsTitle">{tr("eventShop.shopRequirementsTitle")}</div>
    <div class="materials-grid grid" id="materialsGrid" bind:this={materialsGrid}>
      {#each tierCards as card (card.tier)}
        <div class="material-card" data-tier={card.tier}>
          <div class="material-icon-wrapper">
            {#if card.mapped}
              <div class="material-icon material-icon--event" id={`${card.tier}Icon`}>
                <CurrencyIcon currency={card.currency} tier={card.tier} />
              </div>
            {:else}
              <div class="material-icon" id={`${card.tier}Icon`}>
                <div class="icon-fallback" data-tier={card.tier}>{capitalize(card.tier).charAt(0)}</div>
              </div>
            {/if}
          </div>
          <div class="material-name" title={card.name}>
            <span class="farm-quest-name-text">{card.name}</span>
          </div>
          <div class="material-input-box">
            <label class="material-input-box-label" for={`${card.tier}Need`} data-i18n="eventShop.required">
              {tr("eventShop.required")}
            </label>
            {#if activeEvent}
              <input
                class="material-input-box-field"
                class:eshop-require-display={card.mapped}
                type="number"
                id={`${card.tier}Need`}
                min="0"
                max="999999"
                step="1"
                inputmode="numeric"
                readonly
                role={card.mapped ? "button" : undefined}
                aria-haspopup={card.mapped ? "dialog" : undefined}
                aria-label={card.mapped ? `${card.name} required \u2014 open shop items` : undefined}
                value={String(card.need)}
                onclick={card.mapped ? () => eventPlannerState.openShopModal(card.currency.id) : undefined}
                onkeydown={card.mapped ? (e) => onRequiredKey(e, card.currency.id) : undefined}
              />
            {:else}
              <input
                class="material-input-box-field"
                type="number"
                id={`${card.tier}Need`}
                min="0"
                max="999999"
                step="1"
                inputmode="numeric"
                value={String(eventPlannerState.legacyTierValue(card.tier, "need"))}
                oninput={(e) => eventPlannerState.setLegacyTier(card.tier, "need", e.currentTarget.value)}
              />
            {/if}
          </div>
          <div class="material-input-box">
            <label class="material-input-box-label" for={`${card.tier}Have`} data-i18n="eventShop.held">
              {tr("eventShop.held")}
            </label>
            {#if activeEvent}
              <input
                class="material-input-box-field"
                type="number"
                id={`${card.tier}Have`}
                min="0"
                max="999999"
                step="1"
                inputmode="numeric"
                aria-label={card.mapped ? `${card.name} held` : undefined}
                value={String(card.held)}
                oninput={card.mapped
                  ? (e) => eventPlannerState.setHeld(card.currency.id, e.currentTarget.value)
                  : undefined}
                onchange={card.mapped
                  ? (e) => {
                      eventPlannerState.setHeld(card.currency.id, e.currentTarget.value);
                      e.currentTarget.value = String(eventPlannerState.heldOf(card.currency.id));
                    }
                  : undefined}
              />
            {:else}
              <input
                class="material-input-box-field"
                type="number"
                id={`${card.tier}Have`}
                min="0"
                max="999999"
                step="1"
                inputmode="numeric"
                value={String(eventPlannerState.legacyTierValue(card.tier, "have"))}
                oninput={(e) => eventPlannerState.setLegacyTier(card.tier, "have", e.currentTarget.value)}
              />
            {/if}
          </div>
        </div>
      {/each}
    </div>

    <div class="bonus-ce-grid grid" id="bonusCeGrid" bind:this={ceGrid}>
      {#each bonusCes as ce (ce.id)}
        {@const owned = eventPlannerState.ceOwnedOf(ce.id)}
        {@const spec = primaryBonusSpec(ce)}
        {@const label = ce.name || String(ce.id)}
        <div class="material-card bonus-ce-card" data-ce-id={String(ce.id)}>
          <div class="bonus-ce-icon-wrapper">
            <CeIcon {ce} className="bonus-ce-img" fallbackClass="bonus-ce-fallback" />
          </div>
          <div class="material-name bonus-ce-name" title={label}>
            <span class="farm-quest-name-text">{label}</span>
          </div>
          <div class="bonus-ce-inputs">
            <div class="material-input-box">
              <label class="material-input-box-label" for={`bonusCe_${ce.id}_lb`}>
                {ceInputLabel(tr("eventShop.limitBreak"), spec?.limitBreak)}
              </label>
              <input
                class="material-input-box-field"
                type="number"
                id={`bonusCe_${ce.id}_lb`}
                min="0"
                max={String(CE_OWNED_MAX)}
                step="1"
                inputmode="numeric"
                aria-label={`${label} Limit Break`}
                value={String(owned.limitBreak)}
                oninput={(e) => eventPlannerState.setCeOwned(ce.id, "limitBreak", e.currentTarget.value)}
                onchange={(e) => commitCe(ce.id, "limitBreak", e.currentTarget)}
              />
            </div>
            <div class="material-input-box">
              <label class="material-input-box-label" for={`bonusCe_${ce.id}_nlb`}>
                {ceInputLabel(tr("eventShop.nonLimitBreak"), spec?.nonLimitBreak)}
              </label>
              <input
                class="material-input-box-field"
                type="number"
                id={`bonusCe_${ce.id}_nlb`}
                min="0"
                max={String(CE_OWNED_MAX)}
                step="1"
                inputmode="numeric"
                aria-label={`${label} Non-Limit Break`}
                value={String(owned.nonLimitBreak)}
                oninput={(e) => eventPlannerState.setCeOwned(ce.id, "nonLimitBreak", e.currentTarget.value)}
                onchange={(e) => commitCe(ce.id, "nonLimitBreak", e.currentTarget)}
              />
            </div>
          </div>
        </div>
      {/each}
    </div>

    <div class="bond-card-actions bond-card-actions--end">
      <div class="material-input-box eshop-ce-equip-box" id="ceBonusEquipWrap" hidden={!hasBonusCes}>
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
          value={String(eventPlannerState.ceEquipLimit())}
          oninput={(e) => eventPlannerState.setCeEquipLimit(e.currentTarget.value)}
          onchange={(e) => commitEquipLimit(e.currentTarget)}
        />
      </div>
      <button
        class="calculate-btn"
        id="calculateBtn"
        type="button"
        disabled={Boolean(activeEvent && !Array.isArray(activeEvent.items)) ||
          eventPlannerState.switchingEvent ||
          eventPlannerState.loadingIndex}
        aria-busy={eventPlannerState.calculating}
        data-i18n="bond.calculateBtn"
        onclick={() => eventPlannerState.calculate()}
      >
        {tr("bond.calculateBtn")}
      </button>
    </div>
  </div>
</div>
