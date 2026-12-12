/**
 * Shared Web Worker client with latest-request-wins cancellation and synchronous fallback.
 *
 * @param {{ createWorker: () => Worker, fallback: (type: string, payload: any) => any, terminateOnSupersede?: boolean }} options
 * @param {number} [options.idleTimeoutMs] Terminate the worker after this many idle ms (0 disables).
 */
export function createWorkerClient({
  createWorker,
  fallback,
  terminateOnSupersede = false,
  idleTimeoutMs = 0,
}: any): any {
  let worker: any = null;
  let latestReqId = 0;
  let pending: any = null;
  let inFlight = false;
  let idleTimer: any = null;

  const clearIdleTimer = () => {
    if (idleTimer !== null) {
      clearTimeout(idleTimer);
      idleTimer = null;
    }
  };

  /* Free the worker isolate once nothing is queued or running, so a burst of one-off computations does
     not keep a whole isolate resident for the page's lifetime. The next run() respawns it. */
  const armIdleTimer = () => {
    if (idleTimeoutMs <= 0 || !worker || pending || inFlight) return;
    clearIdleTimer();
    idleTimer = setTimeout(() => {
      idleTimer = null;
      if (!pending && !inFlight) terminateWorker();
    }, idleTimeoutMs);
    idleTimer.unref?.();
  };

  const resolvePending = (value) => {
    if (!pending) return;
    const { resolve } = pending;
    pending = null;
    inFlight = false;
    resolve(value);
    armIdleTimer();
  };

  const terminateWorker = () => {
    clearIdleTimer();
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

  const resolveFallback = (reqId, reqType, reqPayload) => {
    Promise.resolve()
      .then(() => fallback(reqType, reqPayload))
      .then(
        (result) => {
          if (reqId === latestReqId) {
            resolvePending({ stale: false, result });
          }
        },
        (err) => {
          console.warn("Worker fallback failed:", err);
          if (reqId === latestReqId) {
            resolvePending({ stale: false, result: null });
          }
        },
      );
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
        resolveFallback(data.reqId, reqType, reqPayload);
      }
    };

    worker.onerror = (e) => {
      console.warn("Worker error:", e?.message || e);
      if (!pending) return;
      const reqId = pending.reqId;
      const reqPayload = pending.payload;
      const reqType = pending.type;
      terminateWorker();
      if (reqId === latestReqId) {
        resolveFallback(reqId, reqType, reqPayload);
      } else {
        resolvePending({ stale: true, result: null });
      }
    };

    worker.onmessageerror = (e) => {
      console.warn("Worker message error:", e);
      const reqId = pending ? pending.reqId : -1;
      const reqPayload = pending ? pending.payload : undefined;
      const reqType = pending ? pending.type : undefined;
      terminateWorker();
      if (pending && reqId === latestReqId) {
        resolveFallback(reqId, reqType, reqPayload);
      } else {
        resolvePending({ stale: true, result: null });
      }
    };

    return worker;
  };

  return {
    run(type, payload) {
      const reqId = ++latestReqId;
      clearIdleTimer();
      const wasInFlight = inFlight;
      if (pending) {
        resolvePending({ stale: true, result: null });
      }
      if (terminateOnSupersede && worker && wasInFlight) {
        terminateWorker();
      }

      const activeWorker = ensureWorker();
      if (!activeWorker) {
        return Promise.resolve()
          .then(() => fallback(type, payload))
          .then(
            (result) => (reqId === latestReqId ? { stale: false, result } : { stale: true, result: null }),
            (err) => {
              console.warn("Worker fallback failed:", err);
              return reqId === latestReqId ? { stale: false, result: null } : { stale: true, result: null };
            },
          );
      }

      return new Promise((resolve) => {
        pending = { reqId, type, payload, resolve };
        inFlight = true;
        clearIdleTimer();
        try {
          activeWorker.postMessage({ type, reqId, payload });
        } catch (e) {
          console.warn("Worker postMessage failed:", e);
          terminateWorker();
          resolveFallback(reqId, type, payload);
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
      armIdleTimer();
    },
  };
}
