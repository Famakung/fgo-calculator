import { Schema, Validator } from "./schema";
import { EventShop, count, isMainDrop, mainDropCurrencyId } from "./event-shop-helpers";
import type {
  CascadeState,
  CeComboItem,
  CeLpContext,
  CeOwned,
  CeQuest,
  CeRelevant,
  EventBonusCe,
  EventCeBonus,
  EventDrop,
  EventFarm,
  EventTrade,
  ExactKernel,
  ExactKernelBase,
  FarmPlanParams,
  FarmPlanResult,
  FarmPlay,
  FarmTable,
  FarmTrade,
  FixedBaseState,
  FixedPair,
  GreedyStart,
  GreedyState,
  KernelEdge,
  LpBound,
  LpMeta,
  LpResult,
  LpWorkspace,
  MixResult,
  NormalizedCe,
  ParetoOption,
  ParetoState,
  PlanQuest,
  QuestCombo,
  SearchBudget,
  SimplexResult,
  TradeEdge,
  TradeEdgeUnit,
  TradeRow,
} from "./event-shop-types";

/* Trade-aware minimum-play farm plan (Amendment L5). Inputs are all keyed by String(currencyId):
     totals come from EventShop.totals, held/bonus from the plan (Amendment H currency keys), farm
     from the snapshot ({ quests, best }) and trades from the snapshot ([{ fromId, toId, costAmount,
     getNum }]); priorityQuestId is the plan's farmQuest and currencyQuest the per-currency card
     picks ({ [currencyId]: questId }, Amendment M6): a shortfall's top-up farms with that currency's
     SELECTED quest whenever it can, falling back to the best rate only when the selection is the
     priority quest itself or unusable. Amendment N2 makes every top-up CANDIDATE non-all-covering —
     a quest dropping all of the shop's currencyIds (the event's list; the deficit keys when the
     caller sends none) is card 4's quest and never a top-up, so the cards 1-to-3 dropdowns and the
     search share one exclusion. With the default picks (each currency's best non-all-covering
     quest) the search is
     exactly the one Amendment L pinned. The plan minimises total quest RUNS: with
     a priority quest it scans that quest's run count and top-ups greedily beside it (largest
     remaining shortfall first, whole runs), crediting every quest's FULL
     drop vector so secondary drops pay into other currencies' deficits; without one a bounded exact
     search walks the total play count upward and prices every farming mix the quest candidates
     allow (Amendment Q2), so the answer is that input's true minimum, never more than the greedy
     no-base walk. Surplus low-rarity currency then cascades up the
     trade chain in integer, free, unlimited conversions (bronze→silver→gold) to cover what farming
     leaves short — that full cascade is what the SEARCH prices coverage with, while the trades the plan
     reports are the minimum that cover each shortfall (Amendment R22): a currency gives up only what
     downstream still needs, not every spare unit. All coverage pricing runs in whole micro-units of the
     1e-4 figure grid — exact
     integer arithmetic, no float slack — and every played quest comes from the dominance search
     pool, so an accepted plan always covers when its drops are replayed as exact integer stacks
     (Amendment Q correctness fix: the oracle's contract). Tie-breaks: least total surplus, then
     least AP. Deterministic and bounded: the
     scan stops as soon as its run count alone can no longer beat the best plan found.
     Output { plays: [{ questId, questName, recommendLv, runs, mainDropId, isAllDrop }],
              trades: [{ fromId, toId, count }], yields: { [cid] }, farmed: { [cid] },
              surplus: { [cid] }, totalPlays } — totalPlays is null only when nothing can cover
              the deficit. farmed is the plan's runs' raw quest drops, bonus-priced and BEFORE
              any trade — report-only, the figure the Item Receive card prints. trades, yields and
              surplus are the minimum-cover result (Amendment R22, minCoverTrades): the fewest whole
              trades that leave every currency at or above its deficit, the stacks left after executing
              exactly those trades, and the surplus sitting in the bag with them. */
export function farmPlan({
  totals = {},
  held = {},
  bonus = {},
  farm = {},
  trades = [],
  priorityQuestId = null,
  currencyQuest = {},
  currencyIds = null,
  bonusCes = [],
  ceOwned = {},
  ceEquipLimit = Schema.ceEquipLimit.default,
  useAllQuests = false,
}: FarmPlanParams = {}): FarmPlanResult {
  const { deficits, heldSurplus } = planDeficits(totals, held, farm);
  const keys = Object.keys(deficits);
  if (!keys.length || allCovered(deficits)) return emptyFarmPlan(keys);
  const chain = tradeChain(trades);
  const order = cascadeOrder(keys, chain);
  const table: FarmTable = {
    deficits,
    heldSurplus,
    keys,
    bonus: bonus && typeof bonus === "object" ? bonus : {},
    chain,
    order,
    quests: [],
    selection: {},
    currencyIds: currencyIds === null ? keys : currencyIds,
    defaultAllDropId: null,
    topUps: [],
    coveringIds: new Set(),
  };
  const zeroState = cascadeYields(table, {});
  if (!hasShortfall(zeroState.short)) return finishFarmPlan(table, {}, zeroState, {});
  const quests = planQuests(farm, bonus);
  if (!quests.length) return infeasibleFarmPlan();
  const selection = !useAllQuests && currencyQuest && typeof currencyQuest === "object" ? currencyQuest : {};
  const coveringIds = new Set<string>(
    EventShop.allCoveringQuests(farm, currencyIds === null ? keys : currencyIds).map((quest) => String(quest.questId)),
  );
  table.quests = quests;
  table.selection = selection;
  table.defaultAllDropId = EventShop.defaultFarmQuest(farm, currencyIds === null ? keys : currencyIds);
  table.topUps = quests.filter((quest) => !coveringIds.has(String(quest.meta.questId)));
  table.coveringIds = coveringIds;
  const equipLimit = EventShop.clampCeEquipLimit(ceEquipLimit);
  const normalizedCes = normalizeBonusCes(bonusCes, ceOwned, equipLimit);
  const plan = normalizedCes.length
    ? bestCeFarmPlan(table, priorityQuestId, normalizedCes, equipLimit, useAllQuests)
    : bestFarmPlan(table, priorityQuestId, useAllQuests);
  return plan || infeasibleFarmPlan();
}

/* ===...=== Event Shop farm optimizer helpers (domain-private, Amendment L) ===...=== */

/* A shortfall inside this is "covered": 1e-6 units of a currency no human counts. */
const SHORTFALL_EPS = 1e-6;
/* The priority scan never runs past this many base runs. Real event shops price plans in the low
   hundreds; the cap only stops pathological data (a 1-in-a-million drop) from looping for a year.
   shortcut: caps the scan at MAX_PLAN_SCAN base runs, raise it if an event ever needs more. */
const MAX_PLAN_SCAN = 10000;
/* The exact search stops after this many mix evaluations. The reachability prune keeps real events
   bounded — the worst shipped case, 80639 at the buy-all spend, finds its 453-play minimum in
   4.6e6 — and an exhausted budget falls back to the greedy incumbent, never to a worse or partial
   answer.
   shortcut: caps the exact search at MAX_EXACT_SEARCH_NODES mixes; raise it if a real event's
   optimum ever stops being found before the cap. */
const MAX_EXACT_SEARCH_NODES = 10000000;
/* Every shipped figure lands on the 1e-4 currency grid: dropExpected carries 4 decimals and runs,
   needs, trade costs and gets are integers. The optimizer therefore prices every plan in whole
   MICRO-UNITS of this grid — exact integers below 2^53, no float slack anywhere in a coverage or
   trade decision — so an accepted plan covers under the oracle's integer replay by construction,
   not by tolerance. (Amendment Q correctness fix: the old float + eps path let the priority scan
   play a quest the replay excluded and let slack hide micro-shortfalls.) */
const CURRENCY_MICRO = 10000;

/* One figure snapped to the micro grid: the oracle's Math.round(x × 10^4), the same reading of
   the same 4-decimal data. Inputs are count()-clean numbers; junk reads 0 and pays nothing. */
function micro(value: number) {
  return Math.round(count(value) * CURRENCY_MICRO);
}

/* Micro-units back to currency units for the plan's reported figures. */
function unitsOf(microValue: number) {
  return roundPlanFigure(count(microValue) / CURRENCY_MICRO);
}

/* The currencies the plan prices, in micro-units: everything the shop needs money for (totals),
   everything with a best quest, and everything any farm quest drops. Sorted by numeric id so every
   tie-break below walks the same order on every machine. Deficits are snapped to the micro grid
   (the oracle's rounding of the same figures), so every later comparison is exact integer math. */
function planDeficits(
  totals: Record<string, number>,
  held: Record<string, number>,
  farm: EventFarm,
): { deficits: Record<string, number>; heldSurplus: Record<string, number> } {
  const keys = new Set(Object.keys(totals || {}));
  for (const key of Object.keys((farm && farm.best) || {})) keys.add(key);
  for (const quest of (farm && farm.quests) || []) for (const key of Object.keys(quest.drops || {})) keys.add(key);
  const deficits: Record<string, number> = {};
  const heldSurplus: Record<string, number> = {};
  for (const key of [...keys].sort(numericKeys)) {
    const net = micro(count(totals[key]) - count((held || {})[key]));
    deficits[key] = Math.max(0, net);
    heldSurplus[key] = Math.max(0, -net);
  }
  return { deficits, heldSurplus };
}

/* One shipped quest with its bonus-priced per-run rate in micro-units: dropExpected × (num + the
   LINE's bonus), snapped to the grid — the oracle's Math.round(dropExpected × 10^4) × (num + bonus)
   read of the same 4-decimal figure. Cards keep printing the plain dropPerRun float; the snap moves
   nothing they show (2-decimal print) and is exactly what the integer replay credits. */
function planQuests(farm: EventFarm, bonus: Record<string, number>): PlanQuest[] {
  return ((farm && farm.quests) || [])
    .filter((quest) => quest)
    .map((quest) => {
      const rates: Record<string, number> = {};
      for (const [key, drop] of Object.entries(quest.drops || {}))
        rates[key] = micro(EventShop.dropPerRun(drop, bonus[key]));
      return { meta: quest, rates };
    });
}

function numericKeys(a: string, b: string) {
  return Number(a) - Number(b);
}

function allCovered(deficits: Record<string, number>) {
  return Object.values(deficits).every((value) => value <= 0);
}

function emptyFarmPlan(keys: string[]): FarmPlanResult {
  return { plays: [], trades: [], yields: zeroMap(keys), farmed: zeroMap(keys), surplus: zeroMap(keys), totalPlays: 0 };
}

function infeasibleFarmPlan(): FarmPlanResult {
  return { plays: [], trades: [], yields: {}, farmed: {}, surplus: {}, totalPlays: null };
}

function zeroMap(keys: string[]): Record<string, number> {
  const map = {};
  for (const key of keys) map[key] = 0;
  return map;
}

/* The upgrade-trade chain indexed by its SOURCE currency: { [fromKey]: [{ toKey, costMicro,
   getMicro }] }, each source's targets sorted by id. Cost and get are the oracle's × 10^4 products,
   so the cascade's floor division sees the same integers it does. Bad rows (no figures,
   self-conversion) simply never join the chain; a malformed cycle survives in cascadeOrder without
   ever double-spending. */
function tradeChain(trades: EventTrade[]): Record<string, TradeEdge[]> {
  const chain: Record<string, TradeEdge[]> = {};
  for (const trade of Array.isArray(trades) ? trades : []) {
    const fromKey = tradeKey(trade && trade.fromId);
    const toKey = tradeKey(trade && trade.toId);
    if (fromKey === null || toKey === null || fromKey === toKey) continue;
    if (!(count(trade.costAmount) > 0) || !(count(trade.getNum) > 0)) continue;
    const entry = {
      toKey,
      costMicro: count(trade.costAmount) * CURRENCY_MICRO,
      getMicro: count(trade.getNum) * CURRENCY_MICRO,
    };
    (chain[fromKey] = chain[fromKey] || []).push(entry);
  }
  for (const outs of Object.values(chain)) outs.sort((a, b) => Number(a.toKey) - Number(b.toKey));
  return chain;
}

/* Trade ids arrive from event data; a non-numeric one like "__proto__" must never reach the chain
   index, where reading `chain["__proto__"]` returns Object.prototype. Anything that is not a finite
   number becomes a null key and tradeChain skips the trade. */
function tradeKey(id: unknown): string | null {
  if (id === undefined || id === null || id === "") return null;
  return Number.isFinite(Number(id)) ? String(id) : null;
}

/* Apply the whole integer cascade to one farming outcome, in micro-units: settle currencies
   bottom-up through the chain (every source is spent before its target reads the pushed units),
   keep each currency's micro deficit, and push everything else upward as far as the ratio buys —
   the oracle's floor(max(0, free) / cost) on the same integers, so a covered mix never hinges on
   float noise landing above or below a trade boundary. Pushing ALL surplus up is the optimal play:
   each 10:1 conversion turns 10 units of slack into 1, so trading more can only ever lower the
   total surplus the tie-break counts, never hide a shortfall. Returns { final, short, trades } in
   micro-units (trades in whole counts) — short is what farming and trades together still did not
   cover, the search's signal. `table` carries { deficits, chain, keys, order } — the immutable
   inputs of one farmPlan call, all in micro-units. */
export function cascadeYields(table: FarmTable, yields: Record<string, number>): CascadeState {
  const inUnits: Record<string, number> = {};
  const final: Record<string, number> = {};
  const short: Record<string, number> = {};
  const trades: FarmTrade[] = [];
  for (const key of table.order) {
    const avail = count((table.heldSurplus || {})[key]) + count(yields[key]) + count(inUnits[key]);
    let free = avail - count(table.deficits[key]);
    let spent = 0;
    for (const trade of table.chain[key] || []) {
      const times = Math.floor(Math.max(0, free) / trade.costMicro);
      if (times <= 0) continue;
      free -= times * trade.costMicro;
      spent += times * trade.costMicro;
      inUnits[trade.toKey] = count(inUnits[trade.toKey]) + times * trade.getMicro;
      trades.push({ fromId: Number(key), toId: Number(trade.toKey), count: times });
    }
    final[key] = avail - spent;
    short[key] = Math.max(0, count(table.deficits[key]) - final[key]);
  }
  return { final, short, trades };
}

/* Bottom-up chain order via Kahn's algorithm, ids ascending at every choice point. A cyclic trade
   graph (invalid data the validator rejects) leaves its cycle nodes for last, where inbound units
   are simply lost — an uncovered shortfall, never a wrongly counted surplus. */
function cascadeOrder(keys: string[], chain: Record<string, TradeEdge[]>): string[] {
  const indegree: Record<string, number> = {};
  const nodes = new Set(keys);
  for (const [fromKey, outs] of Object.entries(chain)) {
    nodes.add(fromKey);
    for (const out of outs) {
      nodes.add(out.toKey);
      indegree[out.toKey] = count(indegree[out.toKey]) + 1;
    }
  }
  const all = [...nodes].sort(numericKeys);
  const queue: string[] = all.filter((key) => !indegree[key]);
  const queued = new Set(queue);
  const order: string[] = [];
  while (queue.length) {
    const key = queue.shift()!;
    order.push(key);
    for (const out of chain[key] || []) {
      indegree[out.toKey] -= 1;
      if (!queued.has(out.toKey) && indegree[out.toKey] <= 0) {
        queued.add(out.toKey);
        queue.push(out.toKey);
        queue.sort(numericKeys);
      }
    }
  }
  for (const key of all) if (!order.includes(key)) order.push(key);
  return order;
}

/* ===...=== Minimum-cover trades (Amendment R22) ===...=== */

/* What the plan REPORTS as trades: the minimum whole trades that leave every currency at or above its
   deficit — the owner's "only minimum trades to cover", not the cascade's full sweep of the surplus.
   The search keeps pricing coverage with the whole cascade (trading all surplus up is what makes a play
   count provably minimal); only the finished plan is trimmed, so plays, totalPlays and the minimum-play
   guarantee are exactly what the oracle audits.
   Algorithm: seed the chain's rows with that full cascade (every caller reaches this only after the
   cascade left nothing short), then walk the rows from the TOP of the chain down and drop from each row
   the trades its destination can spare. Dropping x trades on one row hands x×costMicro back to its
   source and takes x×getMicro off its destination alone — no other currency's stack moves — so the
   removable number is floor(slack / getMicro) with slack = destination stack − deficit. Coverage
   survives every step (the destination is never taken below its deficit, the source only gains) and on a
   chain the top row lands on exactly ceil(need / get): pie 195.2456 short of 5000 → 196 donut→pie
   trades, not the 202 the cascade makes, and the donut that frees then empties cookie→donut. Whole
   micro-units throughout, no float slack; stale or invalid rows never join the chain (tradeChain).
   shortcut: one property this does not chase — a branching chain (several sources into one currency) is
   trimmed row by row, so its trade count can sit above the true global minimum. Shipped events are
   linear bronze→silver→gold chains, where each row lands on its own exact minimum. */
function minCoverTrades(
  rawYieldsMicro: Record<string, number>,
  deficitsMicro: Record<string, number>,
  chain: Record<string, TradeEdge[]>,
  order: string[],
  heldSurplusMicro: Record<string, number> = {},
): { trades: FarmTrade[]; final: Record<string, number> } {
  const rows = tradeRows(chain, order);
  if (!rows.length) return { trades: [], final: stacksAfter([], rawYieldsMicro, order, heldSurplusMicro) };
  spendSurplusUpChain(rawYieldsMicro, deficitsMicro, rows, heldSurplusMicro);
  if (rows.every((row) => row.count <= 0)) {
    return { trades: [], final: stacksAfter([], rawYieldsMicro, order, heldSurplusMicro) };
  }
  const final = stacksAfter(rows, rawYieldsMicro, order, heldSurplusMicro);
  for (let index = rows.length - 1; index >= 0; index--) trimRowToCover(rows[index], final, deficitsMicro);
  return { trades: keptTrades(rows), final };
}

/* Every trade row the chain offers, in the order cascadeYields spends them: sources bottom-up, each
   source's targets id ascending. Working copies — the minimum-cover pass counts trades on them, so a
   shop that lists one pair twice still prices each row on its own figures. */
function tradeRows(chain: Record<string, TradeEdge[]>, order: string[]): TradeRow[] {
  const rows: TradeRow[] = [];
  for (const key of order) for (const entry of chain[key] || []) rows.push({ ...entry, fromKey: key, count: 0 });
  return rows;
}

/* Seed each row with the full cascade: every unit above a deficit pushed up the chain, the same
   floor(max(0, free) / costMicro) walk cascadeYields applies and the search's cascadeArrays already
   twins. A plan reaches the trim only after that cascade covered, so these rows are a covering set. */
export function spendSurplusUpChain(
  rawYieldsMicro: Record<string, number>,
  deficitsMicro: Record<string, number>,
  rows: TradeRow[],
  heldSurplusMicro: Record<string, number> = {},
): void {
  const free: Record<string, number> = {};
  const pushed: Record<string, number> = {};
  for (const row of rows) {
    if (free[row.fromKey] === undefined)
      free[row.fromKey] =
        count(heldSurplusMicro[row.fromKey]) +
        count(rawYieldsMicro[row.fromKey]) +
        count(pushed[row.fromKey]) -
        count(deficitsMicro[row.fromKey]);
    row.count = Math.floor(Math.max(0, free[row.fromKey]) / row.costMicro);
    free[row.fromKey] -= row.count * row.costMicro;
    pushed[row.toKey] = count(pushed[row.toKey]) + row.count * row.getMicro;
  }
}

/* Execute the rows: every node ends with what it dropped plus everything that arrived, minus what its
   own trades cost — all in micro units, so the figure is the sum of one trade list, never a re-run of
   the cascade. Rows run bottom-up, so a node's arrivals come from rows that trade before its own spend,
   and a covered node (stack ≥ deficit ≥ 0) has the items to pay for the trades it makes. */
function stacksAfter(
  rows: TradeRow[],
  rawYieldsMicro: Record<string, number>,
  order: string[],
  heldSurplusMicro: Record<string, number> = {},
): Record<string, number> {
  const stacks: Record<string, number> = {};
  for (const key of order) stacks[key] = count(heldSurplusMicro[key]) + count(rawYieldsMicro[key]);
  for (const row of rows) stacks[row.toKey] = count(stacks[row.toKey]) + row.count * row.getMicro;
  for (const row of rows) stacks[row.fromKey] -= row.count * row.costMicro;
  return stacks;
}

/* Drop the trades the destination can spare: its own surplus above the deficit, in whole trades. The
   freed cost returns to the source's stack, so the surplus the cascade sent up stays in the bag. */
function trimRowToCover(row: TradeRow, final: Record<string, number>, deficitsMicro: Record<string, number>) {
  const slack = count(final[row.toKey]) - count(deficitsMicro[row.toKey]);
  const removable = Math.min(row.count, Math.floor(Math.max(0, slack) / row.getMicro));
  if (removable <= 0) return;
  row.count -= removable;
  final[row.toKey] -= removable * row.getMicro;
  final[row.fromKey] = count(final[row.fromKey]) + removable * row.costMicro;
}

/* The rows the trim left with trades, in the cascade's order, in the shape the results card resolves
   against the shop's ratios: { fromId, toId, count }. */
function keptTrades(rows: TradeRow[]): FarmTrade[] {
  return rows
    .filter((row) => row.count > 0)
    .map((row) => ({ fromId: Number(row.fromKey), toId: Number(row.toKey), count: row.count }));
}

/* One full greedy walk over the selected quest pool: repeatedly farm the widest remaining
   post-cascade shortfall with that currency's selected quest (or best dropper in the pool) until
   nothing is short. */
function greedyFarmPlan(
  table: FarmTable,
  pool: PlanQuest[],
  ceCombosByQuestId: Map<string, CeComboItem[]> | null = null,
): FarmPlanResult | null {
  const seed = greedyCandidate(table, pool);
  return seed ? finishFarmPlan(table, seed.runs, seed.state, seed.rawYields, ceCombosByQuestId) : null;
}

function greedyCandidate(table: FarmTable, pool: PlanQuest[]): GreedyState | null {
  return greedyFromStart(table, pool, { runs: {}, rawYields: {}, totalPlays: 0, apTotal: 0 });
}

function greedyFromStart(table: FarmTable, pool: PlanQuest[], start: GreedyStart): GreedyState | null {
  const runs: Record<string, number> = { ...start.runs };
  const rawYields: Record<string, number> = { ...start.rawYields };
  let totalPlays = start.totalPlays;
  let apTotal = start.apTotal;
  for (let guard = table.keys.length + 1; guard > 0; guard--) {
    const state = cascadeYields(table, rawYields);
    if (!hasShortfall(state.short)) {
      const cascadeSurplus = roundSurplus(state.final, table.deficits, table.keys);
      return { runs, state, rawYields, totalPlays, cascadeSurplus, apTotal };
    }
    const target = widestShortfall(state.short, table.keys)!;
    const options = pool.filter((quest) => count(quest.rates[target]) > 0);
    if (!options.length) return null;
    const pick = topUpQuest(options, target, table.selection[target]);
    const id = String(pick.meta.questId);
    const added = Math.max(1, Math.ceil(state.short[target] / pick.rates[target]));
    runs[id] = count(runs[id]) + added;
    addQuestYields(rawYields, pick, added);
    totalPlays += added;
    apTotal += added * count(pick.meta.ap);
  }
  return null;
}

function addQuestYields(yields: Record<string, number>, quest: PlanQuest, runsOfQuest: number): void {
  for (const [key, rate] of Object.entries(quest.rates)) {
    yields[key] = count(yields[key]) + runsOfQuest * rate;
  }
}

/* Shortfalls are micro integers: any positive one is real — there is no float noise left for an
   epsilon to hide. */
function hasShortfall(short: Record<string, number>): boolean {
  return Object.values(short).some((value) => value > 0);
}

/* The widest shortfall is the currency the next runs should chase — the plan's "largest remaining
   deficit first". Ties go to the lower currency id so the walk is deterministic. */
function widestShortfall(short: Record<string, number>, keys: string[]): string | null {
  let best: string | null = null;
  for (const key of keys) {
    const value = count(short[key]);
    if (value <= 0) continue;
    if (best === null) {
      best = key;
      continue;
    }
    const current = count(short[best]);
    const smallerId = Number(key) < Number(best);
    if (value > current || (value === current && smallerId)) best = key;
  }
  return best;
}

function bestRateQuest(
  options: PlanQuest[],
  target: string,
  rateOf: (quest: PlanQuest, key: string) => number = defaultRateOf,
): PlanQuest {
  return options.reduce((a, b) => {
    const rateA = rateOf(a, target);
    const rateB = rateOf(b, target);
    if (rateA !== rateB) return rateA > rateB ? a : b;
    return a.meta.questId <= b.meta.questId ? a : b;
  });
}

function defaultRateOf(quest: PlanQuest, key: string): number {
  return count(quest.rates[key]);
}

/* The quest a currency's shortfall farms with (Amendment M6): that currency's selected quest while
   the usable candidates still carry it, else the best rate among them. Neither the priority quest
   nor an all-covering quest is ever a candidate — the scan prices every use of the priority quest
   through its run count, and card-4 quests are excluded from top-ups altogether (Amendment N2), so
   a selection naming one of them falls back exactly as an absent one does. */
function topUpQuest(
  options: PlanQuest[],
  target: string,
  selectedId: number | string | null | undefined,
  rateOf: (quest: PlanQuest, key: string) => number = defaultRateOf,
): PlanQuest {
  const chosen =
    selectedId === null || selectedId === undefined
      ? null
      : options.find((quest) => String(quest.meta.questId) === String(selectedId));
  return chosen || bestRateQuest(options, target, rateOf);
}

function sumYields(runs: Record<string, number>, quests: PlanQuest[]): Record<string, number> {
  const yields: Record<string, number> = {};
  for (const quest of quests) {
    const runsOfQuest = count(runs[String(quest.meta.questId)]);
    if (runsOfQuest <= 0) continue;
    for (const [key, rate] of Object.entries(quest.rates)) yields[key] = count(yields[key]) + runsOfQuest * rate;
  }
  return yields;
}

/* Assemble one feasible plan. Internal figures are micro-units; the reported yields, farmed and
   surplus convert back to currency units. `state` is the FULL cascade the search priced coverage with;
   the reported trades, yields and surplus come from minCoverTrades over the same raw drops, so the card
   lists the minimum trades that cover each shortfall (Amendment R22) while `farmed` stays the raw drops.
   Two search-only figures ride along NON-ENUMERABLE so the tie-breaks keep pricing the plan exactly as
   the full cascade did — AP, and the cascade's own surplus (plan.surplus is what the player is shown,
   and must not steer which equal-run plan wins) — neither shows up in deepEqual, JSON, or the frozen
   output shape. */
function finishFarmPlan(
  table: FarmTable,
  runs: Record<string, number>,
  state: CascadeState,
  rawYields: Record<string, number> = sumYields(runs, table.quests),
  ceCombosByQuestId: Map<string, CeComboItem[]> | null = null,
): FarmPlanResult {
  const cover = minCoverTrades(rawYields, table.deficits, table.chain, table.order, table.heldSurplus);
  const plan: FarmPlanResult = {
    plays: playsFromRuns(runs, table.quests, table.keys, ceCombosByQuestId),
    trades: cover.trades,
    yields: roundMap(cover.final, table.keys),
    farmed: roundMap(rawYields, table.keys),
    surplus: roundSurplus(cover.final, table.deficits, table.keys),
    totalPlays: Object.values(runs).reduce((sum, value) => sum + count(value), 0),
  };
  Object.defineProperty(plan, "apTotal", { value: runsAp(runs, table.quests), enumerable: false });
  const cascadeSurplus = roundSurplus(state.final, table.deficits, table.keys);
  Object.defineProperty(plan, "cascadeSurplus", { value: cascadeSurplus, enumerable: false });
  return plan;
}

function roundMap(finalMicro: Record<string, number>, keys: string[]): Record<string, number> {
  const yields: Record<string, number> = {};
  for (const key of keys) yields[key] = unitsOf(finalMicro[key]);
  return yields;
}

/* surplus = final − deficit per currency, in whole micro-units until the print conversion — an
   exact integer gap can be negative on paper only when the mix genuinely is short. */
function roundSurplus(
  finalMicro: Record<string, number>,
  deficitsMicro: Record<string, number>,
  keys: string[],
): Record<string, number> {
  const surplus: Record<string, number> = {};
  for (const key of keys) surplus[key] = Math.max(0, unitsOf(count(finalMicro[key]) - count(deficitsMicro[key])));
  return surplus;
}

/* Plan figures are shown to two decimals; keeping raw search floats would only let 1e-12 noise flip
   a tie-break. */
function roundPlanFigure(value: number): number {
  return Math.round(value * 1e6) / 1e6;
}

function runsAp(runs: Record<string, number>, quests: PlanQuest[]): number {
  return quests.reduce((sum, quest) => sum + count(runs[String(quest.meta.questId)]) * count(quest.meta.ap), 0);
}

/* "Quests to Play": most-ridden first, ties by quest id, each row carrying what the results card
   needs — the quest's own data-module figures, its run count, its main-drop currency (highest
   dropExpected×num on the plain figures, ties to the lower id) and whether it drops every shop
   currency (three icons, not one). */
function playsFromRuns(
  runs: Record<string, number>,
  quests: PlanQuest[],
  keys: string[],
  ceCombosByQuestId: Map<string, CeComboItem[]> | null = null,
): FarmPlay[] {
  return quests
    .filter((quest) => count(runs[String(quest.meta.questId)]) > 0)
    .map((quest) => ({
      questId: quest.meta.questId,
      questName: quest.meta.questName,
      recommendLv: quest.meta.recommendLv,
      runs: count(runs[String(quest.meta.questId)]),
      mainDropId: mainDropCurrencyId(quest),
      isAllDrop: keys.every((key) => Object.hasOwn(quest.rates, key)),
      ceCombo: (ceCombosByQuestId && ceCombosByQuestId.get(String(quest.meta.questId))) || [],
    }))
    .sort((a, b) => b.runs - a.runs || a.questId - b.questId);
}

function currencyPoolPick(
  table: FarmTable,
  key: string,
  rateOf: (quest: PlanQuest, key: string) => number = defaultRateOf,
): PlanQuest | null {
  const topUpOptions = table.topUps.filter((quest) => rateOf(quest, key) > 0);
  const options = topUpOptions.length ? topUpOptions : table.quests.filter((quest) => rateOf(quest, key) > 0);
  if (!options.length) return null;
  const selectedId = table.selection[key];
  if (selectedId !== null && selectedId !== undefined) {
    const chosen = options.find((quest) => String(quest.meta.questId) === String(selectedId));
    if (chosen) return chosen;
  }
  const mainTopUps = topUpOptions.filter((quest) => isMainDrop(quest.meta, key, table.currencyIds));
  return bestRateQuest(mainTopUps.length ? mainTopUps : options, key, rateOf);
}

/* Best farm plan over the user's selected quests across the currency cards and optional all-drop
   card: compute the greedy incumbent over that selected pool, then run exact search bounded by it. */
function bestFarmPlan(
  table: FarmTable,
  priorityQuestId: number | string | null,
  useAllQuests = false,
): FarmPlanResult | null {
  const candidatePool = useAllQuests ? table.quests : selectedPool(table, priorityQuestId);
  const pool = nondominatedQuests(candidatePool);
  return bestFarmPlanForPool(table, pool);
}

const LARGE_POOL_EXACT_NODES = 400000;

function bestFarmPlanForPool(
  table: FarmTable,
  pool: PlanQuest[],
  ceCombosByQuestId: Map<string, CeComboItem[]> | null = null,
): FarmPlanResult | null {
  if (!pool.length) return null;
  const greedy = greedyFarmPlan(table, pool, ceCombosByQuestId);
  if (pool.length <= 4) {
    return betterPlan(greedy, exactFarmPlan(table, pool, greedy, ceCombosByQuestId));
  }
  const lpSeed = lpSeedCandidate(table, pool, 0, ceCombosByQuestId);
  const incumbent = betterPlan(greedy, lpSeed.plan);
  return betterPlan(
    incumbent,
    exactFarmPlan(table, pool, incumbent, ceCombosByQuestId, lpSeed.lpLb, LARGE_POOL_EXACT_NODES),
  );
}

function selectedPool(table: FarmTable, priorityQuestId: number | string | null): PlanQuest[] {
  const picked = new Set<PlanQuest>();
  for (const key of table.keys) {
    if (table.deficits[key] <= 0) continue;
    const quest = selectedCurrencyQuest(table, key);
    if (quest) picked.add(quest);
  }
  const allDrop = selectedAllDropQuest(table, priorityQuestId);
  if (allDrop) picked.add(allDrop);
  return table.quests.filter((quest) => picked.has(quest));
}

function selectedCurrencyQuest(table: FarmTable, key: string): PlanQuest | null {
  return currencyPoolPick(table, key, defaultRateOf);
}

function selectedAllDropQuest(table: FarmTable, priorityQuestId: number | string | null): PlanQuest | null {
  const id = priorityQuestId !== null && priorityQuestId !== undefined ? priorityQuestId : table.defaultAllDropId;
  if (id === null || id === undefined) return null;
  return table.quests.find((quest) => String(quest.meta.questId) === String(id)) || null;
}

/* Exact minimum-play search over the user-selected quest pool, tie-broken by least surplus then least AP. */
function exactFarmPlan(
  table: FarmTable,
  pool: PlanQuest[],
  incumbent: FarmPlanResult | null,
  ceCombosByQuestId: Map<string, CeComboItem[]> | null = null,
  minTotalHint = 0,
  maxSearchNodes = MAX_EXACT_SEARCH_NODES,
): FarmPlanResult | null {
  const kernel = buildExactKernel(table, pool);
  const bound = incumbent && incumbent.totalPlays !== null ? incumbent.totalPlays : MAX_PLAN_SCAN;
  const minTotal = Math.max(minTotalHint || 0, minExactTotal(kernel, bound));
  const budget = { nodes: maxSearchNodes };
  for (let total = minTotal; total <= bound; total++) {
    if (!hopelessMix(kernel, 0, total, kernel.zeroYields, null)) {
      const best = searchExactTotal(kernel, total, budget);
      if (best) return finishExactPlan(table, pool, best, ceCombosByQuestId);
    }
    if (budget.nodes <= 0) return null;
  }
  return null;
}

function minExactTotal(kernel: ExactKernel, bound: number): number {
  let lo = 0;
  const cBest = kernel.cSuffixBest[0];
  for (let c = 0; c < kernel.cTargets.length; c++) {
    const rate = cBest[c];
    if (rate <= 0) return bound + 1;
    lo = Math.max(lo, Math.ceil(kernel.cTargets[c] / rate));
  }
  return lo;
}

/* A quest fully replayed by another (one at no more AP paying at least as much for everything the
   other pays, and more for at least one line) can never lower the minimum play count: every run of
   it swappable for a run of the replacer, and the cascade is monotone in yields. Same rule and
   order as the oracle's pool filter, so the searched space and its tie-broken winner match. */
function nondominatedQuests(pool: PlanQuest[]): PlanQuest[] {
  return pool.filter((b) => positiveRateKeys(b).length > 0 && !pool.some((a) => a !== b && dominatesQuest(a, b)));
}

function dominatesQuest(a: PlanQuest, b: PlanQuest): boolean {
  if (count(a.meta.ap) > count(b.meta.ap)) return false;
  const keysB = positiveRateKeys(b);
  if (!keysB.every((key) => count(a.rates[key]) >= b.rates[key])) return false;
  return keysB.some((key) => count(a.rates[key]) > b.rates[key]) || positiveRateKeys(a).length > keysB.length;
}

function positiveRateKeys(quest: PlanQuest): string[] {
  return Object.keys(quest.rates).filter((key) => count(quest.rates[key]) > 0);
}

/* One priced total: every composition of `total` runs across the pool, the front rows counted down
   and the last row absorbing the rest — the oracle's walk order — keeping the least-surplus,
   then least-AP covering mix. Each evaluated mix costs one budget node. */
function searchExactTotal(
  kernel: ExactKernel,
  total: number,
  budget: SearchBudget,
  baseState: FixedBaseState | null = null,
): MixResult | null {
  const rowCount = kernel.rates.length;
  const yields = baseState ? baseState.yields.slice() : kernel.zeroYields.slice();
  const cYields = baseState ? baseState.cYields.slice() : kernel.cTargets.map(() => 0);
  const runs = baseState ? baseState.runs.slice() : kernel.rates.map(() => 0);
  const offset = baseState ? 1 : 0;
  const remainingTotal = baseState ? total - baseState.fixedCount : total;
  if (remainingTotal < 0) return null;
  let best: MixResult | null = null;
  const bounds: [number, number] = [0, 0];
  const walk = (row: number, left: number) => {
    if (row === rowCount - 1) {
      best = leafMix(kernel, yields, runs, row, left, budget, offset, best);
      return;
    }
    if (!rowValueBoundsInto(kernel, cYields, row, left, bounds)) return;
    const lo = bounds[0];
    const hi = bounds[1];
    for (let value = hi; value >= lo && budget.nodes > 0; value--) {
      runs[row] = offset + value;
      applyRow(kernel, yields, cYields, row, value, 1);
      if (!hopelessMix(kernel, row + 1, left - value, yields, cYields)) walk(row + 1, left - value);
      applyRow(kernel, yields, cYields, row, value, -1);
      runs[row] = offset;
    }
  };
  walk(0, remainingTotal);
  return best;
}

function rowValueBoundsInto(
  kernel: ExactKernel,
  cYields: number[],
  row: number,
  left: number,
  out: [number, number],
): boolean {
  let lo = 0;
  let hi = left;
  const rateA = kernel.cRates[row];
  const rateB = kernel.cSuffixBest[row + 1];
  const targets = kernel.cTargets;
  for (let c = 0; c < targets.length && lo <= hi; c++) {
    const need = targets[c] - cYields[c] - left * rateB[c];
    const diff = rateA[c] - rateB[c];
    if (diff > 0) {
      if (need > 0) lo = Math.max(lo, Math.ceil(need / diff));
    } else if (diff < 0) {
      if (need > 0) return false;
      hi = Math.min(hi, Math.floor(-need / -diff));
    } else if (need > 0) {
      return false;
    }
  }
  out[0] = lo;
  out[1] = hi;
  return lo <= hi;
}

/* One priced leaf: fold the last row's runs into the running yields, charge one budget node, and
   update `best` in place. The tie-break is the shared betterPlan rule at one fixed total — least
   surplus first (micro integers — exact, so the oracle's ±0.5-micro noise window is a plain strict
   <), least AP next, and the mix reached first keeps its tie (a leaf replaces only on a strict win).
   `best` in / `best` out keeps the walk allocation-free: a losing leaf never copies its runs, never
   builds a record, and never spends the AP loop. */
function leafMix(
  kernel: ExactKernel,
  yields: number[],
  runs: number[],
  row: number,
  left: number,
  budget: SearchBudget,
  offset: number,
  best: MixResult | null,
): MixResult | null {
  runs[row] = offset + left;
  const base = kernel.rates[row];
  for (let position = 0; position < yields.length; position++) yields[position] += left * base[position];
  budget.nodes -= 1;
  const surplus = cascadeArrays(kernel, yields);
  let next: MixResult | null = best;
  if (surplus !== null && (best === null || surplus <= best.surplus)) {
    let ap = 0;
    for (let position = 0; position < runs.length; position++) ap += runs[position] * kernel.ap[position];
    if (best === null || surplus < best.surplus || ap < best.ap) next = { runs: runs.slice(), surplus, ap };
  }
  for (let position = 0; position < yields.length; position++) yields[position] -= left * base[position];
  runs[row] = offset;
  return next;
}

function applyRow(
  kernel: ExactKernel,
  yields: number[],
  cYields: number[],
  row: number,
  value: number,
  sign: number,
): void {
  const delta = sign * value;
  const base = kernel.rates[row];
  for (let position = 0; position < yields.length; position++) yields[position] += delta * base[position];
  const cBase = kernel.cRates[row];
  for (let c = 0; c < cYields.length; c++) cYields[c] += delta * cBase[c];
}

/* Is a partial mix hopeless? Either a dual-cone trade-ratio inequality cannot be reached with the
   best remaining rates, or some currency deficit exceeds what reachable upstream sources can deliver. */
function hopelessMix(
  kernel: ExactKernel,
  row: number,
  remaining: number,
  yields: number[],
  cYields: number[] | null,
): boolean {
  const cBest = kernel.cSuffixBest[row];
  const targets = kernel.cTargets;
  for (let c = 0; c < targets.length; c++) {
    const cur = cYields ? cYields[c] : 0;
    if (cur + remaining * cBest[c] < targets[c]) return true;
  }
  const best = kernel.suffixBest[row];
  for (let position = 0; position < kernel.deficits.length; position++) {
    const deficit = kernel.deficits[position];
    if (deficit <= 0) continue;
    let reachable = 0;
    const sources = kernel.upstream[position];
    for (let i = 0; i < sources.length; i++) {
      const source = sources[i];
      reachable += yields[source] + remaining * best[source];
    }
    if (reachable < deficit) return true;
  }
  return false;
}

/* Assemble the winning mix through the SHARED machinery (cascadeYields, finishFarmPlan) — the
   search's array twin only decides which mix wins, never what the plan reports. If the shared
   cascade sees a shortfall the twin somehow missed, the mix does not ship: greedy stays the
   answer rather than an unproven plan. */
function finishExactPlan(
  table: FarmTable,
  pool: PlanQuest[],
  best: MixResult,
  ceCombosByQuestId: Map<string, CeComboItem[]> | null = null,
): FarmPlanResult | null {
  const runs = {};
  pool.forEach((quest, row) => {
    if (best.runs[row] > 0) runs[String(quest.meta.questId)] = best.runs[row];
  });
  const rawYields = sumYields(runs, pool);
  const state = cascadeYields(table, rawYields);
  if (hasShortfall(state.short)) return null;
  return finishFarmPlan(table, runs, state, rawYields, ceCombosByQuestId);
}

/* The search kernel: the table's cascade expressed over indexed arrays in the shared node order.
   Same per-node math as cascadeYields (micro floor division, spend-up-the-chain), minus the object
   churn, because one mix is evaluated per node. Table-invariant data lives in ExactKernelBase so
   CE branch-and-bound leaves build kernels without redoing constraint or upstream graph work. */
function buildExactKernelBase(table: FarmTable): ExactKernelBase {
  const nodes = table.order;
  const indexOf = new Map<string, number>(nodes.map((key, position) => [key, position]));
  const edges: KernelEdge[][] = nodes.map((key) =>
    (table.chain[key] || []).map((trade) => ({
      to: indexOf.get(trade.toKey)!,
      cost: trade.costMicro,
      get: trade.getMicro,
    })),
  );
  const deficits = nodes.map((key) => count(table.deficits[key]));
  const heldSurplus = nodes.map((key) => count((table.heldSurplus || {})[key]));
  const netDeficits = deficits.map((deficit, index) => deficit - heldSurplus[index]);
  const { weightsList, cTargets } = buildConstraintWeights(nodes, edges, netDeficits);
  return {
    nodes,
    zeroYields: heldSurplus,
    deficits,
    inflow: new Array(nodes.length).fill(0),
    final: new Array(nodes.length).fill(0),
    edges,
    upstream: buildUpstream(nodes, edges),
    weightsList,
    cTargets,
    surplusPositions: table.keys.map((key) => indexOf.get(key)!),
  };
}

function projectRowConstraints(rowRates: number[], weightsList: number[][]): number[] {
  const cCount = weightsList.length;
  const out = new Array<number>(cCount);
  const n = rowRates.length;
  for (let c = 0; c < cCount; c++) {
    const w = weightsList[c];
    let sum = 0;
    for (let i = 0; i < n; i++) sum += w[i] * rowRates[i];
    out[c] = sum;
  }
  return out;
}

function buildExactKernel(table: FarmTable, pool: PlanQuest[]): ExactKernel {
  const base = buildExactKernelBase(table);
  const rates = pool.map((quest) => base.nodes.map((key) => count(quest.rates[key])));
  const cRates = rates.map((rowRates) => projectRowConstraints(rowRates, base.weightsList));
  return {
    nodes: base.nodes,
    zeroYields: base.zeroYields,
    deficits: base.deficits,
    inflow: base.inflow,
    final: base.final,
    edges: base.edges,
    rates,
    ap: pool.map((quest) => count(quest.meta.ap)),
    suffixBest: buildSuffixBest(rates, base.nodes.length),
    upstream: base.upstream,
    cTargets: base.cTargets,
    cRates,
    cSuffixBest: buildSuffixBest(cRates, base.cTargets.length),
    surplusPositions: base.surplusPositions,
  };
}

function buildExactKernelFromCtx(ctx: CeLpContext, fixedPairs: FixedPair[]): ExactKernel {
  const base = ctx.kernelBase;
  const len = fixedPairs.length;
  const rates = new Array<number[]>(len);
  const cRates = new Array<number[]>(len);
  const ap = new Array<number>(len);
  for (let i = 0; i < len; i++) {
    const { qi, ci } = fixedPairs[i];
    rates[i] = ctx.kernelRates[qi][ci];
    cRates[i] = ctx.kernelCRates[qi][ci];
    ap[i] = ctx.questAp[qi];
  }
  return {
    nodes: base.nodes,
    zeroYields: base.zeroYields,
    deficits: base.deficits,
    inflow: base.inflow,
    final: base.final,
    edges: base.edges,
    rates,
    ap,
    suffixBest: buildSuffixBest(rates, base.nodes.length),
    upstream: base.upstream,
    cTargets: base.cTargets,
    cRates,
    cSuffixBest: buildSuffixBest(cRates, base.cTargets.length),
    surplusPositions: base.surplusPositions,
  };
}

const CONSTRAINT_SCALE = 1000;
const MAX_CONSTRAINT_NODES = 6;
const SAFE_TARGET_LIMIT = Math.floor(Number.MAX_SAFE_INTEGER / 8);

function gcdPair(a: number, b: number): number {
  let x = Math.abs(a);
  let y = Math.abs(b);
  while (y !== 0) {
    const t = x % y;
    x = y;
    y = t;
  }
  return x;
}

function buildConstraintWeights(
  nodes: string[],
  edges: KernelEdge[][],
  deficits: number[],
): { weightsList: number[][]; cTargets: number[] } {
  const n = nodes.length;
  const limit = 1 << Math.min(n, MAX_CONSTRAINT_NODES);
  const seen = new Set<string>();
  const weightsList: number[][] = [];
  const cTargets: number[] = [];
  for (let mask = 1; mask < limit; mask++) {
    const w = new Array(n).fill(0);
    for (let i = 0; i < n && i < MAX_CONSTRAINT_NODES; i++) {
      if (mask & (1 << i)) w[i] = CONSTRAINT_SCALE;
    }
    for (let u = n - 1; u >= 0; u--) {
      for (const edge of edges[u]) {
        if (edge.to > u && w[edge.to] > 0) {
          const req = Math.ceil((w[edge.to] * edge.get) / edge.cost);
          if (req > w[u]) w[u] = req;
        }
      }
    }
    const g = w.reduce((acc, val) => (val > 0 ? gcdPair(acc, val) : acc), 0);
    if (g <= 0) continue;
    for (let i = 0; i < n; i++) w[i] = Math.round(w[i] / g);
    const sig = w.join(",");
    if (seen.has(sig)) continue;
    seen.add(sig);
    let target = 0;
    for (let i = 0; i < n; i++) target += w[i] * deficits[i];
    if (target <= 0 || target > SAFE_TARGET_LIMIT) continue;
    weightsList.push(w);
    cTargets.push(target);
  }
  return { weightsList, cTargets };
}

/* suffixBest[row] = the best per-run rate per currency among pool rows row..end — the spare-run
   bound hopelessMix spends. */
function buildSuffixBest(rates: number[][], nodeCount: number): number[][] {
  const len = rates.length;
  const suffix = new Array<number[]>(len + 1);
  suffix[len] = new Array(nodeCount).fill(0);
  for (let row = len - 1; row >= 0; row--) {
    const next = suffix[row + 1];
    const cur = rates[row];
    const arr = new Array<number>(nodeCount);
    for (let position = 0; position < nodeCount; position++) {
      arr[position] = cur[position] > next[position] ? cur[position] : next[position];
    }
    suffix[row] = arr;
  }
  return suffix;
}

/* Everything that can end up AT a currency through the trade chain, itself included — the
   upstream set the reachability bound converts at full value. */
function buildUpstream(nodes: string[], edges: KernelEdge[][]): number[][] {
  return nodes.map((_, position) => {
    const set = new Set([position]);
    let grew = true;
    while (grew) {
      grew = false;
      edges.forEach((list, source) => {
        if (set.has(source)) return;
        for (const edge of list) {
          if (set.has(edge.to)) {
            set.add(source);
            grew = true;
            break;
          }
        }
      });
    }
    return [...set];
  });
}

/* The twin cascade over the yields vector, all in micro integers: settle nodes in table order,
   trading every unit above the deficit up the chain. Returns the summed surplus of the table's own
   currencies, or null when any node is left short — an exact integer gap, no tolerance, so a mix
   this accepts is a mix the oracle's integer replay covers. */
function cascadeArrays(kernel: ExactKernel, yields: number[]): number | null {
  cascadeIntoArrays(kernel, yields);
  const { deficits, final, surplusPositions } = kernel;
  for (let position = 0; position < deficits.length; position++) {
    if (final[position] < deficits[position]) return null;
  }
  let surplus = 0;
  for (let i = 0; i < surplusPositions.length; i++) {
    const position = surplusPositions[i];
    surplus += Math.max(0, final[position] - deficits[position]);
  }
  return surplus;
}

function cascadeIntoArrays(kernel: ExactKernel, yields: number[]): void {
  const inflow = kernel.inflow.fill(0);
  for (let position = 0; position < kernel.nodes.length; position++) {
    const avail = yields[position] + inflow[position];
    let free = avail - kernel.deficits[position];
    let spent = 0;
    for (const edge of kernel.edges[position]) {
      const times = Math.floor(Math.max(0, free) / edge.cost);
      if (times <= 0) continue;
      free -= times * edge.cost;
      spent += times * edge.cost;
      inflow[edge.to] += times * edge.get;
    }
    kernel.final[position] = avail - spent;
  }
}

/* The winner among equal-cost plans: fewer total plays first, then less total surplus, then less AP.
   A candidate that failed to cover anything never displaces a plan that did. The surplus compared is the
   FULL cascade's (Amendment R22 moved the reported plan.surplus to the minimum-cover figures; the search
   tie-break stays the cascade's, or equal-run plans would re-rank and every pinned play vector could
   move). */
function betterPlan(current: FarmPlanResult | null, candidate: FarmPlanResult | null): FarmPlanResult | null {
  if (!candidate) return current;
  if (!current) return candidate;
  if (candidate.totalPlays !== current.totalPlays)
    return candidate.totalPlays! < current.totalPlays! ? candidate : current;
  const surplusDiff = surplusSum(tieBreakSurplus(candidate)) - surplusSum(tieBreakSurplus(current));
  if (Math.abs(surplusDiff) > SHORTFALL_EPS) return surplusDiff < 0 ? candidate : current;
  return (candidate.apTotal || 0) < (current.apTotal || 0) ? candidate : current;
}

/* The figure betterPlan ranks on: the search's own cascade surplus, falling back to the reported one for
   any plan the optimizer assembled without it (empty and infeasible plans never enter the ranking). */
function tieBreakSurplus(plan: FarmPlanResult): Record<string, number> {
  return plan.cascadeSurplus || plan.surplus;
}

function surplusSum(surplus: Record<string, number>): number {
  return Object.values(surplus).reduce((sum, value) => sum + Math.max(0, value), 0);
}

/* ===...=== Event Shop Bonus CE Combo Optimizer (domain-private) ===...=== */

const MAX_CE_BNB_NODES = 8000;
const MAX_CE_LEAF_EVALS = 1000;
const LARGE_CE_BNB_NODES = 800;
const LARGE_CE_LEAF_EVALS = 80;
const LARGE_POOL_SEED_EXACT_NODES = 300000;
const LARGE_CE_LEAF_EXACT_NODES = 20000;

function normalizeBonusCes(
  bonusCes: EventBonusCe[],
  ceOwned: Record<string, CeOwned>,
  equipLimit: number,
): NormalizedCe[] {
  const ownedMap = ceOwned && typeof ceOwned === "object" && !Array.isArray(ceOwned) ? ceOwned : {};
  const normalized: NormalizedCe[] = [];
  for (const ce of Array.isArray(bonusCes) ? bonusCes : []) {
    if (!ce || ce.id === null || ce.id === undefined) continue;
    if (!ce.bonuses || typeof ce.bonuses !== "object" || Array.isArray(ce.bonuses)) continue;
    const key = String(ce.id);
    const entry = Object.hasOwn(ownedMap, key) ? ownedMap[key] : null;
    const obj: Partial<CeOwned> = entry && typeof entry === "object" && !Array.isArray(entry) ? entry : {};
    const maxLB = Math.min(equipLimit, EventShop.clampCeOwned(obj.limitBreak));
    const maxNLB = Math.min(equipLimit, EventShop.clampCeOwned(obj.nonLimitBreak));
    if (maxLB <= 0 && maxNLB <= 0) continue;
    const bonuses: Record<string, EventCeBonus> = {};
    let hasBoost = false;
    for (const [cid, spec] of Object.entries(ce.bonuses)) {
      if (!spec || typeof spec !== "object" || Array.isArray(spec)) continue;
      const lb = Math.max(0, count(spec.limitBreak));
      const nlb = Math.max(0, count(spec.nonLimitBreak));
      if (lb <= 0 && nlb <= 0) continue;
      bonuses[String(cid)] = { limitBreak: lb, nonLimitBreak: nlb };
      hasBoost = true;
    }
    if (hasBoost) normalized.push({ id: ce.id, maxLB, maxNLB, bonuses });
  }
  return normalized;
}

function microRateWithCe(drop: EventDrop, flatBonusRaw: number, ceBonus: number): number {
  if (!drop) return 0;
  if (ceBonus <= 0) return micro(EventShop.dropPerRun(drop, flatBonusRaw));
  const flatBonus = Validator.validate(flatBonusRaw, Schema.tier.Bonus);
  return micro(count(drop.dropExpected) * (count(drop.num) + flatBonus + ceBonus));
}

function bestCeFarmPlan(
  table: FarmTable,
  priorityQuestId: number | string | null,
  normalizedCes: NormalizedCe[],
  equipLimit: number,
  useAllQuests = false,
): FarmPlanResult | null {
  const maxRatesByQuestId = buildMaxRatesByQuest(table.quests, table.bonus, normalizedCes, equipLimit);
  const selected = useAllQuests
    ? table.quests.filter((quest) =>
        Object.values(maxRatesByQuestId.get(String(quest.meta.questId)) || {}).some((rate) => count(rate) > 0),
      )
    : selectCePool(table, priorityQuestId, maxRatesByQuestId);
  if (!selected.length) return null;
  const usefulSet = usefulCurrencySet(table);
  const combosByQuest = selected.map((quest) =>
    buildQuestParetoCombos(quest, table.bonus, normalizedCes, equipLimit, usefulSet),
  );
  if (combosByQuest.every((list) => list.length === 1)) {
    const fixedPool = selected.map((quest, index) => ({
      meta: quest.meta,
      rates: combosByQuest[index][0].rates,
    }));
    const ceCombos = new Map<string, CeComboItem[]>(
      selected.map((quest, index) => [String(quest.meta.questId), combosByQuest[index][0].ceCombo]),
    );
    return bestFarmPlanForPool(table, nondominatedQuests(fixedPool), ceCombos);
  }
  return solveCeBranchAndBound(table, selected, combosByQuest);
}

/* Currencies that can reach at least one positive deficit via the trade DAG; CEs boosting only
   non-useful currencies never shorten runs and must not win tie-breaks by inflating surplus. */
function usefulCurrencySet(table: FarmTable): Set<string> {
  const nodes = table.order;
  const indexOf = new Map<string, number>(nodes.map((key, pos) => [key, pos]));
  const edges: KernelEdge[][] = nodes.map((key) =>
    (table.chain[key] || [])
      .map((trade) => ({ to: indexOf.get(trade.toKey)!, cost: trade.costMicro, get: trade.getMicro }))
      .filter((edge) => edge.to !== undefined),
  );
  const upstream = buildUpstream(nodes, edges);
  const useful = new Set<string>();
  for (let pos = 0; pos < nodes.length; pos++) {
    if (count(table.deficits[nodes[pos]]) <= 0) continue;
    for (const src of upstream[pos]) useful.add(nodes[src]);
  }
  return useful;
}

function buildMaxRatesByQuest(
  quests: PlanQuest[],
  bonus: Record<string, number>,
  normalizedCes: NormalizedCe[],
  equipLimit: number,
): Map<string, Record<string, number>> {
  const map = new Map<string, Record<string, number>>();
  for (const quest of quests) {
    const maxRates: Record<string, number> = {};
    for (const key of Object.keys(quest.meta.drops || {})) {
      maxRates[key] = maxQuestCurrencyRate(quest, key, bonus[key], normalizedCes, equipLimit);
    }
    map.set(String(quest.meta.questId), maxRates);
  }
  return map;
}

function maxQuestCurrencyRate(
  quest: PlanQuest,
  key: string,
  flatBonusRaw: number,
  normalizedCes: NormalizedCe[],
  equipLimit: number,
): number {
  const drop = quest.meta.drops ? quest.meta.drops[key] : null;
  if (!drop || !(count(drop.dropExpected) > 0)) return 0;
  const slots: { boost: number; count: number }[] = [];
  for (const ce of normalizedCes) {
    const spec = ce.bonuses[key];
    if (!spec) continue;
    if (ce.maxLB > 0 && spec.limitBreak > 0) slots.push({ boost: spec.limitBreak, count: ce.maxLB });
    if (ce.maxNLB > 0 && spec.nonLimitBreak > 0) slots.push({ boost: spec.nonLimitBreak, count: ce.maxNLB });
  }
  slots.sort((a, b) => b.boost - a.boost);
  let ceBonus = 0;
  let left = equipLimit;
  for (const slot of slots) {
    if (left <= 0) break;
    const take = Math.min(left, slot.count);
    ceBonus += take * slot.boost;
    left -= take;
  }
  return microRateWithCe(drop, flatBonusRaw, ceBonus);
}

function selectCePool(
  table: FarmTable,
  priorityQuestId: number | string | null,
  maxRatesByQuestId: Map<string, Record<string, number>>,
): PlanQuest[] {
  const picked = new Set<PlanQuest>();
  const maxRateOf = (quest, key) => {
    const entry = maxRatesByQuestId.get(String(quest.meta.questId));
    return entry ? count(entry[key]) : 0;
  };
  for (const key of table.keys) {
    if (table.deficits[key] <= 0) continue;
    const quest = currencyPoolPick(table, key, maxRateOf);
    if (quest) picked.add(quest);
  }
  const allDrop = selectedAllDropQuest(table, priorityQuestId);
  if (allDrop) picked.add(allDrop);
  return table.quests.filter((quest) => picked.has(quest));
}

function buildQuestParetoCombos(
  quest: PlanQuest,
  bonus: Record<string, number>,
  normalizedCes: NormalizedCe[],
  equipLimit: number,
  usefulSet: Set<string>,
): QuestCombo[] {
  const drops = quest.meta.drops || {};
  const dropKeys = Object.keys(drops).filter((key) => drops[key] && count(drops[key].dropExpected) > 0);
  const usefulKeys = dropKeys.filter((key) => usefulSet.has(key));
  const relevant: CeRelevant[] = [];
  for (const ce of normalizedCes) {
    const nlbVec = usefulKeys.map((key) => (ce.bonuses[key] ? ce.bonuses[key].nonLimitBreak : 0));
    const lbVec = usefulKeys.map((key) => (ce.bonuses[key] ? ce.bonuses[key].limitBreak : 0));
    if (nlbVec.some((value) => value > 0) || lbVec.some((value) => value > 0)) {
      relevant.push({ ce, nlbVec, lbVec });
    }
  }
  if (!relevant.length) return [{ rates: { ...quest.rates }, ceCombo: [] }];
  let states: ParetoState[] = [
    { slots: 0, vec: usefulKeys.map(() => 0), vecSum: 0, lbTotal: 0, counts: relevant.map(() => [0, 0]) },
  ];
  for (let i = 0; i < relevant.length; i++) {
    states = expandParetoStep(states, relevant[i], i, usefulKeys.length, equipLimit);
  }
  states.sort(compareParetoState);
  const pareto: ParetoState[] = [];
  for (const candidate of states) {
    if (!pareto.some((kept) => dominatesVec(kept.vec, candidate.vec))) pareto.push(candidate);
  }
  return pareto.map((state) => finalizeQuestCombo(drops, dropKeys, bonus, relevant, state));
}

function expandParetoStep(
  states: ParetoState[],
  item: CeRelevant,
  itemIdx: number,
  vecLen: number,
  equipLimit: number,
): ParetoState[] {
  const options: ParetoOption[] = [];
  for (let lb = 0; lb <= item.ce.maxLB; lb++) {
    for (let nlb = 0; nlb <= item.ce.maxNLB && lb + nlb <= equipLimit; nlb++) {
      const vec = new Array(vecLen);
      for (let k = 0; k < vecLen; k++) vec[k] = lb * item.lbVec[k] + nlb * item.nlbVec[k];
      options.push({ slots: lb + nlb, lb, nlb, vec });
    }
  }
  const byKey = new Map<string, ParetoState>();
  for (const st of states) {
    for (const opt of options) {
      const nextSlots = st.slots + opt.slots;
      if (nextSlots > equipLimit) continue;
      let vecSum = 0;
      const vec = new Array(vecLen);
      for (let k = 0; k < vecLen; k++) {
        const val = st.vec[k] + opt.vec[k];
        vec[k] = val;
        vecSum += val;
      }
      const key = `${nextSlots}|${vec.join(",")}`;
      const lbTotal = st.lbTotal + opt.lb;
      const prev = byKey.get(key);
      if (
        !prev ||
        lbTotal > prev.lbTotal ||
        (lbTotal === prev.lbTotal && betterCePrefixCounts(st.counts, itemIdx, opt.lb, opt.nlb, prev.counts))
      ) {
        const counts = st.counts.slice();
        counts[itemIdx] = [opt.lb, opt.nlb];
        byKey.set(key, { slots: nextSlots, vec, vecSum, lbTotal, counts });
      }
    }
  }
  const sorted = [...byKey.values()].sort(compareParetoState);
  const pruned: ParetoState[] = [];
  for (const candidate of sorted) {
    if (!pruned.some((kept) => kept.slots <= candidate.slots && dominatesVec(kept.vec, candidate.vec))) {
      pruned.push(candidate);
    }
  }
  return pruned;
}

function dominatesVec(a: number[], b: number[]): boolean {
  for (let i = 0; i < a.length; i++) {
    if (a[i] < b[i]) return false;
  }
  return true;
}

function compareParetoState(a: ParetoState, b: ParetoState): number {
  if (b.vecSum !== a.vecSum) return b.vecSum - a.vecSum;
  if (a.slots !== b.slots) return a.slots - b.slots;
  if (b.lbTotal !== a.lbTotal) return b.lbTotal - a.lbTotal;
  return compareCeCounts(a.counts, b.counts);
}

function betterCePrefixCounts(
  prefixCounts: number[][],
  idx: number,
  lb: number,
  nlb: number,
  prevCounts: number[][],
): boolean {
  for (let i = 0; i < idx; i++) {
    const sa = prefixCounts[i][0] + prefixCounts[i][1];
    const sb = prevCounts[i][0] + prevCounts[i][1];
    if (sa !== sb) return sa > sb;
    if (prefixCounts[i][0] !== prevCounts[i][0]) return prefixCounts[i][0] > prevCounts[i][0];
  }
  const curSlots = lb + nlb;
  const prevSlots = prevCounts[idx][0] + prevCounts[idx][1];
  if (curSlots !== prevSlots) return curSlots > prevSlots;
  return lb > prevCounts[idx][0];
}

function compareCeCounts(a: number[][], b: number[][]): number {
  for (let i = 0; i < a.length; i++) {
    const sa = a[i][0] + a[i][1];
    const sb = b[i][0] + b[i][1];
    if (sa !== sb) return sb - sa;
    if (a[i][0] !== b[i][0]) return b[i][0] - a[i][0];
  }
  return 0;
}

function finalizeQuestCombo(
  drops: Record<string, EventDrop>,
  dropKeys: string[],
  bonus: Record<string, number>,
  relevant: CeRelevant[],
  state: ParetoState,
): QuestCombo {
  const ceCombo: CeComboItem[] = [];
  for (let i = 0; i < relevant.length; i++) {
    const [lb, nlb] = state.counts[i];
    if (lb > 0 || nlb > 0) ceCombo.push({ ceId: relevant[i].ce.id, limitBreak: lb, nonLimitBreak: nlb });
  }
  const ceBonusByKey: Record<string, number> = {};
  for (let i = 0; i < relevant.length; i++) {
    const [lb, nlb] = state.counts[i];
    if (lb <= 0 && nlb <= 0) continue;
    for (const [cid, spec] of Object.entries(relevant[i].ce.bonuses)) {
      ceBonusByKey[cid] = (ceBonusByKey[cid] || 0) + lb * spec.limitBreak + nlb * spec.nonLimitBreak;
    }
  }
  const rates: Record<string, number> = {};
  for (const key of dropKeys) rates[key] = microRateWithCe(drops[key], bonus[key], ceBonusByKey[key] || 0);
  return { rates, ceCombo };
}

function nondominatedCeQuests(
  pool: PlanQuest[],
  combosByQuest: QuestCombo[][],
): { pool: PlanQuest[]; combosByQuest: QuestCombo[][] } {
  const positiveCombos = combosByQuest.map((list) =>
    list.filter((combo) => Object.values(combo.rates).some((rate) => rate > 0)),
  );
  const keptQuests: PlanQuest[] = [];
  const keptCombos: QuestCombo[][] = [];
  for (let bIdx = 0; bIdx < pool.length; bIdx++) {
    if (!positiveCombos[bIdx].length) continue;
    const questB = pool[bIdx];
    const dominated = pool.some((questA, aIdx) => {
      if (aIdx === bIdx || count(questA.meta.ap) > count(questB.meta.ap)) return false;
      return positiveCombos[bIdx].every((comboB) =>
        positiveCombos[aIdx].some((comboA) => dominatesComboRates(comboA.rates, comboB.rates)),
      );
    });
    if (!dominated) {
      keptQuests.push(questB);
      keptCombos.push(positiveCombos[bIdx]);
    }
  }
  return { pool: keptQuests, combosByQuest: keptCombos };
}

function dominatesComboRates(ratesA: Record<string, number>, ratesB: Record<string, number>): boolean {
  const keysB = Object.keys(ratesB).filter((key) => count(ratesB[key]) > 0);
  if (!keysB.every((key) => count(ratesA[key]) >= count(ratesB[key]))) return false;
  const keysA = Object.keys(ratesA).filter((key) => count(ratesA[key]) > 0);
  return keysB.some((key) => count(ratesA[key]) > count(ratesB[key])) || keysA.length > keysB.length;
}

function solveCeBranchAndBound(
  table: FarmTable,
  rawPool: PlanQuest[],
  rawCombos: QuestCombo[][],
): FarmPlanResult | null {
  const { pool, combosByQuest } = nondominatedCeQuests(rawPool, rawCombos);
  if (!pool.length) return null;
  if (combosByQuest.every((list) => list.length <= 1)) {
    const fixedPool: PlanQuest[] = pool.map((quest, idx) => ({ meta: quest.meta, rates: combosByQuest[idx][0].rates }));
    const ceCombos = new Map<string, CeComboItem[]>(
      pool.map((quest, idx) => [String(quest.meta.questId), combosByQuest[idx][0].ceCombo]),
    );
    return bestFarmPlanForPool(table, fixedPool, ceCombos);
  }
  const largePool = pool.length > 4;
  const ctx = buildCeLpContext(table, pool, combosByQuest);
  const root = certifiedLpBound(ctx, [], ctx.allIndices);
  if (root.lb === Infinity) return null;
  let best = seedCeIncumbent(ctx, root, largePool);
  let nodeBudget = largePool ? LARGE_CE_BNB_NODES : MAX_CE_BNB_NODES;
  let leafBudget = largePool ? LARGE_CE_LEAF_EVALS : MAX_CE_LEAF_EVALS;

  const branch = (fixedPairs: FixedPair[], undecidedQs: number[], precomputedLp: LpBound | null) => {
    if (nodeBudget <= 0) return;
    nodeBudget--;
    const lp = precomputedLp || certifiedLpBound(ctx, fixedPairs, undecidedQs);
    if (lp.lb === Infinity || (best && (largePool ? lp.lb >= best.totalPlays! : lp.lb > best.totalPlays!))) return;
    if (!undecidedQs.length) {
      if (!fixedPairs.length || leafBudget <= 0) return;
      leafBudget--;
      best = betterPlan(best, exactCeLeafPlan(ctx, fixedPairs, lp.lb, best, largePool, false, lp));
      return;
    }
    const { pickQ, maxWeight, orderedCombos } = pickBranchQuest(ctx, undecidedQs, lp);
    const rest = undecidedQs.filter((qi) => qi !== pickQ);
    if (maxWeight > 1e-6) {
      for (const { ci } of orderedCombos) branch([...fixedPairs, { qi: pickQ, ci }], rest, null);
      branch(fixedPairs, rest, null);
    } else {
      /* When every undecided column has exact 0 primal weight, dropping pickQ leaves the parent
         LP's optimal primal & dual solution feasible and unchanged for the exclusion child. */
      const reusedLp = maxWeight === 0 ? dropQuestFromLp(lp, pickQ) : null;
      branch(fixedPairs, rest, reusedLp);
      for (const { ci } of orderedCombos) branch([...fixedPairs, { qi: pickQ, ci }], rest, null);
    }
  };

  branch([], ctx.allIndices, root);
  return best;
}

function buildTradeEdges(table: FarmTable): {
  nodes: string[];
  edges: TradeEdgeUnit[];
  baseRhs: number[];
  scale: number;
} {
  const nodes = table.order;
  const indexOf = new Map<string, number>(nodes.map((key, pos) => [key, pos]));
  const scale = 1 / CURRENCY_MICRO;
  const edges: TradeEdgeUnit[] = [];
  for (let fromPos = 0; fromPos < nodes.length; fromPos++) {
    for (const trade of table.chain[nodes[fromPos]] || []) {
      const toPos = indexOf.get(trade.toKey);
      if (toPos !== undefined && toPos > fromPos) {
        edges.push({
          fromPos,
          toPos,
          costMicro: trade.costMicro,
          getMicro: trade.getMicro,
          costUnit: trade.costMicro * scale,
          getUnit: trade.getMicro * scale,
        });
      }
    }
  }
  const baseRhs = nodes.map((key) => (count(table.deficits[key]) - count((table.heldSurplus || {})[key])) * scale);
  return { nodes, edges, baseRhs, scale };
}

function buildEdgesByFrom(m: number, edges: TradeEdgeUnit[]): TradeEdgeUnit[][] {
  const edgesByFrom: TradeEdgeUnit[][] = Array.from({ length: m }, () => []);
  for (const edge of edges) edgesByFrom[edge.fromPos].push(edge);
  return edgesByFrom;
}

function createLpWorkspace(m: number, initialCols = 16): LpWorkspace {
  const maxStride = initialCols + 2 * m + 1;
  return {
    slackCols: new Int32Array(m),
    artCols: new Int32Array(m),
    rowType: new Int8Array(m),
    basis: new Int32Array(m),
    dual: new Float64Array(m),
    dualY: new Float64Array(m),
    rhs: new Array<number>(m),
    costs: new Float64Array(initialCols),
    tableau: new Float64Array((m + 2) * maxStride),
  };
}

function dropQuestFromLp(lp: LpBound, dropQ: number): LpBound {
  let keep = 0;
  for (let j = 0; j < lp.meta.length; j++) if (lp.meta[j].qi !== dropQ) keep++;
  const primal = new Float64Array(keep);
  const meta = new Array<LpMeta>(keep);
  let k = 0;
  for (let j = 0; j < lp.meta.length; j++) {
    if (lp.meta[j].qi === dropQ) continue;
    primal[k] = lp.primal[j];
    meta[k] = lp.meta[j];
    k++;
  }
  return { lb: lp.lb, primal, meta };
}

function solvePoolLp(table: FarmTable, pool: PlanQuest[], baseRunsCount = 0): LpResult {
  const { nodes, edges, baseRhs, scale } = buildTradeEdges(table);
  const m = nodes.length;
  const rhs = baseRhs.slice();
  const cols = pool.map((quest) => Float64Array.from(nodes, (key) => count(quest.rates[key]) * scale));
  if (baseRunsCount > 0) {
    for (const vec of cols) {
      for (let i = 0; i < m; i++) rhs[i] -= baseRunsCount * vec[i];
    }
  }
  const nQuestCols = cols.length;
  if (nQuestCols === 0 && !edges.length) {
    const infeasible = rhs.some((val) => val > 1e-9);
    return {
      status: infeasible ? "infeasible" : "ok",
      lb: infeasible ? Infinity : baseRunsCount * pool.length,
      primal: new Float64Array(0),
    };
  }
  const totalCols = nQuestCols + edges.length;
  const work = createLpWorkspace(m, totalCols);
  work.costs.fill(1, 0, nQuestCols);
  const lp = solveMinLp(m, cols, edges, rhs, work.costs, totalCols, work);
  if (lp.status === "infeasible") return { status: "infeasible", lb: Infinity, primal: new Float64Array(0) };
  if (lp.status !== "ok") {
    return { status: lp.status, lb: baseRunsCount * pool.length, primal: new Float64Array(nQuestCols) };
  }
  const edgesByFrom = buildEdgesByFrom(m, edges);
  const dualDot = certifiedDualDot(m, cols, nQuestCols, edgesByFrom, lp.dual, rhs, work.dualY);
  const slack = 1e-9 * Math.max(1, Math.abs(dualDot));
  const lb = baseRunsCount * pool.length + Math.max(0, Math.ceil(dualDot - slack));
  return { status: "ok", lb, primal: lp.primal };
}

function lpSeedCandidate(
  table: FarmTable,
  pool: PlanQuest[],
  baseRunsCount = 0,
  ceCombosByQuestId: Map<string, CeComboItem[]> | null = null,
): { lpLb: number; plan: FarmPlanResult | null } {
  const lp = solvePoolLp(table, pool, baseRunsCount);
  if (lp.status !== "ok") return { lpLb: lp.lb, plan: null };
  const seed = greedyFromLpPrimal(table, pool, baseRunsCount, lp.primal);
  return {
    lpLb: lp.lb,
    plan: seed ? finishFarmPlan(table, seed.runs, seed.state, seed.rawYields, ceCombosByQuestId) : null,
  };
}

function greedyFromLpPrimal(
  table: FarmTable,
  pool: PlanQuest[],
  baseRunsCount: number,
  primal: Float64Array,
): GreedyState | null {
  const runs: Record<string, number> = {};
  const rawYields: Record<string, number> = {};
  let totalPlays = 0;
  let apTotal = 0;
  for (let j = 0; j < pool.length; j++) {
    const quest = pool[j];
    const countRuns = baseRunsCount + Math.floor(Math.max(0, primal[j] || 0));
    if (countRuns <= 0) continue;
    runs[String(quest.meta.questId)] = countRuns;
    addQuestYields(rawYields, quest, countRuns);
    totalPlays += countRuns;
    apTotal += countRuns * count(quest.meta.ap);
  }
  return greedyFromStart(table, pool, { runs, rawYields, totalPlays, apTotal });
}

function buildCeLpContext(table: FarmTable, pool: PlanQuest[], combosByQuest: QuestCombo[][]): CeLpContext {
  const { nodes, edges, baseRhs, scale } = buildTradeEdges(table);
  const kernelBase = buildExactKernelBase(table);
  const kernelRates: number[][][] = combosByQuest.map((list) =>
    list.map((combo) => kernelBase.nodes.map((key) => count(combo.rates[key]))),
  );
  const kernelCRates: number[][][] = kernelRates.map((list) =>
    list.map((rowRates) => projectRowConstraints(rowRates, kernelBase.weightsList)),
  );
  const lpRates: Float64Array[][] = kernelRates.map((list) =>
    list.map((rowRates) => Float64Array.from(rowRates, (r) => r * scale)),
  );
  const maxQuestCols = combosByQuest.reduce((sum, list) => sum + list.length, 0);
  return {
    table,
    pool,
    combosByQuest,
    nodes,
    edges,
    edgesByFrom: buildEdgesByFrom(nodes.length, edges),
    baseRhs,
    lpRates,
    allIndices: pool.map((_, idx) => idx),
    kernelBase,
    kernelRates,
    kernelCRates,
    questAp: pool.map((quest) => count(quest.meta.ap)),
    lpWork: createLpWorkspace(nodes.length, maxQuestCols + edges.length),
    totalW: new Float64Array(pool.length),
  };
}

function seedCeIncumbent(ctx: CeLpContext, root: LpBound, largePool = false): FarmPlanResult | null {
  const picked = new Map<number, { ci: number; val: number }>();
  for (let j = 0; j < root.meta.length; j++) {
    const val = root.primal[j];
    if (val <= 1e-6) continue;
    const { qi, ci } = root.meta[j];
    const prev = picked.get(qi);
    if (!prev || val > prev.val) picked.set(qi, { ci, val });
  }
  let best: any = null;
  if (picked.size > 0) {
    const lpPairs: FixedPair[] = [...picked.entries()].map(([qi, { ci }]) => ({ qi, ci }));
    best = exactCeLeafPlan(ctx, lpPairs, root.lb, null, largePool, true, null);
  }
  const mainTarget = widestShortfall(ctx.table.deficits, ctx.table.keys) as string;
  const greedyPool = ctx.pool.map((quest, qi) => {
    const chosen = ctx.combosByQuest[qi].reduce((a, b) =>
      count(b.rates[mainTarget]) > count(a.rates[mainTarget]) ? b : a,
    );
    return { meta: quest.meta, rates: chosen.rates, ceCombo: chosen.ceCombo };
  });
  const ceCombos = new Map<string, CeComboItem[]>(greedyPool.map((q) => [String(q.meta.questId), q.ceCombo]));
  const greedySeed = greedyFarmPlan(ctx.table, greedyPool, ceCombos);
  return betterPlan(best, greedySeed);
}

function pickBranchQuest(
  ctx: CeLpContext,
  undecidedQs: number[],
  lp: LpBound,
): { pickQ: number; maxWeight: number; orderedCombos: { ci: number; w: number }[] } {
  const totalW = ctx.totalW;
  for (let i = 0; i < undecidedQs.length; i++) totalW[undecidedQs[i]] = 0;
  for (let j = 0; j < lp.meta.length; j++) {
    const entry = lp.meta[j];
    if (entry.fixed) continue;
    totalW[entry.qi] += lp.primal[j];
  }
  let pickQ = undecidedQs[0];
  let maxWeight = -1;
  for (let i = 0; i < undecidedQs.length; i++) {
    const qi = undecidedQs[i];
    const w = totalW[qi];
    if (w > maxWeight) {
      maxWeight = w;
      pickQ = qi;
    }
  }
  const comboCount = ctx.combosByQuest[pickQ].length;
  const orderedCombos: { ci: number; w: number }[] = new Array(comboCount);
  for (let ci = 0; ci < comboCount; ci++) orderedCombos[ci] = { ci, w: 0 };
  for (let j = 0; j < lp.meta.length; j++) {
    const entry = lp.meta[j];
    if (!entry.fixed && entry.qi === pickQ) orderedCombos[entry.ci].w = lp.primal[j];
  }
  orderedCombos.sort((a, b) => b.w - a.w || a.ci - b.ci);
  return { pickQ, maxWeight, orderedCombos };
}

function certifiedLpBound(ctx: CeLpContext, fixedPairs: FixedPair[], undecidedQs: number[]): LpBound {
  const m = ctx.nodes.length;
  const work = ctx.lpWork;
  const rhs = work.rhs;
  for (let i = 0; i < m; i++) rhs[i] = ctx.baseRhs[i];
  const cols: Float64Array[] = [];
  const meta: LpMeta[] = [];
  for (const { qi, ci } of fixedPairs) {
    const vec = ctx.lpRates[qi][ci];
    for (let i = 0; i < m; i++) rhs[i] -= vec[i];
    cols.push(vec);
    meta.push({ qi, ci, fixed: true });
  }
  for (const qi of undecidedQs) {
    const list = ctx.lpRates[qi];
    for (let ci = 0; ci < list.length; ci++) {
      cols.push(list[ci]);
      meta.push({ qi, ci, fixed: false });
    }
  }
  const nQuestCols = cols.length;
  if (nQuestCols === 0 && !ctx.edges.length) {
    let infeasible = false;
    for (let i = 0; i < m; i++) {
      if (rhs[i] > 1e-9) {
        infeasible = true;
        break;
      }
    }
    return { lb: infeasible ? Infinity : fixedPairs.length, primal: new Float64Array(0), meta };
  }
  const totalCols = nQuestCols + ctx.edges.length;
  if (work.costs.length < totalCols) work.costs = new Float64Array(totalCols);
  work.costs.fill(1, 0, nQuestCols);
  work.costs.fill(0, nQuestCols, totalCols);
  const lp = solveMinLp(m, cols, ctx.edges, rhs, work.costs, totalCols, work);
  if (lp.status === "infeasible") return { lb: Infinity, primal: new Float64Array(0), meta };
  if (lp.status !== "ok") return { lb: fixedPairs.length, primal: new Float64Array(nQuestCols), meta };
  const dualDot = certifiedDualDot(m, cols, nQuestCols, ctx.edgesByFrom, lp.dual, rhs, work.dualY);
  const slack = 1e-9 * Math.max(1, Math.abs(dualDot));
  const lb = fixedPairs.length + Math.max(0, Math.ceil(dualDot - slack));
  return { lb, primal: lp.primal, meta };
}

function certifiedDualDot(
  m: number,
  questCols: Float64Array[],
  nQuestCols: number,
  edgesByFrom: TradeEdgeUnit[][],
  rawDual: Float64Array,
  rhs: number[],
  y: Float64Array,
): number {
  for (let i = 0; i < m; i++) y[i] = rawDual[i];
  for (let pos = m - 1; pos >= 0; pos--) {
    const out = edgesByFrom[pos];
    for (let e = 0; e < out.length; e++) {
      const edge = out[e];
      const req = (edge.getMicro / edge.costMicro) * y[edge.toPos] * (1 + 1e-11);
      if (req > y[pos]) y[pos] = req;
    }
  }
  let maxDot = 1;
  for (let j = 0; j < nQuestCols; j++) {
    let dot = 0;
    const col = questCols[j];
    for (let i = 0; i < m; i++) dot += y[i] * col[i];
    if (dot > maxDot) maxDot = dot;
  }
  const denom = maxDot * (1 + 1e-11);
  let dualDot = 0;
  for (let i = 0; i < m; i++) dualDot += (y[i] / denom) * rhs[i];
  return dualDot;
}

/* Two-Phase Simplex for min c^T x s.t. A x >= rhs, x >= 0 over the currency DAG (<=6 rows). */
function solveMinLp(
  m: number,
  questCols: Float64Array[],
  edges: TradeEdgeUnit[],
  rhs: number[],
  costs: Float64Array,
  totalCols: number,
  work: LpWorkspace,
): SimplexResult {
  const k = questCols.length + edges.length;
  if (m === 0) return { status: "ok", primal: new Float64Array(k), dual: work.dual };
  const { slackCols, artCols, rowType, basis, dual } = work;
  let nCols = k;
  for (let i = 0; i < m; i++) {
    if (rhs[i] <= 0) {
      rowType[i] = 0;
      slackCols[i] = nCols;
      basis[i] = nCols++;
    } else {
      rowType[i] = 1;
      slackCols[i] = nCols++;
    }
  }
  const firstArt = nCols;
  for (let i = 0; i < m; i++) {
    if (rowType[i] === 1) {
      artCols[i] = nCols;
      basis[i] = nCols++;
    } else {
      artCols[i] = -1;
    }
  }
  const stride = nCols + 1;
  const bCol = nCols;
  const needed = (m + 2) * stride;
  if (work.tableau.length < needed) work.tableau = new Float64Array(needed);
  const tableau = work.tableau;
  tableau.fill(0, 0, needed);
  fillLpTableau(tableau, m, stride, bCol, questCols, edges, rhs, costs, totalCols, slackCols, artCols, rowType);
  if (firstArt < nCols) {
    if (simplexRun(tableau, m, stride, bCol, firstArt, basis, m + 1, m + 2, nCols, false) !== "optimal") {
      return { status: "failed" };
    }
    if (-tableau[(m + 1) * stride + bCol] > 1e-6) return { status: "infeasible" };
    for (let i = 0; i < m; i++) {
      if (basis[i] < firstArt) continue;
      for (let j = 0; j < firstArt; j++) {
        if (Math.abs(tableau[i * stride + j]) > 1e-9) {
          simplexPivot(tableau, stride, bCol, basis, i, j, m + 2);
          break;
        }
      }
    }
  }
  if (simplexRun(tableau, m, stride, bCol, firstArt, basis, m, m + 1, firstArt, true) !== "optimal") {
    return { status: "failed" };
  }
  const primal = new Float64Array(k);
  for (let i = 0; i < m; i++) {
    if (basis[i] < k) primal[basis[i]] = Math.max(0, tableau[i * stride + bCol]);
  }
  const objRow = m * stride;
  for (let i = 0; i < m; i++) dual[i] = Math.max(0, tableau[objRow + slackCols[i]]);
  return { status: "ok", primal, dual };
}

function fillLpTableau(
  tableau: Float64Array,
  m: number,
  stride: number,
  bCol: number,
  questCols: Float64Array[],
  edges: TradeEdgeUnit[],
  rhs: number[],
  costs: Float64Array,
  totalCols: number,
  slackCols: Int32Array,
  artCols: Int32Array,
  rowType: Int8Array,
) {
  const nQuest = questCols.length;
  for (let i = 0; i < m; i++) {
    const off = i * stride;
    const sign = rowType[i] === 0 ? -1 : 1;
    for (let j = 0; j < nQuest; j++) tableau[off + j] = sign * questCols[j][i];
    for (let eIdx = 0; eIdx < edges.length; eIdx++) {
      const edge = edges[eIdx];
      let coeff = 0;
      if (edge.fromPos === i) coeff -= edge.costUnit;
      if (edge.toPos === i) coeff += edge.getUnit;
      tableau[off + nQuest + eIdx] = sign * coeff;
    }
    if (rowType[i] === 0) {
      tableau[off + slackCols[i]] = 1;
      tableau[off + bCol] = -rhs[i];
    } else {
      tableau[off + slackCols[i]] = -1;
      tableau[off + artCols[i]] = 1;
      tableau[off + bCol] = rhs[i];
    }
  }
  const objRow = m * stride;
  const p1Row = (m + 1) * stride;
  for (let j = 0; j < totalCols; j++) tableau[objRow + j] = costs[j];
  for (let i = 0; i < m; i++) {
    if (rowType[i] !== 1) continue;
    tableau[p1Row + artCols[i]] = 1;
    const off = i * stride;
    for (let j = 0; j <= bCol; j++) tableau[p1Row + j] -= tableau[off + j];
  }
}

function simplexPivot(
  tableau: Float64Array,
  stride: number,
  bCol: number,
  basis: Int32Array,
  r: number,
  c: number,
  activeRows: number,
): void {
  const rOff = r * stride;
  const inv = 1 / tableau[rOff + c];
  for (let j = 0; j <= bCol; j++) tableau[rOff + j] *= inv;
  tableau[rOff + c] = 1;
  for (let i = 0; i < activeRows; i++) {
    if (i === r) continue;
    const iOff = i * stride;
    const factor = tableau[iOff + c];
    if (Math.abs(factor) < 1e-14) continue;
    for (let j = 0; j <= bCol; j++) tableau[iOff + j] -= factor * tableau[rOff + j];
    tableau[iOff + c] = 0;
  }
  basis[r] = c;
}

function simplexRun(
  tableau: Float64Array,
  m: number,
  stride: number,
  bCol: number,
  firstArt: number,
  basis: Int32Array,
  costIdx: number,
  activeRows: number,
  maxCol: number,
  forbidArt: boolean,
): string {
  for (let iter = 0; iter < 600; iter++) {
    const cOff = costIdx * stride;
    const useBland = iter >= 40;
    let enter = -1;
    let bestRc = -1e-9;
    for (let j = 0; j < maxCol; j++) {
      if (forbidArt && j >= firstArt) continue;
      const rc = tableau[cOff + j];
      if (rc < -1e-9) {
        if (useBland) {
          enter = j;
          break;
        }
        if (rc < bestRc) {
          bestRc = rc;
          enter = j;
        }
      }
    }
    if (enter === -1) return "optimal";
    let leave = -1;
    let minRatio = Infinity;
    for (let i = 0; i < m; i++) {
      const a = tableau[i * stride + enter];
      if (a <= 1e-11) continue;
      const ratio = Math.max(0, tableau[i * stride + bCol]) / a;
      if (
        leave === -1 ||
        ratio < minRatio - 1e-12 ||
        (Math.abs(ratio - minRatio) <= 1e-12 && basis[i] < basis[leave])
      ) {
        minRatio = ratio;
        leave = i;
      }
    }
    if (leave === -1) return "unbounded";
    simplexPivot(tableau, stride, bCol, basis, leave, enter, activeRows);
  }
  return "timeout";
}

function mixBeatsIncumbent(total: number, surplusMicro: number, ap: number, incumbent: FarmPlanResult | null): boolean {
  if (!incumbent || incumbent.totalPlays === null) return true;
  if (total !== incumbent.totalPlays) return total < incumbent.totalPlays;
  const surplusDiff = surplusMicro / CURRENCY_MICRO - surplusSum(tieBreakSurplus(incumbent));
  if (Math.abs(surplusDiff) > SHORTFALL_EPS) return surplusDiff < 0;
  return ap < (incumbent.apTotal || 0);
}

function greedyStateBeatsIncumbent(seed: GreedyState | null, incumbent: FarmPlanResult | null): boolean {
  if (!seed) return false;
  if (!incumbent || incumbent.totalPlays === null) return true;
  if (seed.totalPlays !== incumbent.totalPlays) return seed.totalPlays < incumbent.totalPlays;
  const surplusDiff = surplusSum(seed.cascadeSurplus) - surplusSum(tieBreakSurplus(incumbent));
  if (Math.abs(surplusDiff) > SHORTFALL_EPS) return surplusDiff < 0;
  return seed.apTotal < (incumbent.apTotal || 0);
}

function betterGreedyState(current: GreedyState | null, candidate: GreedyState | null): GreedyState | null {
  if (!candidate) return current;
  if (!current) return candidate;
  if (candidate.totalPlays !== current.totalPlays) {
    return candidate.totalPlays < current.totalPlays ? candidate : current;
  }
  const surplusDiff = surplusSum(candidate.cascadeSurplus) - surplusSum(current.cascadeSurplus);
  if (Math.abs(surplusDiff) > SHORTFALL_EPS) return surplusDiff < 0 ? candidate : current;
  return candidate.apTotal < current.apTotal ? candidate : current;
}

function materializeCeQuests(ctx: CeLpContext, fixedPairs: FixedPair[]): CeQuest[] {
  return fixedPairs.map(({ qi, ci }) => ({
    meta: ctx.pool[qi].meta,
    rates: ctx.combosByQuest[qi][ci].rates,
    ceCombo: ctx.combosByQuest[qi][ci].ceCombo,
  }));
}

function buildCeCombosMap(activeQuests: CeQuest[]): Map<string, CeComboItem[]> {
  return new Map<string, CeComboItem[]>(activeQuests.map((quest) => [String(quest.meta.questId), quest.ceCombo || []]));
}

function exactCeLeafPlan(
  ctx: CeLpContext,
  fixedPairs: FixedPair[],
  minTotalHint: number,
  incumbent: FarmPlanResult | null,
  largePool = false,
  isSeed = false,
  leafLp: LpBound | null = null,
): FarmPlanResult | null {
  if (!fixedPairs.length) return null;
  const table = ctx.table;
  const kernel = buildExactKernelFromCtx(ctx, fixedPairs);
  const baseState = buildFixedBaseState(kernel);
  const hasIncumbent = !isSeed && incumbent !== null && incumbent.totalPlays !== null;

  /* Fast leaf path when an incumbent already bounds totalPlays: skip greedyCeLeafPlan +
     finishFarmPlan upfront, run exact search directly, and only materialize FarmPlanResult if the
     winning mix strictly beats incumbent (falling back to greedy only on budget exhaustion or
     large-pool tie-break). */
  if (hasIncumbent) {
    const incPlays = incumbent.totalPlays!;
    const lpMin = leafLp ? leafLp.lb : 0;
    const minTotal = Math.max(
      baseState.fixedCount,
      minTotalHint || baseState.fixedCount,
      lpMin,
      minExactBaseTotal(kernel, baseState, incPlays),
    );
    const upperTotal = largePool ? incPlays - 1 : incPlays;
    const budget = { nodes: largePool ? LARGE_CE_LEAF_EXACT_NODES : MAX_EXACT_SEARCH_NODES };
    for (let total = minTotal; total <= upperTotal; total++) {
      const remaining = total - baseState.fixedCount;
      if (!hopelessMix(kernel, 0, remaining, baseState.yields, baseState.cYields)) {
        const mix = searchExactTotal(kernel, total, budget, baseState);
        if (mix) {
          if (!mixBeatsIncumbent(total, mix.surplus, mix.ap, incumbent)) return null;
          const activeQuests = materializeCeQuests(ctx, fixedPairs);
          return finishExactPlan(table, activeQuests, mix, buildCeCombosMap(activeQuests));
        }
      }
      if (budget.nodes <= 0) break;
    }
    if (budget.nodes > 0 && !largePool) return null;
    /* Budget exhausted (or largePool where upperTotal = incPlays - 1 may miss an equal-play
       tie-break): evaluate lightweight greedy/LP-primal candidates and finish only if better. */
    const activeQuests = materializeCeQuests(ctx, fixedPairs);
    let seedState = greedyCeLeafState(table, activeQuests);
    if (largePool || activeQuests.length > 4) {
      const lpState = leafLp
        ? greedyFromLpPrimal(table, activeQuests, 1, leafLp.primal)
        : (() => {
            const lp = solvePoolLp(table, activeQuests, 1);
            return lp.status === "ok" ? greedyFromLpPrimal(table, activeQuests, 1, lp.primal) : null;
          })();
      seedState = betterGreedyState(seedState, lpState);
    }
    if (!greedyStateBeatsIncumbent(seedState, incumbent)) return null;
    return finishFarmPlan(
      table,
      seedState!.runs,
      seedState!.state,
      seedState!.rawYields,
      buildCeCombosMap(activeQuests),
    );
  }

  const activeQuests = materializeCeQuests(ctx, fixedPairs);
  const ceCombos = buildCeCombosMap(activeQuests);
  const greedyState = greedyCeLeafState(table, activeQuests);
  const greedy = greedyState
    ? finishFarmPlan(table, greedyState.runs, greedyState.state, greedyState.rawYields, ceCombos)
    : null;
  const lpSeed = largePool || activeQuests.length > 4 ? lpSeedCandidate(table, activeQuests, 1, ceCombos) : null;
  const seedPlan = lpSeed ? betterPlan(greedy, lpSeed.plan) : greedy;
  const localBest = betterPlan(incumbent, seedPlan);
  const bound = localBest && localBest.totalPlays !== null ? localBest.totalPlays : MAX_PLAN_SCAN;
  const lpMin = lpSeed ? lpSeed.lpLb : 0;
  const minTotal = Math.max(
    baseState.fixedCount,
    minTotalHint || baseState.fixedCount,
    lpMin,
    minExactBaseTotal(kernel, baseState, bound),
  );
  const budget = {
    nodes: largePool ? (isSeed ? LARGE_POOL_SEED_EXACT_NODES : LARGE_CE_LEAF_EXACT_NODES) : MAX_EXACT_SEARCH_NODES,
  };
  let winner = seedPlan;
  for (let total = minTotal; total <= bound; total++) {
    const remaining = total - baseState.fixedCount;
    if (!hopelessMix(kernel, 0, remaining, baseState.yields, baseState.cYields)) {
      const mix = searchExactTotal(kernel, total, budget, baseState);
      if (mix) {
        if (mixBeatsIncumbent(total, mix.surplus, mix.ap, winner)) {
          winner = betterPlan(winner, finishExactPlan(table, activeQuests, mix, ceCombos));
        }
        break;
      }
    }
    if (budget.nodes <= 0) break;
  }
  return winner;
}

function greedyCeLeafState(table: FarmTable, activeQuests: CeQuest[]): GreedyState | null {
  const runs: Record<string, number> = {};
  const rawYields: Record<string, number> = {};
  let totalPlays = 0;
  let apTotal = 0;
  for (const quest of activeQuests) {
    const id = String(quest.meta.questId);
    runs[id] = 1;
    addQuestYields(rawYields, quest, 1);
    totalPlays += 1;
    apTotal += count(quest.meta.ap);
  }
  return greedyFromStart(table, activeQuests, { runs, rawYields, totalPlays, apTotal });
}

function buildFixedBaseState(kernel) {
  const fixedCount = kernel.rates.length;
  const yields = kernel.zeroYields.slice();
  const cYields = kernel.cTargets.map(() => 0);
  const runs = kernel.rates.map(() => 1);
  for (let row = 0; row < fixedCount; row++) applyRow(kernel, yields, cYields, row, 1, 1);
  return { fixedCount, yields, cYields, runs };
}

function minExactBaseTotal(kernel, baseState, bound) {
  let lo = baseState.fixedCount;
  const cBest = kernel.cSuffixBest[0];
  for (let c = 0; c < kernel.cTargets.length; c++) {
    const deficit = kernel.cTargets[c] - baseState.cYields[c];
    if (deficit <= 0) continue;
    if (cBest[c] <= 0) return bound + 1;
    lo = Math.max(lo, baseState.fixedCount + Math.ceil(deficit / cBest[c]));
  }
  return lo;
}
