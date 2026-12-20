/**
 * Event Shop Calculator tab store (Svelte 5 runes).
 *
 * Ported from the legacy `src/scripts/event-planner.js` (state + storage, no DOM) and the
 * `src/scripts/event-shop.js` App calculation layer. Owns the selected server/event, that event's
 * plan (requires + held + bonus + farmQuest + currencyQuest + CE picks), the farm calculation and
 * its results, and the currency modal's open target. Everything persists under the legacy
 * `fgo_event_shop_data` key (corrupt JSON parks a `_corrupt_backup`), and the legacy stub
 * calculator's numbers keep `fgo_calculator_data`.
 *
 * Full event snapshots are megabytes of shop payload, so only the last few stay resident in the
 * plain (non-reactive) `_snapshotCache`; the rest fall back to their thin index stub.
 */
import {
  DEFAULT_EVENT_SERVER,
  EVENT_SHOP_STORAGE_KEY,
  QUEST_DROPS,
  STORAGE_KEY,
  TIERS,
  TIER_FIELDS,
} from "#core/constants";
import { Calculator, EventShop, Schema, Validator, STORAGE_SCHEMA_VERSION } from "#core/domain";
import {
  clampCurrencyBox,
  planOf,
  pruneQpOnlyCurrencies,
  retiredPlans,
  sanitizeEventServer,
  snapshotEvents,
  snapshotServers,
} from "#core/event-planner-state";
import { dataUrl } from "#core/asset-url";
import { fetchJsonWithRetry } from "#stores/data.svelte";
import { t } from "#core/i18n";
import { computeFarmPlan, computeLegacyRuns, cancelEventShopCompute } from "#core/workers/event-shop-client";

/* Full event snapshots are megabytes of shop payload, so only the last few stay resident; the rest
   fall back to their thin index stub until the player selects them again. */
const SNAPSHOT_CACHE_MAX = 8;

export interface LegacyShopState {
  tiers: Record<string, { need: number; have: number; bonus: number }>;
  baseDrop: number;
  primaryMultiplier: number;
  secondaryMultiplier: number;
}

export interface FarmResult {
  snapshot: any;
  plan: any;
  totals: Record<string, number>;
  result: any;
}

export interface LegacyResult {
  deficits: Record<string, number>;
  runs: Record<string, number>;
}

function createLegacyState(): LegacyShopState {
  const tiers: LegacyShopState["tiers"] = {};
  TIERS.forEach((tier) => {
    tiers[tier] = { need: 0, have: 0, bonus: 0 };
  });
  return {
    tiers,
    baseDrop: Schema.baseDrop.default,
    primaryMultiplier: Schema.primaryMultiplier.default,
    secondaryMultiplier: Schema.secondaryMultiplier.default,
  };
}

function currencyIdsOf(event: any): (string | number)[] {
  return (event && Array.isArray(event.currencies) ? event.currencies : []).map((currency: any) => currency.id);
}

function findRaidBoss(event: any, bossId: any): any {
  if (!event || bossId === null || bossId === undefined) return null;
  const raids = (event.farm && event.farm.raids) || [];
  if (!Array.isArray(raids)) return null;
  const key = String(bossId);
  return raids.find((boss: any) => boss && String(boss.bossId) === key) || null;
}

const EMPTY_RAW_PLAN: Record<string, any> = Object.freeze({
  requires: Object.freeze({}),
  held: Object.freeze({}),
  bonus: Object.freeze({}),
  farmQuest: null,
  currencyQuest: Object.freeze({}),
  ceOwned: Object.freeze({}),
  ceEquipLimit: 6,
  questType: "free",
  raidQuest: Object.freeze({}),
  raidEnded: Object.freeze({}),
});

export class EventPlannerState {
  initialized = $state(false);
  loadingIndex = $state(false);
  /* True once the index fetch has settled (success or failure), so the skeleton can tell "still
     loading" from "loaded nothing / offline" without flashing the legacy fallback. */
  indexAttempted = $state(false);
  switchingEvent = $state(false);
  selectedServer = $state<string>(DEFAULT_EVENT_SERVER);
  selectedEventId = $state<number | null>(null);
  plans = $state.raw<Record<string, any>>({});
  /* `revision` bumps on every event/server/plan mutation (used as the in-flight calc race guard);
     `snapshotRevision` bumps only when the non-reactive `_events`/`_servers` snapshot cache or
     selected server/event changes, so typing Held/CE counts does not invalidate `activeEvent()`. */
  revision = $state(0);
  snapshotRevision = $state(0);
  calculating = $state(false);
  resultsVisible = $state(false);
  farmResult = $state.raw<FarmResult | null>(null);
  legacyResult = $state.raw<LegacyResult | null>(null);
  shopModalCurrencyId = $state<string | null>(null);
  legacyState = $state.raw<LegacyShopState>(createLegacyState());

  /* Plain non-reactive fields: the snapshot payloads are megabytes and the request counters only
     guard races, so wrapping them in a Svelte proxy would cost more than it gives. */
  _events: any[] = [];
  _servers: Record<string, any[]> = {};
  _retired: Record<string, any> = {};
  _snapshotCache = new Map<string, any>();
  _snapshotPromises = new Map<string, Promise<any>>();
  _thinSnapshots = new Map<string, { events: any; servers: Record<string, any> }>();
  _selectReqId = 0;
  _calcReqId = 0;

  /* ===...=== Loading ===...=== */

  /* The single in-flight init, so a caller that awaits `initAsync()` waits for the index to finish
     loading. `initialized` alone cannot serve as the guard: it is set before the fetch resolves, so
     a pendingNav switch that awaited it would run against an empty `_servers` and be overwritten by
     the load. */
  _initPromise: Promise<void> | null = null;

  initAsync(): Promise<void> {
    if (this.initialized) return Promise.resolve();
    if (!this._initPromise) this._initPromise = this._runInit();
    return this._initPromise;
  }

  async _runInit(): Promise<void> {
    this._loadLegacy();
    this.loadingIndex = true;
    const saved = this._loadSaved();
    const predictedId =
      typeof saved?.selectedEventId === "number"
        ? saved.selectedEventId
        : typeof saved?.eventId === "number"
          ? saved.eventId
          : null;
    if (predictedId !== null && Number.isFinite(predictedId) && predictedId > 0) {
      void this._prefetchSnapshotJson(predictedId).catch(() => {});
    }
    try {
      const indexData = await fetchJsonWithRetry(dataUrl("data/event-shop-index.json"));
      this.load(saved, indexData);
      if (this.selectedEventId !== null) {
        await this._fetchSnapshot(this.selectedEventId);
      }
      this.initialized = true;
    } catch (e) {
      console.warn("Failed to load event shop index:", e);
      this.load(saved, { events: [], servers: {} });
      /* Network failure: keep the legacy fallback rendering and clear the in-flight guard so a retry
         can recover; `initialized` stays false. */
      this._initPromise = null;
    } finally {
      this.loadingIndex = false;
      this.indexAttempted = true;
    }
  }

  _prefetchSnapshotJson(eventId: any): Promise<any> {
    const key = String(eventId);
    if (this._snapshotCache.has(key)) {
      const cached = this._snapshotCache.get(key);
      this._snapshotCache.delete(key);
      this._snapshotCache.set(key, cached);
      return Promise.resolve(cached);
    }
    const inFlight = this._snapshotPromises.get(key);
    if (inFlight) return inFlight;
    const p = fetchJsonWithRetry(dataUrl(`data/events/${encodeURIComponent(key)}.json`))
      .then((rawSnap: any) => {
        const snap = pruneQpOnlyCurrencies(rawSnap);
        this._snapshotCache.set(key, snap);
        this._evictSnapshotCache();
        return snap;
      })
      .finally(() => {
        this._snapshotPromises.delete(key);
      });
    this._snapshotPromises.set(key, p);
    return p;
  }

  /* Keep the pre-fetch index stub of every event with no full payload, so an eviction can put it
     back into _events/_servers and let the full snapshot be collected. */
  _recordThinSnapshots(): void {
    this._thinSnapshots = new Map();
    for (const snap of this._events) {
      const id = snap?.event?.id;
      if (id != null && !Array.isArray(snap.currencies)) {
        this._thinSnapshots.set(String(id), { events: snap, servers: {} });
      }
    }
    for (const [server, list] of Object.entries(this._servers)) {
      for (const snap of list || []) {
        const record = snap?.event?.id == null ? null : this._thinSnapshots.get(String(snap.event.id));
        if (record && !Array.isArray(snap.currencies)) record.servers[server] = snap;
      }
    }
  }

  /* LRU eviction: the active event is never dropped, and the oldest other entry is replaced by its
     thin stub so its full payload becomes garbage. */
  _evictSnapshotCache(): void {
    const activeKey = this.selectedEventId === null ? null : String(this.selectedEventId);
    while (this._snapshotCache.size > SNAPSHOT_CACHE_MAX) {
      let evictKey: string | null = null;
      for (const key of this._snapshotCache.keys()) {
        if (key !== activeKey) {
          evictKey = key;
          break;
        }
      }
      if (evictKey === null) return;
      this._snapshotCache.delete(evictKey);
      this._restoreThinStub(evictKey);
    }
  }

  _restoreThinStub(key: string): void {
    const record = this._thinSnapshots.get(key);
    if (!record) return;
    const id = Number(key);
    const eIdx = this._events.findIndex((snap) => snap?.event?.id === id);
    if (eIdx >= 0) this._events[eIdx] = record.events;
    for (const [server, list] of Object.entries(this._servers)) {
      const sIdx = (list || []).findIndex((snap) => snap?.event?.id === id);
      if (sIdx >= 0) list[sIdx] = record.servers[server] || record.events;
    }
  }

  async _fetchSnapshot(eventId: any): Promise<any> {
    if (eventId === null || eventId === undefined) return null;
    const key = String(eventId);
    const snap = await this._prefetchSnapshotJson(eventId);
    const idx = this._events.findIndex((e) => e?.event?.id === eventId);
    if (idx >= 0) this._events[idx] = snap;
    for (const list of Object.values(this._servers)) {
      const sIdx = list.findIndex((e) => e?.event?.id === eventId);
      /* The JP snapshot carries JP names/dates; the server list already holds this region's
         localized metadata, so it must win when the full payload hydrates. */
      if (sIdx >= 0) list[sIdx] = { ...snap, event: { ...snap.event, ...list[sIdx].event } };
    }
    this.plans = {
      ...this.plans,
      [key]: EventShop.sanitizePlans({ selectedEventId: eventId, plans: { [key]: this.plans[key] } }, [snap]).plans[
        key
      ],
    };
    this.snapshotRevision++;
    this.revision++;
    return snap;
  }

  /* True when the event's snapshot in any list already carries the full payload (currencies), so a
     failed refetch must not block a switch. Thin index entries carry none. */
  _hasFullSnapshot(eventId: any): boolean {
    const lists = [this._events, ...Object.values(this._servers)];
    for (const list of lists) {
      const snap = (list || []).find((e) => e?.event?.id === eventId);
      if (Array.isArray(snap?.currencies) && snap.currencies.length > 0) return true;
    }
    return false;
  }

  /* Fetch the full snapshot a switch needs. A failure keeps the previous selection (returns false)
     unless the payload was already hydrated, so a thin snapshot is never committed. */
  async _ensureSnapshot(eventId: any): Promise<boolean> {
    try {
      await this._fetchSnapshot(eventId);
      return true;
    } catch (e) {
      console.warn("Failed to load event snapshot:", e);
      return this._hasFullSnapshot(eventId);
    }
  }

  /* The seam initAsync() uses. Split out so the offline tests can fold a fixture snapshot list and a
     hostile saved blob through the real state path without the generated data file. */
  load(saved: any, data: any): void {
    this._events = snapshotEvents(data);
    this._servers = snapshotServers(data, this._events);
    this._retired = retiredPlans(saved, this._events);
    this._recordThinSnapshots();
    const server = sanitizeEventServer(saved && saved.selectedServer);
    const sanitized = EventShop.sanitizePlans(saved, this._events);
    const serverEvents = this._servers[server] || [];
    const selectedEventId = serverEvents.some((snap) => snap.event.id === sanitized.selectedEventId)
      ? sanitized.selectedEventId
      : serverEvents.length > 0
        ? serverEvents[0].event.id
        : null;
    this.selectedServer = server;
    this.selectedEventId = selectedEventId;
    this.plans = sanitized.plans;
    this.snapshotRevision++;
    this.revision++;
  }

  /* ===...=== Selection ===...=== */

  server(): string {
    void this.snapshotRevision;
    return this.selectedServer || DEFAULT_EVENT_SERVER;
  }

  /* Every shop snapshot the select can offer for the active server, newest event first. */
  events(): any[] {
    void this.snapshotRevision;
    return this._servers[this.server()] || [];
  }

  /* The snapshot the UI is working on: the selected event, or null when the list is empty. */
  activeEvent(): any {
    void this.snapshotRevision;
    return this.events().find((snap) => snap.event.id === this.selectedEventId) || null;
  }

  /* The active event's plan (defensive clone for external callers and worker payloads). */
  activePlan(): any {
    return planOf({ plans: this.plans }, this.selectedEventId);
  }

  /* Read-only view of the active plan without cloning; preserves sub-object identity across
     unrelated mutations (e.g. typing Held keeps `requires` and `currencyQuest` references stable). */
  _rawActivePlan(): any {
    if (this.selectedEventId === null) return EMPTY_RAW_PLAN;
    return this.plans[String(this.selectedEventId)] || EMPTY_RAW_PLAN;
  }

  itemsFor(currencyId: any): any[] {
    const event = this.activeEvent();
    if (!event || !Array.isArray(event.items)) return [];
    return event.items.filter((it: any) => String(it.cost.itemId) === String(currencyId));
  }

  currenciesForActive(): any[] {
    const event = this.activeEvent();
    return event ? event.currencies : [];
  }

  async setServerAsync(server: string): Promise<boolean> {
    const next = sanitizeEventServer(server);
    if (next === this.server()) return false;
    const serverEvents = this._servers[next] || [];
    const nextEventId = serverEvents.some((snap) => snap.event.id === this.selectedEventId)
      ? this.selectedEventId
      : serverEvents.length > 0
        ? serverEvents[0].event.id
        : null;
    const reqId = ++this._selectReqId;
    this.switchingEvent = true;
    try {
      if (nextEventId !== null) {
        const loaded = await this._ensureSnapshot(nextEventId);
        if (reqId !== this._selectReqId) return false;
        if (!loaded) return false;
      }
    } finally {
      if (reqId === this._selectReqId) this.switchingEvent = false;
    }
    this.selectedServer = next;
    this.selectedEventId = nextEventId;
    this.snapshotRevision++;
    this.revision++;
    this._persist();
    this.resetResults();
    return true;
  }

  async selectAsync(eventId: number): Promise<boolean> {
    if (eventId === this.selectedEventId) return false;
    if (!this.events().some((snap) => snap.event.id === eventId)) return false;
    const reqId = ++this._selectReqId;
    this.switchingEvent = true;
    try {
      if (!(await this._ensureSnapshot(eventId))) return false;
      if (reqId !== this._selectReqId) return false;
    } finally {
      if (reqId === this._selectReqId) this.switchingEvent = false;
    }
    this.selectedEventId = eventId;
    this.snapshotRevision++;
    this.revision++;
    this._persist();
    this.resetResults();
    return true;
  }

  /* Changelog navigation: a new-event row can belong to another region, so switch the server first
     (which repopulates the event list) and only then select the row's event. */
  async selectEventByServer(server: string, eventId: number): Promise<void> {
    await this.initAsync();
    const target = String(server || "JP").toUpperCase();
    if (target !== this.server()) {
      await this.setServerAsync(target);
    }
    if (this.events().some((snap) => snap.event.id === eventId)) {
      await this.selectAsync(eventId);
    }
  }

  /* ===...=== Plan mutators ===...=== */

  applyRequires(partial: Record<string, any>): void {
    const event = this.activeEvent();
    if (!event) return;
    const plan = this._rawActivePlan();
    this._mutatePlan({ requires: EventShop.mergeRequires(plan.requires || {}, partial, event.items) });
    this.resetResults();
  }

  heldOf(currencyId: any): number {
    return (this._rawActivePlan().held || {})[String(currencyId)] || 0;
  }

  bonusOf(currencyId: any): number {
    return (this._rawActivePlan().bonus || {})[String(currencyId)] || 0;
  }

  setHeld(currencyId: any, value: any): void {
    this._mutatePlan({
      held: clampCurrencyBox(this._rawActivePlan().held || {}, currencyId, value, Schema.tier.Have),
    });
  }

  setBonus(currencyId: any, value: any): void {
    this._mutatePlan({
      bonus: clampCurrencyBox(this._rawActivePlan().bonus || {}, currencyId, value, Schema.tier.Bonus),
    });
  }

  ceOwnedOf(ceId: any): { limitBreak: number; nonLimitBreak: number } {
    const entry = (this._rawActivePlan().ceOwned || {})[String(ceId)];
    return {
      limitBreak: entry ? entry.limitBreak || 0 : 0,
      nonLimitBreak: entry ? entry.nonLimitBreak || 0 : 0,
    };
  }

  setCeOwned(ceId: any, kind: "limitBreak" | "nonLimitBreak", value: any): void {
    if (kind !== "limitBreak" && kind !== "nonLimitBreak") return;
    const event = this.activeEvent();
    if (!event) return;
    const key = String(ceId);
    if (!(event.bonusCes || []).some((ce: any) => String(ce.id) === key)) return;
    const current = this._rawActivePlan().ceOwned || {};
    const prev = current[key] || { limitBreak: 0, nonLimitBreak: 0 };
    this._mutatePlan({ ceOwned: { ...current, [key]: { ...prev, [kind]: EventShop.clampCeOwned(value) } } });
  }

  ceEquipLimit(): number {
    return EventShop.clampCeEquipLimit(this._rawActivePlan().ceEquipLimit);
  }

  setCeEquipLimit(value: any): void {
    this._mutatePlan({ ceEquipLimit: EventShop.clampCeEquipLimit(value) });
  }

  setFarmQuest(questId: any): void {
    const event = this.activeEvent();
    if (!event) return;
    const farmQuest = EventShop.sanitizedFarmQuest({
      farm: event.farm || {},
      currencyIds: currencyIdsOf(event),
      saved: questId,
    } as any);
    this._mutatePlan({ farmQuest });
    this.resetResults();
  }

  setCurrencyQuest(currencyId: any, questId: any): void {
    const event = this.activeEvent();
    if (!event) return;
    const key = String(currencyId);
    const choice = EventShop.sanitizedCurrencyQuest({
      farm: event.farm || {},
      currencyIds: currencyIdsOf(event),
      currencyKey: key,
      saved: questId,
    } as any);
    this._mutatePlan({ currencyQuest: { ...(this._rawActivePlan().currencyQuest || {}), [key]: choice } });
    this.resetResults();
  }

  /* The Event Select's Quest picker is only live when the active event ships an un-ended raid. */
  questTypeCapable(): boolean {
    return EventShop.hasAvailableRaids(this.activeEvent());
  }

  questType(): "free" | "raid" {
    if (!this.questTypeCapable()) return "free";
    return this._rawActivePlan().questType === "raid" ? "raid" : "free";
  }

  setQuestType(type: string): void {
    const event = this.activeEvent();
    if (!event) return;
    const next = this.questTypeCapable() && type === "raid" ? "raid" : "free";
    this._mutatePlan({ questType: next });
    this.resetResults();
  }

  raidQuestOf(bossId: any): number | null {
    const event = this.activeEvent();
    const boss = findRaidBoss(event, bossId);
    if (!boss) return null;
    const savedMap = this._rawActivePlan().raidQuest || {};
    const key = String(boss.bossId);
    const saved = Object.hasOwn(savedMap, key) ? savedMap[key] : undefined;
    return EventShop.sanitizedRaidQuest(boss, saved, currencyIdsOf(event));
  }

  setRaidQuest(bossId: any, questId: any): void {
    const event = this.activeEvent();
    const boss = findRaidBoss(event, bossId);
    if (!boss) return;
    const choice = EventShop.sanitizedRaidQuest(boss, questId, currencyIdsOf(event));
    if (choice === null) return;
    const key = String(boss.bossId);
    this._mutatePlan({ raidQuest: { ...(this._rawActivePlan().raidQuest || {}), [key]: choice } });
    this.resetResults();
  }

  raidEndedOf(bossId: any): boolean {
    const event = this.activeEvent();
    const boss = findRaidBoss(event, bossId);
    if (!boss) return false;
    const savedMap = this._rawActivePlan().raidEnded || {};
    const key = String(boss.bossId);
    return Object.hasOwn(savedMap, key) && savedMap[key] === true;
  }

  setRaidEnded(bossId: any, ended: boolean): void {
    const event = this.activeEvent();
    const boss = findRaidBoss(event, bossId);
    if (!boss) return;
    if (!EventShop.raidBossQuests(boss, currencyIdsOf(event)).length) return;
    const key = String(boss.bossId);
    const next = { ...(this._rawActivePlan().raidEnded || {}) };
    if (ended) next[key] = true;
    else delete next[key];
    this._mutatePlan({ raidEnded: next });
    this.resetResults();
  }

  activeRaidQuests(): any[] {
    return EventShop.activeRaidQuests(this.activeEvent(), this._rawActivePlan());
  }

  _mutatePlan(patch: Record<string, any>): void {
    if (this.selectedEventId === null) return;
    const key = String(this.selectedEventId);
    const base = this.plans[key] || this.activePlan();
    this.plans = { ...this.plans, [key]: { ...base, ...patch } };
    this.revision++;
    this._persist();
  }

  /* ===...=== Currency modal ===...=== */

  openShopModal(currencyId: any): void {
    this.shopModalCurrencyId = currencyId === null || currencyId === undefined ? null : String(currencyId);
  }

  closeShopModal(): void {
    this.shopModalCurrencyId = null;
  }

  /* ===...=== Results ===...=== */

  /* A quest/drop switch or a plan commit hides the last calculation until Calculate runs again. */
  resetResults(): void {
    this.cancelCalculation();
    this.resultsVisible = false;
  }

  cancelCalculation(): void {
    this._calcReqId++;
    this.calculating = false;
    cancelEventShopCompute();
  }

  async calculate(): Promise<void> {
    if (this.loadingIndex) return;
    const snapshot = this.activeEvent();
    if (snapshot) {
      if (!Array.isArray(snapshot.items)) return;
      return this._calculateFarm();
    }
    return this._calculateLegacy();
  }

  async _calculateFarm(): Promise<void> {
    const snapshot = this.activeEvent();
    const plan = this.activePlan();
    const totals = EventShop.totals(snapshot.items, plan.requires);
    const isRaid = this.questType() === "raid";
    const reqId = ++this._calcReqId;
    const rev = this.revision;
    this.calculating = true;

    const { stale, result } = await computeFarmPlan({
      totals,
      held: plan.held,
      bonus: {},
      farm: isRaid ? { quests: this.activeRaidQuests(), best: {} } : snapshot.farm,
      trades: snapshot.trades || [],
      priorityQuestId: isRaid ? null : plan.farmQuest,
      currencyQuest: isRaid ? {} : plan.currencyQuest,
      useAllQuests: isRaid,
      currencyIds: (snapshot.currencies || []).map((currency: any) => currency.id),
      bonusCes: snapshot.bonusCes || [],
      ceOwned: plan.ceOwned || {},
      ceEquipLimit: plan.ceEquipLimit,
    });

    /* Clear calculating only for the current request: an older superseded response must not stop a
       newer in-flight calculation. */
    if (stale || reqId !== this._calcReqId || rev !== this.revision) {
      if (reqId === this._calcReqId) this.calculating = false;
      return;
    }
    this.calculating = false;
    if (!result) return;
    this.farmResult = { snapshot, plan, totals, result };
    this.legacyResult = null;
    this.resultsVisible = true;
  }

  async _calculateLegacy(): Promise<void> {
    const needs: Record<string, number> = {};
    const haves: Record<string, number> = {};
    TIERS.forEach((tier) => {
      needs[tier] = this.legacyState.tiers[tier].need;
      haves[tier] = this.legacyState.tiers[tier].have;
    });
    const deficits = Calculator.calcDeficits(needs, haves);
    const dropRates: Record<string, any> = {};
    const base = this.legacyState.baseDrop;
    const primaryMult = this.legacyState.primaryMultiplier / 100;
    const secondaryMult = this.legacyState.secondaryMultiplier / 100;
    TIERS.forEach((questTier) => {
      const drops = QUEST_DROPS[questTier];
      dropRates[questTier] = {
        primary: {
          tier: drops.primary,
          rate: Calculator.calcDropRate(base, this.legacyState.tiers[drops.primary].bonus, primaryMult),
        },
        secondary: {
          tier: drops.secondary,
          rate: Calculator.calcDropRate(base, this.legacyState.tiers[drops.secondary].bonus, secondaryMult),
        },
      };
    });

    const reqId = ++this._calcReqId;
    this.calculating = true;
    const { stale, result } = await computeLegacyRuns(deficits, dropRates);
    if (stale || reqId !== this._calcReqId) {
      if (reqId === this._calcReqId) this.calculating = false;
      return;
    }
    this.calculating = false;
    if (!result) return;
    if (result.error) {
      alert(t("eventShop.errorDropRatesLow"));
      return;
    }
    if (result.warning) console.warn(result.warning);
    this.legacyResult = { deficits, runs: result.runs };
    this.farmResult = null;
    this.resultsVisible = true;
  }

  /* ===...=== Legacy stub calculator (empty snapshot list) ===...=== */

  legacyTierValue(tier: string, field: "need" | "have" | "bonus"): number {
    return this.legacyState.tiers[tier][field];
  }

  setLegacyTier(tier: string, field: "need" | "have" | "bonus", value: any): void {
    const schema = Schema.tier[field === "need" ? "Need" : field === "have" ? "Have" : "Bonus"];
    const next = Validator.validate(value, schema);
    this.legacyState = {
      ...this.legacyState,
      tiers: { ...this.legacyState.tiers, [tier]: { ...this.legacyState.tiers[tier], [field]: next } },
    };
    this._persistLegacy();
  }

  setLegacySetting(key: "baseDrop" | "primaryMultiplier" | "secondaryMultiplier", value: any): void {
    const next = Validator.validate(value, Schema[key]);
    this.legacyState = { ...this.legacyState, [key]: next };
    this._persistLegacy();
  }

  _persistLegacy(): void {
    try {
      const data: Record<string, any> = { _v: STORAGE_SCHEMA_VERSION };
      TIERS.forEach((tier) => {
        TIER_FIELDS.forEach((field) => {
          data[`${tier}${field}`] = this.legacyState.tiers[tier][field.toLowerCase() as "need" | "have" | "bonus"];
        });
      });
      data.baseDrop = this.legacyState.baseDrop;
      data.primaryMultiplier = this.legacyState.primaryMultiplier;
      data.secondaryMultiplier = this.legacyState.secondaryMultiplier;
      localStorage.setItem(STORAGE_KEY, JSON.stringify(data));
      localStorage.removeItem?.(`${STORAGE_KEY}_corrupt_backup`);
    } catch (e) {
      console.warn("Event shop legacy save failed:", e);
    }
  }

  _loadLegacy(): void {
    let raw: string | null;
    try {
      raw = localStorage.getItem(STORAGE_KEY);
    } catch (_e) {
      return;
    }
    if (!raw) return;
    let data: any;
    try {
      data = JSON.parse(raw);
    } catch (e) {
      try {
        localStorage.setItem(`${STORAGE_KEY}_corrupt_backup`, raw);
      } catch (_) {
        /* storage full or unavailable; the parse failure is the useful signal */
      }
      console.warn("Event shop legacy load failed:", e);
      return;
    }
    const sanitized = Validator.validateStorageData(data);
    if (!sanitized) return;
    const state = createLegacyState();
    TIERS.forEach((tier) => {
      TIER_FIELDS.forEach((field) => {
        const key = `${tier}${field}`;
        if (key in sanitized) {
          state.tiers[tier][field.toLowerCase() as "need" | "have" | "bonus"] = Validator.validate(
            sanitized[key],
            Schema.tier[field as "Need" | "Have" | "Bonus"],
          );
        }
      });
    });
    if ("baseDrop" in sanitized) state.baseDrop = Validator.validate(sanitized.baseDrop, Schema.baseDrop);
    if ("primaryMultiplier" in sanitized)
      state.primaryMultiplier = Validator.validate(sanitized.primaryMultiplier, Schema.primaryMultiplier);
    if ("secondaryMultiplier" in sanitized)
      state.secondaryMultiplier = Validator.validate(sanitized.secondaryMultiplier, Schema.secondaryMultiplier);
    this.legacyState = state;
  }

  /* ===...=== Persistence ===...=== */

  _persist(): void {
    try {
      /* The pruned events' plans ride along verbatim so no save can erode them; a live plan wins a
         key collision, which is what an event that re-entered the data must write back. */
      const plans = { ...this._retired, ...this.plans };
      const payload = JSON.stringify({
        _v: 1,
        selectedServer: this.server(),
        selectedEventId: this.selectedEventId,
        plans,
      });
      localStorage.setItem(EVENT_SHOP_STORAGE_KEY, payload);
      localStorage.removeItem?.(`${EVENT_SHOP_STORAGE_KEY}_corrupt_backup`);
    } catch (e) {
      console.warn("Event shop planner save failed:", e);
    }
  }

  _loadSaved(): any {
    let raw: string | null;
    try {
      raw = localStorage.getItem(EVENT_SHOP_STORAGE_KEY);
    } catch (e) {
      console.warn("Event shop planner load failed:", e);
      return null;
    }
    if (!raw) return null;
    try {
      return JSON.parse(raw);
    } catch (e) {
      try {
        localStorage.setItem(`${EVENT_SHOP_STORAGE_KEY}_corrupt_backup`, raw);
      } catch (_) {
        /* storage full or unavailable; the parse failure is the useful signal */
      }
      console.warn("Event shop planner load failed:", e);
      return null;
    }
  }
}

export const eventPlannerState = new EventPlannerState();
