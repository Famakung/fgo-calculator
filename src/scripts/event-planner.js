import { DEFAULT_EVENT_SERVER, EVENT_SHOP_STORAGE_KEY } from "./constants.js";
import { EventShop, Schema } from "./domain.js";
import { dataUrl } from "./asset-url.js";
import { fetchJsonWithRetry } from "./data.js";
import {
  planOf,
  snapshotEvents,
  snapshotServers,
  sanitizeEventServer,
  retiredPlans,
  clampCurrencyBox,
} from "./event-planner-state.js";

/* Full event snapshots are megabytes of shop payload, so only the last few stay resident; the rest
   fall back to their thin index stub until the player selects them again. */
const SNAPSHOT_CACHE_MAX = 8;

/* Application layer for the Event Shop planner: owns the selected event and that event's plan
   (requires + held + bonus + farmQuest + currencyQuest) and persists everything under EVENT_SHOP_STORAGE_KEY.
   Amendment G made
   the snapshot a list, so each event keeps its own plan and editing one never touches another.
   Amendment B removed the planner card: the per-currency modal is the sole configuration surface,
   so this module is state and storage only, with no DOM at all. The tier boxes and the farm cards
   delegate their Held/Bonus figures through setHeld/setBonus, keyed by CURRENCY id (Amendment H),
   so an event with two golds gives each one its own numbers; the card displays refresh through
   App.refreshNeeds(). There is no runtime network — state reads the generated snapshot list.
    Amendment J5 adds the retired stash: a pruned event's saved plan stays in storage untouched,
    because sanitizePlans drops it from state and a save that wrote only state would erase it.
    Amendment M4 adds the per-currency quest picks (currencyQuest: { [currencyId]: questId }); the
    pure plan helpers — snapshot list, plan copy, retired stash, currency-box clamp — live in
    event-planner-state.js. */
export const EventPlanner = {
  state: { selectedServer: DEFAULT_EVENT_SERVER, selectedEventId: null, plans: {} },
  _initialized: false,
  _events: [],
  _servers: {},
  _retired: {},
  _revision: 0,
  _snapshotCache: new Map(),
  _snapshotPromises: new Map(),
  _thinSnapshots: new Map(),
  _selectReqId: 0,

  revision() {
    return this._revision;
  },

  /* Idempotent entry (house BondApp pattern): load the snapshot list and fold the saved plans into
     state, migrating the pre-G { eventId, requires } blob. Renders nothing. */
  init() {
    if (this._initialized) return;
    this._initialized = true;
    this.load(this._loadSaved(), { events: [], servers: {} });
  },

  async initAsync() {
    if (this._initialized) return;
    this._initialized = true;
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
      if (this.state.selectedEventId !== null) {
        await this._fetchSnapshot(this.state.selectedEventId);
      }
    } catch (e) {
      console.warn("Failed to load event shop index:", e);
      this.load(saved, { events: [], servers: {} });
    }
  },

  _prefetchSnapshotJson(eventId) {
    const key = String(eventId);
    if (this._snapshotCache.has(key)) {
      const cached = this._snapshotCache.get(key);
      this._snapshotCache.delete(key);
      this._snapshotCache.set(key, cached);
      return Promise.resolve(cached);
    }
    if (this._snapshotPromises.has(key)) return this._snapshotPromises.get(key);
    const p = fetchJsonWithRetry(dataUrl(`data/events/${encodeURIComponent(key)}.json`))
      .then((snap) => {
        this._snapshotCache.set(key, snap);
        this._evictSnapshotCache();
        return snap;
      })
      .finally(() => {
        this._snapshotPromises.delete(key);
      });
    this._snapshotPromises.set(key, p);
    return p;
  },

  /* Keep the pre-fetch index stub of every event with no full payload, so an eviction can put it back
     into _events/_servers and let the full snapshot be collected. */
  _recordThinSnapshots() {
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
  },

  /* LRU eviction: the active event is never dropped, and the oldest other entry is replaced by its thin
     stub so its full payload becomes garbage. */
  _evictSnapshotCache() {
    const activeKey = this.state.selectedEventId === null ? null : String(this.state.selectedEventId);
    while (this._snapshotCache.size > SNAPSHOT_CACHE_MAX) {
      let evictKey = null;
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
  },

  _restoreThinStub(key) {
    const record = this._thinSnapshots.get(key);
    if (!record) return;
    const id = Number(key);
    const eIdx = this._events.findIndex((snap) => snap?.event?.id === id);
    if (eIdx >= 0) this._events[eIdx] = record.events;
    for (const [server, list] of Object.entries(this._servers)) {
      const sIdx = (list || []).findIndex((snap) => snap?.event?.id === id);
      if (sIdx >= 0) list[sIdx] = record.servers[server] || record.events;
    }
  },

  async _fetchSnapshot(eventId) {
    if (eventId === null || eventId === undefined) return null;
    const key = String(eventId);
    const snap = await this._prefetchSnapshotJson(eventId);
    const idx = this._events.findIndex((e) => e?.event?.id === eventId);
    if (idx >= 0) this._events[idx] = snap;
    for (const list of Object.values(this._servers)) {
      const sIdx = list.findIndex((e) => e?.event?.id === eventId);
      if (sIdx >= 0) list[sIdx] = snap;
    }
    this.state = {
      ...this.state,
      plans: {
        ...this.state.plans,
        [key]: EventShop.sanitizePlans({ selectedEventId: eventId, plans: { [key]: this.state.plans[key] } }, [snap])
          .plans[key],
      },
    };
    return snap;
  },

  /* True when the event's snapshot in any list already carries the full payload (currencies),
     so a failed refetch must not block a switch. Thin index entries carry none. */
  _hasFullSnapshot(eventId) {
    const lists = [this._events, ...Object.values(this._servers)];
    for (const list of lists) {
      const snap = (list || []).find((e) => e?.event?.id === eventId);
      if (Array.isArray(snap?.currencies) && snap.currencies.length > 0) return true;
    }
    return false;
  },

  /* Fetch the full snapshot a switch needs. A failure keeps the previous selection (returns
     false) unless the payload was already hydrated, so a thin snapshot is never committed and
     the caller can reset the selector. */
  async _ensureSnapshot(eventId) {
    try {
      await this._fetchSnapshot(eventId);
      return true;
    } catch (e) {
      console.warn("Failed to load event snapshot:", e);
      return this._hasFullSnapshot(eventId);
    }
  },

  /* The seam init() uses. Split out so the offline tests can fold a fixture snapshot list and a
     hostile saved blob through the real state path without the generated data file. The retired
     stash is rebuilt from the raw blob every load, so an event that re-enters the data leaves it
     here and sanitizePlans reads its plan again. */
  load(saved, data) {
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
    this.state = { selectedServer: server, selectedEventId, plans: sanitized.plans };
  },

  server() {
    return this.state.selectedServer || DEFAULT_EVENT_SERVER;
  },

  /* Every shop snapshot the select can offer for the active server, newest event first. */
  events() {
    return this._servers[this.server()] || [];
  },

  /* The snapshot the UI is working on: the selected event, or null when the list is empty. */
  activeEvent() {
    return this.events().find((snap) => snap.event.id === this.state.selectedEventId) || null;
  },

  /* The active event's plan. A never-touched event has an empty one — never null. */
  activePlan() {
    return planOf(this.state, this.state.selectedEventId);
  },

  /* Currency rows for the modal's itemsOf callback — the planner owns the item list of the selection. */
  itemsFor(currencyId) {
    const event = this.activeEvent();
    if (!event) return [];
    return event.items.filter((it) => String(it.cost.itemId) === String(currencyId));
  },

  /* Currencies of the selected event, for the modal's currency lookup. */
  currenciesForActive() {
    const event = this.activeEvent();
    return event ? event.currencies : [];
  },

  /* Switch the working server (Server Select). Selects the server's latest event when the current
     event is not in that server's list. Returns whether the server changed. */
  setServer(server) {
    const next = sanitizeEventServer(server);
    if (next === this.server()) return false;
    const serverEvents = this._servers[next] || [];
    const nextEventId = serverEvents.some((snap) => snap.event.id === this.state.selectedEventId)
      ? this.state.selectedEventId
      : serverEvents.length > 0
        ? serverEvents[0].event.id
        : null;
    this.state = { ...this.state, selectedServer: next, selectedEventId: nextEventId };
    this._revision++;
    this._persist();
    return true;
  },

  async setServerAsync(server) {
    const next = sanitizeEventServer(server);
    if (next === this.server()) return false;
    const serverEvents = this._servers[next] || [];
    const nextEventId = serverEvents.some((snap) => snap.event.id === this.state.selectedEventId)
      ? this.state.selectedEventId
      : serverEvents.length > 0
        ? serverEvents[0].event.id
        : null;
    const reqId = ++this._selectReqId;
    if (nextEventId !== null) {
      const loaded = await this._ensureSnapshot(nextEventId);
      if (reqId !== this._selectReqId) return false;
      if (!loaded) return false;
    }
    this.state = { ...this.state, selectedServer: next, selectedEventId: nextEventId };
    this._revision++;
    this._persist();
    return true;
  },

  /* Switch the working event (Event Select). Unknown ids are refused: the id came from a list this
     module built, so a miss is stale data, not a user choice. Returns whether the selection moved. */
  select(eventId) {
    if (eventId === this.state.selectedEventId) return false;
    if (!this.events().some((snap) => snap.event.id === eventId)) return false;
    this.state = { ...this.state, selectedEventId: eventId };
    this._revision++;
    this._persist();
    return true;
  },

  async selectAsync(eventId) {
    if (eventId === this.state.selectedEventId) return false;
    if (!this.events().some((snap) => snap.event.id === eventId)) return false;
    const reqId = ++this._selectReqId;
    if (!(await this._ensureSnapshot(eventId))) return false;
    if (reqId !== this._selectReqId) return false;
    this.state = { ...this.state, selectedEventId: eventId };
    this._revision++;
    this._persist();
    return true;
  },

  /* Whole-plan commit from the modal's Done button (and the sole writer of requires): only item ids
     the selected event actually sells survive, clamped through the domain. Repainting the tier
     displays is the caller's job (App.refreshNeeds). */
  applyRequires(partial) {
    const event = this.activeEvent();
    if (!event) return;
    const plan = this.activePlan();
    this._mutatePlan({ requires: EventShop.mergeRequires(plan.requires, partial, event.items) });
  },

  /* Currency box readers for App delegation — the active event's figures, not the legacy tier
     state. Keys are the currency ids the plan carries (Amendment H). */
  heldOf(currencyId) {
    return this.activePlan().held[String(currencyId)] || 0;
  },

  bonusOf(currencyId) {
    return this.activePlan().bonus[String(currencyId)] || 0;
  },

  /* Currency box writers, clamped by the same schema the tier boxes declare (Schema.tier bounds).
     An id the plan does not carry is refused — a plan holds exactly the event's currencies, never
     whatever a caller sent. */
  setHeld(currencyId, value) {
    this._mutatePlan({ held: clampCurrencyBox(this.activePlan().held, currencyId, value, Schema.tier.Have) });
  },

  setBonus(currencyId, value) {
    this._mutatePlan({ bonus: clampCurrencyBox(this.activePlan().bonus, currencyId, value, Schema.tier.Bonus) });
  },

  ceOwnedOf(ceId) {
    const entry = (this.activePlan().ceOwned || {})[String(ceId)];
    return {
      limitBreak: entry ? entry.limitBreak || 0 : 0,
      nonLimitBreak: entry ? entry.nonLimitBreak || 0 : 0,
    };
  },

  setCeOwned(ceId, kind, value) {
    if (kind !== "limitBreak" && kind !== "nonLimitBreak") return;
    const event = this.activeEvent();
    if (!event) return;
    const key = String(ceId);
    if (!(event.bonusCes || []).some((ce) => String(ce.id) === key)) return;
    const current = this.activePlan().ceOwned || {};
    const prev = current[key] || { limitBreak: 0, nonLimitBreak: 0 };
    this._mutatePlan({
      ceOwned: {
        ...current,
        [key]: { ...prev, [kind]: EventShop.clampCeOwned(value) },
      },
    });
  },

  ceEquipLimit() {
    return EventShop.clampCeEquipLimit(this.activePlan().ceEquipLimit);
  },

  setCeEquipLimit(value) {
    this._mutatePlan({ ceEquipLimit: EventShop.clampCeEquipLimit(value) });
  },

  /* The 3-in-1 card's quest pick (Amendment L4): the dropdown only offers this event's all-covering
     quests, and anything else — a stale id, a quest the data retired — re-defaults through the same
     domain rule the load-time sanitize uses, so the plan never holds a quest the cards cannot show. */
  setFarmQuest(questId) {
    const event = this.activeEvent();
    if (!event) return;
    const farmQuest = EventShop.sanitizedFarmQuest({
      farm: event.farm || {},
      currencyIds: currencyIdsOf(event),
      saved: questId,
    });
    this._mutatePlan({ farmQuest });
  },

  /* A per-currency card's quest pick (Amendment M4, N2): the card's dropdown only offers this event's
     quests that drop THIS currency and are not all-covering, and anything else re-defaults to that
     currency's best non-all-covering dropper through the same domain rule the load-time sanitize
     uses — the plan never holds a quest a card cannot show. The map is keyed by currency id,
     stringified the way the plan's other currency maps are. */
  setCurrencyQuest(currencyId, questId) {
    const event = this.activeEvent();
    if (!event) return;
    const key = String(currencyId);
    const currencyIds = currencyIdsOf(event);
    const choice = EventShop.sanitizedCurrencyQuest({
      farm: event.farm || {},
      currencyIds,
      currencyKey: key,
      saved: questId,
    });
    this._mutatePlan({ currencyQuest: { ...this.activePlan().currencyQuest, [key]: choice } });
  },

  questType() {
    const event = this.activeEvent();
    if (!hasEventRaids(event)) return "free";
    return this.activePlan().questType === "raid" ? "raid" : "free";
  },

  setQuestType(type) {
    const event = this.activeEvent();
    if (!event) return;
    const next = hasEventRaids(event) && type === "raid" ? "raid" : "free";
    this._mutatePlan({ questType: next });
  },

  raidQuestOf(bossId) {
    const event = this.activeEvent();
    const boss = findRaidBoss(event, bossId);
    if (!boss) return null;
    const savedMap = this.activePlan().raidQuest || {};
    const key = String(boss.bossId);
    const saved = Object.hasOwn(savedMap, key) ? savedMap[key] : undefined;
    return EventShop.sanitizedRaidQuest(boss, saved, currencyIdsOf(event));
  },

  setRaidQuest(bossId, questId) {
    const event = this.activeEvent();
    const boss = findRaidBoss(event, bossId);
    if (!boss) return;
    const choice = EventShop.sanitizedRaidQuest(boss, questId, currencyIdsOf(event));
    if (choice === null) return;
    const key = String(boss.bossId);
    this._mutatePlan({ raidQuest: { ...this.activePlan().raidQuest, [key]: choice } });
  },

  raidEndedOf(bossId) {
    const event = this.activeEvent();
    const boss = findRaidBoss(event, bossId);
    if (!boss) return false;
    const savedMap = this.activePlan().raidEnded || {};
    const key = String(boss.bossId);
    return Object.hasOwn(savedMap, key) && savedMap[key] === true;
  },

  setRaidEnded(bossId, ended) {
    const event = this.activeEvent();
    const boss = findRaidBoss(event, bossId);
    if (!boss) return;
    if (!EventShop.raidBossQuests(boss, currencyIdsOf(event)).length) return;
    const key = String(boss.bossId);
    const next = { ...this.activePlan().raidEnded };
    if (ended) next[key] = true;
    else delete next[key];
    this._mutatePlan({ raidEnded: next });
  },

  activeRaidQuests() {
    return EventShop.activeRaidQuests(this.activeEvent(), this.activePlan());
  },

  _mutatePlan(patch) {
    if (this.state.selectedEventId === null) return;
    const plans = { ...this.state.plans };
    plans[String(this.state.selectedEventId)] = { ...this.activePlan(), ...patch };
    this.state = { ...this.state, plans };
    this._revision++;
    this._persist();
  },

  _persist() {
    try {
      /* The pruned events' plans ride along verbatim so no save can erode them; a live plan wins a
         key collision, which is what an event that re-entered the data must write back. */
      const plans = { ...this._retired, ...this.state.plans };
      const payload = JSON.stringify({
        _v: 1,
        selectedServer: this.server(),
        selectedEventId: this.state.selectedEventId,
        plans,
      });
      localStorage.setItem(EVENT_SHOP_STORAGE_KEY, payload);
      localStorage.removeItem?.(`${EVENT_SHOP_STORAGE_KEY}_corrupt_backup`);
    } catch (e) {
      console.warn("Event shop planner save failed:", e);
    }
  },

  _loadSaved() {
    let raw;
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
  },
};

function currencyIdsOf(event) {
  return (event && Array.isArray(event.currencies) ? event.currencies : []).map((currency) => currency.id);
}

function hasEventRaids(event) {
  return EventShop.hasAvailableRaids(event);
}

function findRaidBoss(event, bossId) {
  if (!event || bossId === null || bossId === undefined) return null;
  const raids = (event.farm && event.farm.raids) || [];
  if (!Array.isArray(raids)) return null;
  const key = String(bossId);
  return raids.find((boss) => boss && String(boss.bossId) === key) || null;
}
