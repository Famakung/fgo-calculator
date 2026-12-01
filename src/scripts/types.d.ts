export interface ServantIndexEntry {
  name: string;
  collectionNo: number;
  traits: string[];
  np: string[];
  hasAscensions: boolean;
  altId?: string;
  optionNames?: Record<string, string>;
}

export type ServantIndexMap = Record<string, ServantIndexEntry>;

export interface ServantTraitsDetail {
  traits: string[] | Record<string, string[]>;
  optionLabels?: Record<string, string>;
}

export type ServantTraitsMap = Record<string, ServantTraitsDetail>;

export interface BondGrowthPayload {
  tables: Record<string, number[]>;
  bySvt: Record<string, string>;
}

export interface EventShopIndexEntry {
  event: {
    id: number;
    name: string;
    shortName?: string;
    startedAt?: number;
    endedAt?: number;
  };
  hasCombo: boolean;
  hasRaids: boolean;
}

export interface EventShopIndex {
  servers: Record<string, Array<{ id: number; name: string; shortName?: string; startedAt?: number; endedAt?: number }>>;
  events: EventShopIndexEntry[];
}

export interface DataManifest {
  version: string;
  servantCount: number;
  eventCount: number;
}

export interface WorkerRunResult<T> {
  stale: boolean;
  result: T | null;
}

export interface EventShopWorkerRequest {
  type: "farmPlan" | "legacyRuns";
  reqId: number;
  payload: any;
}

export interface EventShopWorkerResponse {
  type: "result" | "error";
  reqId: number;
  result?: any;
  message?: string;
}

export interface ComboWorkerRequest {
  type: "sharedCEGroups" | "overlapGroups";
  reqId: number;
  payload: any;
}

export interface ComboWorkerResponse {
  type: "result" | "error";
  reqId: number;
  result?: any;
  message?: string;
}

export interface BondSlotPayload {
  index: number;
  servantId: string;
  bondNeeded: number;
  bondLevel: number;
  targetLevel: number;
  isFrontline: boolean;
  name: string;
  image: string | null;
  altImage: string | null;
  altName: string | null;
  traits: string[];
  growth: number[] | null;
}

export interface BondPartyPayload {
  bondPerRun: number;
  teapotStock: number;
  maxBondBonus: number;
  maxBondServants: any[];
  frontlineSupports: any[];
  partyPool: any[];
  ceMap: Record<string, any>;
  slots: BondSlotPayload[];
}

export interface BondPartyResult {
  slotResults: any[];
}

export interface BondWorkerRequest {
  type: "calculateParty";
  reqId: number;
  payload: BondPartyPayload;
}

export interface BondWorkerResponse {
  type: "result" | "error";
  reqId: number;
  result?: BondPartyResult;
  message?: string;
}

export interface PubSubStore<T> {
  getState(): T;
  setState(nextState: T, topic?: string, payload?: any): void;
  notify(topic: string, payload?: any): void;
  subscribe(topic: string, fn: (state: T, payload: any, topic: string) => void): () => boolean;
}

declare global {
  interface ImportMetaEnv {
    readonly BASE_URL?: string;
    readonly DEV?: boolean;
  }
  interface ImportMeta {
    readonly env?: ImportMetaEnv;
  }
  interface Window {
    __FGO_TAB_CSS__?: Record<string, string>;
  }
}
