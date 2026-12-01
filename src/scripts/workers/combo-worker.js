import { ServantComboCalculator } from "../domain/combo.js";

self.onmessage = function (e) {
  const { type, reqId, payload } = e.data || {};
  try {
    if (type === "sharedCEGroups") {
      const result = ServantComboCalculator.buildSharedCEGroups(payload.entries, payload.pickedIds);
      self.postMessage({ type: "result", reqId, result });
      return;
    }
    if (type === "overlapGroups") {
      const result = ServantComboCalculator.buildServantOverlapGroups(payload.allMatches, payload.clickedEntry);
      self.postMessage({ type: "result", reqId, result });
      return;
    }
    self.postMessage({ type: "error", reqId, message: `Unknown combo worker task: ${type}` });
  } catch (err) {
    self.postMessage({ type: "error", reqId, message: String(err) });
  }
};
