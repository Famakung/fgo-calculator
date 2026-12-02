import { computeCEMatchMatrix } from "../ce-matcher.js";

let _servants = null;
let _traitCEs = null;
let _traitNames = null;

self.onmessage = function (e) {
  const { type, reqId, payload } = e.data || {};
  try {
    if (type === "init") {
      _servants = payload?.servants ?? e.data?.servants ?? null;
      _traitCEs = payload?.traitCEs ?? e.data?.traitCEs ?? null;
      _traitNames = payload?.traitNames ?? e.data?.traitNames ?? null;
      return;
    }

    if (type === "compute") {
      if (payload) {
        if (payload.servants !== undefined) _servants = payload.servants;
        if (payload.traitCEs !== undefined) _traitCEs = payload.traitCEs;
        if (payload.traitNames !== undefined) _traitNames = payload.traitNames;
      }
      if (!Array.isArray(_servants) || !Array.isArray(_traitCEs)) {
        self.postMessage({ type: "error", reqId, message: "Worker not initialized" });
        return;
      }
      const result = computeCEMatchMatrix(_servants, _traitCEs, _traitNames);
      self.postMessage({ type: "result", reqId, result });
      return;
    }

    self.postMessage({ type: "error", reqId, message: `Unknown ce-match worker task: ${type}` });
  } catch (err) {
    self.postMessage({ type: "error", reqId, message: String(err) });
  }
};
