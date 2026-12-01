/**
 * Shared Web Worker client with latest-request-wins cancellation and synchronous fallback.
 *
 * @param {{ createWorker: () => Worker, fallback: (type: string, payload: any) => any, terminateOnSupersede?: boolean }} options
 */
export function createWorkerClient({ createWorker, fallback, terminateOnSupersede = false }) {
  let worker = null;
  let latestReqId = 0;
  let pending = null;
  let inFlight = false;

  const resolvePending = (value) => {
    if (!pending) return;
    const { resolve } = pending;
    pending = null;
    inFlight = false;
    resolve(value);
  };

  const terminateWorker = () => {
    if (worker) {
      try {
        worker.terminate();
      } catch (_e) {
        /* ignore */
      }
      worker = null;
    }
    inFlight = false;
  };

  const ensureWorker = () => {
    if (worker) return worker;
    if (typeof Worker === "undefined") return null;
    try {
      worker = createWorker();
    } catch (e) {
      console.warn("Worker creation failed:", e);
      worker = null;
      return null;
    }

    worker.onmessage = (e) => {
      const data = e.data || {};
      if (data.reqId !== latestReqId) return;
      if (data.type === "result") {
        resolvePending({ stale: false, result: data.result });
      } else if (data.type === "error") {
        console.warn("Worker computation error:", data.message);
        const reqPayload = pending ? pending.payload : undefined;
        const reqType = pending ? pending.type : undefined;
        try {
          const result = fallback(reqType, reqPayload);
          resolvePending(data.reqId === latestReqId ? { stale: false, result } : { stale: true, result: null });
        } catch (err) {
          console.warn("Worker fallback failed:", err);
          resolvePending({ stale: false, result: null });
        }
      }
    };

    worker.onerror = (e) => {
      console.warn("Worker error:", e?.message || e);
      const reqId = pending ? pending.reqId : -1;
      const reqPayload = pending ? pending.payload : undefined;
      const reqType = pending ? pending.type : undefined;
      terminateWorker();
      if (reqId === latestReqId && pending) {
        try {
          const result = fallback(reqType, reqPayload);
          resolvePending(reqId === latestReqId ? { stale: false, result } : { stale: true, result: null });
        } catch (err) {
          console.warn("Worker fallback failed:", err);
          resolvePending({ stale: false, result: null });
        }
      } else {
        resolvePending({ stale: true, result: null });
      }
    };

    return worker;
  };

  return {
    run(type, payload) {
      const reqId = ++latestReqId;
      const wasInFlight = inFlight;
      if (pending) {
        resolvePending({ stale: true, result: null });
      }
      if (terminateOnSupersede && worker && wasInFlight) {
        terminateWorker();
      }

      const activeWorker = ensureWorker();
      if (!activeWorker) {
        const result = fallback(type, payload);
        return Promise.resolve(reqId === latestReqId ? { stale: false, result } : { stale: true, result: null });
      }

      return new Promise((resolve) => {
        pending = { reqId, type, payload, resolve };
        inFlight = true;
        try {
          activeWorker.postMessage({ type, reqId, payload });
        } catch (e) {
          console.warn("Worker postMessage failed:", e);
          terminateWorker();
          const result = fallback(type, payload);
          resolvePending(reqId === latestReqId ? { stale: false, result } : { stale: true, result: null });
        }
      });
    },

    cancel() {
      latestReqId++;
      const wasInFlight = inFlight;
      if (pending) {
        resolvePending({ stale: true, result: null });
      }
      if (terminateOnSupersede && worker && wasInFlight) {
        terminateWorker();
      }
    },
  };
}
