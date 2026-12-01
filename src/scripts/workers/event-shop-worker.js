import { EventShop } from "../domain/event-shop.js";
import { Calculator } from "../domain/bond.js";

self.onmessage = function (e) {
  const { type, reqId, payload } = e.data || {};
  try {
    if (type === "farmPlan") {
      const result = EventShop.farmPlan(payload);
      self.postMessage({ type: "result", reqId, result });
      return;
    }
    if (type === "legacyRuns") {
      const result = Calculator.calcOptimalRuns(payload.deficits, payload.dropRates);
      self.postMessage({ type: "result", reqId, result });
      return;
    }
    self.postMessage({ type: "error", reqId, message: `Unknown event-shop worker task: ${type}` });
  } catch (err) {
    self.postMessage({ type: "error", reqId, message: String(err) });
  }
};
