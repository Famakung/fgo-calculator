import { BOND_CONSTANTS, GRAND_CLASSES, GRAND_DIFFICULTIES, QUEST_TIERS } from "../constants.js";
import { Validator } from "./schema.js";

/* ============================================
   QUEST (Bond tab quest picker)
   ============================================ */
export const Quest = {
  /* Apply `Math.ceil(bond * 1.2)` `steps` times for the chosen `+` / `★` tier. */
  _applyTier(baseBond, tier = "") {
    let bond = baseBond;
    const entry = QUEST_TIERS.find((t) => t.key === tier);
    const steps = entry ? entry.steps : 0;
    for (let i = 0; i < steps; i++) {
      bond = Math.ceil(bond * BOND_CONSTANTS.RAID_TIER_STEP_MULTIPLIER);
    }
    return bond;
  },

  /* Bond points paid by a Free Quest of the given recommended level (`recLv * 10 + 15`),
     scaled by the chosen `+` / `★` tier if any. */
  freeQuestBond(recLv = BOND_CONSTANTS.DEFAULT_REC_LV, tier = "") {
    const lv = Math.floor(Validator.clamp(recLv, BOND_CONSTANTS.MIN_REC_LV, BOND_CONSTANTS.MAX_REC_LV));
    return this._applyTier(lv * BOND_CONSTANTS.FREE_QUEST_BOND_PER_LV + BOND_CONSTANTS.FREE_QUEST_BOND_BASE, tier);
  },

  /* Bond points paid by a Raid Boss/Bleached Earth quest: `freeQuestBond(recLv) * 2`,
     then `Math.ceil(bond * 1.2)` applied `steps` times for the chosen `+` / `★` tier. */
  raidQuestBond(recLv = BOND_CONSTANTS.DEFAULT_RAID_REC_LV, tier = "") {
    return this._applyTier(this.freeQuestBond(recLv) * BOND_CONSTANTS.RAID_BOND_MULTIPLIER, tier);
  },

  /* What one run of the quest the player picked pays in bond points. Free Quest computes
     `recLv * 10 + 15` (plus tier steps); Grand Duel pays its difficulty's figure whatever the class is;
     Raid Boss/Bleached Earth scales `freeQuestBond * 2` by its tier steps. */
  bondPerRun(
    { questMain = "", questDiff = "", customTier = "", raidRecLv = BOND_CONSTANTS.DEFAULT_RAID_REC_LV, raidTier = "" },
    customRecLv = BOND_CONSTANTS.DEFAULT_REC_LV,
  ) {
    if (questMain === "fq") {
      return this.freeQuestBond(customRecLv, customTier);
    }
    if (questMain === "gd") {
      const difficulty = GRAND_DIFFICULTIES.find((d) => d.key === questDiff);
      return difficulty ? difficulty.bond : 0;
    }
    if (questMain === "rb") {
      return this.raidQuestBond(raidRecLv, raidTier);
    }
    return 0;
  },

  /* What one run of the quest costs in AP. Free Quest uses customAp (defaulting to 22 AP),
     Grand Duel is 40 AP, Raid Boss / Storm Pod uses raidAp (defaulting to 40 AP). */
  apPerRun({ questMain = "", raidAp = BOND_CONSTANTS.DEFAULT_RAID_AP }, customAp = BOND_CONSTANTS.DEFAULT_CUSTOM_AP) {
    if (questMain === "fq") {
      return Validator.clamp(customAp, 0, BOND_CONSTANTS.MAX_CUSTOM_AP);
    }
    if (questMain === "gd") {
      return BOND_CONSTANTS.GRAND_DUEL_AP;
    }
    if (questMain === "rb") {
      return Validator.clamp(raidAp, 0, BOND_CONSTANTS.MAX_CUSTOM_AP);
    }
    return 0;
  },

  /* How many Golden Fruits (restoring maxAp each) are needed to cover totalAp. */
  goldenFruit(totalAp, maxAp) {
    if (!(totalAp > 0) || !(maxAp > 0)) return 0;
    return Math.ceil(totalAp / maxAp);
  },

  /* The class trait ids a Grand Duel choice allows, or null when the party is unrestricted — "All",
     and every quest outside Grand Duel. */
  classIds(questClass = "") {
    const group = GRAND_CLASSES.find((c) => c.key === questClass);
    return group && group.classes ? group.classes : null;
  },

  /* What the servant picker actually filters on: the classes the player left selected, kept inside the
     quest's group. A selection carried over from somewhere else (the party filter persisted, then the
     quest changed) is ignored, and nothing picked inside a group means the whole group — never the
     roster. Without a group the picker's own selection rules, empty meaning no class filter at all. */
  pickedClassIds(classFilters, lockedClasses) {
    const picked = (classFilters || []).filter((id) => !lockedClasses || lockedClasses.includes(id));
    return picked.length > 0 ? picked : lockedClasses || [];
  },

  /* Does this servant's class belong to the party restriction? `traits` is the servant's own class
     trait id list (the same list the picker filters on). */
  matchesClass(traits, questClass) {
    const ids = this.classIds(questClass);
    if (!ids) return true;
    const allowed = new Set(ids);
    return (traits || []).some((t) => allowed.has(t));
  },
};
