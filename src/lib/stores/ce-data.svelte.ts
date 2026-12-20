/**
 * Craft Essence data store (Svelte 5 runes).
 *
 * Ported from the legacy `src/scripts/ce-data.js`. Parses the generated `CE_DATA` map into the
 * display list the Bond Gain CE tab reads, resolves CE / series names through `#core/i18n`, and
 * re-resolves every name when the locale changes. `getCeLocaleVersion()` bumps after each locale
 * refresh so reactive consumers re-render; the list itself stays non-reactive for the same reason
 * `ServantData.servants` does.
 */
import { CE_DATA } from "#data/craft_essences.js";
import { TRAIT_DATA } from "#data/traits.js";
import { IMAGE_VERSION } from "#core/constants";
import { onLanguageChange, resolveCeName, resolveSeriesName } from "#core/i18n";

/* Trait names lookup */
export const TraitNames: Record<string, string> = TRAIT_DATA || {};

export interface CeOption {
  id: string;
  collectionNo: number;
  rawName: string;
  name: string;
  image: string;
  thumbImage: string;
  _search: string;
}

export interface Ce {
  id: string;
  collectionNo: number;
  rawName: string;
  name: string;
  bonus: number;
  supportBonus: number;
  traits: string[];
  matchAll: boolean;
  traitGroups: string[][];
  alsoMatch: string[];
  isGroup: boolean;
  flatBonus: number;
  image: string;
  thumbImage: string;
  _search: string;
  options?: CeOption[];
}

/* CE data parsed from CE_DATA */
export const CEList: Ce[] = (() => {
  const map: Record<string, any> = CE_DATA || {};
  return Object.entries(map)
    .map(([id, data]) => {
      const isGroup = !!data.isGroup;
      const img = `craft_essences/${id}.webp?v=${IMAGE_VERSION}`;
      const rawName = data.name || `CE ${id}`;
      const seriesName = isGroup ? resolveSeriesName(rawName) : rawName;
      const name = isGroup && seriesName !== rawName ? seriesName : resolveCeName(id, rawName);
      const collectionNo = typeof data.collectionNo === "number" ? data.collectionNo : 0;
      const cnoStr = collectionNo > 0 ? String(collectionNo) : "";
      const cnoPad = collectionNo > 0 ? cnoStr.padStart(4, "0") : "";
      const base: Ce = {
        id,
        collectionNo,
        rawName,
        name,
        bonus: data.bonus || 0,
        supportBonus: data.supportBonus || 0,
        traits: Array.isArray(data.traits) ? data.traits : [],
        matchAll: !!data.matchAll,
        traitGroups: Array.isArray(data.traitGroups) ? data.traitGroups : [],
        alsoMatch: Array.isArray(data.alsoMatch) ? data.alsoMatch : [],
        isGroup,
        flatBonus: data.flatBonus || 0,
        image: img,
        thumbImage: img,
        _search: [cnoStr, cnoPad, id, name, rawName !== name ? rawName : ""].filter(Boolean).join("\n").toLowerCase(),
      };
      if (isGroup && data.options) {
        base.options = Object.entries(data.options)
          .map(([optId, opt]: [string, any]) => {
            const optImg = `craft_essences/${optId}.webp?v=${IMAGE_VERSION}`;
            const rawOptName = opt.name || `CE ${optId}`;
            const optName =
              seriesName !== rawName && rawOptName.startsWith(rawName)
                ? `${seriesName}${rawOptName.slice(rawName.length)}`
                : resolveCeName(optId, rawOptName);
            const optCno = typeof opt.collectionNo === "number" ? opt.collectionNo : 0;
            const optCnoStr = optCno > 0 ? String(optCno) : "";
            const optCnoPad = optCno > 0 ? optCnoStr.padStart(4, "0") : "";
            return {
              id: optId,
              collectionNo: optCno,
              rawName: rawOptName,
              name: optName,
              image: optImg,
              thumbImage: optImg,
              _search: [optCnoStr, optCnoPad, optId, optName, rawOptName !== optName ? rawOptName : ""]
                .filter(Boolean)
                .join("\n")
                .toLowerCase(),
            };
          })
          .sort((a, b) => a.collectionNo - b.collectionNo || a.id.localeCompare(b.id));

        const groupOpt = data.groupImage
          ? base.options.find((o) => o.id === data.groupImage)
          : base.options.find((o) => o.id === id) || base.options[0];
        if (groupOpt) {
          base.image = groupOpt.image;
          base.thumbImage = groupOpt.thumbImage;
        }
      }
      return base;
    })
    .sort((a, b) => a.collectionNo - b.collectionNo || a.id.localeCompare(b.id));
})();

let _ceLocaleVersion = $state(0);

/** Reactive locale generation counter; bumps after `refreshCELocale()` re-resolves the names. */
export function getCeLocaleVersion(): number {
  return _ceLocaleVersion;
}

export function refreshCELocale(): void {
  for (const ce of CEList) {
    const rawName = ce.rawName || `CE ${ce.id}`;
    const seriesName = ce.isGroup ? resolveSeriesName(rawName) : rawName;
    const name = ce.isGroup && seriesName !== rawName ? seriesName : resolveCeName(ce.id, rawName);
    const cnoStr = ce.collectionNo > 0 ? String(ce.collectionNo) : "";
    const cnoPad = ce.collectionNo > 0 ? cnoStr.padStart(4, "0") : "";
    ce.name = name;
    ce._search = [cnoStr, cnoPad, ce.id, name, rawName !== name ? rawName : ""]
      .filter(Boolean)
      .join("\n")
      .toLowerCase();
    if (ce.isGroup && Array.isArray(ce.options)) {
      for (const opt of ce.options) {
        const rawOptName = opt.rawName || `CE ${opt.id}`;
        const optName =
          seriesName !== rawName && rawOptName.startsWith(rawName)
            ? `${seriesName}${rawOptName.slice(rawName.length)}`
            : resolveCeName(opt.id, rawOptName);
        const optCnoStr = opt.collectionNo > 0 ? String(opt.collectionNo) : "";
        const optCnoPad = opt.collectionNo > 0 ? optCnoStr.padStart(4, "0") : "";
        opt.name = optName;
        opt._search = [optCnoStr, optCnoPad, opt.id, optName, rawOptName !== optName ? rawOptName : ""]
          .filter(Boolean)
          .join("\n")
          .toLowerCase();
      }
    }
  }
  _ceLocaleVersion += 1;
}

/* O(1) CE lookup by ID */
export const CEById = new Map(CEList.map((ce) => [ce.id, ce]));

/* O(1) lookup for a group CE's individual options, which live off the top-level list. */
export const CEOptionById = new Map<string, CeOption>();
for (const ce of CEList) {
  if (ce.isGroup && Array.isArray(ce.options)) {
    for (const opt of ce.options) CEOptionById.set(opt.id, opt);
  }
}

/* Map legacy collectionNo to Atlas equip IDs (top-level and group options) */
const cnoToId = (() => {
  const map = new Map<number, string>();
  for (const ce of CEList) {
    if (ce.collectionNo > 0) map.set(ce.collectionNo, ce.id);
    if (ce.isGroup && Array.isArray(ce.options)) {
      for (const opt of ce.options) {
        if (opt.collectionNo > 0) map.set(opt.collectionNo, opt.id);
      }
    }
  }
  return map;
})();

export const CEData = {
  migrateId(oldId: any): any {
    if (!oldId) return oldId;
    const raw = String(oldId).trim();
    if (CEById.has(raw)) return raw;
    if (/^\d+$/.test(raw)) {
      const mapped = cnoToId.get(parseInt(raw, 10));
      if (mapped) return mapped;
    }
    return raw;
  },

  migrateEntry(entry: any): any {
    if (typeof entry === "string" || typeof entry === "number") return this.migrateId(entry);
    if (entry && typeof entry === "object" && entry.groupId) {
      return {
        ...entry,
        groupId: this.migrateId(entry.groupId),
        ...(entry.optionId ? { optionId: this.migrateId(entry.optionId) } : {}),
      };
    }
    return entry;
  },
};

/* Pre-computed list of trait-bearing CEs (cached once) */
export const TraitCEs = CEList.filter(
  (ce) => ce.traits.length > 0 || ce.traitGroups.length > 0 || ce.alsoMatch.length > 0,
);

/* Keep CE names in step with the locale. */
onLanguageChange(() => refreshCELocale());
