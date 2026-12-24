<script lang="ts">
  import { Calculator, EventShop } from "#core/domain";
  import { EVENT_COMBO_STORAGE_KEY, QUEST_DROPS, TIERS } from "#core/constants";
  import { eventPlannerState } from "#stores/event-planner.svelte";
  import CurrencyIcon from "./CurrencyIcon.svelte";
  import DropLine from "./DropLine.svelte";
  import { scheduleSlidingNames } from "./sliding-names";
  import { appState, tr } from "#stores/app.svelte";

  /* Everything the Event tab shows instead of the legacy drop-rate model: one card per shop
     currency (its own 64px art header, its own quest dropdown, the picked quest's name, REC line,
     own-currency drop line and the quest's other shop currency as a secondary line), plus the
     conditional 3-in-1 card when some quest drops every shop currency. Raid mode swaps the cards
     for one per raid boss. The legacy base/primary/secondary row and grid stay as the fallback
     when no event snapshot exists at all. */
  const NO_DROP_MESSAGE = $derived(tr("eventShop.noDropData"));

  let gridEl = $state<HTMLDivElement | null>(null);

  const activeEvent = $derived(eventPlannerState.activeEvent());
  /* True once the full event snapshot (with currencies) has replaced the thin index stub, so the
     farm grid keeps its skeleton cards while `data/events/{id}.json` is still in flight. */
  const hasFullEvent = $derived(Boolean(activeEvent && Array.isArray(activeEvent.currencies)));
  const plan = $derived(eventPlannerState._rawActivePlan());
  const loading = $derived(eventPlannerState.loadingIndex);
  const currencies = $derived<any[]>(activeEvent?.currencies || []);
  const currencyIds = $derived(currencies.map((currency: any) => currency.id));
  const raids = $derived<any[]>(activeEvent?.farm?.raids || []);
  const covering = $derived(
    activeEvent ? EventShop.allCoveringQuests(activeEvent.farm, currencyIds).sort(EventShop.byRecommendLv) : [],
  );
  const mappedIds = $derived(tierMappedIds(currencies));

  /* Legacy fallback model: the configurable base/primary/secondary drop rates. */
  const legacyBase = $derived(eventPlannerState.legacyState.baseDrop);
  const legacyPrimaryMult = $derived(eventPlannerState.legacyState.primaryMultiplier / 100);
  const legacySecondaryMult = $derived(eventPlannerState.legacyState.secondaryMultiplier / 100);
  const legacyDrops = $derived(
    TIERS.map((questTier) => {
      const drops = QUEST_DROPS[questTier];
      const primaryBonus = eventPlannerState.legacyTierValue(drops.primary, "bonus");
      const secondaryBonus = eventPlannerState.legacyTierValue(drops.secondary, "bonus");
      return {
        questTier,
        primary: {
          tier: drops.primary,
          label: `${legacyBase}(+${primaryBonus})`,
          value: Calculator.calcDropRate(legacyBase, primaryBonus, legacyPrimaryMult),
        },
        secondary: {
          tier: drops.secondary,
          label: `${legacyBase}(+${secondaryBonus})`,
          value: Calculator.calcDropRate(legacyBase, secondaryBonus, legacySecondaryMult),
        },
      };
    }),
  );

  /* The currency ids the tier cards own: the first currency carrying each TIERS background. */
  function tierMappedIds(list: any[]): Set<string> {
    return new Set(
      TIERS.map((tier) => EventShop.currencyForTier(list, tier))
        .filter(Boolean)
        .map((currency: any) => String(currency.id)),
    );
  }

  function hasShopItems(snapshot: any, currencyId: any): boolean {
    return (snapshot.items || []).some(
      (item: any) => item && item.cost && String(item.cost.itemId) === String(currencyId),
    );
  }

  /* The cards 1-to-3 list: non-all-covering quests whose MAIN drop is this currency, falling back to
     all non-all-covering droppers only when no main-drop quest exists, sorted by REC Lv descending. */
  function questsDroppingCurrency(farm: any, currency: any, ids: any): any[] {
    const key = String(currency.id);
    const cover = new Set(EventShop.allCoveringQuests(farm, ids).map((quest: any) => quest.questId));
    const nonCovering = ((farm || {}).quests || []).filter(
      (quest: any) =>
        quest &&
        EventShop.hasDropData(quest, ids) &&
        !cover.has(quest.questId) &&
        quest.drops &&
        Number(quest.drops[key]?.dropExpected) > 0 &&
        Number(quest.drops[key]?.num) > 0,
    );
    const mainDroppers = nonCovering.filter((quest: any) => EventShop.isMainDrop(quest, key, ids));
    return (mainDroppers.length ? mainDroppers : nonCovering).sort(EventShop.byRecommendLv);
  }

  /* The plan's OWN pick for this currency when its dropdown still carries it, else the currency's
     best non-all-covering dropper, else the first listed option. */
  function selectedQuest(currency: any, options: any[]): any {
    const picked = String((plan.currencyQuest || {})[String(currency.id)] ?? "");
    const chosen = options.find((quest: any) => String(quest.questId) === picked);
    if (chosen) return chosen;
    const defaultId = EventShop.defaultCurrencyQuest(activeEvent.farm, currencyIds, currency.id);
    return options.find((quest: any) => quest.questId === defaultId) || options[0];
  }

  /* Graceful fallback when every dropper is all-covering: the currency's best dropper overall. */
  function bestDropperQuest(farm: any, currency: any): any {
    const id = EventShop.defaultCurrencyQuest(farm, [], currency.id);
    return ((farm || {}).quests || []).find((quest: any) => quest && quest.questId === id) || null;
  }

  /* The selected quest's OTHER dropped shop currency with the highest plain rate, or null. */
  function secondaryDrop(quest: any, ownCurrency: any, list: any[]): any {
    const drops = quest.drops || {};
    let pick: any = null;
    let top = 0;
    for (const currency of list || []) {
      const key = String(currency.id);
      if (key === String(ownCurrency.id) || !drops[key]) continue;
      const rate = EventShop.dropPerRun(drops[key], 0);
      if (pick === null || rate > top) {
        pick = currency;
        top = rate;
      }
    }
    return pick;
  }

  function questLabel(quest: any): string {
    return quest.recommendLv ? `${quest.questName} \u00b7 Lv. ${quest.recommendLv}` : quest.questName;
  }

  function raidQuestLabel(quest: any, bossName: string): string {
    const raw = (quest.difficultyLabel || "").trim();
    return raw && raw !== (bossName || "").trim() ? raw : quest.questName;
  }

  /* The combo attribute only drives the skeleton's 4th card; it is set while a free-quest event has
     all-covering quests and cleared otherwise. It is never stripped before the event snapshot (and so
     the real cards) arrive, or the skeleton would collapse from 4 cards to 3 on a cold refresh. */
  $effect(() => {
    if (!hasFullEvent) return;
    const hasCombo = eventPlannerState.questType() === "free" && covering.length > 0;
    if (hasCombo) document.documentElement.setAttribute("data-event-combo", "1");
    else document.documentElement.removeAttribute("data-event-combo");
    try {
      localStorage.setItem(EVENT_COMBO_STORAGE_KEY, hasCombo ? "1" : "0");
    } catch (_e) {
      /* private mode / quota — the skeleton flag is a nice-to-have */
    }
  });

  /* Re-measure the sliding quest names only when the rendered quest names can actually change
     (snapshot/quest-type/quest-selection/locale), coalesced into one rAF batch. */
  const farmQuestPick = $derived(plan.farmQuest);
  const currencyQuestPicks = $derived(plan.currencyQuest);
  const raidQuestPicks = $derived(plan.raidQuest);
  const raidEndedPicks = $derived(plan.raidEnded);
  $effect(() => {
    void activeEvent;
    void eventPlannerState.questType();
    void farmQuestPick;
    void currencyQuestPicks;
    void raidQuestPicks;
    void raidEndedPicks;
    void appState.langVersion;
    const grid = gridEl;
    if (grid) return scheduleSlidingNames(grid);
  });
</script>

<div class="card">
  <div class="card-inner">
    <div class="card-title" data-i18n="eventShop.dropRatesTitle">{tr("eventShop.dropRatesTitle")}</div>

    {#if eventPlannerState.indexAttempted && !activeEvent && !loading}
      <div class="base-row">
        <div class="base-item">
          <label class="base-label" for="baseDrop" data-i18n="eventShop.base">{tr("eventShop.base")}</label>
          <input
            type="number"
            class="input-field base-input"
            id="baseDrop"
            min="0"
            max="100"
            step="1"
            inputmode="numeric"
            value={eventPlannerState.legacyState.baseDrop}
            oninput={(e) => eventPlannerState.setLegacySetting("baseDrop", e.currentTarget.value)}
          />
        </div>
        <div class="base-item">
          <label class="base-label" for="primaryMultiplier" data-i18n="eventShop.primaryPct">
            {tr("eventShop.primaryPct")}
          </label>
          <input
            type="number"
            class="input-field base-input"
            id="primaryMultiplier"
            min="100"
            max="100000"
            step="1"
            inputmode="numeric"
            value={eventPlannerState.legacyState.primaryMultiplier}
            oninput={(e) => eventPlannerState.setLegacySetting("primaryMultiplier", e.currentTarget.value)}
          />
        </div>
        <div class="base-item">
          <label class="base-label" for="secondaryMultiplier" data-i18n="eventShop.secondaryPct">
            {tr("eventShop.secondaryPct")}
          </label>
          <input
            type="number"
            class="input-field base-input"
            id="secondaryMultiplier"
            min="100"
            max="100000"
            step="1"
            inputmode="numeric"
            value={eventPlannerState.legacyState.secondaryMultiplier}
            oninput={(e) => eventPlannerState.setLegacySetting("secondaryMultiplier", e.currentTarget.value)}
          />
        </div>
      </div>
      <div class="quest-drops-grid grid" id="questDropsGrid">
        {#each legacyDrops as drops (drops.questTier)}
          <div class="quest-drops-item" data-tier={drops.questTier}>
            <div class="quest-drops-title" data-i18n="eventShop.tierQuest">
              {tr("eventShop.tierQuest", { tier: tr(`eventShop.tier.${drops.questTier}`) })}
            </div>
            {#each [drops.primary, drops.secondary] as line (line.tier)}
              <div class="drop-line">
                <span class="mini-icon" id={`${drops.questTier}Quest_${line.tier}_icon`}>
                  <div class="icon-fallback" data-tier={line.tier}>{line.tier.charAt(0).toUpperCase()}</div>
                </span>
                <span class="drop-material" id={`${drops.questTier}Quest_${line.tier}_label`}>{line.label}</span>
                <span class="drop-value" id={`${drops.questTier}Quest_${line.tier}`}>{line.value}</span>
              </div>
            {/each}
          </div>
        {/each}
      </div>
    {:else}
      <div class="farm-grid" id="farmGrid" bind:this={gridEl}>
        {#if hasFullEvent && eventPlannerState.questType() === "raid"}
          {#each raids as boss (boss.bossId)}
            {@const bossQuests = EventShop.raidBossQuests(boss, currencyIds).sort(EventShop.byRecommendLv)}
            {#if bossQuests.length}
              {@const quest =
                bossQuests.find((candidate: any) => candidate.questId === eventPlannerState.raidQuestOf(boss.bossId)) ||
                bossQuests[0]}
              {@const drops = quest.drops || {}}
              {@const dropped = currencies.filter((currency: any) => {
                const entry = drops[String(currency.id)];
                return Boolean(entry && Number(entry.dropExpected) > 0 && Number(entry.num) > 0);
              })}
              {#if dropped.length}
                {@const isEnded = eventPlannerState.raidEndedOf(boss.bossId)}
                <div
                  class="quest-drops-item farm-card"
                  class:farm-card--combo={dropped.length !== 1}
                  class:farm-card--raid-ended={isEnded}
                  data-tier={dropped.length === 1 ? dropped[0].background : undefined}
                >
                  <div class="bond-checkbox-row farm-raid-ended-row">
                    <label class="bond-checkbox-label">
                      <input
                        class="bond-checkbox"
                        type="checkbox"
                        id={`raidEnded_${boss.bossId}`}
                        checked={isEnded}
                        onchange={(e) => eventPlannerState.setRaidEnded(boss.bossId, e.currentTarget.checked)}
                      />
                      <span data-i18n="eventShop.raidEnded">{tr("eventShop.raidEnded")}</span>
                    </label>
                  </div>
                  <div class="farm-card-title" class:farm-card-title--icons={dropped.length !== 1}>
                    {#each dropped as currency (currency.id)}
                      <span class="farm-card-icon"><CurrencyIcon {currency} tier={currency.background} /></span>
                    {/each}
                  </div>
                  <div class="farm-card-body">
                    <select
                      class="select-field farm-quest-select"
                      id={`raidQuestSelect_${boss.bossId}`}
                      aria-label={tr("eventShop.difficultyForAria", { name: boss.bossName })}
                      value={String(quest.questId)}
                      disabled={isEnded}
                      onchange={(e) => eventPlannerState.setRaidQuest(boss.bossId, Number(e.currentTarget.value))}
                    >
                      {#each bossQuests as option (option.questId)}
                        <option value={String(option.questId)}>{raidQuestLabel(option, boss.bossName)}</option>
                      {/each}
                    </select>
                    <div class="farm-stat farm-quest-name" title={boss.bossName}>
                      <span class="farm-quest-name-text">{boss.bossName}</span>
                    </div>
                    {#if quest.recommendLv}
                      <div class="farm-stat" data-i18n="bond.recLv">{tr("bond.recLv")} {quest.recommendLv}</div>
                    {/if}
                    {#if dropped.length > 1}
                      <div class="farm-combo-drops">
                        {#each dropped as currency (currency.id)}
                          <DropLine {currency} drop={drops[String(currency.id)]} />
                        {/each}
                      </div>
                    {:else}
                      <DropLine currency={dropped[0]} drop={drops[String(dropped[0].id)]} />
                    {/if}
                  </div>
                </div>
              {/if}
            {/if}
          {/each}
        {:else if hasFullEvent}
          {#each currencies as currency (currency.id)}
            {@const options = questsDroppingCurrency(activeEvent.farm, currency, currencyIds)}
            {@const quest = options.length
              ? selectedQuest(currency, options)
              : bestDropperQuest(activeEvent.farm, currency)}
            {@const secondary = quest ? secondaryDrop(quest, currency, currencies) : null}
            <div class="quest-drops-item farm-card" data-tier={currency.background}>
              <div class="farm-card-title">
                <span class="farm-card-icon"><CurrencyIcon {currency} tier={currency.background} /></span>
              </div>
              <div class="farm-card-body">
                {#if options.length}
                  <select
                    class="select-field farm-quest-select"
                    id={`farmQuestSelect_${currency.id}`}
                    aria-label={tr("eventShop.farmQuestForAria", { name: currency.name })}
                    value={String(quest.questId)}
                    onchange={(e) => eventPlannerState.setCurrencyQuest(currency.id, Number(e.currentTarget.value))}
                  >
                    {#each options as option (option.questId)}
                      <option value={String(option.questId)}>{questLabel(option)}</option>
                    {/each}
                  </select>
                {:else}
                  <select
                    class="select-field farm-quest-select farm-quest-select--empty"
                    name={`farm-quest-empty-${currency.id}`}
                    aria-hidden="true"
                    tabindex="-1"
                    disabled
                  ></select>
                {/if}
                <div
                  class="farm-stat farm-quest-name"
                  title={quest ? quest.questName || NO_DROP_MESSAGE : NO_DROP_MESSAGE}
                >
                  <span class="farm-quest-name-text">
                    {quest ? quest.questName || NO_DROP_MESSAGE : NO_DROP_MESSAGE}
                  </span>
                </div>
                {#if quest && quest.recommendLv}
                  <div class="farm-stat" data-i18n="bond.recLv">{tr("bond.recLv")} {quest.recommendLv}</div>
                {/if}
                {#if quest}
                  <DropLine {currency} drop={quest.drops?.[String(currency.id)]} />
                  {#if secondary}
                    <DropLine currency={secondary} drop={quest.drops?.[String(secondary.id)]} />
                  {/if}
                {/if}
              </div>
              {#if !mappedIds.has(String(currency.id))}
                <div class="material-input-box">
                  <label class="material-input-box-label" for={`farmHeld${currency.id}`} data-i18n="eventShop.held">
                    {tr("eventShop.held")}
                  </label>
                  <input
                    class="material-input-box-field"
                    type="number"
                    id={`farmHeld${currency.id}`}
                    min="0"
                    max="999999"
                    step="1"
                    inputmode="numeric"
                    aria-label={`${currency.name} held`}
                    value={eventPlannerState.heldOf(currency.id)}
                    oninput={(e) => eventPlannerState.setHeld(currency.id, e.currentTarget.value)}
                    onchange={(e) => {
                      eventPlannerState.setHeld(currency.id, e.currentTarget.value);
                      e.currentTarget.value = String(eventPlannerState.heldOf(currency.id));
                    }}
                  />
                </div>
                {#if hasShopItems(activeEvent, currency.id)}
                  <button
                    class="cefilter-footer-btn farm-shop-items-btn"
                    type="button"
                    aria-haspopup="dialog"
                    aria-label={`${currency.name} shop items`}
                    data-i18n="eventShop.shopItemsBtn"
                    onclick={() => eventPlannerState.openShopModal(currency.id)}
                  >
                    {tr("eventShop.shopItemsBtn")}
                  </button>
                {/if}
              {/if}
            </div>
          {/each}

          {#if covering.length}
            {@const comboQuest =
              covering.find((quest: any) => String(quest.questId) === String(plan.farmQuest)) || covering[0]}
            <div class="quest-drops-item farm-card farm-card--combo">
              <div class="farm-card-title farm-card-title--icons">
                {#each currencies as currency (currency.id)}
                  <span class="farm-card-icon"><CurrencyIcon {currency} tier={currency.background} /></span>
                {/each}
              </div>
              <div class="farm-card-body">
                <select
                  class="select-field farm-quest-select"
                  id="farmQuestSelect"
                  aria-label={tr("eventShop.farmQuestAllAria")}
                  value={String(comboQuest.questId)}
                  onchange={(e) => eventPlannerState.setFarmQuest(Number(e.currentTarget.value))}
                >
                  {#each covering as option (option.questId)}
                    <option value={String(option.questId)}>{questLabel(option)}</option>
                  {/each}
                </select>
                <div class="farm-stat farm-quest-name" title={comboQuest.questName}>
                  <span class="farm-quest-name-text">{comboQuest.questName}</span>
                </div>
                {#if comboQuest.recommendLv}
                  <div class="farm-stat" data-i18n="bond.recLv">{tr("bond.recLv")} {comboQuest.recommendLv}</div>
                {/if}
                <div class="farm-combo-drops">
                  {#each currencies as currency (currency.id)}
                    <DropLine {currency} drop={comboQuest.drops?.[String(currency.id)]} />
                  {/each}
                </div>
              </div>
            </div>
          {/if}
        {:else}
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
        {/if}
      </div>
    {/if}
  </div>
</div>
