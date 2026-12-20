import { TIERS, MAX_ITERATIONS, EPSILON, BOND_CONSTANTS } from "../plain-constants";
import { Validator } from "./schema";
import { TraitMatcher } from "../ce-matcher";

export const Calculator = {
  calcDropRate(base, bonus, multiplier) {
    return Math.round((base + bonus) * multiplier * 100) / 100;
  },

  calcDeficits(needs, haves) {
    const deficits = {};
    TIERS.forEach((tier) => {
      deficits[tier] = Math.max(0, needs[tier] - haves[tier]);
    });
    return deficits;
  },

  calcOptimalRuns(deficits, dropRates) {
    const runs = { bronze: 0, silver: 0, gold: 0 };
    const remaining = { ...deficits };
    let iterations = 0;

    while (TIERS.some((t) => remaining[t] > EPSILON) && iterations < MAX_ITERATIONS) {
      iterations++;
      const maxTier = TIERS.reduce((a, b) => (remaining[a] >= remaining[b] ? a : b));
      const quest = dropRates[maxTier];
      const totalRate = quest.primary.rate + quest.secondary.rate;
      if (totalRate <= 0) {
        return { runs, error: "Drop rates too low" };
      }
      remaining[quest.primary.tier] -= quest.primary.rate;
      remaining[quest.secondary.tier] -= quest.secondary.rate;
      runs[maxTier]++;
    }

    const exact = solveLegacyRuns(deficits, dropRates, runs);
    if (exact) return { runs: exact };
    if (iterations >= MAX_ITERATIONS) {
      return { runs, warning: "Calculation limit reached" };
    }
    return { runs };
  },
};

function legacyRate(dropRates, questTier, dropTier) {
  const quest = dropRates && dropRates[questTier];
  if (!quest) return 0;
  let rate = 0;
  if (quest.primary && quest.primary.tier === dropTier) rate += quest.primary.rate;
  if (quest.secondary && quest.secondary.tier === dropTier) rate += quest.secondary.rate;
  return rate;
}

function solveLegacyRuns(deficits, dropRates, fallback) {
  const pb = legacyRate(dropRates, "bronze", "bronze");
  const ps = legacyRate(dropRates, "silver", "silver");
  const pg = legacyRate(dropRates, "gold", "gold");
  if (pb <= 0 || ps <= 0 || pg <= 0) return null;
  const gb = legacyRate(dropRates, "gold", "bronze");
  const sb = legacyRate(dropRates, "silver", "bronze");
  const bs = legacyRate(dropRates, "bronze", "silver");
  const gs = legacyRate(dropRates, "gold", "silver");
  const bg = legacyRate(dropRates, "bronze", "gold");
  const sg = legacyRate(dropRates, "silver", "gold");
  if (sb > 0) return null;
  const db = Math.max(0, deficits.bronze || 0);
  const ds = Math.max(0, deficits.silver || 0);
  const dg = Math.max(0, deficits.gold || 0);
  const maxG = Math.min(MAX_ITERATIONS, Math.ceil(dg / pg));
  let best = fallback && fallback.bronze + fallback.silver + fallback.gold < MAX_ITERATIONS ? fallback : null;
  let bestTotal = best ? best.bronze + best.silver + best.gold : Infinity;
  for (let g = 0; g <= maxG; g++) {
    const b = Math.max(0, Math.ceil((db - g * gb - EPSILON) / pb));
    const s = Math.max(0, Math.ceil((ds - b * bs - g * gs - EPSILON) / ps));
    const gFinal = Math.max(g, Math.ceil((dg - b * bg - s * sg - EPSILON) / pg));
    const total = b + s + gFinal;
    if (total < bestTotal) {
      bestTotal = total;
      best = { bronze: b, silver: s, gold: gFinal };
    }
  }
  return best;
}

/* ============================================
   BOND LEVEL CALCULATOR (Bond Calculator per-level run breakdown)
   ============================================ */
export const BondLevelCalculator = {
  /* Group the runs by the bond levels they actually cross, using the servant's own point table.
     growth[i] = bond points needed while standing at level i to reach level i+1.
     typedCost replaces the cost of the starting level only — that is the figure the game shows for
     the player's partial progress, while every level above it comes from the table.
     runBudget caps the runs the plan may spend (a Stargazer's Teapot stock); when it binds, the walk
     stops where the money ran out and reports that level so the caller can continue at another rate.
     Returns { rows: [{ from, to, runs }], total, spansLevels, stopLevel, stopRuns, stopOwed }. */
  plan({ growth, current, target, bondPerRun, typedCost = 0, runBudget = Infinity }) {
    const rows: any[] = [];
    const none = { rows, total: 0, spansLevels: false, stopLevel: null, stopRuns: 0, stopOwed: 0 };
    if (!Array.isArray(growth) || growth.length === 0 || !(bondPerRun > 0)) return none;

    const start = Math.round(
      Validator.clamp(current, BOND_CONSTANTS.MIN_BOND_LEVEL, BOND_CONSTANTS.MAX_BOND_LEVEL - 1),
    );
    const goal = Math.round(Validator.clamp(target, BOND_CONSTANTS.MIN_BOND_LEVEL + 1, BOND_CONSTANTS.MAX_BOND_LEVEL));
    if (goal <= start) return none;

    let level = start;
    let carry = 0;
    let budget = runBudget;
    let stopLevel: any = null;
    let stopRuns = 0;
    let stopOwed = 0;
    let iterations = 0;

    while (level < goal && iterations++ < MAX_ITERATIONS) {
      const rowStart = level;
      const cost = level === start && typedCost > 0 ? typedCost : (growth[level] ?? 0);
      const runs = Math.max(0, Math.ceil((cost - carry) / bondPerRun));
      if (runs > budget) {
        // The budget dies inside this level: where it stopped, how far it got, what the level still owes.
        stopLevel = level;
        stopRuns = budget;
        stopOwed = cost - carry - budget * bondPerRun;
        break;
      }
      carry += runs * bondPerRun - cost;
      budget -= runs;
      level += 1;
      if (level >= BOND_CONSTANTS.BOND_CARRY_LIMIT) carry = 0;

      // One run can clear several levels, so keep spending the surplus on the levels above it.
      while (level < goal && level < growth.length && carry >= growth[level]) {
        carry -= growth[level];
        level += 1;
        if (level >= BOND_CONSTANTS.BOND_CARRY_LIMIT) carry = 0;
      }

      rows.push({ from: rowStart, to: level, runs });
    }

    const total = rows.reduce((sum, row) => sum + row.runs, 0);
    return {
      rows,
      total,
      spansLevels: rows.length > 1 || (rows.length === 1 && rows[0].to - rows[0].from > 1),
      stopLevel,
      stopRuns,
      stopOwed,
    };
  },
};

/* ============================================
   STARGAZER'S TEAPOT (Bond Calculator ×2 item)
   ============================================ */
/* One teapot per quest run, and a run pays every servant in the party, so the stock is counted in
   party runs and a servant who finishes early costs no extra teapots. */
export const Teapot = {
  /* Split one servant's plan across the party's stock. The boosted walk spends the teapots and reports
     the level it died on; the ordinary walk continues from that level owing what the boosted runs left
     unpaid. stock 0 means no teapot: one ordinary plan, `out` false, `off` null.
     Returns { on, off, out, runs } — two BondLevelCalculator plans, whether the stock fell short, and
     the boosted runs actually paid. `on.rows` names only the levels those runs really cleared: a
     teapot spent inside a level the stock never finished adds to `runs` but to no row, because the
     servant is still on that level when the teapots end and the continuation owns it. */
  plan({ growth, current, target, onPerRun, offPerRun, typedCost, stock }) {
    const spend = stock > 0 && offPerRun > 0;
    const on = BondLevelCalculator.plan({
      growth,
      current,
      target,
      bondPerRun: onPerRun,
      typedCost,
      runBudget: spend ? stock : Infinity,
    });
    const planRuns = on.total;
    if (!spend || on.stopLevel === null) return { on, off: null, out: false, runs: planRuns };

    const off = BondLevelCalculator.plan({
      growth,
      current: on.stopLevel,
      target,
      bondPerRun: offPerRun,
      typedCost: on.stopOwed,
    });
    return { on, off, out: true, runs: on.total + on.stopRuns };
  },
};

/* ============================================
   SLOT CEs (Bond Calculator per-slot craft essences)
   ============================================ */
/* Each servant slot owns its essences: one normally, two when the player ticks Grand Servant. The
   party maths does not move — every equipped essence still boosts every servant — so the bonus comes
   from the pool of every slot's list, not from a list the player keeps beside the party. */
export const SlotCEs = {
  capacity(slot) {
    return slot && slot.grand ? BOND_CONSTANTS.GRAND_MAX_CE_SLOTS : BOND_CONSTANTS.MAX_CE_SLOTS;
  },

  /* Shortens the slot's own list in place, keeping the leading entries: unticking Grand removes the
     second essence, never the first. */
  trim(slot) {
    if (slot && Array.isArray(slot.ces)) {
      slot.ces.length = Math.min(slot.ces.length, this.capacity(slot));
    }
    return slot;
  },

  /* Each pooled essence keeps the flag of the servant wearing it: a borrowed support's essence pays that
     CE's friend-side rate (`supportBonus`, e.g. 0910 Chaldea Teatime 15% instead of the self 5%), so the
     maths needs to know whose servant it sits on. */
  partyPool(slots) {
    const pool: any[] = [];
    (slots || []).forEach((slot) => {
      (slot && slot.ces ? slot.ces : []).forEach((entry) => {
        if (entry) pool.push({ entry, isSupport: slot.type === "support" }); // a pending null hole belongs to the picker, not to the party
      });
    });
    return pool;
  },

  /* What one equipped essence contributes to a party: the CE's friend-side rate when a borrowed support
     servant wears it, its own rate otherwise. */
  rate(ce, isSupport) {
    return isSupport && ce.supportBonus ? ce.supportBonus : ce.bonus;
  },

  /* The shape rule loadState() already applied to the old flat pool: a non-empty string id, or a
     group entry carrying both its groupId and the optionId picked from it. */
  isValidEntry(entry) {
    if (typeof entry === "string") return entry.length > 0;
    return !!(entry && typeof entry === "object" && entry.groupId && entry.optionId);
  },

  sanitize(rawCes, rawGrand) {
    const ces = (Array.isArray(rawCes) ? rawCes : []).filter((entry) => this.isValidEntry(entry));
    return this.trim({ ces, grand: Boolean(rawGrand) });
  },
};

/* ============================================
   PURE BOND PARTY CALCULATION (Worker-safe)
   ============================================ */
export function computeBondPartyResults({
  bondPerRun,
  teapotStock = 0,
  maxBondBonus = 0,
  maxBondServants = [],
  frontlineSupports = [],
  partyPool = [],
  ceMap = {},
  slots = [],
}: any): any {
  const boosted = teapotStock > 0;
  const slotResults: any[] = [];

  for (const slot of slots) {
    const traitSet = new Set(slot.traits || []);
    let ceBonusPercent = maxBondBonus;
    const appliedCEs: any[] = [];

    if (slot.isFrontline) {
      appliedCEs.push({
        id: "frontline",
        name: "Frontline",
        bonus: BOND_CONSTANTS.FRONTLINE_BONUS_PCT,
        image: "icons/bond_icon.webp",
      });
    }
    frontlineSupports.forEach((fs) => {
      appliedCEs.push({
        id: "support_" + fs.servantId,
        name: fs.name,
        bonus: 4,
        image: fs.image,
        altImage: fs.altImage,
        altName: fs.altName,
        isSupport: true,
      });
    });
    maxBondServants.forEach((mb) => {
      appliedCEs.push({
        id: "maxbond_" + mb.servantId,
        name: mb.name,
        bonus: 25,
        image: mb.image,
        altImage: mb.altImage,
        altName: mb.altName,
        isMaxBond: true,
      });
    });

    let flatBonus = 0;
    partyPool.forEach((pooled) => {
      const ceEntry = pooled.entry;
      let ceId;
      let optionId;
      if (typeof ceEntry === "object" && ceEntry.groupId) {
        ceId = ceEntry.groupId;
        optionId = ceEntry.optionId;
      } else {
        ceId = ceEntry;
        optionId = null;
      }

      const ce = ceMap[ceId];
      if (!ce) return;

      const rate = SlotCEs.rate(ce, pooled.isSupport);

      if (ce.isGroup) {
        if (!TraitMatcher.matches(traitSet, ce)) return;
        const option = ce.options ? ce.options.find((o) => o.id === optionId) : null;
        if (option) {
          if (ce.flatBonus > 0) {
            flatBonus += ce.flatBonus;
            appliedCEs.push({
              id: option.id,
              name: option.name,
              flatBonus: ce.flatBonus,
              image: option.image,
              thumbImage: option.thumbImage,
              isFlatBonus: true,
            });
          } else if (rate > 0) {
            ceBonusPercent += rate;
            appliedCEs.push({
              id: option.id,
              name: option.name,
              bonus: rate,
              image: option.image,
              thumbImage: option.thumbImage,
            });
          }
        }
      } else {
        const matched = TraitMatcher.matches(traitSet, ce);
        if (matched) {
          if (ce.flatBonus > 0) {
            flatBonus += ce.flatBonus;
            appliedCEs.push({ ...ce, flatBonus: ce.flatBonus, isFlatBonus: true });
          } else if (rate > 0) {
            ceBonusPercent += rate;
            appliedCEs.push({ ...ce, bonus: rate });
          }
        }
      }
    });

    // Step 1: bonus = base * bonus% rounded down (just the bonus part)
    let totalBonus = Math.floor((bondPerRun * ceBonusPercent) / 100);
    // Step 2: apply frontline (+20%) and support (+4% each) to multiplier and flat
    const multiplierPercent =
      100 +
      (slot.isFrontline ? BOND_CONSTANTS.FRONTLINE_BONUS_PCT : 0) +
      frontlineSupports.length * BOND_CONSTANTS.SUPPORT_BONUS_PCT;
    if (multiplierPercent > 100) {
      totalBonus = Math.floor((totalBonus * multiplierPercent) / 100);
    }
    if (slot.isFrontline) {
      totalBonus += Math.floor(bondPerRun * BOND_CONSTANTS.FRONTLINE_BONUS_FRACTION);
    }
    if (frontlineSupports.length > 0) {
      totalBonus += Math.floor((bondPerRun * frontlineSupports.length * BOND_CONSTANTS.SUPPORT_BONUS_PCT) / 100);
    }
    // Step 3: add flat bonus
    totalBonus += flatBonus;
    // Step 4: effectiveBond = base + totalBonus
    const effectiveBond = bondPerRun + totalBonus;
    // Step 5: a teapot-powered run pays that whole amount again, until the stock is gone.
    const perRun = boosted ? effectiveBond * BOND_CONSTANTS.TEAPOT_MULTIPLIER : effectiveBond;
    // The typed figure prices the level the player stands on; the table prices every one above it.
    const teapot = Teapot.plan({
      growth: slot.growth,
      current: slot.bondLevel || 0,
      target: slot.targetLevel || 0,
      onPerRun: perRun,
      offPerRun: effectiveBond,
      typedCost: slot.bondNeeded,
      stock: teapotStock,
    });
    const bondPlan = teapot.on;
    const offPlan = teapot.off;
    const teapotOut = teapot.out;
    const runs = teapot.runs;
    slotResults.push({
      index: slot.index,
      servantId: slot.servantId,
      name: slot.name,
      image: slot.image,
      altImage: slot.altImage,
      altName: slot.altName,
      bondNeeded: slot.bondNeeded,
      effectiveBond,
      totalBonus,
      runs,
      bondPlan,
      teapotRuns: boosted ? runs : 0,
      teapotOffRuns: offPlan ? offPlan.total : 0,
      teapotBonus: boosted ? effectiveBond : 0,
      teapotOut,
      offPlan,
      ceBonus: ceBonusPercent,
      appliedCEs,
      isFrontline: slot.isFrontline,
    });
  }

  return { slotResults };
}
