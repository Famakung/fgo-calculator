import { ServantData, TraitCEs, TraitNames } from "../data.js";

/* === Worker setup for off-thread CE match computation === */
let _worker = null;
let _workerReqId = 0;
let _workerResolve = null;
let _onResult = null;

export function resolvePendingWorker(value) {
  if (!_workerResolve) return;
  const resolve = _workerResolve;
  _workerResolve = null;
  resolve(value);
}

export function getWorker(onResult) {
  if (onResult) _onResult = onResult;
  if (_worker) return _worker;
  try {
    _worker = new Worker(new URL("../ce-match-worker.js", import.meta.url), { type: "module" });
  } catch (e) {
    console.warn("Worker creation failed:", e);
    return null;
  }
  _worker.onerror = function (e) {
    console.warn("Worker error:", e.message);
    if (_worker) {
      _worker.terminate();
      _worker = null;
    }
    resolvePendingWorker(null);
  };
  _worker.onmessage = function (e) {
    const data = e.data || {};
    if (data.reqId !== undefined && data.reqId !== _workerReqId) return;
    if (data.type === "result") {
      if (_onResult) _onResult(data);
      resolvePendingWorker(data);
    } else if (data.type === "error") {
      console.warn("Worker computation error:", data.message);
      resolvePendingWorker(null);
    }
  };
  return _worker;
}

export function initWorker(onResult) {
  const worker = getWorker(onResult);
  if (!worker) return null;
  resolvePendingWorker(null);
  const reqId = ++_workerReqId;
  const promise = new Promise((resolve) => {
    _workerResolve = resolve;
  });
  worker.postMessage({
    type: "init",
    servants: ServantData.servants,
    traitCEs: TraitCEs,
    traitNames: TraitNames,
  });
  worker.postMessage({ type: "compute", reqId });
  return promise;
}
