import { test } from "vitest";
import assert from "node:assert/strict";
import { createWorkerClient } from "$core/workers/worker-client";

/* A stand-in for the real Worker: the client only assigns onmessage/onerror/onmessageerror and
   calls postMessage/terminate, so a plain object can drive every branch synchronously. */
function makeFakeWorker() {
  const worker: any = {
    terminated: 0,
    posts: [] as any[],
    postMessage(msg: any) {
      this.posts.push(msg);
    },
    terminate() {
      this.terminated++;
    },
    reply(msg: any) {
      this.onmessage?.({ data: msg });
    },
  };
  return worker;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

test("runs on the worker and resolves the posted result", async () => {
  await withWorkerStubAsync(async () => {
    const worker = makeFakeWorker();
    const client = createWorkerClient({
      createWorker: () => worker,
      fallback: () => "fallback",
    });
    const p = client.run("sum", { a: 1 });
    assert.deepEqual(worker.posts[0], { type: "sum", reqId: 1, payload: { a: 1 } });
    worker.reply({ reqId: 1, type: "result", result: 42 });
    assert.deepEqual(await p, { stale: false, result: 42 });
  });
});

test("uses the synchronous fallback when Worker is unavailable", async () => {
  const prev = (globalThis as any).Worker;
  delete (globalThis as any).Worker;
  try {
    const client = createWorkerClient({
      createWorker: () => null,
      fallback: (type, payload) => `${type}:${payload.n}`,
    });
    assert.deepEqual(await client.run("calc", { n: 7 }), { stale: false, result: "calc:7" });
  } finally {
    if (prev !== undefined) (globalThis as any).Worker = prev;
  }
});

test("a superseding run marks the earlier request stale", async () => {
  await withWorkerStubAsync(async () => {
    const worker = makeFakeWorker();
    const client = createWorkerClient({ createWorker: () => worker, fallback: () => "fb" });
    const first = client.run("a", {});
    const second = client.run("b", {});
    assert.deepEqual(await first, { stale: true, result: null });
    worker.reply({ reqId: 2, type: "result", result: "b" });
    assert.deepEqual(await second, { stale: false, result: "b" });
  });
});

test("terminateOnSupersede tears the worker down before respawn", async () => {
  await withWorkerStubAsync(async () => {
    const workers: any[] = [];
    const client = createWorkerClient({
      createWorker: () => {
        const w = makeFakeWorker();
        workers.push(w);
        return w;
      },
      fallback: () => "fb",
      terminateOnSupersede: true,
    });
    client.run("a", {});
    const second = client.run("b", {});
    assert.equal(workers[0].terminated, 1, "first worker is terminated on supersede");
    assert.equal(workers.length, 2, "a fresh worker is spawned");
    workers[1].reply({ reqId: 2, type: "result", result: "ok" });
    assert.deepEqual(await second, { stale: false, result: "ok" });
  });
});

test("a worker error message falls back to the synchronous computation", async () => {
  await withWorkerStubAsync(async () => {
    const worker = makeFakeWorker();
    const client = createWorkerClient({ createWorker: () => worker, fallback: (t, p) => `${t}:${p.k}` });
    const p = client.run("boom", { k: "x" });
    worker.reply({ reqId: 1, type: "error", message: "kaboom" });
    assert.deepEqual(await p, { stale: false, result: "boom:x" });
  });
});

test("a worker onerror tears down and falls back", async () => {
  await withWorkerStubAsync(async () => {
    const worker = makeFakeWorker();
    const client = createWorkerClient({ createWorker: () => worker, fallback: () => "rescued" });
    const p = client.run("t", {});
    worker.onerror({ message: "crash" });
    assert.deepEqual(await p, { stale: false, result: "rescued" });
    assert.equal(worker.terminated, 1);
  });
});

test("idleTimeoutMs terminates the worker once it goes idle, and the next run respawns it", async () => {
  await withWorkerStubAsync(async () => {
    const workers: any[] = [];
    const client = createWorkerClient({
      createWorker: () => {
        const w = makeFakeWorker();
        workers.push(w);
        return w;
      },
      fallback: () => "fb",
      idleTimeoutMs: 10,
    });
    const p = client.run("a", {});
    workers[0].reply({ reqId: 1, type: "result", result: 1 });
    await p;
    assert.equal(workers[0].terminated, 0, "not terminated while the result is fresh");
    await sleep(40);
    assert.equal(workers[0].terminated, 1, "idle timer terminates the worker");

    const p2 = client.run("b", {});
    assert.equal(workers.length, 2, "a new worker is spawned after idle teardown");
    workers[1].reply({ reqId: 2, type: "result", result: 2 });
    assert.deepEqual(await p2, { stale: false, result: 2 });
  });
});

test("idleTimeoutMs of 0 never terminates the worker", async () => {
  await withWorkerStubAsync(async () => {
    const worker = makeFakeWorker();
    const client = createWorkerClient({ createWorker: () => worker, fallback: () => "fb", idleTimeoutMs: 0 });
    const p = client.run("a", {});
    worker.reply({ reqId: 1, type: "result", result: 1 });
    await p;
    await sleep(30);
    assert.equal(worker.terminated, 0);
  });
});

test("cancel() resolves the pending request stale", async () => {
  await withWorkerStubAsync(async () => {
    const worker = makeFakeWorker();
    const client = createWorkerClient({ createWorker: () => worker, fallback: () => "fb" });
    const p = client.run("a", {});
    client.cancel();
    assert.deepEqual(await p, { stale: true, result: null });
  });
});

async function withWorkerStubAsync(fn: () => Promise<void>) {
  const prev = (globalThis as any).Worker;
  (globalThis as any).Worker = function () {};
  try {
    await fn();
  } finally {
    if (prev === undefined) delete (globalThis as any).Worker;
    else (globalThis as any).Worker = prev;
  }
}
