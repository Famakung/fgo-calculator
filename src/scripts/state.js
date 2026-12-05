import { TIERS, TIER_FIELDS, STORAGE_KEY } from "./constants.js";
import { Schema, Validator, STORAGE_SCHEMA_VERSION } from "./domain.js";

export const StateManager = {
  createInitial() {
    const tiers = {};
    TIERS.forEach((tier) => {
      tiers[tier] = { need: 0, have: 0, bonus: 0 };
    });
    return {
      tiers,
      baseDrop: Schema.baseDrop.default,
      primaryMultiplier: Schema.primaryMultiplier.default,
      secondaryMultiplier: Schema.secondaryMultiplier.default,
      results: null,
    };
  },

  updateTier(state, tier, field, value) {
    return {
      ...state,
      tiers: {
        ...state.tiers,
        [tier]: {
          ...state.tiers[tier],
          [field]: value,
        },
      },
    };
  },

  updateSetting(state, key, value) {
    return { ...state, [key]: value };
  },
};

/* Lightweight pub/sub store for targeted, keyed DOM updates. */
export function createStore(initialState) {
  let state = initialState;
  const listeners = new Map();

  const emit = (topic, payload) => {
    const set = listeners.get(topic);
    if (set) {
      for (const fn of set) fn(state, payload, topic);
    }
    if (topic !== "*") {
      const wild = listeners.get("*");
      if (wild) {
        for (const fn of wild) fn(state, payload, topic);
      }
    }
  };

  return {
    getState() {
      return state;
    },
    setState(nextState, topic = "*", payload = null) {
      state = nextState;
      emit(topic, payload);
    },
    notify(topic, payload = null) {
      emit(topic, payload);
    },
    subscribe(topic, fn) {
      let set = listeners.get(topic);
      if (!set) {
        set = new Set();
        listeners.set(topic, set);
      }
      set.add(fn);
      return () => set.delete(fn);
    },
  };
}

export const Persistence = {
  save(state) {
    try {
      const data = {
        _v: STORAGE_SCHEMA_VERSION,
        ...TIERS.flatMap((tier) =>
          TIER_FIELDS.map((field) => ({
            [`${tier}${field}`]: state.tiers[tier][field.toLowerCase()],
          })),
        ).reduce((a, b) => ({ ...a, ...b }), {}),
        baseDrop: state.baseDrop,
        primaryMultiplier: state.primaryMultiplier,
        secondaryMultiplier: state.secondaryMultiplier,
      };
      localStorage.setItem(STORAGE_KEY, JSON.stringify(data));
      localStorage.removeItem?.(`${STORAGE_KEY}_corrupt_backup`);
      return true;
    } catch (e) {
      console.warn("Failed to save:", e);
      return false;
    }
  },

  load() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return null;

      let data;
      try {
        data = JSON.parse(raw);
      } catch (parseErr) {
        try {
          localStorage.setItem(`${STORAGE_KEY}_corrupt_backup`, raw);
        } catch (_) {
          /* storage full or unavailable; keep the parse error as the useful signal */
        }
        throw parseErr;
      }
      const sanitized = Validator.validateStorageData(data);
      if (!sanitized) return null;

      const state = StateManager.createInitial();

      TIERS.forEach((tier) => {
        TIER_FIELDS.forEach((field) => {
          const key = `${tier}${field}`;
          if (key in sanitized) {
            state.tiers[tier][field.toLowerCase()] = Validator.validate(sanitized[key], Schema.tier[field]);
          }
        });
      });

      if ("baseDrop" in sanitized) {
        state.baseDrop = Validator.validate(sanitized.baseDrop, Schema.baseDrop);
      }
      if ("primaryMultiplier" in sanitized) {
        state.primaryMultiplier = Validator.validate(sanitized.primaryMultiplier, Schema.primaryMultiplier);
      }
      if ("secondaryMultiplier" in sanitized) {
        state.secondaryMultiplier = Validator.validate(sanitized.secondaryMultiplier, Schema.secondaryMultiplier);
      }

      return state;
    } catch (e) {
      console.warn("Failed to load:", e);
      return null;
    }
  },
};
