<script lang="ts">
  import { TIERS } from "#core/constants";
  import { eventPlannerState } from "#stores/event-planner.svelte";
  import CurrencyIcon from "./CurrencyIcon.svelte";
  import CeIcon from "./CeIcon.svelte";
  import { scheduleSlidingNames } from "./sliding-names";
  import { tr } from "#stores/app.svelte";

  /* "Best Farm Runs" (event mode) and the legacy "Items Needed" block. Event mode paints the plan
     EventShop.farmPlan found: Quests to Play cards in the Drop Rates farm chrome (runs number where
     the drop lines sit, CE combo chips), one Item Receive card wearing the runs' raw drops, and the
     executed Shop Trades as per-trade farm cards with the ratio overlaid on the header icons. A plan
     that cannot be covered prints "No drop data can cover this plan"; a plan that needs only trades
     skips the plays/receive sections. With no active event the card is the legacy deficit/quest grid
     the stub calculator fills. */
  const RESULTS_TITLE = $derived(tr("eventShop.resultsTitle"));
  const PLAYS_SECTION = $derived(tr("eventShop.questsToPlay"));
  const RECEIVE_SECTION = $derived(tr("eventShop.itemReceive"));
  const TRADES_SECTION = $derived(tr("eventShop.shopTrades"));
  const NO_PLAN_MESSAGE = $derived(tr("eventShop.noPlan"));
  const FIGURE_FORMAT = { maximumFractionDigits: 1 };

  let resultsEl = $state<HTMLElement | null>(null);
  let innerEl = $state<HTMLElement | null>(null);

  const farmResult = $derived(eventPlannerState.farmResult);
  const legacyResult = $derived(eventPlannerState.legacyResult);
  const result = $derived(farmResult?.result ?? null);
  const snapshot = $derived(farmResult?.snapshot ?? null);
  const currencies = $derived<any[]>(snapshot?.currencies || []);
  const byId = $derived(new Map<string, any>(currencies.map((c: any) => [String(c.id), c])));
  const ceById = $derived(new Map<string, any>((snapshot?.bonusCes || []).map((ce: any) => [String(ce.id), ce])));
  const raidQuestById = $derived.by(() => {
    const entries: [string, any][] = [];
    for (const boss of snapshot?.farm?.raids || []) {
      for (const quest of boss.quests || []) {
        if (quest && quest.questId !== undefined && quest.questId !== null)
          entries.push([String(quest.questId), quest]);
      }
    }
    return new Map(entries);
  });
  const isTradeOnly = $derived(
    Boolean(result) && (result.plays || []).length === 0 && (result.trades || []).length > 0,
  );

  function countFigure(value: any): number {
    const num = parseFloat(value);
    return Number.isFinite(num) ? num : 0;
  }

  function formatFigure(value: any): string {
    return countFigure(value).toLocaleString("en-US", FIGURE_FORMAT);
  }

  /* The plan's trades carry only { fromId, toId, count } — the shop's ratio figures live in the event
     snapshot's trade list, so resolve them by matching both ends of the pair. A pair the snapshot no
     longer sells resolves to null: the row still prints arts, names and count, never a fabricated 0. */
  function resolveTradeRatio(trades: any[], trade: any): any {
    const match = (trades || []).find(
      (candidate: any) =>
        Number(candidate.fromId) === Number(trade.fromId) && Number(candidate.toId) === Number(trade.toId),
    );
    if (!match) return null;
    const costAmount = countFigure(match.costAmount);
    const getNum = countFigure(match.getNum);
    return costAmount > 0 && getNum > 0 ? { costAmount, getNum } : null;
  }

  function tradeCurrency(id: any): any {
    return byId.get(String(id)) || { id, name: String(id), background: "silver", icon: null };
  }

  function playDroppedCurrencies(play: any): any[] {
    if (play.isAllDrop) return currencies;
    const raidQuest = raidQuestById.get(String(play.questId));
    if (raidQuest && raidQuest.drops) {
      const dropped = currencies.filter((currency: any) => Boolean(raidQuest.drops[String(currency.id)]));
      if (dropped.length > 0) return dropped;
    }
    return currencies.filter((currency: any) => String(currency.id) === String(play.mainDropId));
  }

  function ceEntries(ceCombo: any): any[] {
    return (Array.isArray(ceCombo) ? ceCombo : []).filter(
      (entry: any) => entry && ((entry.limitBreak || 0) > 0 || (entry.nonLimitBreak || 0) > 0),
    );
  }

  function ceOf(entry: any): any {
    return ceById.get(String(entry.ceId)) || { id: entry.ceId, name: String(entry.ceId), rarity: null, icon: null };
  }

  /* Legacy scrolls the results into view 100ms after each calculate; the result object is fresh on
     every Calculate, so this effect re-runs per plan, not only when the panel first shows. */
  $effect(() => {
    const visible = eventPlannerState.resultsVisible;
    void farmResult;
    void legacyResult;
    const el = resultsEl;
    if (!visible || !el) return;
    const timer = setTimeout(() => el.scrollIntoView({ behavior: "smooth", block: "center" }), 100);
    return () => clearTimeout(timer);
  });

  $effect(() => {
    void eventPlannerState.resultsVisible;
    void farmResult;
    void legacyResult;
    const el = innerEl;
    if (el) return scheduleSlidingNames(el);
  });
</script>

<div
  class="results"
  id="results"
  class:visible={eventPlannerState.resultsVisible}
  aria-live="polite"
  bind:this={resultsEl}
>
  <div class="card results-card">
    <div class="card-inner" bind:this={innerEl}>
      {#if result}
        <div class="card-title" data-i18n="eventShop.resultsTitle">{RESULTS_TITLE}</div>
        {#if result.totalPlays === null}
          <div class="farm-res-empty" data-i18n="eventShop.noPlan">{NO_PLAN_MESSAGE}</div>
        {:else}
          {#if !isTradeOnly}
            <div class="farm-res-quests">
              <div class="quest-title" data-i18n="eventShop.questsToPlay">{PLAYS_SECTION}</div>
              <div class="farm-grid">
                {#each result.plays as play (play.questId)}
                  {@const icons = playDroppedCurrencies(play)}
                  {@const isCombo = play.isAllDrop || icons.length > 1}
                  {@const main =
                    icons.find((currency: any) => String(currency.id) === String(play.mainDropId)) || icons[0]}
                  {@const entries = ceEntries(play.ceCombo)}
                  <div
                    class="quest-drops-item farm-card"
                    class:farm-card--combo={isCombo}
                    data-tier={!isCombo && main ? main.background : undefined}
                  >
                    <div class="farm-card-title" class:farm-card-title--icons={isCombo}>
                      {#each icons as currency (currency.id)}
                        <span class="farm-card-icon">
                          <CurrencyIcon {currency} tier={currency.background} />
                        </span>
                      {/each}
                    </div>
                    <div class="farm-card-body">
                      <div class="farm-stat farm-quest-name" title={play.questName}>
                        <span class="farm-quest-name-text">{play.questName}</span>
                      </div>
                      {#if play.recommendLv}
                        <div class="farm-stat" data-i18n="bond.recLv">{tr("bond.recLv")} {play.recommendLv}</div>
                      {/if}
                      <div class="farm-stat farm-res-play-count">{formatFigure(play.runs)}</div>
                      <div class="farm-stat farm-res-play-label">
                        {play.runs === 1 ? tr("bond.runSingular") : tr("bond.runPlural")}
                      </div>
                      {#if entries.length}
                        <div class="farm-res-ce-list">
                          {#each entries as entry (String(entry.ceId) + ":" + (entry.limitBreak || 0) + ":" + (entry.nonLimitBreak || 0))}
                            {@const ce = ceOf(entry)}
                            <div class="farm-res-ce-chip" title={ce.name}>
                              <CeIcon {ce} className="farm-res-ce-img" fallbackClass="farm-res-ce-fallback" />
                              <div class="farm-res-ce-counts">
                                {#if (entry.limitBreak || 0) > 0}
                                  <span
                                    class="farm-res-ce-count farm-res-ce-count--lb"
                                    title={`${tr("eventShop.limitBreak")}: ${entry.limitBreak}`}
                                  >
                                    LB &times;{entry.limitBreak}
                                  </span>
                                {/if}
                                {#if (entry.nonLimitBreak || 0) > 0}
                                  <span
                                    class="farm-res-ce-count farm-res-ce-count--nlb"
                                    title={`${tr("eventShop.nonLimitBreak")}: ${entry.nonLimitBreak}`}
                                  >
                                    NLB &times;{entry.nonLimitBreak}
                                  </span>
                                {/if}
                              </div>
                            </div>
                          {/each}
                        </div>
                      {/if}
                    </div>
                  </div>
                {/each}
              </div>
            </div>

            <div class="farm-res-receive">
              <div class="quest-title" data-i18n="eventShop.itemReceive">{RECEIVE_SECTION}</div>
              <div class="farm-res-receive-card">
                <div class="farm-res-row">
                  {#each currencies as currency (currency.id)}
                    <span class="farm-res-fruit">
                      <CurrencyIcon {currency} tier={currency.background} />
                      <span class="farm-res-fruit-count">
                        &times;{formatFigure(Math.round(countFigure((result.farmed || {})[String(currency.id)])))}
                      </span>
                    </span>
                  {/each}
                </div>
              </div>
            </div>
          {/if}

          {#if (result.trades || []).length}
            <div class="farm-res-trades">
              <div class="quest-title" data-i18n="eventShop.shopTrades">{TRADES_SECTION}</div>
              <div class="farm-grid">
                {#each result.trades as trade (`${trade.fromId}->${trade.toId}`)}
                  {@const ratio = resolveTradeRatio(snapshot.trades, trade)}
                  {@const from = tradeCurrency(trade.fromId)}
                  {@const to = tradeCurrency(trade.toId)}
                  <div class="quest-drops-item farm-card" data-tier={to.background}>
                    <div class="farm-card-title farm-card-title--icons">
                      <span class="farm-card-icon">
                        <CurrencyIcon currency={from} tier={from.background} />
                        {#if ratio}<span class="farm-res-trade-icon-count">{formatFigure(ratio.costAmount)}</span>{/if}
                      </span>
                      <span class="farm-res-trade-arrow" aria-hidden="true">&rarr;</span>
                      <span class="farm-card-icon">
                        <CurrencyIcon currency={to} tier={to.background} />
                        {#if ratio}<span class="farm-res-trade-icon-count">{formatFigure(ratio.getNum)}</span>{/if}
                      </span>
                    </div>
                    <div class="farm-card-body">
                      <div class="farm-stat farm-res-play-count">{formatFigure(trade.count)}</div>
                      <div class="farm-stat farm-res-play-label">
                        {trade.count === 1 ? tr("eventShop.tradeSingular") : tr("eventShop.tradePlural")}
                      </div>
                    </div>
                  </div>
                {/each}
              </div>
            </div>
          {/if}
        {/if}
      {:else if legacyResult}
        <div class="card-title" data-i18n="eventShop.itemsNeeded">{tr("eventShop.itemsNeeded")}</div>
        <div class="deficit-grid grid" id="deficitGrid">
          {#each TIERS as tier (tier)}
            <div class="deficit-item" data-tier={tier}>
              <div class="deficit-label" data-i18n={`eventShop.tier.${tier}`}>{tr(`eventShop.tier.${tier}`)}</div>
              <div class="deficit-value" id={`${tier}Deficit`}>
                {Math.max(0, Math.ceil(legacyResult.deficits[tier])).toLocaleString("en-US")}
              </div>
            </div>
          {/each}
        </div>
        <div class="quest-results">
          <div class="quest-title" data-i18n="eventShop.recommendedRuns">{tr("eventShop.recommendedRuns")}</div>
          <div class="quest-grid grid" id="questGrid">
            {#each TIERS as tier (tier)}
              <div class="quest-item" data-tier={tier}>
                <div class="quest-name" data-i18n="eventShop.tierQuest">
                  {tr("eventShop.tierQuest", { tier: tr(`eventShop.tier.${tier}`) })}
                </div>
                <div class="quest-count" id={`${tier}Play`}>{legacyResult.runs[tier].toLocaleString("en-US")}</div>
                <div class="quest-label" id={`${tier}Label`}>
                  {legacyResult.runs[tier] === 1 ? tr("bond.runSingular") : tr("bond.runPlural")}
                </div>
              </div>
            {/each}
          </div>
        </div>
      {/if}
    </div>
  </div>
</div>
