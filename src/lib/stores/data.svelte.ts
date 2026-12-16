/**
 * Servant data store (Svelte 5 runes).
 *
 * Ported from the legacy `src/scripts/data.js`. It keeps the index, full traits and bond-growth
 * tables the pickers and calculators read, resolves names through `#core/i18n`, and re-resolves every
 * name when the locale changes. `dataVersion` bumps after each load / locale refresh so reactive
 * consumers re-render.
 */
import { IMAGE_VERSION } from "#core/constants";
import { dataUrl } from "#core/asset-url";
import {
  getEnglishAscensionName,
  getEnglishServantName,
  onLanguageChange,
  resolveAscensionName,
  resolveCostumeLabel,
  resolveServantName,
  t,
} from "#core/i18n";

function _resolveOptionNames(rawOptionNames: any, rawOriginalOptionNames: any): Record<string, string> {
  if (!rawOptionNames || typeof rawOptionNames !== "object") return {};
  const original = rawOriginalOptionNames && typeof rawOriginalOptionNames === "object" ? rawOriginalOptionNames : {};
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(rawOptionNames)) {
    out[k] = resolveAscensionName(v as string, original[k]);
  }
  return out;
}

function _resolveOptionLabels(rawOptionLabels: any, optionCostumeIds: any): Record<string, string> {
  if (!rawOptionLabels || typeof rawOptionLabels !== "object") return {};
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(rawOptionLabels)) {
    const cid = optionCostumeIds && optionCostumeIds[k];
    out[k] = resolveCostumeLabel(cid, v as string);
  }
  return out;
}

let BOND_TABLES_MAP: any = null;
let BOND_TABLE_BY_SVT_MAP: any = null;

const RETRY_BACKOFF_MS = [300, 800];
/* Shared immutable empty Set for the trait/NP lookups' miss paths: callers only read the result. */
const EMPTY_SET: ReadonlySet<string> = new Set();

let _dataVersion = $state(0);
let _indexVersion = $state(0);
let _localeVersion = $state(0);

/** Reactive data generation counter; bumps when an index / traits / bond load or locale refresh lands. */
export function getDataVersion(): number {
  return _dataVersion;
}

/** Reactive counter that bumps only when the servant index loads. */
export function getIndexVersion(): number {
  return _indexVersion;
}

/** Reactive counter that bumps only when servant names/labels refresh for a locale change. */
export function getLocaleVersion(): number {
  return _localeVersion;
}

function _bumpDataVersion(): void {
  _dataVersion += 1;
}

/* Fetch a JSON endpoint, retrying transient failures (network error, timeout, 5xx, 429)
   with a short backoff. A 4xx other than 429 is final: a missing file never appears
   on retry, so the caller's error path should see it at once. */
export async function fetchJsonWithRetry(
  url: string,
  { retries = 2, timeoutMs = 10000 }: { retries?: number; timeoutMs?: number } = {},
): Promise<any> {
  for (let attempt = 0; ; attempt++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    let retryable = false;
    try {
      const resp = await fetch(url, { mode: "cors", credentials: "same-origin", signal: controller.signal });
      if (!resp.ok) {
        retryable = resp.status >= 500 || resp.status === 429;
        throw new Error(`HTTP ${resp.status}`);
      }
      return await resp.json();
    } catch (err: any) {
      if (err.name === "AbortError" || err.name === "TypeError") retryable = true;
      if (!retryable || attempt >= retries) throw err;
      await new Promise((resolve) =>
        setTimeout(resolve, RETRY_BACKOFF_MS[Math.min(attempt, RETRY_BACKOFF_MS.length - 1)]),
      );
    } finally {
      clearTimeout(timer);
    }
  }
}

/* Servant data with performance optimizations */
export const ServantData = {
  servants: [] as any[],
  byId: new Map<string, any>(),
  byCno: new Map<number, string>(),
  _indexPromise: null as Promise<any[]> | null,
  _traitsPromise: null as Promise<void> | null,
  _bondPromise: null as Promise<void> | null,
  _traitsLoaded: false,

  async loadIndex(): Promise<any[]> {
    if (this.servants.length > 0) return this.servants;
    if (!this._indexPromise) {
      this._indexPromise = fetchJsonWithRetry(dataUrl("data/servants-index.json"))
        .then((map) => {
          this.load(map);
          _indexVersion += 1;
          _bumpDataVersion();
          return this.servants;
        })
        .catch((err) => {
          this._indexPromise = null;
          throw err;
        });
    }
    return this._indexPromise;
  },

  async loadFullTraits(): Promise<void> {
    if (this._traitsLoaded) return;
    if (!this._traitsPromise) {
      const traitsFetch = fetchJsonWithRetry(dataUrl("data/servants-traits.json"));
      this._traitsPromise = Promise.all([this.loadIndex(), traitsFetch])
        .then(([, traitsMap]) => {
          if (this._traitsLoaded) return;
          for (const servant of this.servants) {
            const detail = traitsMap[servant.id];
            if (!detail) continue;
            const rawTraits = detail.traits || [];
            const isArray = Array.isArray(rawTraits);
            const traits = isArray ? rawTraits : rawTraits.base || [];
            const hasAscensions =
              !isArray && typeof rawTraits === "object" && Object.keys(rawTraits).some((k) => k !== "base");
            servant.rawTraits = rawTraits;
            servant.traits = traits;
            servant.traitSet = new Set(traits);
            servant.hasAscensions = hasAscensions;
            if (detail.optionCostumeIds) servant.optionCostumeIds = detail.optionCostumeIds;
            if (detail.optionLabels) {
              servant.rawOptionLabels = detail.optionLabels;
              servant.optionLabels = _resolveOptionLabels(
                detail.optionLabels,
                detail.optionCostumeIds || servant.optionCostumeIds,
              );
            }
            delete servant._allTraits;
            delete servant._allTraitSet;
            if (hasAscensions) {
              const base = rawTraits.base || [];
              const standard = ["000", "001", "002"];
              const allKeys = Object.keys(rawTraits).filter((k) => k !== "base");
              const custom = allKeys.filter((k) => !standard.includes(k));
              const ascTraits: Record<string, string[]> = {};
              const ascTraitSets: Record<string, Set<string>> = {};
              [...standard, ...custom].forEach((k) => {
                const merged = [...base, ...(rawTraits[k] || [])];
                ascTraits[k] = merged;
                ascTraitSets[k] = new Set(merged);
              });
              servant._ascTraits = ascTraits;
              servant._ascTraitSets = ascTraitSets;
            }
          }
          this._traitsLoaded = true;
          _bumpDataVersion();
        })
        .catch((err) => {
          this._traitsPromise = null;
          throw err;
        });
    }
    return this._traitsPromise;
  },

  async loadBondGrowth(): Promise<void> {
    if (BOND_TABLES_MAP && BOND_TABLE_BY_SVT_MAP) return;
    if (!this._bondPromise) {
      this._bondPromise = fetchJsonWithRetry(dataUrl("data/bond-growth.json"))
        .then((data) => {
          BOND_TABLES_MAP = data?.tables || {};
          BOND_TABLE_BY_SVT_MAP = data?.bySvt || {};
          _bumpDataVersion();
        })
        .catch((err) => {
          this._bondPromise = null;
          throw err;
        });
    }
    return this._bondPromise;
  },

  load(sourceMap?: any): void {
    const map = sourceMap || {};
    this.servants = Object.entries(map)
      .map(([id, data]: [string, any]) => {
        const rawName = typeof data === "string" ? data : data.name || "";
        const originalName = typeof data === "object" && typeof data.originalName === "string" ? data.originalName : "";
        const name = resolveServantName(id, rawName, originalName);
        const collectionNo = typeof data === "object" && typeof data.collectionNo === "number" ? data.collectionNo : 0;
        const altId = typeof data === "object" && data.altId ? String(data.altId) : null;
        const np = typeof data === "object" && Array.isArray(data.np) ? data.np : [];
        const rawTraits = typeof data === "object" && data.traits ? data.traits : [];
        const isArray = Array.isArray(rawTraits);
        const traits = isArray ? rawTraits : rawTraits.base || [];
        const hasAscensions =
          !isArray && typeof rawTraits === "object" && Object.keys(rawTraits).some((k) => k !== "base");
        const optionCostumeIds = typeof data === "object" && data.optionCostumeIds ? data.optionCostumeIds : undefined;
        const optionLabels =
          typeof data === "object" && data.optionLabels
            ? _resolveOptionLabels(data.optionLabels, optionCostumeIds)
            : {};
        const rawOptionNames = typeof data === "object" && data.optionNames ? data.optionNames : {};
        const rawOriginalOptionNames =
          typeof data === "object" && data.originalOptionNames ? data.originalOptionNames : {};
        const optionNames = _resolveOptionNames(rawOptionNames, rawOriginalOptionNames);

        // Pre-compute allNames (C4 optimization)
        const allNames: string[] = [name || `Servant ${id}`];
        const enName = getEnglishServantName(id);
        if (enName && !allNames.includes(enName)) allNames.push(enName);
        if (rawName && rawName !== name && !allNames.includes(rawName)) allNames.push(rawName);
        if (originalName && !allNames.includes(originalName)) allNames.push(originalName);
        Object.values(optionNames).forEach((n) => {
          if (n && !allNames.includes(n)) allNames.push(n);
        });
        Object.values(rawOptionNames).forEach((n: any) => {
          const enOpt = getEnglishAscensionName(n);
          if (enOpt && !allNames.includes(enOpt)) allNames.push(enOpt);
          if (n && !allNames.includes(n)) allNames.push(n);
        });
        Object.values(rawOriginalOptionNames).forEach((n: any) => {
          if (n && !allNames.includes(n)) allNames.push(n);
        });

        // Pre-compute traitSet (C2 optimization)
        const traitSet = new Set(traits);

        // Pre-compute _search with collectionNo (unpadded and padded) + id + names
        const cnoStr = collectionNo > 0 ? String(collectionNo) : "";
        const cnoPad = collectionNo > 0 ? cnoStr.padStart(3, "0") : "";
        const searchTokens = [cnoStr, cnoPad, id, ...allNames].filter(Boolean);

        const servant: any = {
          id,
          collectionNo,
          rawName,
          originalName,
          name: name || `Servant ${id}`,
          np,
          npSet: new Set(np),
          traits,
          traitSet,
          allNames,
          rawTraits,
          hasAscensions,
          rawOptionNames,
          rawOriginalOptionNames,
          rawOptionLabels: typeof data === "object" && data.optionLabels ? data.optionLabels : undefined,
          optionLabels,
          optionNames,
          ...(optionCostumeIds ? { optionCostumeIds } : {}),
          image: `servants/${id}/000.webp?v=${IMAGE_VERSION}`,
          _search: searchTokens.join("\n").toLowerCase(),
        };

        if (altId && optionNames && optionNames["001"]) {
          servant.altId = altId;
          servant.altImage = `servants/${altId}/000.webp?v=${IMAGE_VERSION}`;
          servant.altName = optionNames["001"];
        }

        // Pre-compute ascension trait sets (C3 optimization)
        if (hasAscensions) {
          const base = rawTraits.base || [];
          const standard = ["000", "001", "002"];
          const allKeys = Object.keys(rawTraits).filter((k) => k !== "base");
          const custom = allKeys.filter((k) => !standard.includes(k));
          const ascTraits: Record<string, string[]> = {};
          const ascTraitSets: Record<string, Set<string>> = {};
          standard.forEach((k) => {
            const merged = [...base, ...(rawTraits[k] || [])];
            ascTraits[k] = merged;
            ascTraitSets[k] = new Set(merged);
          });
          custom.forEach((k) => {
            const merged = [...base, ...(rawTraits[k] || [])];
            ascTraits[k] = merged;
            ascTraitSets[k] = new Set(merged);
          });
          servant._ascTraits = ascTraits;
          servant._ascTraitSets = ascTraitSets;
        }

        return servant;
      })
      .sort((a, b) => a.collectionNo - b.collectionNo || a.id.localeCompare(b.id));

    // Build byId and byCno Maps
    this.byId = new Map(this.servants.map((s) => [s.id, s]));
    this.byCno = new Map(this.servants.filter((s) => s.collectionNo > 0).map((s) => [s.collectionNo, s.id]));
  },

  refreshLocale(): void {
    for (const servant of this.servants) {
      const rawName = servant.rawName || "";
      const name = resolveServantName(servant.id, rawName, servant.originalName) || `Servant ${servant.id}`;
      const rawOptionNames = servant.rawOptionNames || {};
      const rawOriginalOptionNames = servant.rawOriginalOptionNames || {};
      const optionNames = _resolveOptionNames(rawOptionNames, rawOriginalOptionNames);
      const optionLabels = servant.rawOptionLabels
        ? _resolveOptionLabels(servant.rawOptionLabels, servant.optionCostumeIds)
        : {};
      const allNames: string[] = [name];
      const enName = getEnglishServantName(servant.id);
      if (enName && !allNames.includes(enName)) allNames.push(enName);
      if (rawName && rawName !== name && !allNames.includes(rawName)) allNames.push(rawName);
      if (servant.originalName && !allNames.includes(servant.originalName)) allNames.push(servant.originalName);
      Object.values(optionNames).forEach((n) => {
        if (n && !allNames.includes(n)) allNames.push(n);
      });
      Object.values(rawOptionNames).forEach((n: any) => {
        const enOpt = getEnglishAscensionName(n);
        if (enOpt && !allNames.includes(enOpt)) allNames.push(enOpt);
        if (n && !allNames.includes(n)) allNames.push(n);
      });
      Object.values(rawOriginalOptionNames).forEach((n: any) => {
        if (n && !allNames.includes(n)) allNames.push(n);
      });
      const cnoStr = servant.collectionNo > 0 ? String(servant.collectionNo) : "";
      const cnoPad = servant.collectionNo > 0 ? cnoStr.padStart(3, "0") : "";
      servant.name = name;
      servant.optionNames = optionNames;
      servant.optionLabels = optionLabels;
      servant.allNames = allNames;
      servant._search = [cnoStr, cnoPad, servant.id, ...allNames].filter(Boolean).join("\n").toLowerCase();
      if (servant.altId && optionNames["001"]) {
        servant.altName = optionNames["001"];
      }
    }
    _localeVersion += 1;
    _bumpDataVersion();
  },

  migrateId(oldId: any): any {
    if (oldId === null || oldId === undefined || oldId === "") return oldId;
    const raw = String(oldId).trim();
    if (this.byId.has(raw)) return raw;
    if (raw === "467-1" || raw === "467-2") {
      return this.byCno.get(467) || "505600";
    }
    const base = raw.split("-")[0];
    if (/^\d+$/.test(base)) {
      const cno = parseInt(base, 10);
      const mapped = this.byCno.get(cno);
      if (mapped) return mapped;
    }
    return raw;
  },

  getServant(id: any): any {
    if (!id) return null;
    const direct = this.byId.get(id);
    if (direct) return direct;
    const migrated = this.migrateId(id);
    if (migrated !== id) return this.byId.get(migrated) || null;
    return this.byId.get(String(id).split("-")[0]) || null;
  },

  getNpTagSet(id: any): ReadonlySet<string> {
    const servant = this.getServant(id);
    return servant && servant.npSet ? servant.npSet : EMPTY_SET;
  },

  /* Bond point cost per level: index i is the cost of Lv.i -> Lv.i+1 for this servant.
     Merged/split portraits ("467-1") share the base collection's table. Null when the data has none. */
  getBondGrowth(id: any): any {
    if (!id || !BOND_TABLE_BY_SVT_MAP || !BOND_TABLES_MAP) return null;
    const targetId = BOND_TABLE_BY_SVT_MAP[id] ? id : this.migrateId(id);
    const key = BOND_TABLE_BY_SVT_MAP[targetId] || BOND_TABLE_BY_SVT_MAP[String(id).split("-")[0]];
    return (key && BOND_TABLES_MAP[key]) || null;
  },

  getTraitsForAscension(id: any, ascension: any): string[] {
    const servant = this.getServant(id);
    if (!servant) return [];
    if (!servant.hasAscensions) return servant.traits;
    if (servant._ascTraits) {
      if (!ascension || !servant._ascTraits[ascension]) return servant.traits;
      return servant._ascTraits[ascension];
    }
    const raw = servant.rawTraits;
    const base = raw.base || [];
    if (!ascension || !raw[ascension]) return base;
    return [...base, ...raw[ascension]];
  },

  getTraitSetForAscension(id: any, ascension: any): ReadonlySet<string> {
    const servant = this.getServant(id);
    if (!servant) return EMPTY_SET;
    if (!servant.hasAscensions) return servant.traitSet;
    if (servant._ascTraitSets) {
      if (!ascension || !servant._ascTraitSets[ascension]) return servant.traitSet;
      return servant._ascTraitSets[ascension];
    }
    return new Set(this.getTraitsForAscension(id, ascension));
  },

  /* The traits of every form a servant has, in one list. A filter that does not choose an ascension — the
     party picker, which prices whichever form the player later puts in the slot — must read this and not
     `traits`: `traits` is the intersection of the stages, and four servants (415, 416, 444, 465) hold their
     sub-attribute only in a stage diff, so the base list names them no attribute at all. A card that does
     show one form still reads getTraitsForAscension, which says that form and nothing else. */
  getAllTraits(id: any): string[] {
    const servant = this.getServant(id);
    if (!servant) return [];
    if (!servant.hasAscensions) return servant.traits;
    if (!servant._allTraits) {
      const sets = servant._ascTraits ? Object.values(servant._ascTraits) : [];
      servant._allTraits = [...new Set([...servant.traits, ...(sets as string[][]).flat()])];
    }
    return servant._allTraits;
  },

  getAllTraitSet(id: any): ReadonlySet<string> {
    const servant = this.getServant(id);
    if (!servant) return EMPTY_SET;
    if (!servant.hasAscensions) return servant.traitSet;
    if (!servant._allTraitSet) {
      servant._allTraitSet = new Set(this.getAllTraits(id));
    }
    return servant._allTraitSet;
  },

  getEntryTraitSet(entry: any): ReadonlySet<string> {
    if (!entry) return EMPTY_SET;
    const servantId = entry.servant ? entry.servant.id : entry.id;
    return entry.primaryAscension
      ? this.getTraitSetForAscension(servantId, entry.primaryAscension)
      : this.getAllTraitSet(servantId);
  },

  getEntryTraits(entry: any): string[] {
    if (!entry) return [];
    const servantId = entry.servant ? entry.servant.id : entry.id;
    return entry.primaryAscension
      ? this.getTraitsForAscension(servantId, entry.primaryAscension)
      : this.getAllTraits(servantId);
  },

  resolveEntryDisplay(entry: any, rowCEs: any): any {
    const servant = entry.servant;
    const matchedAscensions = entry.matchedAscensions || [];
    const imgAsc =
      !entry.baseMatchesAll && matchedAscensions.length > 0 ? entry.primaryAscension || matchedAscensions[0] : null;
    const imgSrc = imgAsc ? this.getImageForAscension(servant.id, imgAsc) : servant.image;
    const altImgSrc = !imgAsc && servant.altImage ? servant.altImage : null;
    const labelParts = matchedAscensions.map((key: any) => this.getAscensionLabel(servant.id, key));
    const spiritronLabel = this.getSpiritronLabel(servant.id, rowCEs, matchedAscensions, entry.baseMatchesAll);
    if (spiritronLabel) labelParts.push(spiritronLabel);
    const displayName = imgAsc ? this.getAscensionName(servant.id, imgAsc) || servant.name : servant.name;
    const altDisplayName = !imgAsc && servant.altName ? servant.altName : null;
    const fullName = labelParts.length > 0 ? `${displayName} (${labelParts.join(", ")})` : displayName;
    return { imgAsc, imgSrc, altImgSrc, displayName, altDisplayName, labelParts, fullName };
  },

  getImageForAscension(id: any, ascension: any): string {
    return `servants/${id}/${ascension || "000"}.webp?v=${IMAGE_VERSION}`;
  },

  getAscensionOptions(id: any): string[] {
    const servant = this.getServant(id);
    if (!servant || !servant.hasAscensions) return [];
    const raw = servant.rawTraits;
    const standard = ["000", "001", "002"];
    const custom = Object.keys(raw).filter((k) => k !== "base" && !standard.includes(k));
    if (servant.optionLabels) {
      Object.keys(servant.optionLabels).forEach((k) => {
        if (!standard.includes(k) && k !== "000" && !custom.includes(k)) custom.push(k);
      });
    }
    return [...standard, ...custom];
  },

  getAscensionLabel(id: any, key: any): string {
    const LABEL_KEYS: Record<string, string> = {
      "000": "servantInfo.modal.ascension1",
      "001": "servantInfo.modal.ascension2",
      "002": "servantInfo.modal.ascension3",
    };
    if (LABEL_KEYS[key]) return t(LABEL_KEYS[key]);
    const servant = this.getServant(id);
    if (servant && servant.optionLabels && servant.optionLabels[key]) {
      return servant.optionLabels[key];
    }
    return key;
  },

  getAscensionName(id: any, ascension: any): string {
    const servant = this.getServant(id);
    if (!servant) return "";
    if (ascension && servant.optionNames && servant.optionNames[ascension]) {
      return servant.optionNames[ascension];
    }
    return servant.name;
  },

  /* A spiritron CE (trait 2780) sits in the base trait set, so it matches every
     standard ascension uniformly and never surfaces via a matched-ascension label.
     Append the spiritron costume name to the base group, but ONLY for costumes that
     are not already a trait-diff stage — those (444 "Earth President", 091 bunnies)
     render via their own stage group, so surfacing them again would duplicate.
     388 "Serious Mode" is label-only (no trait diff), so it needs this. */
  getSpiritronLabel(id: any, matchingCEs: any, matchedAscensions: any, baseMatchesAll: any): string {
    const servant = this.getServant(id);
    if (!servant || !servant.optionLabels) return "";
    const hasSpiritronCE = (matchingCEs || []).some(
      (ce: any) =>
        (ce.traits || []).includes("2780") || (ce.traitGroups || []).some((group: any) => group.includes("2780")),
    );
    if (!hasSpiritronCE) return "";
    const ascKeys = matchedAscensions || [];
    if (!(baseMatchesAll || ascKeys.includes("000"))) return "";
    const stages = servant.rawTraits || {};
    return Object.entries(servant.optionLabels)
      .filter(([key]) => !stages[key])
      .map(([, name]) => name)
      .join("\n");
  },

  getAllNames(id: any): string[] {
    const servant = this.getServant(id);
    return servant ? servant.allNames : [];
  },

  getDefaultAscension(servantId: any, slotAscension: any): any {
    if (slotAscension) return slotAscension;
    const servant = this.getServant(servantId);
    return servant && servant.hasAscensions ? "000" : null;
  },
};

/* Keep servant names/labels in step with the locale. */
onLanguageChange(() => ServantData.refreshLocale());
