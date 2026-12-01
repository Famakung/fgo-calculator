import { computeBondPartyResults } from "../domain/bond.js";

self.onmessage = function (e) {
  const { type, reqId, payload } = e.data || {};
  try {
    if (type === "calculateParty") {
      const result = computeBondPartyResults(payload);
      self.postMessage({ type: "result", reqId, result });
      return;
    }
    self.postMessage({ type: "error", reqId, message: `Unknown bond worker task: ${type}` });
  } catch (err) {
    self.postMessage({ type: "error", reqId, message: String(err) });
  }
};
