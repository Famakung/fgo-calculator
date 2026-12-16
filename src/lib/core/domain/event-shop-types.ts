/* Shapes for the Event Shop domain: the snapshot JSON under `public/data/events/{id}.json`, the
   saved plan, and the farm optimizer's inputs, output and internal search structures. Atlas-derived
   JSON is untyped at the boundary, so these interfaces describe only the fields the shop core reads.
   `farm.quests` / `farm.best` are optional because the thin `event-shop-index.json` entries carry
   event metadata with no farm payload at all. */

export interface EventInfo {
  id: number;
  name: string;
  shortName: string;
  startedAt: number;
  endedAt: number;
}

export interface EventCurrency {
  id: number;
  name: string;
  background: string;
  icon: string;
}

export interface EventDrop {
  dropExpected: number;
  num: number;
}

export interface EventQuest {
  questId: number;
  questName: string;
  recommendLv: string;
  ap: number;
  sampleRuns: number;
  drops: Record<string, EventDrop>;
}

export interface EventRaidBoss {
  bossId: number;
  bossName: string;
  quests: EventQuest[];
}

export interface EventTrade {
  fromId: number;
  toId: number;
  costAmount: number;
  getNum: number;
}

export interface EventCeBonus {
  limitBreak: number;
  nonLimitBreak: number;
}

export interface EventBonusCe {
  id: number;
  name: string;
  rarity: number;
  icon: string;
  bonuses: Record<string, EventCeBonus>;
}

export interface EventFarm {
  quests?: EventQuest[];
  best?: Record<string, number>;
  raids?: EventRaidBoss[];
}

export interface EventShopItem {
  id: number;
  name: string;
  purchaseType: string;
  cost: { itemId: number; amount: number };
  limitNum: number;
  setNum: number;
  priority: number;
  icon: string;
}

export interface EventSnapshot {
  event: EventInfo;
  currencies?: EventCurrency[];
  items?: EventShopItem[];
  farm?: EventFarm;
  trades?: EventTrade[];
  bonusCes?: EventBonusCe[];
}

export interface CeOwned {
  limitBreak: number;
  nonLimitBreak: number;
}

/* One equipped bonus CE inside a farm play: the CE and how many copies are limit-broken. */
export interface CeComboItem {
  ceId: number;
  limitBreak: number;
  nonLimitBreak: number;
}

/* A plan a caller reads the shop against: the box figures, the quest picks and the CE loadout. */
export interface EventPlan {
  requires: Record<string, number>;
  held: Record<string, number>;
  bonus: Record<string, number>;
  farmQuest: number | null;
  currencyQuest: Record<string, number>;
  ceOwned: Record<string, CeOwned>;
  ceEquipLimit: number;
  questType: "free" | "raid";
  raidQuest: Record<string, number>;
  raidEnded: Record<string, boolean>;
}

export interface FarmPlay {
  questId: number;
  questName: string;
  recommendLv: string;
  runs: number;
  mainDropId: number | null;
  isAllDrop: boolean;
  ceCombo: CeComboItem[];
}

export interface FarmTrade {
  fromId: number;
  toId: number;
  count: number;
}

export interface FarmPlanResult {
  plays: FarmPlay[];
  trades: FarmTrade[];
  yields: Record<string, number>;
  farmed: Record<string, number>;
  surplus: Record<string, number>;
  totalPlays: number | null;
  /* Search-only tie-break figures, non-enumerable at runtime (Object.defineProperty). */
  apTotal?: number;
  cascadeSurplus?: Record<string, number>;
}

export interface FarmPlanParams {
  totals?: Record<string, number>;
  held?: Record<string, number>;
  bonus?: Record<string, number>;
  farm?: EventFarm;
  trades?: EventTrade[];
  priorityQuestId?: number | string | null;
  currencyQuest?: Record<string, number>;
  currencyIds?: Array<string | number> | null;
  bonusCes?: EventBonusCe[];
  ceOwned?: Record<string, CeOwned>;
  ceEquipLimit?: number;
  useAllQuests?: boolean;
}

/* ===...=== Solver-internal structures ===...=== */

/* One upgrade trade as the chain indexes it, priced in whole micro-units of the 1e-4 grid. */
export interface TradeEdge {
  toKey: string;
  costMicro: number;
  getMicro: number;
}

/* A working copy of one chain row the minimum-cover pass counts trades on. */
export interface TradeRow extends TradeEdge {
  fromKey: string;
  count: number;
}

/* One snapshot quest with its bonus-priced per-run rate in micro-units, keyed by currency. */
export interface PlanQuest {
  meta: EventQuest;
  rates: Record<string, number>;
}

/* The immutable inputs of one farmPlan call: deficits and chain in micro-units, plus the priced
   quest pool the search walks. */
export interface FarmTable {
  deficits: Record<string, number>;
  heldSurplus: Record<string, number>;
  keys: string[];
  bonus: Record<string, number>;
  chain: Record<string, TradeEdge[]>;
  order: string[];
  quests: PlanQuest[];
  selection: Record<string, number>;
  currencyIds: Array<string | number>;
  defaultAllDropId: number | null;
  topUps: PlanQuest[];
  coveringIds: Set<string>;
}

export interface CascadeState {
  final: Record<string, number>;
  short: Record<string, number>;
  trades: FarmTrade[];
}

export interface GreedyStart {
  runs: Record<string, number>;
  rawYields: Record<string, number>;
  totalPlays: number;
  apTotal: number;
}

export interface GreedyState extends GreedyStart {
  state: CascadeState;
  cascadeSurplus: Record<string, number>;
}

/* A trade edge over indexed nodes (the kernel's and the LP's shared node order). */
export interface KernelEdge {
  to: number;
  cost: number;
  get: number;
}

export interface ExactKernelBase {
  nodes: string[];
  zeroYields: number[];
  deficits: number[];
  inflow: number[];
  final: number[];
  edges: KernelEdge[][];
  upstream: number[][];
  weightsList: number[][];
  cTargets: number[];
  surplusPositions: number[];
}

export interface ExactKernel {
  nodes: string[];
  zeroYields: number[];
  deficits: number[];
  inflow: number[];
  final: number[];
  edges: KernelEdge[][];
  rates: number[][];
  ap: number[];
  suffixBest: number[][];
  upstream: number[][];
  cTargets: number[];
  cRates: number[][];
  cSuffixBest: number[][];
  surplusPositions: number[];
}

/* The exact search's fixed-run prefix: every pool row pinned at one run. */
export interface FixedBaseState {
  fixedCount: number;
  yields: number[];
  cYields: number[];
  runs: number[];
}

export interface SearchBudget {
  nodes: number;
}

/* One priced mix: the search's array twin's winner record. */
export interface MixResult {
  runs: number[];
  surplus: number;
  ap: number;
}

/* A trade edge in currency units for the LP, alongside its micro figures. */
export interface TradeEdgeUnit {
  fromPos: number;
  toPos: number;
  costMicro: number;
  getMicro: number;
  costUnit: number;
  getUnit: number;
}

/* One bonus CE normalised from the snapshot: how many copies of each break state the player owns
   and the per-currency bonus each copy pays. */
export interface NormalizedCe {
  id: number;
  maxLB: number;
  maxNLB: number;
  bonuses: Record<string, EventCeBonus>;
}

/* A CE kept in a quest's Pareto set, with its per-currency non-LB / LB bonus vectors. */
export interface CeRelevant {
  ce: NormalizedCe;
  nlbVec: number[];
  lbVec: number[];
}

/* One Pareto state while building a quest's CE combos: slots used, the summed bonus vector and the
   per-CE (lb, nlb) counts. */
export interface ParetoState {
  slots: number;
  vec: number[];
  vecSum: number;
  lbTotal: number;
  counts: number[][];
}

export interface ParetoOption {
  slots: number;
  lb: number;
  nlb: number;
  vec: number[];
}

/* One way to equip the quest: its bonus-priced rates and the CE combo that produces them. */
export interface QuestCombo {
  rates: Record<string, number>;
  ceCombo: CeComboItem[];
}

/* A quest with its chosen CE combo: the leaf / branch-and-bound pool row. */
export interface CeQuest extends PlanQuest {
  ceCombo: CeComboItem[];
}

export interface FixedPair {
  qi: number;
  ci: number;
}

export interface LpMeta {
  qi: number;
  ci: number;
  fixed: boolean;
}

export interface LpBound {
  lb: number;
  primal: Float64Array;
  meta: LpMeta[];
}

export interface LpResult {
  status: string;
  lb: number;
  primal: Float64Array;
}

/* The two-phase simplex either solves, proves infeasible or fails to converge. */
export type SimplexResult =
  | { status: "ok"; primal: Float64Array; dual: Float64Array }
  | { status: "infeasible" | "failed" };

export interface LpWorkspace {
  slackCols: Int32Array;
  artCols: Int32Array;
  rowType: Int8Array;
  basis: Int32Array;
  dual: Float64Array;
  dualY: Float64Array;
  rhs: number[];
  costs: Float64Array;
  tableau: Float64Array;
}

export interface CeLpContext {
  table: FarmTable;
  pool: PlanQuest[];
  combosByQuest: QuestCombo[][];
  nodes: string[];
  edges: TradeEdgeUnit[];
  edgesByFrom: TradeEdgeUnit[][];
  baseRhs: number[];
  lpRates: Float64Array[][];
  allIndices: number[];
  kernelBase: ExactKernelBase;
  kernelRates: number[][][];
  kernelCRates: number[][][];
  questAp: number[];
  lpWork: LpWorkspace;
  totalW: Float64Array;
}
