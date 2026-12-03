import {
  BOND_CONSTANTS,
  SERVANT_MAX_SLOTS,
  QUEST_FAMILIES,
  GRAND_CLASSES,
  GRAND_DIFFICULTIES,
  QUEST_TIERS,
  BOND_STORAGE_KEY,
} from "../constants.js";
import { Validator, SlotCEs } from "../domain.js";
import { ServantData } from "../data.js";
import { CEData } from "../ce-data.js";
import { defaultSlot } from "./party-slots.js";

export const persistenceMethods = {
  saveState() {
    try {
      localStorage.setItem(BOND_STORAGE_KEY, JSON.stringify({ ...this.state, _v: 1 }));
      localStorage.removeItem?.(`${BOND_STORAGE_KEY}_corrupt_backup`);
    } catch (e) {
      console.warn("Failed to save bond state:", e);
    }
  },

  loadState() {
    try {
      const raw = localStorage.getItem(BOND_STORAGE_KEY);
      if (!raw) return null;
      let data;
      try {
        data = JSON.parse(raw);
      } catch (parseErr) {
        try {
          localStorage.setItem(`${BOND_STORAGE_KEY}_corrupt_backup`, raw);
        } catch (_) {
          /* storage full or unavailable; the parse failure is the useful signal */
        }
        throw parseErr;
      }
      if (!data || typeof data !== "object") return null;

      /* Levels are rounded and re-clamped here because a saved slot could carry anything: an old
         save without the fields, or a level past what the servant's table covers. */
      const level = (value, max) => Math.round(Validator.clamp(value, 0, max));
      /* `grandOn` is the rule the card already shows: only a Grand Duel rack can widen to two essences, so
         a party filed outside Grand Duel is stripped of the flag on load — and `SlotCEs.sanitize` then
         trims it to one, which is the fallback an old save (ticked under Free Quest, before this rule)
         needs, or it would keep a second chip nothing can untick. */
      const sanitize = (s, grandOn) => {
        const bondLevel = level(s.bondLevel || 0, BOND_CONSTANTS.MAX_BOND_LEVEL - 1);
        const rawId = s.servantId ? ServantData.migrateId(s.servantId) : null;
        const rawCes = Array.isArray(s.ces) ? s.ces.map((e) => CEData.migrateEntry(e)) : s.ces;
        return defaultSlot({
          servantId: rawId,
          bondNeeded: Validator.clamp(s.bondNeeded || 0, 0, BOND_CONSTANTS.MAX_BOND_NEEDED),
          bondLevel,
          targetLevel: Math.min(
            Math.max(level(s.targetLevel || 0, BOND_CONSTANTS.MAX_BOND_LEVEL), bondLevel + 1),
            BOND_CONSTANTS.MAX_BOND_LEVEL,
          ),
          type: s.type === "support" ? "support" : "normal",
          maxBond: s.type === "maxbond" ? true : Boolean(s.maxBond),
          bond15: s.type === "maxbond" ? true : Boolean(s.bond15),
          ascension: typeof s.ascension === "string" && s.ascension ? s.ascension : null,
          ...SlotCEs.sanitize(rawCes, grandOn && s.grand),
        });
      };

      // A party is a full rack of six slots, padded and sanitized whoever wrote it.
      const partyOf = (raw, grandOn) => {
        const list = Array.isArray(raw) ? raw.map((s) => sanitize(s, grandOn)) : [];
        // The one save shape older than slots[]: a single bond figure.
        if (list.length === 0 && !Array.isArray(raw) && data.bondNeeded) {
          list.push(defaultSlot({ bondNeeded: Validator.clamp(data.bondNeeded, 0, BOND_CONSTANTS.MAX_BOND_NEEDED) }));
        }
        while (list.length < SERVANT_MAX_SLOTS) {
          list.push(defaultSlot());
        }
        return list;
      };

      /* Quest choices are keys into the constant tables, so a save naming a quest that no longer exists
         falls back to nothing rather than to a stale figure. */
      const oneOf = (value, keys) => (keys.includes(value) ? value : "");
      let questMain = oneOf(
        data.questMain,
        QUEST_FAMILIES.map((f) => f.key),
      );
      let questClass = oneOf(
        data.questClass,
        GRAND_CLASSES.map((c) => c.key),
      );
      let questDiff = oneOf(
        data.questDiff,
        GRAND_DIFFICULTIES.map((d) => d.key),
      );

      // A save from before the family selects spelled the whole quest as one key; land it in the new fields.
      if (!questMain) {
        const legacy = data.selectedQuest;
        if (legacy === "gd100") {
          questMain = "gd";
          questClass = "all";
          questDiff = GRAND_DIFFICULTIES[GRAND_DIFFICULTIES.length - 1].key;
        }
      }
      if (!questMain) questMain = "fq";
      if (!questClass) questClass = GRAND_CLASSES[0].key;
      if (!questDiff) questDiff = GRAND_DIFFICULTIES[0].key;

      /* A Grand Duel choice owns its party; `""` is the shared party Free Quest and an empty quest use.
         The party on screen is stored as `slots`, so its own key is read from `parties` only when it is
         parked, and a save that never had `parties` leaves every class starting empty. */
      const liveKey = questMain === "gd" ? questClass || "all" : "";
      const stored = data.parties && typeof data.parties === "object" ? data.parties : {};
      const parties = {};
      ["", ...GRAND_CLASSES.map((c) => c.key)].forEach((key) => {
        // Any other key a tampered save carries is dropped, not bloated into storage.
        if (Array.isArray(stored[key])) parties[key] = partyOf(stored[key], Boolean(key));
      });
      const slots = parties[liveKey] || partyOf(data.slots, liveKey !== "");
      delete parties[liveKey];

      const fallbackRecLv = data.questSub === "fq83" ? 83 : BOND_CONSTANTS.DEFAULT_REC_LV;
      const customRecLv = Math.floor(
        Validator.clamp(
          data.customRecLv !== undefined ? data.customRecLv : fallbackRecLv,
          BOND_CONSTANTS.MIN_REC_LV,
          BOND_CONSTANTS.MAX_REC_LV,
        ),
      );
      const customTier = oneOf(
        data.customTier,
        QUEST_TIERS.map((t) => t.key),
      );
      const raidRecLv = Math.floor(
        Validator.clamp(
          data.raidRecLv !== undefined ? data.raidRecLv : BOND_CONSTANTS.DEFAULT_RAID_REC_LV,
          BOND_CONSTANTS.MIN_REC_LV,
          BOND_CONSTANTS.MAX_REC_LV,
        ),
      );
      const raidTier = oneOf(
        data.raidTier,
        QUEST_TIERS.map((t) => t.key),
      );

      return {
        slots,
        parties,
        questMain,
        questClass,
        questDiff,
        customRecLv,
        customAp: Validator.clamp(
          data.customAp !== undefined ? data.customAp : BOND_CONSTANTS.DEFAULT_CUSTOM_AP,
          0,
          BOND_CONSTANTS.MAX_CUSTOM_AP,
        ),
        customTier,
        raidAp: Validator.clamp(
          data.raidAp !== undefined ? data.raidAp : BOND_CONSTANTS.DEFAULT_RAID_AP,
          0,
          BOND_CONSTANTS.MAX_CUSTOM_AP,
        ),
        raidRecLv,
        raidTier,
        maxAp: Validator.clamp(
          data.maxAp !== undefined ? data.maxAp : BOND_CONSTANTS.DEFAULT_MAX_AP,
          1,
          BOND_CONSTANTS.MAX_PLAYER_AP,
        ),
        // Teapots are counted in whole items; a save that never had them simply starts empty.
        teapotCount: Math.floor(Validator.clamp(data.teapotCount || 0, 0, BOND_CONSTANTS.MAX_TEAPOT_COUNT)),
        teapotOn: Boolean(data.teapotOn),
      };
    } catch (_e) {
      return null;
    }
  },
};
