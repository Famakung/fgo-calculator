/* Pure CE matching logic and match matrix computation (zero imports, runnable in Worker or main thread) */

export const TraitMatcher = {
  matches(servantTraitSet, ce) {
    if (ce.alsoMatch && ce.alsoMatch.some((t) => servantTraitSet.has(t))) return true;
    if (Array.isArray(ce.traitGroups) && ce.traitGroups.length > 0) {
      return ce.traitGroups.every((group) => group.some((t) => servantTraitSet.has(t)));
    }
    if (!Array.isArray(ce.traits) || ce.traits.length === 0) {
      return !(Array.isArray(ce.alsoMatch) && ce.alsoMatch.length > 0);
    }
    if (ce.matchAll) {
      return ce.traits.every((t) => servantTraitSet.has(t));
    }
    return ce.traits.some((t) => servantTraitSet.has(t));
  },

  getAllTraitSets(servant) {
    if (!servant.hasAscensions) {
      return [{ key: "base", traits: servant.traits, traitSet: servant.traitSet || new Set(servant.traits) }];
    }
    if (servant._ascTraitSets) {
      const sets: any[] = [];
      const standard = ["000", "001", "002"];
      const allKeys = Object.keys(servant._ascTraitSets);
      const custom = allKeys.filter((k) => !standard.includes(k));
      standard.forEach((k) => {
        if (servant._ascTraitSets[k]) {
          sets.push({ key: k, traits: servant._ascTraits[k], traitSet: servant._ascTraitSets[k] });
        }
      });
      custom.forEach((k) => {
        sets.push({ key: k, traits: servant._ascTraits[k], traitSet: servant._ascTraitSets[k] });
      });
      return sets;
    }
    const raw = servant.rawTraits || {};
    const base = raw.base || [];
    const standard = ["000", "001", "002"];
    const allKeys = Object.keys(raw).filter((k) => k !== "base");
    const custom = allKeys.filter((k) => !standard.includes(k));
    const sets = standard.map((k) => {
      const traits = [...base, ...(raw[k] || [])];
      return { key: k, traits, traitSet: new Set(traits) };
    });
    custom.forEach((k) => {
      const traits = [...base, ...(raw[k] || [])];
      sets.push({ key: k, traits, traitSet: new Set(traits) });
    });
    return sets;
  },
};

function buildGroupEntry(servant, entries, isPartial, traitSetsLength, relevantTraitIds, traitNames) {
  const matchingCEs = entries[0].matchingCEs;
  const ascKeys = entries.map((e) => e.key);
  const mergedTraits: any[] = [...new Set(entries.flatMap((e: any) => e.traits))];
  const relevantTraits = mergedTraits.filter((t) => relevantTraitIds.has(t)).map((t) => traitNames[t] || t);
  const partialMatch = isPartial !== null ? isPartial : traitSetsLength > entries.length;

  return {
    servant,
    matchingCEs,
    allTraitNames: relevantTraits,
    matchedAscensions: partialMatch ? ascKeys : [],
    baseMatchesAll: !partialMatch,
    primaryAscension: partialMatch ? ascKeys[0] : undefined,
    matchingCEIds: matchingCEs.map((c) => c.id),
  };
}

export function computeCEMatchMatrix(servants, traitCEs, traitNames = {}) {
  const relevantTraitIds = new Set();
  traitCEs.forEach((ce) => {
    if (Array.isArray(ce.traits)) ce.traits.forEach((t) => relevantTraitIds.add(t));
    if (Array.isArray(ce.traitGroups)) {
      ce.traitGroups.forEach((group) => group.forEach((t) => relevantTraitIds.add(t)));
    }
    if (Array.isArray(ce.alsoMatch)) ce.alsoMatch.forEach((t) => relevantTraitIds.add(t));
  });

  const results: any[] = [];

  servants.forEach((servant) => {
    const traitSets = TraitMatcher.getAllTraitSets(servant);

    if (!servant.hasAscensions) {
      const traitSet = servant.traitSet || new Set(servant.traits);
      const matchingCEs = traitCEs.filter((ce) => TraitMatcher.matches(traitSet, ce));
      const relevantTraits = servant.traits.filter((t) => relevantTraitIds.has(t)).map((t) => traitNames[t] || t);

      results.push({
        servant,
        matchingCEs,
        allTraitNames: relevantTraits,
        matchedAscensions: [],
        baseMatchesAll: true,
        matchingCEIds: matchingCEs.map((c) => c.id),
      });
    } else {
      const ascResults = traitSets.map((set) => ({
        key: set.key,
        traits: set.traits,
        matchingCEs: traitCEs.filter((ce) => TraitMatcher.matches(set.traitSet, ce)),
      }));

      const groups = new Map();
      ascResults.forEach((ar) => {
        const key = ar.matchingCEs
          .map((c) => c.id)
          .sort()
          .join(",");
        if (!groups.has(key)) groups.set(key, []);
        groups.get(key).push(ar);
      });

      const nonEmptyGroups = [...groups.entries()].filter(([_, entries]) => entries[0].matchingCEs.length > 0);
      if (nonEmptyGroups.length === 0) {
        results.push({
          servant,
          matchingCEs: [],
          allTraitNames: [],
          matchedAscensions: [],
          baseMatchesAll: true,
          matchingCEIds: [],
        });
        return;
      }

      if (nonEmptyGroups.length === 1) {
        results.push(
          buildGroupEntry(servant, nonEmptyGroups[0][1], null, traitSets.length, relevantTraitIds, traitNames),
        );
      } else {
        nonEmptyGroups.forEach(([_, entries]) => {
          results.push(buildGroupEntry(servant, entries, true, traitSets.length, relevantTraitIds, traitNames));
        });
      }
    }
  });

  const ceMatchEntriesIndex = {};
  results.forEach((entry, idx) => {
    entry.matchingCEs.forEach((ce) => {
      if (!ceMatchEntriesIndex[ce.id]) ceMatchEntriesIndex[ce.id] = [];
      ceMatchEntriesIndex[ce.id].push(idx);
    });
  });

  return { results, index: ceMatchEntriesIndex };
}
