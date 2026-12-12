import { createWorkerClient } from "./worker-client";

const client = createWorkerClient({
  createWorker: () => new Worker(new URL("./event-shop-worker.ts", import.meta.url), { type: "module" }),
  fallback: async (type, payload) => {
    if (type === "farmPlan") {
      const { farmPlan } = await import("../domain/event-shop-solver");
      return farmPlan(payload);
    }
    if (type === "legacyRuns") {
      const { Calculator } = await import("../domain/bond");
      return Calculator.calcOptimalRuns(payload.deficits, payload.dropRates);
    }
    return null;
  },
  terminateOnSupersede: true,
  idleTimeoutMs: 45000,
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
