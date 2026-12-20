/**
 * Bond Calculator tab store (Svelte 5 runes).
 *
 * Ported from the legacy `src/scripts/bond-app.js` and its `bond/` modules
 * (`persistence`, `quest-selector`, `party-slots`, `results-render`). Owns the six party slots, the
 * per-quest parking of whole parties, the quest picker values, the selector-modal open state and the
 * last calculated plan. Persistence keeps the legacy `fgo_bond_calculator_data` key and its
 * `_corrupt_backup` safety net, so a returning player's party, quest and typed bond figures survive.
 */
import {
  BOND_CONSTANTS,
  BOND_STORAGE_KEY,
  SERVANT_MAX_SLOTS,
  QUEST_FAMILIES,
  GRAND_CLASSES,
  GRAND_DIFFICULTIES,
  QUEST_TIERS,
} from "#core/constants";
import { Validator, SlotCEs, Quest, computeBondPartyResults } from "#core/domain";
import { CEById, CEData, TraitNames } from "#stores/ce-data.svelte";
import { ServantData } from "#stores/data.svelte";
import { t } from "#core/i18n";

export type BondSlotType = "normal" | "support";
export type QuestFamily = "fq" | "rb" | "gd";

/** A grouped CE pick carries both the series (group) id and the option chosen from it. */
export interface BondCEGroupEntry {
  groupId: string;
  optionId: string;
}

/** One position of a slot's essence list; `null` is a pending hole the CE picker owns. */
export type BondCEEntry = string | BondCEGroupEntry | null;

export interface BondSlot {
  servantId: string | null;
  bondNeeded: number;
  bondLevel: number;
  targetLevel: number;
  type: BondSlotType;
  maxBond: boolean;
  bond15: boolean;
  ascension: string | null;
  ces: BondCEEntry[];
  grand: boolean;
}

/* One servant slot's shape. Every place a slot is created or cleared goes through here. */
export function defaultSlot(overrides: Partial<BondSlot> = {}): BondSlot {
  return {
    servantId: null,
    bondNeeded: 0,
    bondLevel: BOND_CONSTANTS.MIN_BOND_LEVEL,
    targetLevel: BOND_CONSTANTS.MIN_BOND_LEVEL + 1,
    type: "normal",
    maxBond: false,
    bond15: false,
    ascension: null,
    ces: [],
    grand: false,
    ...overrides,
  };
}

function freshSlots(): BondSlot[] {
  return Array.from({ length: SERVANT_MAX_SLOTS }, () => defaultSlot());
}

export class BondState {
  slots = $state<BondSlot[]>(freshSlots());
  /* Parties filed by quest choice; the live one is `slots`, so its own key is absent here. */
  parties = $state<Record<string, BondSlot[]>>({});
  questMain = $state<QuestFamily>("fq");
  questClass = $state<string>(GRAND_CLASSES[0].key);
  questDiff = $state<string>(GRAND_DIFFICULTIES[0].key);
  customRecLv = $state<number>(BOND_CONSTANTS.DEFAULT_REC_LV);
  customAp = $state<number>(BOND_CONSTANTS.DEFAULT_CUSTOM_AP);
  customTier = $state<string>("");
  raidRecLv = $state<number>(BOND_CONSTANTS.DEFAULT_RAID_REC_LV);
  raidAp = $state<number>(BOND_CONSTANTS.DEFAULT_RAID_AP);
  raidTier = $state<string>("");
  maxAp = $state<number>(BOND_CONSTANTS.DEFAULT_MAX_AP);
  teapotCount = $state<number>(0);
  teapotOn = $state<boolean>(false);
  /* False until `init()` restores the saved party; drives the pre-hydration cloak on `#servantGrid`. */
  hydrated = $state<boolean>(false);

  resultsVisible = $state(false);
  slotResults = $state.raw<any[]>([]);
  resultBondPerRun = $state(0);
  resultApPerRun = $state(0);
  resultTeapotStock = $state(0);

  servantPickerSlot = $state<number | null>(null);
  ascensionTarget = $state.raw<{ slotIndex: number; servant: any } | null>(null);
  cePickerTarget = $state.raw<{ slotIndex: number; position: number } | null>(null);
  ceSubTarget = $state.raw<{ slotIndex: number; position: number; groupCE: any } | null>(null);

  /* Non-reactive coordination: the load is done once, and the selector-open counter drops a stale
     open that a fast second click raced. */
  _initialized = false;
  _ensurePromise: Promise<void> | null = null;

  constructor() {
    /* Restore the lightweight quest/numeric fields synchronously so QuestSelector, Max AP and Teapot
       paint their saved values on frame 1; the servant-bearing `slots`/`parties` wait for `init()`
       after the index loads. */
    if (typeof localStorage !== "undefined") {
      try {
        const raw = localStorage.getItem(BOND_STORAGE_KEY);
        const data = raw ? JSON.parse(raw) : null;
        if (data && typeof data === "object") Object.assign(this, this._sanitizeQuestFields(data));
      } catch (_e) {
        /* corrupt payload: `loadState()` parks the backup and falls back once the index loads */
      }
    }
    this.applyBondQuestAttribute();
  }

  /* Sanitize the quest/numeric fields, shared by the constructor's frame-1 restore and the full
     `loadState()` restore so the two can never drift. Pure: no reads of `this` or storage. */
  _sanitizeQuestFields(data: any) {
    const oneOf = (value: any, keys: string[]) => (keys.includes(value) ? value : "");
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
    const fallbackRecLv = data.questSub === "fq83" ? 83 : BOND_CONSTANTS.DEFAULT_REC_LV;
    return {
      questMain,
      questClass,
      questDiff,
      customRecLv: Math.floor(
        Validator.clamp(
          data.customRecLv !== undefined ? data.customRecLv : fallbackRecLv,
          BOND_CONSTANTS.MIN_REC_LV,
          BOND_CONSTANTS.MAX_REC_LV,
        ),
      ),
      customAp: Validator.clamp(
        data.customAp !== undefined ? data.customAp : BOND_CONSTANTS.DEFAULT_CUSTOM_AP,
        0,
        BOND_CONSTANTS.MAX_CUSTOM_AP,
      ),
      customTier: oneOf(
        data.customTier,
        QUEST_TIERS.map((t) => t.key),
      ),
      raidRecLv: Math.floor(
        Validator.clamp(
          data.raidRecLv !== undefined ? data.raidRecLv : BOND_CONSTANTS.DEFAULT_RAID_REC_LV,
          BOND_CONSTANTS.MIN_REC_LV,
          BOND_CONSTANTS.MAX_REC_LV,
        ),
      ),
      raidAp: Validator.clamp(
        data.raidAp !== undefined ? data.raidAp : BOND_CONSTANTS.DEFAULT_RAID_AP,
        0,
        BOND_CONSTANTS.MAX_CUSTOM_AP,
      ),
      raidTier: oneOf(
        data.raidTier,
        QUEST_TIERS.map((t) => t.key),
      ),
      maxAp: Validator.clamp(
        data.maxAp !== undefined ? data.maxAp : BOND_CONSTANTS.DEFAULT_MAX_AP,
        1,
        BOND_CONSTANTS.MAX_PLAYER_AP,
      ),
      teapotCount: Math.floor(Validator.clamp(data.teapotCount || 0, 0, BOND_CONSTANTS.MAX_TEAPOT_COUNT)),
      teapotOn: Boolean(data.teapotOn),
    };
  }

  /* ============================================
     LOAD / PERSIST
     ============================================ */

  /* Load the servant index, traits and bond tables, then restore the saved party. Safe to call
     repeatedly; the load runs once. */
  async ensureLoaded(): Promise<void> {
    if (this._initialized) return;
    if (!this._ensurePromise) {
      this._ensurePromise = Promise.all([
        ServantData.loadIndex(),
        ServantData.loadFullTraits(),
        ServantData.loadBondGrowth(),
      ])
        .then(() => {
          this.init();
          this._initialized = true;
        })
        .catch((e) => {
          /* Clear the guard so a transient load failure can retry. */
          this._ensurePromise = null;
          throw e;
        });
    }
    return this._ensurePromise;
  }

  init(): void {
    const saved = this.loadState();
    if (saved) {
      this.slots = saved.slots;
      this.parties = saved.parties;
      this.questMain = saved.questMain;
      this.questClass = saved.questClass;
      this.questDiff = saved.questDiff;
      this.customRecLv = saved.customRecLv;
      this.customAp = saved.customAp;
      this.customTier = saved.customTier;
      this.raidAp = saved.raidAp;
      this.raidRecLv = saved.raidRecLv;
      this.raidTier = saved.raidTier;
      this.maxAp = saved.maxAp;
      this.teapotCount = saved.teapotCount;
      this.teapotOn = saved.teapotOn;
    }
    this.applyBondQuestAttribute();
    /* The saved party is on screen now: drop the boot cloak and let the grid mark itself hydrated. */
    if (typeof document !== "undefined") {
      document.documentElement.removeAttribute("data-bond-has-party");
      document.documentElement.removeAttribute("data-bond-teapot");
    }
    this.hydrated = true;
  }

  saveState(): void {
    try {
      localStorage.setItem(
        BOND_STORAGE_KEY,
        JSON.stringify({
          slots: this.slots,
          parties: this.parties,
          questMain: this.questMain,
          questClass: this.questClass,
          questDiff: this.questDiff,
          customRecLv: this.customRecLv,
          customAp: this.customAp,
          customTier: this.customTier,
          raidAp: this.raidAp,
          raidRecLv: this.raidRecLv,
          raidTier: this.raidTier,
          maxAp: this.maxAp,
          teapotCount: this.teapotCount,
          teapotOn: this.teapotOn,
          _v: 1,
        }),
      );
      localStorage.removeItem?.(`${BOND_STORAGE_KEY}_corrupt_backup`);
    } catch (e) {
      console.warn("Failed to save bond state:", e);
    }
  }

  /* Ported verbatim from the legacy `bond/persistence.js`. A corrupt payload is parked under
     `${key}_corrupt_backup` before falling back to a fresh party. */
  loadState(): any {
    try {
      const raw = localStorage.getItem(BOND_STORAGE_KEY);
      if (!raw) return null;
      let data: any;
      try {
        data = JSON.parse(raw);
      } catch (parseErr) {
        try {
          localStorage.setItem(`${BOND_STORAGE_KEY}_corrupt_backup`, raw);
        } catch (_e) {
          /* storage full or unavailable; the parse failure is the useful signal */
        }
        throw parseErr;
      }
      if (!data || typeof data !== "object") return null;

      const level = (value: any, max: number) => Math.round(Validator.clamp(value, 0, max));
      const sanitize = (s: any, grandOn: boolean): BondSlot => {
        const bondLevel = level(s.bondLevel || 0, BOND_CONSTANTS.MAX_BOND_LEVEL - 1);
        const rawId = s.servantId ? ServantData.migrateId(s.servantId) : null;
        const rawCes = Array.isArray(s.ces) ? s.ces.map((e: any) => CEData.migrateEntry(e)) : s.ces;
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

      const partyOf = (raw: any, grandOn: boolean): BondSlot[] => {
        const list: BondSlot[] = Array.isArray(raw) ? raw.map((s: any) => sanitize(s, grandOn)) : [];
        if (list.length === 0 && !Array.isArray(raw) && data.bondNeeded) {
          list.push(defaultSlot({ bondNeeded: Validator.clamp(data.bondNeeded, 0, BOND_CONSTANTS.MAX_BOND_NEEDED) }));
        }
        while (list.length < SERVANT_MAX_SLOTS) list.push(defaultSlot());
        return list;
      };

      const fields = this._sanitizeQuestFields(data);
      const { questMain, questClass } = fields;

      const liveKey = questMain === "gd" ? questClass || "all" : "";
      const stored = data.parties && typeof data.parties === "object" ? data.parties : {};
      const parties: Record<string, BondSlot[]> = {};
      ["", ...GRAND_CLASSES.map((c) => c.key)].forEach((key) => {
        if (Array.isArray(stored[key])) parties[key] = partyOf(stored[key], Boolean(key));
      });
      const slots = parties[liveKey] || partyOf(data.slots, liveKey !== "");
      delete parties[liveKey];

      return {
        slots,
        parties,
        ...fields,
      };
    } catch (_e) {
      return null;
    }
  }

  /* ============================================
     QUEST FAMILY / PANEL VISIBILITY
     ============================================ */

  /* `.bond-quest-panel` is `display: none` until `<html data-bond-quest>` names its family. */
  applyBondQuestAttribute(questMain: QuestFamily = this.questMain): void {
    if (typeof document === "undefined") return;
    document.documentElement.dataset.bondQuest = questMain;
  }

  _partyKey(): string {
    return this.questMain === "gd" ? this.questClass || "all" : "";
  }

  /* Park the on-screen party under its own key before the quest moves off it. Copied, so the stored
     party and the live array stop sharing slot objects. */
  stashParty(): void {
    const party = this.slots.map((slot) => ({ ...slot, ces: [...slot.ces] }));
    if (party.some((slot) => slot.servantId)) this.parties[this._partyKey()] = party;
  }

  applyParty(): void {
    const key = this._partyKey();
    const stored = this.parties[key];
    this.slots = stored || freshSlots();
    if (stored) delete this.parties[key];
  }

  setQuestFamily(family: string): void {
    if (!QUEST_FAMILIES.some((f) => f.key === family) || family === this.questMain) return;
    this.stashParty();
    this.questMain = family as QuestFamily;
    this.applyParty();
    this.saveState();
    this.applyBondQuestAttribute();
  }

  setQuestClass(cls: string): void {
    this.stashParty();
    if (!cls || !GRAND_CLASSES.some((c) => c.key === cls)) cls = GRAND_CLASSES[0].key;
    this.questClass = cls;
    this.applyParty();
    this.saveState();
  }

  setQuestDiff(key: string): void {
    if (!GRAND_DIFFICULTIES.some((d) => d.key === key)) return;
    this.questDiff = key;
    this.saveState();
  }

  _setClampedNumber(
    key: "customRecLv" | "customAp" | "raidRecLv" | "raidAp" | "maxAp" | "teapotCount",
    raw: any,
    min: number,
    max: number,
    commit: boolean,
  ): void {
    const parsed = parseFloat(String(raw));
    if (isNaN(parsed) && !commit) return;
    this[key] = Math.floor(Validator.clamp(parsed, min, max));
    this.saveState();
  }

  setCustomRecLv(raw: any, commit = false): void {
    this._setClampedNumber("customRecLv", raw, BOND_CONSTANTS.MIN_REC_LV, BOND_CONSTANTS.MAX_REC_LV, commit);
  }
  setCustomAp(raw: any, commit = false): void {
    this._setClampedNumber("customAp", raw, 0, BOND_CONSTANTS.MAX_CUSTOM_AP, commit);
  }
  setRaidRecLv(raw: any, commit = false): void {
    this._setClampedNumber("raidRecLv", raw, BOND_CONSTANTS.MIN_REC_LV, BOND_CONSTANTS.MAX_REC_LV, commit);
  }
  setRaidAp(raw: any, commit = false): void {
    this._setClampedNumber("raidAp", raw, 0, BOND_CONSTANTS.MAX_CUSTOM_AP, commit);
  }
  setMaxAp(raw: any, commit = false): void {
    this._setClampedNumber("maxAp", raw, 1, BOND_CONSTANTS.MAX_PLAYER_AP, commit);
  }
  setTeapotCount(raw: any, commit = false): void {
    this._setClampedNumber("teapotCount", raw, 0, BOND_CONSTANTS.MAX_TEAPOT_COUNT, commit);
  }

  setCustomTier(key: string): void {
    if (!QUEST_TIERS.some((t) => t.key === key)) return;
    this.customTier = key;
    this.saveState();
  }

  setRaidTier(key: string): void {
    if (!QUEST_TIERS.some((t) => t.key === key)) return;
    this.raidTier = key;
    this.saveState();
  }

  setTeapotOn(value: boolean): void {
    this.teapotOn = Boolean(value);
    this.saveState();
  }

  /* ============================================
     SLOT OPERATIONS
     ============================================ */

  setServant(slotIndex: number, servantId: string, ascension: string | null): void {
    if (slotIndex < 0 || slotIndex >= this.slots.length) return;
    const slot = this.slots[slotIndex];
    slot.servantId = servantId;
    slot.ascension = ascension || null;
    const growth = ServantData.getBondGrowth(servantId);
    if (growth) {
      const lvl = Math.round(Validator.clamp(slot.bondLevel, 0, growth.length - 1));
      slot.bondNeeded = growth[lvl];
    }
    this.saveState();
  }

  clearSlot(slotIndex: number): void {
    if (slotIndex < 0 || slotIndex >= this.slots.length) return;
    this.slots[slotIndex] = defaultSlot();
    this.saveState();
  }

  swapSlots(fromIndex: number, toIndex: number): void {
    if (fromIndex === toIndex) return;
    const from = this.slots[fromIndex];
    const to = this.slots[toIndex];
    if (!from || !to) return;
    this.slots[fromIndex] = to;
    this.slots[toIndex] = from;
    this.saveState();
  }

  setSlotType(slotIndex: number, type: string): void {
    const slot = this.slots[slotIndex];
    if (!slot) return;
    slot.type = type === "support" ? "support" : "normal";
    if (slot.type === "support") {
      slot.maxBond = false;
      slot.bond15 = false;
    } else if (slot.bondLevel >= BOND_CONSTANTS.BOND_BONUS_LEVEL) {
      slot.bond15 = true;
    }
    this.saveState();
  }

  setSlotMaxBond(slotIndex: number, value: boolean): void {
    const slot = this.slots[slotIndex];
    if (!slot) return;
    slot.maxBond = Boolean(value);
    this.saveState();
  }

  setSlotBond15(slotIndex: number, value: boolean): void {
    const slot = this.slots[slotIndex];
    if (!slot) return;
    slot.bond15 = Boolean(value);
    this.saveState();
  }

  setSlotGrand(slotIndex: number, value: boolean): void {
    const slot = this.slots[slotIndex];
    if (!slot) return;
    slot.grand = Boolean(value);
    SlotCEs.trim(slot); // unticking drops the second essence, no confirmation, no restore
    this.saveState();
  }

  setSlotBondLevel(slotIndex: number, value: any): void {
    const slot = this.slots[slotIndex];
    if (!slot) return;
    const growth = ServantData.getBondGrowth(slot.servantId);
    const maxLevel = growth ? growth.length - 1 : BOND_CONSTANTS.MAX_BOND_LEVEL - 1;
    const next = Math.round(Validator.clamp(value, 0, maxLevel));
    slot.bondLevel = next;
    if (slot.targetLevel <= next) slot.targetLevel = next + 1;
    if (growth) slot.bondNeeded = growth[next];
    slot.bond15 = next >= BOND_CONSTANTS.BOND_BONUS_LEVEL;
    this.saveState();
  }

  setSlotTargetLevel(slotIndex: number, value: any): void {
    const slot = this.slots[slotIndex];
    if (!slot) return;
    const growth = ServantData.getBondGrowth(slot.servantId);
    const maxLevel = growth ? growth.length - 1 : BOND_CONSTANTS.MAX_BOND_LEVEL - 1;
    slot.targetLevel = Math.round(Validator.clamp(value, slot.bondLevel + 1, maxLevel + 1));
    this.saveState();
  }

  /* `input` never rewrites the box (that would move the caret mid-typing); `change`/`blur` clamp and
     write back through the bound value. */
  setSlotBondNeeded(slotIndex: number, raw: any, commit = false): void {
    const slot = this.slots[slotIndex];
    if (!slot || slot.type !== "normal" || slot.maxBond) return;
    if (raw === "" || raw === null || raw === undefined) {
      if (commit) {
        slot.bondNeeded = 0;
        this.saveState();
      }
      return;
    }
    const parsed = parseFloat(String(raw));
    if (isNaN(parsed) && !commit) return;
    slot.bondNeeded = Validator.clamp(parsed, 0, BOND_CONSTANTS.MAX_BOND_NEEDED);
    this.saveState();
  }

  setSlotCE(slotIndex: number, position: number, ceId: string, optionId: string | null = null): void {
    const slot = this.slots[slotIndex];
    if (!slot || position < 0 || position >= SlotCEs.capacity(slot)) return;
    slot.ces[position] = optionId ? { groupId: ceId, optionId } : ceId;
    this.saveState();
  }

  removeSlotCE(slotIndex: number, position: number): void {
    const slot = this.slots[slotIndex];
    if (!slot) return;
    slot.ces.splice(position, 1);
    this.saveState();
  }

  /* ============================================
     SELECTOR MODALS
     ============================================ */

  openServantPicker(slotIndex: number): void {
    this.servantPickerSlot = slotIndex;
  }

  closeServantPicker(): void {
    this.servantPickerSlot = null;
  }

  /* Single-select: a servant with ascensions opens the ascension picker stacked on top and keeps the
     servant modal open; everyone else is set straight away. Returns true when the caller must not close. */
  handleServantPicked(servant: any): boolean {
    const slotIndex = this.servantPickerSlot;
    if (slotIndex === null || !servant) return false;
    if (ServantData.getAscensionOptions(servant.id).length > 1) {
      this.ascensionTarget = { slotIndex, servant };
      return true;
    }
    this.setServant(slotIndex, servant.id, ServantData.getDefaultAscension(servant.id, null));
    this.closeServantPicker();
    return false;
  }

  pickAscension(ascension: string): void {
    const target = this.ascensionTarget;
    if (!target) return;
    this.setServant(target.slotIndex, target.servant.id, ascension);
    this.ascensionTarget = null;
    this.closeServantPicker();
  }

  closeAscension(): void {
    this.ascensionTarget = null;
  }

  openCePicker(slotIndex: number, position: number): void {
    this.cePickerTarget = { slotIndex, position };
  }

  openCeSubPicker(groupCE: any): void {
    if (!this.cePickerTarget) return;
    this.ceSubTarget = {
      slotIndex: this.cePickerTarget.slotIndex,
      position: this.cePickerTarget.position,
      groupCE,
    };
  }

  pickCE(ceId: string, optionId: string | null = null): void {
    const target = this.cePickerTarget;
    if (!target) return;
    this.setSlotCE(target.slotIndex, target.position, ceId, optionId);
    this.closeCePicker();
  }

  pickCESubOption(optionId: string): void {
    const sub = this.ceSubTarget;
    if (!sub) return;
    this.setSlotCE(sub.slotIndex, sub.position, sub.groupCE.id, optionId);
    this.ceSubTarget = null;
    this.closeCePicker();
  }

  closeCeSubPicker(): void {
    this.ceSubTarget = null;
  }

  closeCePicker(): void {
    this.cePickerTarget = null;
    this.ceSubTarget = null;
  }

  /* ============================================
     RESULTS
     ============================================ */

  /* The bonus line the CE chip prints in its title and alt text. */
  _ceBonusText(ce: any, ceEntry: BondCEEntry, isSupport: boolean): string {
    const bonus = SlotCEs.rate(ce, isSupport);
    if (typeof ceEntry === "object" && ceEntry && ceEntry.groupId) {
      return ce.flatBonus > 0 ? `+${ce.flatBonus} pts All` : `+${bonus}% All`;
    }
    const alsoNames = Array.isArray(ce.alsoMatch) ? ce.alsoMatch.map((t: string) => TraitNames[t] || t) : [];
    const alsoSuffix = alsoNames.length > 0 ? " or " + alsoNames.join(" or ") : "";
    if (ce.traitGroups.length > 0) {
      const groups = ce.traitGroups
        .map((group: string[]) => group.map((t) => TraitNames[t] || t).join(" or "))
        .join(" and ");
      return `+${bonus}% ${groups}${alsoSuffix}`;
    }
    if (ce.traits.length === 0) {
      return alsoNames.length > 0 ? `+${bonus}% ${alsoNames.join(" or ")}` : `+${bonus}% All`;
    }
    const traitNames = ce.traits.map((t: string) => TraitNames[t] || t);
    const joiner = ce.matchAll ? " and " : " or ";
    return `+${bonus}% ${traitNames.join(joiner)}${alsoSuffix}`;
  }

  /* Ported from the legacy `bond/results-render.js`. Prices the picked quest against the party, warns
     instead of pricing a party the game would reject, and stores the plan for `<BondResults>`. */
  calculate(): void {
    const bondPerRun = Quest.bondPerRun(
      {
        questMain: this.questMain,
        questDiff: this.questDiff,
        customTier: this.customTier,
        raidRecLv: this.raidRecLv,
        raidTier: this.raidTier,
      },
      this.customRecLv,
    );
    const apPerRun = Quest.apPerRun({ questMain: this.questMain, raidAp: this.raidAp }, this.customAp);

    if (bondPerRun <= 0) {
      alert(t("bond.alertNeedQuest"));
      return;
    }

    /* Grand Duel lets only the chosen class into the party. A restored save or a class switched after
       the picks can leave a servant who does not belong — say so instead of pricing a bad party. */
    if (this.questMain === "gd" && Quest.classIds(this.questClass)) {
      const group = GRAND_CLASSES.find((c) => c.key === this.questClass);
      for (const slot of this.slots) {
        if (!slot.servantId) continue;
        const servant = ServantData.getServant(slot.servantId);
        if (!servant || Quest.matchesClass(servant.traits, this.questClass)) continue;
        alert(t("bond.alertGrandDuel", { name: servant.name, group: group ? group.name : "" }));
        return;
      }
    }

    const maxBondServants: any[] = [];
    for (const slot of this.slots) {
      if (slot.servantId && slot.bond15) {
        const servant = ServantData.getServant(slot.servantId);
        const asc = ServantData.getDefaultAscension(slot.servantId, slot.ascension);
        maxBondServants.push({
          servantId: slot.servantId,
          name: servant ? ServantData.getAscensionName(slot.servantId, asc) : slot.servantId,
          image: servant ? ServantData.getImageForAscension(slot.servantId, asc) : null,
          altImage: servant?.altImage || null,
          altName: servant?.altName || null,
        });
      }
    }
    const maxBondBonus = maxBondServants.length * BOND_CONSTANTS.MAX_BOND_BONUS_PCT;

    const frontlineSupports: any[] = [];
    for (let i = 0; i < Math.min(this.slots.length, BOND_CONSTANTS.FRONTLINE_SIZE); i++) {
      const slot = this.slots[i];
      if (slot.servantId && slot.type === "support") {
        const servant = ServantData.getServant(slot.servantId);
        const asc = ServantData.getDefaultAscension(slot.servantId, slot.ascension);
        frontlineSupports.push({
          servantId: slot.servantId,
          name: servant ? ServantData.getAscensionName(slot.servantId, asc) : slot.servantId,
          image: servant ? ServantData.getImageForAscension(slot.servantId, asc) : null,
          altImage: servant?.altImage || null,
          altName: servant?.altName || null,
        });
      }
    }

    for (let i = 0; i < this.slots.length; i++) {
      const slot = this.slots[i];
      if (slot.type !== "normal" || !slot.servantId || slot.maxBond) continue;
      if ((slot.bondNeeded || 0) <= 0) {
        const servant = ServantData.getServant(slot.servantId);
        const asc = ServantData.getDefaultAscension(slot.servantId, slot.ascension);
        const name = servant ? ServantData.getAscensionName(slot.servantId, asc) : "";
        alert(t("bond.alertNeedBondFor", { name: name || t("bond.slotN", { n: i + 1 }) }));
        return;
      }
    }

    const teapotStock = this.teapotOn ? Math.floor(this.teapotCount || 0) : 0;
    const partyPool = SlotCEs.partyPool(this.slots);

    const ceMap: Record<string, any> = {};
    for (const pooled of partyPool) {
      const ceEntry = pooled.entry;
      const ceId = typeof ceEntry === "object" && ceEntry && ceEntry.groupId ? ceEntry.groupId : ceEntry;
      if (ceId && !ceMap[ceId]) {
        const ce = CEById.get(ceId);
        if (ce) ceMap[ceId] = ce;
      }
    }

    const serializableSlots: any[] = [];
    for (let i = 0; i < this.slots.length; i++) {
      const slot = this.slots[i];
      if (slot.type !== "normal" || !slot.servantId || slot.maxBond) continue;
      const bondNeeded = slot.bondNeeded || 0;
      if (bondNeeded <= 0) continue;

      const servantId = slot.servantId;
      const servant = ServantData.getServant(servantId);
      const ascension = ServantData.getDefaultAscension(servantId, slot.ascension);
      const traitSet = servant ? ServantData.getTraitSetForAscension(servantId, ascension) : new Set<string>();

      serializableSlots.push({
        index: i,
        servantId,
        bondNeeded,
        bondLevel: slot.bondLevel || 0,
        targetLevel: slot.targetLevel || 0,
        isFrontline: i < BOND_CONSTANTS.FRONTLINE_SIZE,
        name: servant ? ServantData.getAscensionName(servantId, ascension) : servantId,
        image: servant ? ServantData.getImageForAscension(servantId, ascension) : null,
        altImage: servant?.altImage || null,
        altName: servant?.altName || null,
        traits: [...traitSet],
        growth: ServantData.getBondGrowth(servantId),
      });
    }

    if (serializableSlots.length === 0) {
      alert(t("bond.alertNeedServants"));
      return;
    }

    const result = computeBondPartyResults({
      bondPerRun,
      teapotStock,
      maxBondBonus,
      maxBondServants,
      frontlineSupports,
      partyPool,
      ceMap,
      slots: serializableSlots,
    });

    const slotResults = result?.slotResults || [];
    if (slotResults.length === 0) {
      alert(t("bond.alertNeedServants"));
      return;
    }

    this.saveState();
    this.slotResults = slotResults;
    this.resultBondPerRun = bondPerRun;
    this.resultApPerRun = apPerRun;
    this.resultTeapotStock = teapotStock;
    this.resultsVisible = true;
  }
}

export const bondState = new BondState();
