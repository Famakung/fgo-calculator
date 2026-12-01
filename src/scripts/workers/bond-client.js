import { computeBondPartyResults } from "../domain.js";
import { createWorkerClient } from "./worker-client.js";

const client = createWorkerClient({
  createWorker: () => new Worker(new URL("./bond-worker.js", import.meta.url), { type: "module" }),
  fallback: (type, payload) => {
    if (type === "calculateParty") return computeBondPartyResults(payload);
    return null;
  },
  terminateOnSupersede: false,
});

export function computeBondParty(payload) {
  return client.run("calculateParty", payload);
}

export function cancelBondCompute() {
  client.cancel();
}
