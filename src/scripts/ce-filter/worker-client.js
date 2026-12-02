import { ServantData, TraitCEs, TraitNames } from "../data.js";
import { computeCEMatchMatrix } from "../ce-matcher.js";
import { createWorkerClient } from "../workers/worker-client.js";

const client = createWorkerClient({
  createWorker: () => new Worker(new URL("../workers/ce-match-worker.js", import.meta.url), { type: "module" }),
  fallback: (_type, payload) => computeCEMatchMatrix(payload.servants, payload.traitCEs, payload.traitNames),
  terminateOnSupersede: false,
});

export function computeCEMatchInWorker() {
  return client.run("compute", {
    servants: ServantData.servants,
    traitCEs: TraitCEs,
    traitNames: TraitNames,
  });
}

export function cancelCEMatchWorker() {
  client.cancel();
}
