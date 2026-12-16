import { TIERS, TIER_FIELDS } from "../plain-constants";

/* Version of the client persistence shape. Payloads write `_v: STORAGE_SCHEMA_VERSION`; a load
   accepts that value or an unversioned legacy payload, and refuses any other version. */
export const STORAGE_SCHEMA_VERSION = 1;

/* Strict numeric coercion shared by clamp and validateStorageData: numbers pass through, non-blank
   numeric strings parse, everything else (booleans, arrays, objects, blank strings) is NaN. */
function strictNumber(value) {
  if (typeof value === "number") return value;
  if (typeof value === "string" && value.trim() !== "") return Number(value);
  return NaN;
}

export const Schema = {
  tier: {
    Need: { min: 0, max: 999999, default: 0 },
    Have: { min: 0, max: 999999, default: 0 },
    Bonus: { min: 0, max: 1000, default: 0 },
  },
  baseDrop: { min: 0, max: 100, default: 3 },
  primaryMultiplier: { min: 100, max: 100000, default: 1500 },
  secondaryMultiplier: { min: 100, max: 100000, default: 225 },
  shopRequire: { min: 0, max: 999999, default: 0 },
  ceOwned: { min: 0, max: 99, default: 0 },
  ceEquipLimit: { min: 1, max: 6, default: 6 },
};

export const Validator = {
  clamp(value, min, max) {
    const num = strictNumber(value);
    if (Number.isNaN(num)) return min;
    const clamped = Math.min(max, Math.max(min, num));
    // Normalize -0 so a caller never receives a signed zero from a bound.
    return clamped === 0 ? 0 : clamped;
  },

  validate(value, schema) {
    return this.clamp(value, schema.min, schema.max);
  },

  validateStorageData(data) {
    if (!data || typeof data !== "object" || Array.isArray(data)) {
      return null;
    }
    /* Legacy payloads carry no `_v` and stay loadable; any other version is refused rather than
       silently misread as the current shape. */
    if (data._v !== undefined && data._v !== STORAGE_SCHEMA_VERSION) {
      return null;
    }
    const allowedKeys = [
      ...TIERS.flatMap((t) => TIER_FIELDS.map((f) => `${t}${f}`)),
      "baseDrop",
      "primaryMultiplier",
      "secondaryMultiplier",
    ];
    const sanitized = {};
    for (const key of allowedKeys) {
      if (key in data) {
        const num = strictNumber(data[key]);
        if (!Number.isNaN(num)) {
          sanitized[key] = num;
        }
      }
    }
    return sanitized;
  },

  /* Bond Gain CE picks (either sub-tab) come back from localStorage as an arbitrary value. Keep only
     zero-padded numeric id strings (servant ids are "001"-style, CE ids "9400970"-style, so 3 digits or
     more), deduped, in the order they were saved; ids gone from the data files are dropped by the
     caller. Not validateStorageData — that coerces every key through parseFloat. */
  validatePicks(value: any): string[] {
    if (!Array.isArray(value)) return [];
    const seen = new Set<string>();
    value.forEach((id) => {
      if (typeof id === "string" && /^\d{3,}$/.test(id)) seen.add(id);
    });
    return [...seen];
  },
};
