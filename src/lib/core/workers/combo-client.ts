import { createWorkerClient } from "./worker-client";

function serializeEntry(entry, idx) {
  const rawIds = entry?.matchingCEIds
    ? [...entry.matchingCEIds]
    : (entry?.matchingCEs || []).map((c) => (typeof c === "string" ? c : c?.id)).filter(Boolean);
  return {
    _idx: idx,
    servant: { id: entry?.servant?.id || "" },
    matchingCEIds: rawIds,
  };
}

const client = createWorkerClient({
  createWorker: () => new Worker(new URL("./combo-worker.ts", import.meta.url), { type: "module" }),
  fallback: async (type, payload) => {
    const { ServantComboCalculator } = await import("../domain/combo");
    if (type === "sharedCEGroups") {
      return ServantComboCalculator.buildSharedCEGroups(payload.entries, payload.pickedIds);
    }
    if (type === "overlapGroups") {
      return ServantComboCalculator.buildServantOverlapGroups(payload.allMatches, payload.clickedEntry);
    }
    return null;
  },
  terminateOnSupersede: true,
  idleTimeoutMs: 45000,
});

export async function computeSharedCEGroups(entries, pickedIds) {
  const list = Array.isArray(entries) ? entries : [];
  const lightEntries = list.map((entry, idx) => serializeEntry(entry, idx));
  /* Defensive clone: a `$state` Proxy here would throw `DataCloneError` in `postMessage`. */
  const safePickedIds = Array.isArray(pickedIds) ? [...pickedIds] : [];
  const res = await client.run("sharedCEGroups", { entries: lightEntries, pickedIds: safePickedIds });
  if (res.stale || !res.result) return res;
  const hydratedGroups = (res.result.groups || []).map((g) => ({
    ceIds: g.ceIds,
    members: (g.members || []).map((m) => list[m._idx] || m),
  }));
  return {
    stale: false,
    result: {
      groups: hydratedGroups,
      unshared: res.result.unshared || [],
      truncated: Boolean(res.result.truncated),
    },
  };
}

export async function computeServantOverlapGroups(allMatches, clickedEntry) {
  const list = Array.isArray(allMatches) ? allMatches : [];
  const lightMatches = list.map((entry, idx) => serializeEntry(entry, idx));
  const lightClicked = serializeEntry(clickedEntry, -1);
  const res = await client.run("overlapGroups", { allMatches: lightMatches, clickedEntry: lightClicked });
  if (res.stale || !res.result) return res;
  const hydratedGroups = (res.result || []).map((g) => ({
    ceIds: g.ceIds,
    otherMembers: (g.otherMembers || []).map((m) => list[m._idx] || m),
  }));
  return { stale: false, result: hydratedGroups };
}

export function cancelComboCompute() {
  client.cancel();
}
