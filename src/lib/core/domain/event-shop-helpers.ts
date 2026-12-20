import { TIERS } from "../plain-constants";
import { Schema, Validator } from "./schema";
import type { EventFarm, EventPlan, EventQuest, EventRaidBoss, EventSnapshot } from "./event-shop-types";

/* ===...=== Event Shop Planner (domain) ===...=== */
/* Require counts for one event-shop snapshot. Keys are String(item.id); values are purchases the
   player plans to make. Unlimited (limitNum 0) items cap at Schema.shopRequire.max, matching the
   in-game shop's behavior of never gating a repeatable purchase. */
export const EventShop = {
  maxRequire(item) {
    return item.limitNum > 0 ? item.limitNum : Schema.shopRequire.max;
  },

  clampRequire(item, value) {
    return Math.floor(Validator.clamp(value, Schema.shopRequire.min, this.maxRequire(item)));
  },

  clampCeOwned(value) {
    return clampSchemaInteger(value, Schema.ceOwned);
  },

  clampCeEquipLimit(value) {
    return clampSchemaInteger(value, Schema.ceEquipLimit);
  },

  rowCost(item, require) {
    return require * item.cost.amount;
  },

  /* Per-currency spend across the whole plan: { [String(currencyId)]: total }. Every currency that
     appears in `items` gets a key even at 0, so the summary chips never vanish mid-typing. */
  totals(items, requires) {
    const totals = {};
    for (const item of items || []) {
      const key = String(item.cost.itemId);
      const require = requires[String(item.id)] || 0;
      totals[key] = (totals[key] || 0) + this.rowCost(item, require);
    }
    return totals;
  },

  /* The "clear" plan from the in-game shop: buy out every limited item, leave unlimited items at 0. */
  clearRequires(items) {
    const requires = {};
    for (const item of items) {
      requires[String(item.id)] = item.limitNum > 0 ? item.limitNum : 0;
    }
    return requires;
  },

  /* Tier ("gold"/"silver"/"bronze") → the shop currency whose background carries it, for the
     event-native tier cards. First match wins; null means the shop has nothing for that tier and
     the card keeps its legacy generic look. Pure: a non-array currencies argument is simply "none". */
  currencyForTier(currencies, tier) {
    if (!Array.isArray(currencies)) return null;
    for (const currency of currencies) {
      if (currency && currency.background === tier) return currency;
    }
    return null;
  },

  /* Storage blob { eventId, requires } → usable plan. A different event's saved counts are dead
     data (item ids collide across events' number ranges), so any mismatch starts from empty. */
  sanitizeRequires(saved, items, currentEventId) {
    if (!saved || typeof saved !== "object" || Array.isArray(saved)) return {};
    if (saved.eventId !== currentEventId) return {};
    const raw = saved.requires;
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
    const byId = itemIndex(items);
    const requires = {};
    for (const [itemId, value] of Object.entries(raw)) {
      const item = byId.get(itemId);
      if (!item) continue;
      requires[itemId] = this.clampRequire(item, value);
    }
    return requires;
  },

  /* Draft merge for the modal's Done commit: only ids the shop actually sells survive, and every
     surviving value goes through clampRequire. Current and partial are both { [String(item.id)]: n }. */
  mergeRequires(current, partial, items) {
    const merged = { ...current };
    const byId = itemIndex(items);
    for (const [itemId, value] of Object.entries(partial || {})) {
      const item = byId.get(itemId);
      if (item) merged[String(item.id)] = this.clampRequire(item, value);
    }
    return merged;
  },

  /* Items per run of ONE drop line: dropExpected (stacks/run) × (num + bonus), where the bonus is
     that LINE's currency, not the card's. The farm optimizer and the farm cards share this one
     multiply, so a card can never print a figure its own results disagree with. A null drop pays 0. */
  dropPerRun(drop, bonus) {
    if (!drop) return 0;
    return count(drop.dropExpected) * (count(drop.num) + Validator.validate(bonus, Schema.tier.Bonus));
  },

  hasDropData(quest: EventQuest, currencyIds: Array<string | number> | null = null) {
    return hasDropData(quest, currencyIds);
  },

  raidBossQuests(boss: EventRaidBoss, currencyIds: Array<string | number> | null = null) {
    const quests = boss && Array.isArray(boss.quests) ? boss.quests : [];
    return quests.filter(
      (quest) => quest && quest.questId !== undefined && quest.questId !== null && hasDropData(quest, currencyIds),
    );
  },

  hasAvailableRaids(snapshot) {
    return hasNonEmptyRaids(snapshot);
  },

  /* The quests the 3-in-1 farm card can offer (Amendment L3): those dropping EVERY shop currency
     of the event. currencyIds are the snapshot's currency ids in any order; an empty list has no
     all-covering quest by definition. */
  allCoveringQuests(farm, currencyIds) {
    const keys = (Array.isArray(currencyIds) ? currencyIds : []).map(String);
    if (!keys.length) return [];
    const quests = farm && Array.isArray(farm.quests) ? farm.quests : [];
    return quests.filter((quest) => quest && quest.drops && keys.every((key) => hasPositiveDrop(quest.drops[key])));
  },

  /* The farmQuest default (Amendment L4): the all-covering quest with the highest total
     dropExpected×num (plain data figures, before bonuses), ties to the lower quest id. null when
     the event ships no all-covering quest — then per-currency planning runs with no shared base. */
  defaultFarmQuest(farm, currencyIds) {
    const covering = this.allCoveringQuests(farm, currencyIds);
    if (!covering.length) return null;
    const ranked = [...covering].sort((a, b) => questBaseTotal(b) - questBaseTotal(a) || a.questId - b.questId);
    return ranked[0].questId;
  },

  isMainDrop(quest, currencyId, currencyIds) {
    return isMainDrop(quest, currencyId, currencyIds);
  },

  /* Restrict the 3-in-1 card's pick to all-covering quests so saved/set state matches the UI dropdown. */
  sanitizedFarmQuest({
    farm = {},
    currencyIds = [],
    saved,
  }: { farm?: EventFarm; currencyIds?: Array<string | number>; saved?: unknown } = {}) {
    const covering = this.allCoveringQuests(farm, currencyIds);
    const id = Number(saved);
    const kept =
      saved !== null && saved !== undefined && Number.isInteger(id) && covering.some((quest) => quest.questId === id);
    return kept ? id : this.defaultFarmQuest(farm, currencyIds);
  },

  /* The default quest of a per-currency card (Amendment N2, O): the best-rate non-all-covering
     quest whose main drop is this currency, falling back to any non-all-covering dropper when the
     currency is only dropped as a secondary. Plain data figures (dropExpected×num), ties to the
     lower quest id. null when no non-all-covering quest drops the currency at all. */
  defaultCurrencyQuest(farm, currencyIds, currencyKey) {
    const key = String(currencyKey);
    const covering = new Set(this.allCoveringQuests(farm, currencyIds).map((quest) => quest.questId));
    const quests = farm && Array.isArray(farm.quests) ? farm.quests : [];
    const droppers = quests.filter(
      (quest) => quest && hasPositiveDrop((quest.drops || {})[key]) && !covering.has(quest.questId),
    );
    const mainDroppers = droppers.filter((quest) => isMainDrop(quest, key, currencyIds));
    const candidates = mainDroppers.length ? mainDroppers : droppers;
    const best = candidates.reduce((top, quest) => {
      if (!top) return quest;
      const amount = dropAmount(quest.drops[key]);
      const topAmount = dropAmount(top.drops[key]);
      return amount > topAmount || (amount === topAmount && quest.questId < top.questId) ? quest : top;
    }, null);
    return best ? best.questId : null;
  },

  /* A per-currency card's quest pick (Amendment M4, N2, O): the saved quest survives only when
     this event's farm list carries it, it drops this currency, is not all-covering, and (when a
     main-drop quest exists) is a main drop for this currency. Anything else re-defaults through
     defaultCurrencyQuest. null only when the currency has no non-all-covering dropper at all. */
  sanitizedCurrencyQuest({
    farm = {},
    currencyIds = [],
    currencyKey,
    saved,
  }: {
    farm?: EventFarm;
    currencyIds?: Array<string | number>;
    currencyKey?: string | number;
    saved?: unknown;
  } = {}) {
    const key = String(currencyKey);
    const covering = new Set(this.allCoveringQuests(farm, currencyIds).map((quest) => quest.questId));
    const quests = Array.isArray(farm.quests) ? farm.quests : [];
    const hasMain = quests.some(
      (quest) =>
        quest &&
        hasPositiveDrop((quest.drops || {})[key]) &&
        !covering.has(quest.questId) &&
        isMainDrop(quest, key, currencyIds),
    );
    const id = Number(saved);
    const kept = quests.some(
      (quest) =>
        quest &&
        quest.questId === id &&
        hasPositiveDrop((quest.drops || {})[key]) &&
        !covering.has(id) &&
        (!hasMain || isMainDrop(quest, key, currencyIds)),
    );
    return kept ? id : this.defaultCurrencyQuest(farm, currencyIds, key);
  },

  recLvRank(recommendLv) {
    return recLvRank(recommendLv);
  },

  byRecommendLv(a, b) {
    return byRecommendLv(a, b);
  },

  defaultRaidQuest(boss: EventRaidBoss, currencyIds: Array<string | number> | null = null) {
    const quests = this.raidBossQuests(boss, currencyIds);
    if (!quests.length) return null;
    const ranked = [...quests].sort(byRecommendLv);
    return ranked[0].questId;
  },

  sanitizedRaidQuest(boss: EventRaidBoss, saved?: unknown, currencyIds: Array<string | number> | null = null) {
    const quests = this.raidBossQuests(boss, currencyIds);
    if (!quests.length) return null;
    const isScalar = typeof saved === "number" || (typeof saved === "string" && saved.trim() !== "");
    const id = isScalar ? Number(saved) : NaN;
    if (Number.isInteger(id) && quests.some((quest) => quest.questId === id)) {
      return id;
    }
    return this.defaultRaidQuest(boss, currencyIds);
  },

  activeRaidQuests(snapshot: EventSnapshot | null | undefined, plan: Partial<EventPlan> = {}) {
    const raids = (snapshot && snapshot.farm && snapshot.farm.raids) || [];
    if (!Array.isArray(raids) || !raids.length) return [];
    const currencyIds = snapshotCurrencyIds(snapshot);
    const filterIds = currencyIds.length ? currencyIds : null;
    const savedMap = (plan && plan.raidQuest && typeof plan.raidQuest === "object" && plan.raidQuest) || {};
    const endedMap = (plan && plan.raidEnded && typeof plan.raidEnded === "object" && plan.raidEnded) || {};
    const selected: EventQuest[] = [];
    for (const boss of raids) {
      if (!boss || boss.bossId === undefined || boss.bossId === null) continue;
      const key = String(boss.bossId);
      if (Object.hasOwn(endedMap, key) && endedMap[key] === true) continue;
      const quests = this.raidBossQuests(boss, filterIds);
      if (!quests.length) continue;
      const saved = Object.hasOwn(savedMap, key) ? savedMap[key] : undefined;
      const questId = this.sanitizedRaidQuest(boss, saved, filterIds);
      const quest = quests.find((entry) => entry.questId === questId);
      if (quest) selected.push(quest);
    }
    return selected;
  },

  /* Multi-event storage blob (Amendment G) → { selectedEventId, plans }. The old single-event
     { eventId, requires } shape migrates into plans[eventId]; a plan whose event is not in the
     snapshot list is dropped, and every surviving plan is sanitized against that event's own
     items, currency list and farm quest set.

     A thin snapshot (an event-shop-index.json entry: event metadata only, no items/currencies) has
     nothing to sanitize against, so sanitizing it would wipe the saved plan. Keep a safe copy of
     the raw entry instead; the full snapshot fetched later re-runs sanitizeEventPlan on it. */
  sanitizePlans(saved, events) {
    const snapshots = Array.isArray(events) ? events.filter((snap) => snap && snap.event) : [];
    const blob = migratePlanBlob(saved);
    const plans = {};
    for (const snap of snapshots) {
      const key = String(snap.event.id);
      const raw = blob.plans[key];
      plans[key] = isThinEventSnapshot(snap) ? cloneDeferredPlan(raw) : sanitizeEventPlan(raw, snap);
    }
    return { selectedEventId: pickSelectedEventId(blob.selectedEventId, snapshots), plans };
  },
};

/* True when a snapshot carries no items/currencies to sanitize against — the thin
   event-shop-index.json shape. An event snapshot with (even empty) arrays is full. */
function isThinEventSnapshot(snap) {
  return !snap || !Array.isArray(snap.currencies) || !Array.isArray(snap.items);
}

/* A JSON-safe deep copy for a plan that must ride through an index load before its full snapshot
   arrives. Own enumerable keys only, the three prototype-pollution keys skipped at every level
   (JSON.parse can carry an own "__proto__"), and a depth cap so a hostile blob cannot recurse
   forever. A non-object entry reads as {} so a later sanitize sees an empty plan, never hostile
   data. */
function cloneDeferredPlan(plan) {
  return isPlainObject(plan) ? cloneSafeValue(plan, 0) : {};
}

function cloneSafeValue(value, depth) {
  if (value === null || typeof value !== "object") return value;
  if (depth >= DEFERRED_PLAN_MAX_DEPTH) return Array.isArray(value) ? [] : {};
  if (Array.isArray(value)) return value.map((entry) => cloneSafeValue(entry, depth + 1));
  const copy = {};
  for (const key of Object.keys(value)) {
    if (key === "__proto__" || key === "constructor" || key === "prototype") continue;
    copy[key] = cloneSafeValue(value[key], depth + 1);
  }
  return copy;
}

function isPlainObject(value) {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

const DEFERRED_PLAN_MAX_DEPTH = 10;

function questBaseTotal(quest: EventQuest) {
  return Object.values(quest.drops || {}).reduce((sum, drop) => sum + count(drop.dropExpected) * count(drop.num), 0);
}

export function mainDropCurrencyId(quest) {
  const drops = quest?.meta?.drops || quest?.drops || {};
  const keys = Object.keys(drops);
  if (!keys.length) return null;
  const top = keys.reduce((a, b) => (dropAmount(drops[a]) >= dropAmount(drops[b]) ? a : b));
  return Number(top);
}

function dropAmount(drop) {
  return count(drop.dropExpected) * count(drop.num);
}

/* True when currencyId has the highest plain dropExpected×num on quest among currencyIds (ties to lower id). */
export function isMainDrop(quest, currencyId, currencyIds) {
  const drops = (quest || {}).drops || {};
  let top: any = null;
  let topAmount = 0;
  for (const id of (Array.isArray(currencyIds) ? currencyIds : []).map(String)) {
    const drop = drops[id];
    if (!drop) continue;
    const amount = dropAmount(drop);
    if (!(amount > 0)) continue;
    if (top === null || amount > topAmount || (amount === topAmount && Number(id) < Number(top))) {
      top = id;
      topAmount = amount;
    }
  }
  return top === String(currencyId);
}

function itemIndex(items) {
  return new Map((Array.isArray(items) ? items : []).map((item) => [String(item.id), item]));
}

/* A stored figure that is not a usable number is 0 — the same reading Validator gives an empty box. */
export function count(value) {
  if (typeof value === "number") return Number.isFinite(value) ? value || 0 : 0;
  if (value === undefined || value === null) return 0;
  const num = parseFloat(value);
  return Number.isFinite(num) ? num : 0;
}

function migratePlanBlob(saved) {
  if (!saved || typeof saved !== "object" || Array.isArray(saved)) return { selectedEventId: null, plans: {} };
  if (saved.plans || !saved.eventId)
    return { selectedEventId: saved.selectedEventId ?? null, plans: saved.plans || {} };
  return { selectedEventId: saved.eventId, plans: { [String(saved.eventId)]: { requires: saved.requires } } };
}

function sanitizeEventPlan(plan, snapshot) {
  const items = Array.isArray(snapshot.items) ? snapshot.items : [];
  const eventId = snapshot.event.id;
  return {
    requires: EventShop.sanitizeRequires({ eventId, requires: (plan || {}).requires }, items, eventId),
    held: sanitizeCurrencyValues((plan || {}).held, snapshot.currencies, Schema.tier.Have),
    bonus: sanitizeCurrencyValues((plan || {}).bonus, snapshot.currencies, Schema.tier.Bonus),
    farmQuest: sanitizeFarmQuest((plan || {}).farmQuest, snapshot),
    currencyQuest: sanitizeCurrencyQuests((plan || {}).currencyQuest, snapshot),
    ceOwned: sanitizeCeOwned((plan || {}).ceOwned, snapshot.bonusCes),
    ceEquipLimit: EventShop.clampCeEquipLimit((plan || {}).ceEquipLimit),
    questType: sanitizeQuestType((plan || {}).questType, snapshot),
    raidQuest: sanitizeRaidQuests((plan || {}).raidQuest, snapshot),
    raidEnded: sanitizeRaidEnded((plan || {}).raidEnded, snapshot),
  };
}

const REC_SUFFIX_RANK = { "": 0, "+": 1, "++": 2, "+++": 3, "★": 4 };
const UNKNOWN_REC_SUFFIX_RANK = 5;
const REC_RANK_STRIDE = 8;

function recLvRank(recommendLv) {
  if (recommendLv === null || recommendLv === undefined) return Infinity;
  const text = String(recommendLv).trim();
  if (!text) return Infinity;
  const match = /^(\d+)(.*)$/.exec(text);
  if (!match) return Infinity;
  const num = Number(match[1]);
  const suffix = match[2].trim();
  const suffixRank = Object.hasOwn(REC_SUFFIX_RANK, suffix) ? REC_SUFFIX_RANK[suffix] : UNKNOWN_REC_SUFFIX_RANK;
  return num * REC_RANK_STRIDE + suffixRank;
}

function byRecommendLv(a, b) {
  const rankA = recLvRank(a && a.recommendLv);
  const rankB = recLvRank(b && b.recommendLv);
  if (rankA !== rankB) {
    if (!Number.isFinite(rankA)) return 1;
    if (!Number.isFinite(rankB)) return -1;
    return rankB - rankA;
  }
  return ((a && a.questId) || 0) - ((b && b.questId) || 0);
}

function hasPositiveDrop(drop) {
  return Boolean(drop && typeof drop === "object" && count(drop.dropExpected) > 0 && count(drop.num) > 0);
}

function hasDropData(quest: EventQuest, currencyIds: Array<string | number> | null = null) {
  if (!quest || typeof quest !== "object" || !quest.drops || typeof quest.drops !== "object") return false;
  const keys = Array.isArray(currencyIds) ? currencyIds.map(String) : Object.keys(quest.drops);
  return keys.some((key) => Object.hasOwn(quest.drops, key) && hasPositiveDrop(quest.drops[key]));
}

function snapshotCurrencyIds(snapshot) {
  return (Array.isArray(snapshot && snapshot.currencies) ? snapshot.currencies : []).map((currency) => currency.id);
}

function hasNonEmptyRaids(snapshot) {
  const raids = (snapshot && snapshot.farm && snapshot.farm.raids) || [];
  if (!Array.isArray(raids) || !raids.length) return false;
  const currencyIds = snapshotCurrencyIds(snapshot);
  return raids.some((boss) => EventShop.defaultRaidQuest(boss, currencyIds.length ? currencyIds : null) !== null);
}

function sanitizeQuestType(saved, snapshot) {
  return hasNonEmptyRaids(snapshot) && saved === "raid" ? "raid" : "free";
}

function sanitizeRaidQuests(saved, snapshot) {
  const raids = (snapshot && snapshot.farm && snapshot.farm.raids) || [];
  if (!Array.isArray(raids) || !raids.length) return {};
  const currencyIds = snapshotCurrencyIds(snapshot);
  const filterIds = currencyIds.length ? currencyIds : null;
  const raw = saved && typeof saved === "object" && !Array.isArray(saved) ? saved : {};
  const clean = {};
  for (const boss of raids) {
    if (!boss || boss.bossId === undefined || boss.bossId === null) continue;
    const key = String(boss.bossId);
    if (key === "__proto__" || key === "constructor" || key === "prototype") continue;
    const rawSaved = Object.hasOwn(raw, key) ? raw[key] : undefined;
    const choice = EventShop.sanitizedRaidQuest(boss, rawSaved, filterIds);
    if (choice !== null) clean[key] = choice;
  }
  return clean;
}

function sanitizeRaidEnded(saved, snapshot) {
  const raids = (snapshot && snapshot.farm && snapshot.farm.raids) || [];
  if (!Array.isArray(raids) || !raids.length) return {};
  const currencyIds = snapshotCurrencyIds(snapshot);
  const filterIds = currencyIds.length ? currencyIds : null;
  const raw = saved && typeof saved === "object" && !Array.isArray(saved) ? saved : {};
  const clean = {};
  for (const boss of raids) {
    if (!boss || boss.bossId === undefined || boss.bossId === null) continue;
    const key = String(boss.bossId);
    if (key === "__proto__" || key === "constructor" || key === "prototype") continue;
    if (EventShop.defaultRaidQuest(boss, filterIds) === null) continue;
    if (Object.hasOwn(raw, key) && raw[key] === true) clean[key] = true;
  }
  return clean;
}

/* The 3-in-1 card's quest pick (Amendment L4): a saved id survives only if that event's farm list
   still carries the quest — ids from another event's snapshot are dead data. Anything else,
   including a saved null, re-defaults to the best all-covering quest, and an event with no
   all-covering quest has no plan pick at all (null → per-currency best everywhere). */
function sanitizeFarmQuest(saved, snapshot) {
  return EventShop.sanitizedFarmQuest({
    farm: snapshot.farm || {},
    currencyIds: snapshotCurrencyIds(snapshot),
    saved,
  });
}

/* The cards 1-to-3 quest picks (Amendment M4, N2): a saved map keeps only entries keyed by one of
   this event's currencies, each run through the same drop-this-currency-and-not-all-covering rule
   the dropdown writer uses — a stale or all-covering pick re-defaults to that currency's best
   non-all-covering quest. A plan written before Amendment M carries no map at all: {} — and every
   card and the optimizer then read each currency's own default, exactly what the dropdown shows
   selected. */
function sanitizeCurrencyQuests(saved, snapshot) {
  const raw = saved && typeof saved === "object" && !Array.isArray(saved) ? saved : {};
  const currencies = Array.isArray(snapshot.currencies) ? snapshot.currencies : [];
  const currencyIds = currencies.map((currency) => currency.id);
  const keys = new Set(currencyIds.map((id) => String(id)));
  const clean = {};
  for (const [key, value] of Object.entries(raw)) {
    if (!keys.has(key)) continue;
    const choice = EventShop.sanitizedCurrencyQuest({
      farm: snapshot.farm || {},
      currencyIds,
      currencyKey: key,
      saved: value,
    });
    if (choice !== null) clean[key] = choice;
  }
  return clean;
}

/* Held and Bonus are keyed by CURRENCY id (Amendment H), so an event with two golds gives each one
   its own figures. A plan seeded before that amendment carries tier keys instead: those migrate
   through the same first-match rule the tier card applies (EventShop.currencyForTier), so a stored
   "gold" lands on the currency the tier card actually shows. Keys that are neither one of the
   event's currencies nor a migrating tier are dropped. Bounds come from the schema the box uses. */
function sanitizeCurrencyValues(value, currencies, schema) {
  const list = Array.isArray(currencies) ? currencies : [];
  const values = value && typeof value === "object" && !Array.isArray(value) ? value : {};
  const clean = {};
  for (const currency of list) {
    if (!currency) continue;
    const key = String(currency.id);
    clean[key] = Math.floor(Validator.validate(storedFigure(values, currency, list), schema));
  }
  return clean;
}

/* The currency's own key wins over a tier key that would migrate onto it, and a tier key only
   counts when currencyForTier resolves that tier to exactly this currency — a background that is
   not a tier ("zero" is QP) never had a stored figure, so only TIERS keys migrate. */
function storedFigure(values, currency, list) {
  const direct = values[String(currency.id)];
  if (direct !== undefined) return direct;
  if (!TIERS.includes(currency.background)) return undefined;
  const tierFigure = values[currency.background];
  if (tierFigure === undefined) return undefined;
  return EventShop.currencyForTier(list, currency.background) === currency ? tierFigure : undefined;
}

function pickSelectedEventId(savedId, snapshots) {
  const known = snapshots.some((snap) => snap.event.id === savedId);
  if (known) return savedId;
  return snapshots.length > 0 ? snapshots[0].event.id : null;
}

function clampSchemaInteger(value, schema) {
  if (typeof value !== "number" && typeof value !== "string") return schema.default;
  if (typeof value === "string" && value.trim() === "") return schema.default;
  const num = Number(value);
  if (!Number.isFinite(num)) return schema.default;
  return Math.min(schema.max, Math.max(schema.min, Math.floor(num)));
}

function sanitizeCeOwned(saved, bonusCes) {
  const list = Array.isArray(bonusCes) ? bonusCes : [];
  const raw = saved && typeof saved === "object" && !Array.isArray(saved) ? saved : {};
  const clean = {};
  for (const ce of list) {
    if (!ce || ce.id === undefined || ce.id === null) continue;
    const key = String(ce.id);
    const entry = Object.hasOwn(raw, key) ? raw[key] : null;
    const obj = entry && typeof entry === "object" && !Array.isArray(entry) ? entry : {};
    clean[key] = {
      limitBreak: EventShop.clampCeOwned(obj.limitBreak),
      nonLimitBreak: EventShop.clampCeOwned(obj.nonLimitBreak),
    };
  }
  return clean;
}
