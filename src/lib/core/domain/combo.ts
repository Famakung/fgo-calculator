/* ============================================
   SERVANT COMBO CALCULATOR (Servant Select sub-tab)
   ============================================ */
export const ServantComboCalculator = {
  MAX_COMBO_NODES: 50000,

  /* Build map from CE ID to its 0-based bit index in cePool. */
  _createIndexMap(cePool) {
    const map = new Map();
    for (let i = 0; i < cePool.length; i++) map.set(cePool[i], i);
    return map;
  },

  /* Build bitset context containing cePool, wordCount, ceIndexMap, and optional sharedCESet. */
  _createBitsetContext(cePool: any, sharedCESet: any = null) {
    const wordCount = Math.ceil(cePool.length / 32) || 1;
    const ceIndexMap = this._createIndexMap(cePool);
    return { cePool, wordCount, ceIndexMap, sharedCESet };
  },

  /* Create Uint32Array bitmask with bits set for each CE in ceIndexMap. */
  _createMask(ceIds, ceIndexMap, wordCount) {
    const mask = new Uint32Array(wordCount);
    if (!ceIds) return mask;
    const add = (id) => {
      const idx = ceIndexMap.get(id);
      if (idx !== undefined) mask[idx >>> 5] |= 1 << (idx & 31);
    };
    if (Array.isArray(ceIds) || ceIds instanceof Set) ceIds.forEach(add);
    return mask;
  },

  /* Bitwise intersection of two masks; returns new Uint32Array or null if empty. */
  _intersectMasks(maskA, maskB) {
    const len = maskA.length;
    const out = new Uint32Array(len);
    let hasBits = false;
    for (let w = 0; w < len; w++) {
      const val = maskA[w] & maskB[w];
      out[w] = val;
      if (val !== 0) hasBits = true;
    }
    return hasBits ? out : null;
  },

  /* True iff subMask is a bitwise subset of superMask. */
  _isSubsetMask(subMask, superMask) {
    for (let w = 0; w < subMask.length; w++) {
      if ((subMask[w] & ~superMask[w]) !== 0) return false;
    }
    return true;
  },

  /* Fast canonical string key for memoization. */
  _maskKey(mask) {
    return mask.length === 1 ? String(mask[0]) : mask.join(",");
  },

  /* True iff mask has at least one bit set. */
  _hasAnyBit(mask) {
    for (let w = 0; w < mask.length; w++) {
      if (mask[w] !== 0) return true;
    }
    return false;
  },

  /* Decode Uint32Array bitmask back to sorted CE ID array in cePool order. */
  _decodeMask(mask, cePool) {
    const ceIds: any[] = [];
    for (let w = 0; w < mask.length; w++) {
      let word = mask[w];
      while (word !== 0) {
        const bit = 31 - Math.clz32(word & -word);
        const idx = (w << 5) + bit;
        if (idx < cePool.length) ceIds.push(cePool[idx]);
        word &= word - 1;
      }
    }
    return ceIds;
  },

  /* Map each CE ID to the set of picked servant IDs that can use it. */
  _mapCEServants(entries: any, pickedSet: any) {
    const ceServants = new Map();
    (entries || []).forEach((entry) => {
      const id = entry?.servant?.id;
      if (!id || !pickedSet.has(id) || !entry.matchingCEIds) return;
      new Set(entry.matchingCEIds).forEach((ceId) => {
        const set = ceServants.get(ceId) || new Set();
        set.add(id);
        ceServants.set(ceId, set);
      });
    });
    return ceServants;
  },

  /* Extract CEs shared by at least two distinct picked servants. */
  _filterSharedCESet(entries: any, pickedSet: any) {
    const sharedCESet = new Set();
    this._mapCEServants(entries, pickedSet).forEach((servants, ceId) => {
      if (servants.size >= 2) sharedCESet.add(ceId);
    });
    return sharedCESet;
  },

  /* Collect candidate member entries, filtering CEs to only shared CEs. */
  _collectMembers(entries: any, pickedSet: any, bitsetCtx: any) {
    const { sharedCESet, ceIndexMap, wordCount } = bitsetCtx;
    const members: any[] = [];
    (entries || []).forEach((entry) => {
      const servantId = entry?.servant?.id;
      if (!servantId || !pickedSet.has(servantId)) return;
      const rawCeIds = entry.matchingCEIds || [];
      const ceIds = [...new Set(rawCeIds)].filter((id) => sharedCESet.has(id)).sort();
      if (ceIds.length === 0) return;
      members.push({ servantId, entry, ceIds, mask: this._createMask(ceIds, ceIndexMap, wordCount) });
    });
    return members.sort((a, b) => (a.servantId === b.servantId ? 0 : a.servantId < b.servantId ? -1 : 1));
  },

  /* Group members with identical CE lists into equivalence classes. */
  _buildEquivalenceClasses(members) {
    const classMap = new Map();
    members.forEach((m) => {
      const key = this._maskKey(m.mask);
      if (!classMap.has(key)) {
        classMap.set(key, { key, mask: m.mask, ceIds: m.ceIds });
      }
    });
    return [...classMap.values()];
  },

  /* Collect matching member indices and distinct servant count for candidate mask. */
  _collectMatched(mask, members) {
    const indices: any[] = [];
    const servantIds = new Set();
    for (let i = 0; i < members.length; i++) {
      if (this._isSubsetMask(mask, members[i].mask)) {
        indices.push(i);
        servantIds.add(members[i].servantId);
      }
    }
    return { indices, servantCount: servantIds.size };
  },

  /* Evaluate whether candidate CE mask matches >= 2 distinct servants. */
  _evaluateCandidateGroup(mask, members, cePool) {
    const { indices, servantCount } = this._collectMatched(mask, members);
    if (servantCount < 2) return null;
    return {
      memberKey: indices.join(","),
      ceIds: this._decodeMask(mask, cePool),
      members: indices.map((idx) => members[idx].entry),
      servantCount,
    };
  },

  /* Deterministic tie-breaker for candidate CE IDs of equal length. */
  _isBetterCEIds(candidateIds, existingIds) {
    for (let i = 0; i < candidateIds.length; i++) {
      if (candidateIds[i] !== existingIds[i]) {
        return candidateIds[i] < existingIds[i];
      }
    }
    return false;
  },

  /* Same-member pruning: keep maximal CE set for identical member group. */
  _recordCandidateGroup(groupsByMembers, candidate) {
    const existing = groupsByMembers.get(candidate.memberKey);
    if (!existing) {
      groupsByMembers.set(candidate.memberKey, candidate);
      return;
    }
    const isLarger = candidate.ceIds.length > existing.ceIds.length;
    const isSameLengthBetter =
      candidate.ceIds.length === existing.ceIds.length && this._isBetterCEIds(candidate.ceIds, existing.ceIds);
    if (isLarger || isSameLengthBetter) {
      groupsByMembers.set(candidate.memberKey, candidate);
    }
  },

  /* Recursive helper for intersection walk across equivalence classes. */
  _walkCombinations(ctx, start, currentMask) {
    for (let i = start; i < ctx.classLists.length; i++) {
      if (++ctx.nodes > ctx.maxNodes) return (ctx.truncated = true);
      const nextMask = this._intersectMasks(currentMask, ctx.classLists[i].mask);
      if (!nextMask) continue;
      const key = this._maskKey(nextMask);
      if (!ctx.seen.has(key)) {
        ctx.seen.add(key);
        ctx.onVisit(nextMask);
        this._walkCombinations(ctx, i + 1, nextMask);
        if (ctx.truncated) return;
      }
    }
  },

  /* Closed intersection walk with seen-key memoization and node budget. */
  _exploreCombinations(classLists, onVisit) {
    const ctx = { classLists, onVisit, seen: new Set(), nodes: 0, truncated: false, maxNodes: this.MAX_COMBO_NODES };
    for (let i = 0; i < classLists.length; i++) {
      if (ctx.truncated) break;
      if (++ctx.nodes > ctx.maxNodes) return { truncated: true };
      const cls = classLists[i];
      if (!ctx.seen.has(cls.key)) {
        ctx.seen.add(cls.key);
        onVisit(cls.mask);
      }
      this._walkCombinations(ctx, i + 1, cls.mask);
    }
    return { truncated: ctx.truncated };
  },

  /* Sort combo groups by CE count desc, servant count desc, first CE, first servant. */
  _sortGroups(groups) {
    return groups.sort((a, b) => {
      if (b.ceIds.length !== a.ceIds.length) return b.ceIds.length - a.ceIds.length;
      if (b.servantCount !== a.servantCount) return b.servantCount - a.servantCount;
      if (a.ceIds[0] !== b.ceIds[0]) return a.ceIds[0] < b.ceIds[0] ? -1 : 1;
      const firstA = a.members[0]?.servant?.id || "";
      const firstB = b.members[0]?.servant?.id || "";
      if (firstA !== firstB) return firstA < firstB ? -1 : 1;
      return 0;
    });
  },

  /* Format and sort final groups from member group map. */
  _formatGroups(groupsByMembers) {
    return this._sortGroups([...groupsByMembers.values()]).map(({ ceIds, members: m }) => ({ ceIds, members: m }));
  },

  /* Resolve unshared picked servants based on coverage and truncation flag. */
  _resolveUnshared(picked, groups, truncated) {
    if (truncated) return [];
    const covered = new Set(groups.flatMap((g) => g.members.map((e) => e.servant.id)));
    return picked.filter((id) => !covered.has(id));
  },

  /* Every entry of a picked servant is its own member, so a multi-ascension servant whose
     ascension groups match different CE sets is split the way Craft Essence Select gives each
     group its own card. A row's members are the forms that can use all of the row's CEs at once.
     Returns { groups: [{ ceIds, members: [entry] }], unshared: [servantId], truncated: boolean }. */
  buildSharedCEGroups(entries, pickedIds) {
    const picked = [...new Set(pickedIds || [])].sort();
    const sharedCESet = this._filterSharedCESet(entries, new Set(picked));
    const cePool = [...sharedCESet].sort();
    const bitsetCtx = this._createBitsetContext(cePool, sharedCESet);
    const members = this._collectMembers(entries, new Set(picked), bitsetCtx);
    const classLists = this._buildEquivalenceClasses(members);
    const groupsByMembers = new Map();

    const { truncated } = this._exploreCombinations(classLists, (mask) => {
      const candidate = this._evaluateCandidateGroup(mask, members, cePool);
      if (candidate) this._recordCandidateGroup(groupsByMembers, candidate);
    });

    const groups = this._formatGroups(groupsByMembers);
    return { groups, unshared: this._resolveUnshared(picked, groups, truncated), truncated };
  },

  /* Extract unique CE IDs matched by clickedEntry. */
  _extractClickedCEs(clickedEntry) {
    if (!clickedEntry?.servant) return [];
    const seen = new Set();
    const list: any[] = [];
    const add = (id) => {
      if (id && !seen.has(id)) {
        seen.add(id);
        list.push(id);
      }
    };
    (clickedEntry.matchingCEs || []).forEach((c) => add(typeof c === "string" ? c : c?.id));
    if (list.length === 0 && clickedEntry.matchingCEIds) clickedEntry.matchingCEIds.forEach(add);
    return list.sort();
  },

  /* Collect other servant matches having at least one CE bit in ceIndexMap. */
  _collectOverlapMatches(allMatches, clickedId, bitsetCtx) {
    const { ceIndexMap, wordCount } = bitsetCtx;
    const matches: any[] = [];
    (allMatches || []).forEach((m) => {
      if (!m?.servant || m.servant.id === clickedId) return;
      const ids = m.matchingCEIds || (m.matchingCEs || []).map((c) => (typeof c === "string" ? c : c?.id));
      if (!ids) return;
      const mask = this._createMask(ids, ceIndexMap, wordCount);
      if (this._hasAnyBit(mask)) matches.push({ entry: m, mask });
    });
    return matches;
  },

  /* Group other servant matches by identical mask into equivalence classes. */
  _collectOverlapClasses(otherMatches) {
    const classMap = new Map();
    otherMatches.forEach((m) => {
      const key = this._maskKey(m.mask);
      if (!classMap.has(key)) classMap.set(key, { key, mask: m.mask });
    });
    return [...classMap.values()];
  },

  /* Record overlap group for visited mask with maximal CE tie-breaking. */
  _recordOverlapGroup(mask, overlapCtx) {
    const { groups, otherMatches, cePool } = overlapCtx;
    const members: any[] = [];
    const matchedIndices: number[] = [];
    for (let i = 0; i < otherMatches.length; i++) {
      if (this._isSubsetMask(mask, otherMatches[i].mask)) {
        members.push(otherMatches[i].entry);
        matchedIndices.push(i);
      }
    }
    if (members.length === 0) return;
    const memberKey = matchedIndices.join(",");
    const ceIds = this._decodeMask(mask, cePool);
    const existing = groups.get(memberKey);
    const isLarger = !existing || ceIds.length > existing.ceIds.length;
    const isSameBetter =
      existing && ceIds.length === existing.ceIds.length && this._isBetterCEIds(ceIds, existing.ceIds);
    if (isLarger || isSameBetter) {
      const servantCount = new Set(members.map((m) => m.servant.id)).size;
      members.sort((a, b) => (a.servant.id === b.servant.id ? 0 : a.servant.id < b.servant.id ? -1 : 1));
      groups.set(memberKey, { ceIds, otherMembers: members, servantCount });
    }
  },

  /* Sort overlap groups by CE count desc, distinct servant count desc, member count desc, first CE, first servant. */
  _sortOverlapGroups(groups) {
    return [...groups.values()]
      .sort((a, b) => {
        if (b.ceIds.length !== a.ceIds.length) return b.ceIds.length - a.ceIds.length;
        if (b.servantCount !== a.servantCount) return b.servantCount - a.servantCount;
        if (b.otherMembers.length !== a.otherMembers.length) return b.otherMembers.length - a.otherMembers.length;
        if (a.ceIds[0] !== b.ceIds[0]) return a.ceIds[0] < b.ceIds[0] ? -1 : 1;
        const firstA = a.otherMembers[0]?.servant?.id || "";
        const firstB = b.otherMembers[0]?.servant?.id || "";
        if (firstA !== firstB) return firstA < firstB ? -1 : 1;
        return 0;
      })
      .map(({ ceIds, otherMembers }) => ({ ceIds, otherMembers }));
  },

  /* Build shared CE combination groups for a single clicked servant against all other servants.
     Collects non-empty CE intersections from other servants, closes them under pairwise intersection,
     groups by identical other-servant list (keeping maximal CEs), and sorts maximal combinations. */
  buildServantOverlapGroups(allMatches, clickedEntry) {
    const cePool = this._extractClickedCEs(clickedEntry);
    if (cePool.length === 0) return [];
    const bitsetCtx = this._createBitsetContext(cePool);
    const otherMatches = this._collectOverlapMatches(allMatches, clickedEntry.servant.id, bitsetCtx);
    if (otherMatches.length === 0) return [];
    const classLists = this._collectOverlapClasses(otherMatches);
    const overlapCtx = { groups: new Map(), otherMatches, cePool };
    this._exploreCombinations(classLists, (mask) => this._recordOverlapGroup(mask, overlapCtx));
    return this._sortOverlapGroups(overlapCtx.groups);
  },
};
