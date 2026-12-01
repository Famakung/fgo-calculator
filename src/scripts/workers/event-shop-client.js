import { EventShop, Calculator } from "../domain.js";
import { createWorkerClient } from "./worker-client.js";

const client = createWorkerClient({
  createWorker: () => new Worker(new URL("./event-shop-worker.js", import.meta.url), { type: "module" }),
  fallback: (type, payload) => {
    if (type === "farmPlan") return EventShop.farmPlan(payload);
    if (type === "legacyRuns") return Calculator.calcOptimalRuns(payload.deficits, payload.dropRates);
    return null;
  },
  terminateOnSupersede: true,
});

export function computeFarmPlan(params) {
  return client.run("farmPlan", params);
}

export function computeLegacyRuns(deficits, dropRates) {
  return client.run("legacyRuns", { deficits, dropRates });
}

export function cancelEventShopCompute() {
  client.cancel();
}
