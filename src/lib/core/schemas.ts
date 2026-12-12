/**
 * Shared core data shapes.
 *
 * Atlas-derived datasets are untyped JSON at the boundary, so these interfaces describe the
 * fields the pure core actually reads. Fields are optional where the generator may omit them,
 * and index signatures cover the pass-through extras later phases render.
 */

export type Tier = "bronze" | "silver" | "gold";
export type TierField = "Need" | "Have" | "Bonus";

/** A trait id is a 4-digit zero-padded string ("0100", "0002"). */
export type TraitId = string;
/** A servant / craft-essence id is a zero-padded numeric string ("001", "9400970"). */
export type EntityId = string;

export interface Servant {
  id: EntityId;
  collectionNo: number;
  name: string;
  originalName?: string;
  className?: string;
  classId?: TraitId;
  rarity?: number;
  traits?: TraitId[];
  atkMax?: number;
  hpMax?: number;
  npType?: string;
  [key: string]: unknown;
}

export interface CraftEssence {
  id: EntityId;
  name: string;
  originalName?: string;
  rarity?: number;
  cost?: number;
  traits?: TraitId[];
  [key: string]: unknown;
}

/** One servant as seen by the CE matcher / combo calculator. */
export interface ServantMatchEntry {
  servant: { id: EntityId; [key: string]: unknown };
  matchingCEIds?: EntityId[];
  matchingCEs?: Array<EntityId | CraftEssence>;
  [key: string]: unknown;
}

export interface TraitMatcherData {
  traitIds?: TraitId[];
  traits?: Record<TraitId, unknown>;
  [key: string]: unknown;
}

export interface BondTierInput {
  Need: number;
  Have: number;
  Bonus: number;
}

export interface BondPartySlot {
  servantId?: EntityId;
  tier?: Tier;
  bondLevel?: number;
  ceIds?: EntityId[];
  grand?: boolean;
  [key: string]: unknown;
}

export interface EventShopEntry {
  id?: string;
  name?: string;
  currencyId?: string;
  require?: number;
  [key: string]: unknown;
}

export interface StoragePayload {
  _v?: number;
  [key: string]: unknown;
}

export interface SchemaBound {
  min: number;
  max: number;
  default: number;
}
