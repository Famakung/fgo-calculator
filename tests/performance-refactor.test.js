import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";

import { createWorkerClient } from "../src/scripts/workers/worker-client.js";
import { computeFarmPlan } from "../src/scripts/workers/event-shop-client.js";
import { computeSharedCEGroups } from "../src/scripts/workers/combo-client.js";
import { ServantComboCalculator } from "../src/scripts/domain.js";
import { EventShop } from "../src/scripts/domain/event-shop.js";
import { createStore } from "../src/scripts/state.js";
import { assetUrl } from "../src/scripts/asset-url.js";
import { createVirtualGrid } from "../src/scripts/selectors/virtual-grid.js";
import { SERVANT_DATA } from "../src/scripts/data/servants.js";
import { BOND_TABLES, BOND_TABLE_BY_SVT } from "../src/scripts/data/bond_growth.js";
import { EVENT_SHOP_DATA } from "../src/scripts/data/event_shop.js";

test("createWorkerClient: latest-request-wins cancels superseded request", async () => {
  const prevWorker = globalThis.Worker;
  let terminateCount = 0;
  class FakeWorker {
    constructor() {
      this.onmessage = null;
      this.onerror = null;
    }
    postMessage({ reqId, payload }) {
      setTimeout(() => {
        this.onmessage?.({ data: { type: "result", reqId, result: payload * 2 } });
      }, 20);
    }
    terminate() {
      terminateCount++;
    }
  }
  globalThis.Worker = FakeWorker;
  try {
    const client = createWorkerClient({
      createWorker: () => new FakeWorker(),
      fallback: (_t, p) => p * 2,
      terminateOnSupersede: true,
    });
    const p1 = client.run("double", 5);
    const p2 = client.run("double", 10);
    const [r1, r2] = await Promise.all([p1, p2]);
    assert.equal(r1.stale, true);
    assert.equal(r1.result, null);
    assert.equal(r2.stale, false);
    assert.equal(r2.result, 20);
    assert.equal(terminateCount, 1);
  } finally {
    globalThis.Worker = prevWorker;
  }
});

test("createWorkerClient: idleTimeoutMs terminates the idle worker and respawns on the next run", async () => {
  const prevWorker = globalThis.Worker;
  let spawned = 0;
  let terminated = 0;
  class FakeWorker {
    constructor() {
      spawned++;
      this.onmessage = null;
      this.onerror = null;
    }
    postMessage({ reqId, payload }) {
      queueMicrotask(() => this.onmessage?.({ data: { type: "result", reqId, result: payload * 2 } }));
    }
    terminate() {
      terminated++;
    }
  }
  globalThis.Worker = FakeWorker;
  try {
    const client = createWorkerClient({
      createWorker: () => new FakeWorker(),
      fallback: (_t, p) => p * 2,
      idleTimeoutMs: 15,
    });
    assert.equal((await client.run("double", 4)).result, 8);
    assert.equal(spawned, 1);
    await new Promise((resolve) => setTimeout(resolve, 40));
    assert.equal(terminated, 1, "the idle window terminates the worker");
    assert.equal((await client.run("double", 5)).result, 10, "the next run respawns transparently");
    assert.equal(spawned, 2);
  } finally {
    globalThis.Worker = prevWorker;
  }
});

test("createWorkerClient: cancel() leaves no idle timer armed once the worker is gone", async () => {
  const prevWorker = globalThis.Worker;
  const prevSetTimeout = globalThis.setTimeout;
  const prevClearTimeout = globalThis.clearTimeout;
  const armed = new Set();
  globalThis.setTimeout = (fn, ms) => {
    const id = { fn, ms };
    armed.add(id);
    return id;
  };
  globalThis.clearTimeout = (id) => {
    armed.delete(id);
  };
  class FakeWorker {
    constructor() {
      this.onmessage = null;
      this.onerror = null;
    }
    postMessage() {}
    terminate() {}
  }
  globalThis.Worker = FakeWorker;
  try {
    const client = createWorkerClient({
      createWorker: () => new FakeWorker(),
      fallback: () => null,
      terminateOnSupersede: true,
      idleTimeoutMs: 45000,
    });
    client.run("calc", 1); // spawns the worker and marks it in flight
    client.cancel(); // terminates the worker; nothing should stay armed
    assert.equal(armed.size, 0, "no idle timer stays armed once cancel() terminates the worker");
  } finally {
    globalThis.Worker = prevWorker;
    globalThis.setTimeout = prevSetTimeout;
    globalThis.clearTimeout = prevClearTimeout;
  }
});

test("Worker clients: sync fallback matches domain parity", async () => {
  const shopSnap = EVENT_SHOP_DATA.events[0];
  const totals = EventShop.totals(shopSnap.items, EventShop.clearRequires(shopSnap.items));
  const farmParams = {
    totals,
    held: {},
    bonus: {},
    farm: shopSnap.farm,
    trades: shopSnap.trades || [],
    currencyIds: shopSnap.currencies.map((c) => c.id),
  };
  const directFarm = EventShop.farmPlan(farmParams);
  const workerFarm = await computeFarmPlan(farmParams);
  assert.equal(workerFarm.stale, false);
  assert.deepEqual(workerFarm.result, directFarm);

  const entries = [
    { servant: { id: "100100" }, matchingCEIds: new Set(["9400970", "9308100"]) },
    { servant: { id: "200100" }, matchingCEIds: new Set(["9400970"]) },
  ];
  const directCombo = ServantComboCalculator.buildSharedCEGroups(entries, ["100100", "200100"]);
  const workerCombo = await computeSharedCEGroups(entries, ["100100", "200100"]);
  assert.equal(workerCombo.stale, false);
  assert.deepEqual(workerCombo.result.groups.length, directCombo.groups.length);
  assert.deepEqual(workerCombo.result.unshared, directCombo.unshared);
});

test("Split data JSONs match canonical JS datasets", () => {
  const dataDir = path.join(process.cwd(), "public", "data");
  const idx = JSON.parse(fs.readFileSync(path.join(dataDir, "servants-index.json"), "utf8"));
  const traits = JSON.parse(fs.readFileSync(path.join(dataDir, "servants-traits.json"), "utf8"));
  const bond = JSON.parse(fs.readFileSync(path.join(dataDir, "bond-growth.json"), "utf8"));
  const evIdx = JSON.parse(fs.readFileSync(path.join(dataDir, "event-shop-index.json"), "utf8"));

  assert.equal(Object.keys(idx).length, Object.keys(SERVANT_DATA).length);
  assert.equal(Object.keys(traits).length, Object.keys(SERVANT_DATA).length);
  assert.deepEqual(bond.tables, BOND_TABLES);
  assert.deepEqual(bond.bySvt, BOND_TABLE_BY_SVT);
  assert.equal(evIdx.events.length, EVENT_SHOP_DATA.events.length);

  const firstEvent = EVENT_SHOP_DATA.events[0];
  if (firstEvent) {
    const evSnap = JSON.parse(fs.readFileSync(path.join(dataDir, "events", `${firstEvent.event.id}.json`), "utf8"));
    assert.deepEqual(evSnap, firstEvent);
  }
});

test("createStore: pub/sub subscribe, notify, wildcard, and unsubscribe", () => {
  const store = createStore({ count: 0 });
  const events = [];
  const unsubTopic = store.subscribe("party:slots", (s, p) => events.push(["topic", s.count, p]));
  const unsubWild = store.subscribe("*", (s, p, t) => events.push(["wild", t, s.count, p]));

  store.setState({ count: 1 }, "party:slots", { indices: [0] });
  unsubTopic();
  store.notify("party:slots", { indices: [1] });
  unsubWild();
  store.notify("party:slots", { indices: [2] });

  assert.deepEqual(events, [
    ["topic", 1, { indices: [0] }],
    ["wild", "party:slots", 1, { indices: [0] }],
    ["wild", "party:slots", 1, { indices: [1] }],
  ]);
});

test("assetUrl: resolves relative paths safely", () => {
  assert.equal(assetUrl("data/servants-index.json"), "./data/servants-index.json");
  assert.equal(assetUrl("/sw.js"), "./sw.js");
});

test("public/sw.js: contains Cache-First, SWR, split media/SG caches, scoped eviction, and SKIP_WAITING", () => {
  const sw = fs.readFileSync(path.join(process.cwd(), "public", "sw.js"), "utf8");
  assert.ok(sw.includes("SW_VERSION"));
  assert.ok(sw.includes("MEDIA_VERSION"));
  assert.ok(sw.includes("fgo-app-"));
  assert.ok(sw.includes("fgo-media-"));
  assert.ok(sw.includes("fgo-sg-"));
  assert.ok(sw.includes("SG_MAX_ENTRIES"));
  assert.ok(sw.includes('request.cache === "no-store"'));
  assert.ok(sw.includes("cacheFirst"));
  assert.ok(sw.includes("staleWhileRevalidate"));
  assert.ok(sw.includes("servant_info_th/"));
  assert.ok(sw.includes("self.registration.scope"));
  assert.ok(sw.includes("CACHE_PREFIXES"));
  assert.ok(sw.includes("SKIP_WAITING"));
  assert.ok(sw.includes("FGO_STALE_CHUNK"));
  assert.ok(sw.includes("_swrLastFetched.size > 128"), "the SWR dedup map is bounded");
  const installBlock = sw.slice(sw.indexOf('addEventListener("install"'), sw.indexOf('addEventListener("message"'));
  assert.ok(installBlock.includes("self.skipWaiting()"), "install must activate a new SW immediately via skipWaiting");
});

test("createVirtualGrid: handles 0-height -> visible transition, filter scroll reset, and destroy", () => {
  const prevWindow = globalThis.window;
  const prevRO = globalThis.ResizeObserver;
  const prevDoc = globalThis.document;
  const prevRAF = globalThis.requestAnimationFrame;
  const prevCAF = globalThis.cancelAnimationFrame;

  let roCallback = null;
  let roDisconnected = false;
  let rafQueue = [];

  class FakeRO {
    constructor(cb) {
      roCallback = cb;
    }
    observe() {}
    disconnect() {
      roDisconnected = true;
    }
  }

  const listeners = new Map();
  let children = [];
  const container = {
    clientWidth: 460,
    clientHeight: 0,
    scrollTop: 0,
    getBoundingClientRect: () => ({ width: 460, height: container.clientHeight }),
    addEventListener(type, fn) {
      listeners.set(type, fn);
    },
    removeEventListener(type, fn) {
      if (listeners.get(type) === fn) listeners.delete(type);
    },
    replaceChildren(frag) {
      children = frag ? [...frag.children] : [];
    },
  };

  globalThis.window = {};
  globalThis.ResizeObserver = FakeRO;
  globalThis.requestAnimationFrame = (fn) => {
    rafQueue.push(fn);
    return rafQueue.length;
  };
  globalThis.cancelAnimationFrame = () => {};
  globalThis.document = {
    createElement(tag) {
      return {
        tag,
        style: {},
        attrs: {},
        setAttribute(k, v) {
          this.attrs[k] = v;
        },
      };
    },
    createDocumentFragment() {
      return {
        children: [],
        appendChild(node) {
          this.children.push(node);
        },
      };
    },
  };

  const renderCalls = [];
  try {
    const grid = createVirtualGrid({
      container,
      itemHeight: 136,
      renderItem: (item, index, total) => {
        renderCalls.push([item, index, total]);
        return { item };
      },
    });

    const items = Array.from({ length: 100 }, (_, i) => i);
    grid.setItems(items);
    assert.equal(children.length, 40, "0-height fallback renders initial 40 items");
    assert.deepEqual(renderCalls[0], [0, 0, 100], "renderItem receives (item, index, total)");
    assert.deepEqual(renderCalls[39], [39, 39, 100], "last fallback item gets its index and total");

    // Transition from display: none (0x0) to visible (400px tall)
    container.clientHeight = 400;
    roCallback();
    assert.ok(children.length < 40, "visible virtualized window renders fewer than 40 nodes");
    assert.equal(children[children.length - 1].attrs["aria-hidden"], "true", "bottomSpacer appended");

    // Scrolled window slice: a mid-list scroll renders a contiguous slice, total unchanged
    container.scrollTop = 144 * 10;
    renderCalls.length = 0;
    grid.setItems(items, { resetScroll: false });
    assert.equal(container.scrollTop, 144 * 10);
    assert.ok(renderCalls.length > 0 && renderCalls.length < 40, "scrolled window renders a slice");
    assert.ok(
      renderCalls.every((c) => c[2] === 100),
      "total stays the full item count through the scrolled slice",
    );
    assert.ok(
      renderCalls.every((c, i) => i === 0 || c[1] === renderCalls[i - 1][1] + 1),
      "scrolled slice passes consecutive indices",
    );
    assert.ok(renderCalls[0][1] > 0, "scrolled slice starts below the first row");

    // Scroll down then filter to short list -> scrollTop resets and items render
    container.scrollTop = 3000;
    renderCalls.length = 0;
    grid.setItems([1, 2, 3]);
    assert.equal(container.scrollTop, 0);
    assert.equal(children.length, 3);
    assert.deepEqual(
      renderCalls.map((c) => c[2]),
      [3, 3, 3],
      "aria-setsize source (total) tracks setItems after filtering",
    );
    assert.deepEqual(
      renderCalls.map((c) => c[1]),
      [0, 1, 2],
      "indices restart at 0 for the filtered list",
    );

    // Transition to hidden (0x0) -> ResizeObserver must not re-render
    const prevChildren = children;
    container.clientHeight = 0;
    roCallback();
    assert.equal(children, prevChildren);

    // Destroy tears down ResizeObserver and scroll listener
    grid.destroy();
    assert.equal(roDisconnected, true);
    assert.equal(listeners.has("scroll"), false);
    assert.equal(children.length, 0, "destroy releases the rendered nodes from the container");
  } finally {
    globalThis.window = prevWindow;
    globalThis.ResizeObserver = prevRO;
    globalThis.document = prevDoc;
    globalThis.requestAnimationFrame = prevRAF;
    globalThis.cancelAnimationFrame = prevCAF;
  }
});

test("Servant Info skeleton CLS rules live in inlined 00-core.css and index preload is base-aware", () => {
  const coreCss = fs.readFileSync(path.join(process.cwd(), "src", "styles", "00-core.css"), "utf8");
  const siCss = fs.readFileSync(path.join(process.cwd(), "src", "styles", "04-servant-info.css"), "utf8");
  const layout = fs.readFileSync(path.join(process.cwd(), "src", "layouts", "BaseLayout.astro"), "utf8");

  assert.ok(coreCss.includes(".servant-info-card {"));
  assert.ok(coreCss.includes("content-visibility: visible;"));
  assert.ok(coreCss.includes("min-height: calc(var(--servant-portrait-h) + 24px + 1.05rem);"));
  assert.ok(coreCss.includes(".servant-info-portrait-slot {"));
  assert.ok(coreCss.includes("img:not([src]) {"));

  for (const cutoff of ["n + 11", "n + 16", "n + 21", "n + 26"]) {
    assert.ok(
      coreCss.includes(
        `#servantInfoResults:not([data-hydrated="1"]) > .servant-info-card-placeholder:nth-child(${cutoff})`,
      ),
      `00-core.css missing #servantInfoResults ${cutoff} rule`,
    );
    assert.ok(
      coreCss.includes(
        `#cefilterResults:not([data-hydrated="1"]) > .servant-info-card-placeholder:nth-child(${cutoff})`,
      ),
      `00-core.css missing #cefilterResults ${cutoff} rule`,
    );
  }

  assert.ok(
    !siCss.includes(".servant-info-card-placeholder"),
    "04-servant-info.css should not duplicate placeholder rules",
  );
  assert.ok(
    !siCss.includes(".servant-info-portrait-slot"),
    "04-servant-info.css should not duplicate portrait-slot rules",
  );

  assert.ok(
    layout.includes('if(t!=="event")pf("data/servants-index.json")') &&
      layout.includes('if(t==="cefilter"||t==="bond")pf("data/servants-traits.json")') &&
      layout.includes('if(t==="bond")pf("data/bond-growth.json")') &&
      layout.includes('if(t==="event"){pf("data/event-shop-index.json");if(eid)pf("data/events/"+eid+".json")}'),
    "BaseLayout.astro must preload per-tab data JSONs",
  );
});

test("BaseLayout sets data-bond-quest unconditionally and lazy CSS avoids duplicate critical rules", () => {
  const layout = fs.readFileSync(path.join(process.cwd(), "src", "layouts", "BaseLayout.astro"), "utf8");
  const bondCss = fs.readFileSync(path.join(process.cwd(), "src", "styles", "01-bond.css"), "utf8");
  const eventCss = fs.readFileSync(path.join(process.cwd(), "src", "styles", "03-event-shop.css"), "utf8");

  assert.ok(
    layout.includes('document.documentElement.setAttribute("data-bond-quest",bq);') &&
      !layout.includes('if(t==="bond"){var bq="fq"'),
    "data-bond-quest must be set unconditionally on <html>, not gated behind t==='bond'",
  );
  assert.ok(!bondCss.includes(".bond-quest-panel {"), "01-bond.css should not duplicate .bond-quest-panel");
  assert.ok(
    !eventCss.includes('html[data-event-combo="1"]'),
    "03-event-shop.css should not duplicate html[data-event-combo='1']",
  );
});

test("EventShop main-thread barrel excludes solver and createWorkerClient guards async fallback races", async () => {
  const domainMod = await import("../src/scripts/domain.js");
  assert.equal(domainMod.EventShop.farmPlan, undefined, "domain.js must not bundle farmPlan solver");
  assert.equal(typeof domainMod.EventShop.totals, "function");

  const prevWorker = globalThis.Worker;
  globalThis.Worker = undefined;
  try {
    const client = createWorkerClient({
      createWorker: () => {
        throw new Error("no worker");
      },
      fallback: (_type, payload) =>
        new Promise((resolve) => {
          setTimeout(() => resolve(payload * 10), payload === 1 ? 25 : 5);
        }),
    });
    const p1 = client.run("calc", 1);
    const p2 = client.run("calc", 2);
    const [r1, r2] = await Promise.all([p1, p2]);
    assert.equal(r1.stale, true);
    assert.equal(r1.result, null);
    assert.equal(r2.stale, false);
    assert.equal(r2.result, 20);
  } finally {
    globalThis.Worker = prevWorker;
  }
});

test("Redundant workers removed, selectors lazy on cefilter, and modals CSS is lazy", async () => {
  const bondLazy = fs.readFileSync(path.join(process.cwd(), "src", "scripts", "bond-lazy.js"), "utf8");
  assert.ok(!bondLazy.includes("./selectors.js"), "bond-lazy.js must not statically import selectors.js");

  assert.equal(fs.existsSync(path.join(process.cwd(), "src", "scripts", "workers", "ce-match-worker.js")), false);
  assert.equal(fs.existsSync(path.join(process.cwd(), "src", "scripts", "workers", "bond-worker.js")), false);

  const bondApp = fs.readFileSync(path.join(process.cwd(), "src", "scripts", "bond-app.js"), "utf8");
  assert.ok(
    !bondApp.includes("requestIdleCallback") && bondApp.includes('addEventListener("pointerenter", warmSelectors'),
    "bond-app.js must warm selectors on grid interaction rather than requestIdleCallback",
  );

  const virtualGrid = fs.readFileSync(
    path.join(process.cwd(), "src", "scripts", "selectors", "virtual-grid.js"),
    "utf8",
  );
  assert.ok(
    virtualGrid.includes("renderedCols") &&
      virtualGrid.includes("paintWindow(false)") &&
      virtualGrid.includes("cachedCols"),
    "virtual-grid.js must track renderedCols, cache cols, and call paintWindow(false) in ResizeObserver",
  );

  const astroCfg = fs.readFileSync(path.join(process.cwd(), "astro.config.mjs"), "utf8");
  assert.ok(
    astroCfg.includes('bond: [findChunk("bond-lazy"), findChunk("ce-data-chunk"), findChunk("domain-chunk")]') &&
      astroCfg.includes('event: [findChunk("event-lazy"), findChunk("domain-chunk")]') &&
      !astroCfg.includes('cefilter: [findChunk("ce-filter-chunk"), findChunk("selectors-chunk")'),
    "astro.config.mjs must not preload selectors-chunk on cefilter, bond, or event tabs",
  );

  const coreCss = fs.readFileSync(path.join(process.cwd(), "src", "styles", "00-core.css"), "utf8");
  const bondCss = fs.readFileSync(path.join(process.cwd(), "src", "styles", "01-bond.css"), "utf8");
  const modalsCss = fs.readFileSync(path.join(process.cwd(), "src", "styles", "05-modals.css"), "utf8");
  assert.ok(!coreCss.includes(".cefilter-subtabs {"), "00-core.css must not contain CE Filter subtab rules");
  assert.ok(!coreCss.includes(".servant-modal-content {"), "00-core.css must not contain modal content rules");
  assert.ok(modalsCss.includes(".servant-modal-content {"), "05-modals.css must own modal content rules");
  assert.equal(
    (coreCss.match(/\{/g) || []).length,
    (coreCss.match(/\}/g) || []).length,
    "00-core.css must have balanced braces",
  );
  assert.ok(bondCss.includes(".ce-badges {\n  width: 100%;\n}"), "01-bond.css must include .ce-badges width");
  const ceFilterCss = fs.readFileSync(path.join(process.cwd(), "src", "styles", "02-ce-filter.css"), "utf8");
  assert.ok(
    ceFilterCss.lastIndexOf("@media (width < 380px)") > ceFilterCss.indexOf("\n.cefilter-combo-grid {"),
    "02-ce-filter.css must place @media (width < 380px) after .cefilter-combo-grid",
  );

  for (const rel of [
    "src/scripts/servant-info-grid.js",
    "src/scripts/ce-filter-app.js",
    "src/scripts/event-shop-modal.js",
    "src/scripts/selectors/modal-a11y.js",
  ]) {
    const src = fs.readFileSync(path.join(process.cwd(), rel), "utf8");
    assert.ok(src.includes('loadTabStylesheet("modals")'), `${rel} must load modals stylesheet`);
  }
});

test("formatServantNo is decoupled from servant-info-detail-chunk and main.js defers index/modals", async () => {
  const pres = await import("../src/scripts/presentation.js");
  const fmt = await import("../src/scripts/servant-info/formatters.js");
  assert.equal(pres.formatServantNo(2, "100100"), "No.002");
  assert.equal(fmt.formatServantNo(0, "990001"), "ID.990001");

  const gridSrc = fs.readFileSync(path.join(process.cwd(), "src", "scripts", "servant-info-grid.js"), "utf8");
  assert.ok(!gridSrc.includes("./servant-info/formatters.js"), "servant-info-grid.js must not import formatters.js");

  const mainSrc = fs.readFileSync(path.join(process.cwd(), "src", "scripts", "main.js"), "utf8");
  assert.ok(mainSrc.includes('prefetchTabStylesheet("modals", { allowPreload: true })'));
  assert.ok(!mainSrc.includes('void loadTabStylesheet("modals")'));
  assert.ok(mainSrc.includes('initialActiveTab === "event"'));

  const swSrc = fs.readFileSync(path.join(process.cwd(), "public", "sw.js"), "utf8");
  assert.ok(swSrc.includes("_swrInflight"), "sw.js must deduplicate concurrent SWR revalidations");
});

test("ServantInfoGrid.render() marks only first cols*2 portraits eager and lazy-loads the rest", async () => {
  const { ServantInfoGrid } = await import("../src/scripts/servant-info-grid.js");
  const { ServantData } = await import("../src/scripts/data.js");

  const prevDoc = globalThis.document;
  const prevWin = globalThis.window;
  const prevServants = ServantData.servants;

  const createdImgs = [];
  const makeEl = (tag) => {
    const attrs = {};
    const el = {
      tagName: tag.toUpperCase(),
      className: "",
      dataset: {},
      style: {},
      textContent: "",
      children: [],
      classList: { toggle() {}, add() {}, remove() {}, contains: () => false },
      setAttribute(k, v) {
        attrs[k] = String(v);
      },
      getAttribute: (k) => attrs[k] ?? null,
      addEventListener() {},
      appendChild(c) {
        this.children.push(c);
        return c;
      },
      replaceChildren(...nodes) {
        this.children = nodes;
      },
    };
    if (tag === "img") createdImgs.push(el);
    return el;
  };
  const gridEl = makeEl("div");
  const noopEl = makeEl("div");

  globalThis.window = { innerWidth: 1200 };
  globalThis.document = {
    createElement: makeEl,
    createDocumentFragment: () => ({
      children: [],
      appendChild(c) {
        this.children.push(c);
      },
    }),
    getElementById: (id) => (id === "servantInfoResults" ? gridEl : noopEl),
  };
  ServantData.servants = Array.from({ length: 18 }, (_, i) => ({
    id: String(100100 + i),
    collectionNo: i + 1,
    name: `Servant ${i + 1}`,
    traits: [],
    np: [],
    image: `servants/${100100 + i}/000.webp?v=4`,
  }));

  const queued = [];
  const origLoader = ServantInfoGrid._portraitLoader;
  ServantInfoGrid._portraitLoader = { start: (q) => queued.push(...q) };
  try {
    ServantInfoGrid.state.currentPage = 1;
    ServantInfoGrid.render();
    assert.equal(createdImgs.length, 18);
    assert.equal(queued.length, 12, "first cols*2 (6*2=12) portraits should be queued eagerly");
    assert.ok(createdImgs.slice(0, 12).every((img) => img.loading === "eager"));
    assert.ok(createdImgs.slice(12).every((img) => img.loading === "lazy" && Boolean(img.src)));
  } finally {
    ServantInfoGrid._portraitLoader = origLoader;
    ServantData.servants = prevServants;
    globalThis.document = prevDoc;
    globalThis.window = prevWin;
  }
});

function versionCheckerScript() {
  const layout = fs.readFileSync(path.join(process.cwd(), "src", "layouts", "BaseLayout.astro"), "utf8");
  const scripts = [...layout.matchAll(/<script is:inline[^>]*>([\s\S]*?)<\/script>/g)].map((m) => m[1]);
  const script = scripts.find((s) => s.includes("fgo_reloaded_build"));
  assert.ok(script, "BaseLayout must ship the inline build-refresh checker");
  return script;
}

// Runs the real inline checker in a vm sandbox: fetch resolves to `html`, the page's own
// data-build-id is `currentBuild`, and reload/cache/SW stubs record what the script does.
function runVersionChecker({ html, currentBuild = "111", reloadedBuild = null }) {
  const reloads = [];
  const deleted = [];
  const fetchCalls = [];
  const timers = [];
  const storage = reloadedBuild ? { fgo_reloaded_build: String(reloadedBuild) } : {};
  const cacheStore = {
    keys: async () => ["fgo-app-1", "fgo-data-1", "fgo-media-1", "fgo-sg-1"],
    delete: async (key) => {
      deleted.push(key);
      return true;
    },
  };
  const sandbox = {
    location: { hostname: "example.com", pathname: "/fgo-calculator/", search: "", reload: () => reloads.push(1) },
    document: {
      documentElement: { getAttribute: () => currentBuild },
      visibilityState: "visible",
      addEventListener: () => {},
    },
    window: { addEventListener: () => {}, caches: cacheStore },
    navigator: {
      serviceWorker: { getRegistration: async () => ({ update: async () => {}, waiting: { postMessage: () => {} } }) },
    },
    sessionStorage: {
      getItem: (k) => (k in storage ? storage[k] : null),
      setItem: (k, v) => {
        storage[k] = String(v);
      },
      removeItem: (k) => {
        delete storage[k];
      },
    },
    caches: cacheStore,
    fetch: async (fetchUrl, options) => {
      fetchCalls.push({ fetchUrl, options });
      return { ok: true, text: async () => html };
    },
    setTimeout: (fn) => {
      timers.push(fn);
      return timers.length;
    },
    clearTimeout: () => {},
    setInterval: () => 0,
    Promise,
    Number,
    String,
    Date,
    RegExp,
  };
  vm.createContext(sandbox);
  vm.runInContext(versionCheckerScript(), sandbox);
  return {
    reloads,
    deleted,
    storage,
    fetchCalls,
    flush: () => {
      while (timers.length) timers.shift()();
    },
  };
}

test("build-refresh checker force-refreshes once on a strictly newer build", async () => {
  const run = runVersionChecker({ html: '<html data-build-id="222">', currentBuild: "111" });
  await new Promise((resolve) => setTimeout(resolve, 0));
  run.flush();
  assert.equal(run.reloads.length, 1, "a newer remote build must reload the page once");
  assert.equal(run.storage.fgo_reloaded_build, "222", "the reloaded build id must be remembered for the loop guard");
  assert.ok(run.storage.fgo_sw_reload_ts, "forceRefresh must stamp main.js's SW controllerchange cooldown");
  assert.equal(run.fetchCalls[0].options.cache, "no-store", "own-URL fetch must bypass browser and SW caches");
  assert.deepEqual(run.deleted, ["fgo-app-1", "fgo-data-1"], "only app/data caches are dropped; media and SG survive");
});

test("build-refresh checker skips the reload for a build id it already reloaded", async () => {
  const run = runVersionChecker({ html: '<html data-build-id="222">', currentBuild: "111", reloadedBuild: 222 });
  await new Promise((resolve) => setTimeout(resolve, 0));
  run.flush();
  assert.equal(run.reloads.length, 0, "the sessionStorage loop guard must stop a repeated reload");
});

test("build-refresh checker ignores an equal or older remote build", async () => {
  for (const remote of [111, 110]) {
    const run = runVersionChecker({ html: `<html data-build-id="${remote}">`, currentBuild: "111" });
    await new Promise((resolve) => setTimeout(resolve, 0));
    run.flush();
    assert.equal(run.reloads.length, 0, `remote build ${remote} must not trigger a downgrade reload`);
  }
});

test("main.js registers sw.js with updateViaCache none and reloads once on controllerchange", () => {
  const mainSrc = fs.readFileSync(path.join(process.cwd(), "src", "scripts", "main.js"), "utf8");
  assert.ok(
    mainSrc.includes('assetUrl("sw.js"), { scope: assetUrl(""), updateViaCache: "none" }'),
    "sw.js must bypass GitHub Pages' max-age=600 with updateViaCache: none",
  );
  assert.ok(mainSrc.includes("hadController"), "controllerchange reload must be gated on a pre-existing controller");
  assert.ok(mainSrc.includes('"controllerchange"'), "must listen for controllerchange");
});

test("DOMFactory.createLazyImg sets loading and decoding before src", async () => {
  const { DOMFactory } = await import("../src/scripts/presentation.js");
  const prevDoc = globalThis.document;
  const setOrder = [];
  globalThis.document = {
    createElement(tag) {
      return {
        tagName: tag.toUpperCase(),
        className: "",
        dataset: {},
        setAttribute(k) {
          setOrder.push(k);
        },
      };
    },
  };
  try {
    const img = DOMFactory.createLazyImg("servants/100100/000.webp", "test-img", { alt: "Artoria" });
    assert.equal(img.loading, "lazy");
    assert.equal(img.decoding, "async");
    assert.ok(setOrder.indexOf("loading") < setOrder.indexOf("src"), "loading must be set before src");
    assert.ok(setOrder.indexOf("decoding") < setOrder.indexOf("src"), "decoding must be set before src");
  } finally {
    globalThis.document = prevDoc;
  }
});

test("CEFilterApp.renderResults marks only first cols*2 cards eager and lazy-loads the rest", async () => {
  const { ceFilterRenderMethods } = await import("../src/scripts/ce-filter/results-render.js");
  const { ServantData } = await import("../src/scripts/data.js");

  const prevDoc = globalThis.document;
  const prevWin = globalThis.window;
  const prevServants = ServantData.servants;

  const createdImgs = [];
  const makeEl = (tag) => {
    const attrs = {};
    const el = {
      tagName: tag.toUpperCase(),
      className: "",
      dataset: {},
      style: {},
      textContent: "",
      children: [],
      classList: { toggle() {}, add() {}, remove() {}, contains: () => false },
      setAttribute(k, v) {
        attrs[k] = String(v);
      },
      getAttribute: (k) => attrs[k] ?? null,
      addEventListener() {},
      appendChild(c) {
        this.children.push(c);
        return c;
      },
      replaceChildren(...nodes) {
        this.children = nodes;
      },
    };
    if (tag === "img") createdImgs.push(el);
    return el;
  };
  const gridEl = makeEl("div");
  const noopEl = makeEl("div");

  globalThis.window = { innerWidth: 1200 };
  globalThis.document = {
    createElement: makeEl,
    createDocumentFragment: () => ({
      children: [],
      appendChild(c) {
        this.children.push(c);
      },
    }),
    getElementById: (id) => (id === "cefilterResults" ? gridEl : noopEl),
    querySelector: () => noopEl,
  };

  const fakeCE = { id: "9407740", name: "Test CE", thumbImage: "craft_essences/9407740.webp?v=4" };
  const entries = Array.from({ length: 18 }, (_, i) => ({
    servant: {
      id: String(100100 + i),
      collectionNo: i + 1,
      name: `Servant ${i + 1}`,
      traits: [],
      image: `servants/${100100 + i}/000.webp?v=4`,
    },
    matchingCEs: [fakeCE],
    allTraitNames: [],
    matchedAscensions: [],
    baseMatchesAll: true,
    primaryAscension: null,
  }));

  const queued = [];
  const app = {
    ...ceFilterRenderMethods,
    state: { currentPage: 1, selectedCEs: [], matchCounts: [], sortBy: "collection", sortOrder: "asc" },
    _callbacks: {},
    _getCols: () => 6,
    _getPageSize: () => 20,
    _computeAvail: () => ({}),
    _pruneActiveFilters: () => {},
    _renderFilterRows: () => {},
    _syncFilterButtons: () => {},
    _applyFilters: (x) => x,
    _sortEntries: (x) => x,
    _filterEntries: (x) => x,
    _imageLoader: { start: (q) => queued.push(...q) },
  };

  try {
    app.renderResults(entries);
    // 18 portraits + 18 badges = 36 img elements; first cols*2 (12) cards -> 24 queued eagerly
    assert.equal(createdImgs.length, 36);
    assert.equal(queued.length, 24, "first cols*2 (12) cards should queue 12 portraits + 12 badges eagerly");
    const row1Badges = createdImgs.filter((img, idx) => idx < 12 && img.className.includes("cefilter-match-badge"));
    assert.ok(
      row1Badges.every((img) => !img.fetchPriority),
      "CE badges must not receive fetchpriority=high",
    );
    const lazyImgs = createdImgs.slice(24);
    assert.ok(lazyImgs.every((img) => img.loading === "lazy" && Boolean(img.getAttribute("src"))));
  } finally {
    ServantData.servants = prevServants;
    globalThis.document = prevDoc;
    globalThis.window = prevWin;
  }
});

test("BondTab.astro inline script guards on data-tab === 'bond'", () => {
  const bondTab = fs.readFileSync(path.join(process.cwd(), "src", "components", "tabs", "BondTab.astro"), "utf8");
  assert.ok(
    bondTab.includes('if (document.documentElement.getAttribute("data-tab") !== "bond") return;'),
    "BondTab.astro inline script must exit early when data-tab !== 'bond'",
  );
});

test("ServantInfoGrid pagination does not re-filter or re-sort", async () => {
  const { ServantInfoGrid } = await import("../src/scripts/servant-info-grid.js");
  const src = fs.readFileSync(path.join(process.cwd(), "src", "scripts", "servant-info-grid.js"), "utf8");
  assert.ok(src.includes("_renderPage()"), "ServantInfoGrid must define _renderPage()");
  assert.ok(!src.includes("this.state.currentPage = currentPage - 1;\n          this.render()"));
  assert.equal(typeof ServantInfoGrid._renderPage, "function");
});

test("CEFilterApp pagination calls _renderPage() without re-filtering", () => {
  const src = fs.readFileSync(path.join(process.cwd(), "src", "scripts", "ce-filter", "results-render.js"), "utf8");
  assert.ok(src.includes("_renderPage()"), "ceFilterRenderMethods must define _renderPage()");
  assert.ok(!src.includes("this.renderResults(this._lastCEFiltered)"), "pagination must call _renderPage()");
});

test("ServantSelect paints without double-rAF and caps eager queue to cols * 2", () => {
  const src = fs.readFileSync(path.join(process.cwd(), "src", "scripts", "ce-servant-select.js"), "utf8");
  assert.ok(!src.includes("requestAnimationFrame(() => requestAnimationFrame"), "must not double-rAF after worker");
  assert.ok(src.includes("const eagerCount = this._getCols() * 2;"), "must cap eager combo images to cols * 2");
});

test("refreshSlidingNames batches write-read-write and ResizeObserver ignores height-only changes", () => {
  const src = fs.readFileSync(path.join(process.cwd(), "src", "scripts", "event-shop-farm-names.js"), "utf8");
  assert.ok(src.includes("for (const name of names) clearSlide(name);"), "must batch clearSlide writes before reads");
  assert.ok(src.includes("lastPanelWidth"), "ResizeObserver must track lastPanelWidth to skip height-only changes");
});

test("CLS & chunk decoupling: data-tab-css-pending guard and combo-client chunking", () => {
  const coreCss = fs.readFileSync(path.join(process.cwd(), "src/styles/00-core.css"), "utf8");
  assert.match(coreCss, /html\[data-tab-css-pending="1"\]\s+#main-content\s*\{\s*visibility:\s*hidden;/);

  const baseLayout = fs.readFileSync(path.join(process.cwd(), "src/layouts/BaseLayout.astro"), "utf8");
  const cssInjectIdx = baseLayout.indexOf("tabCssMap[t]");
  const jsonPreloadIdx = baseLayout.indexOf('pf("data/');
  assert.ok(cssInjectIdx > 0 && jsonPreloadIdx > cssInjectIdx, "tab CSS injection must precede JSON preloads");
  assert.ok(baseLayout.includes('cl.fetchPriority="high"'));
  assert.ok(baseLayout.includes("data-tab-css-pending"));
  assert.ok(baseLayout.includes("clearTimeout(pt)"));

  const tabNav = fs.readFileSync(path.join(process.cwd(), "src/scripts/tab-navigator.js"), "utf8");
  assert.ok(tabNav.includes('removeAttribute("data-tab-css-pending")'));

  const astroCfg = fs.readFileSync(path.join(process.cwd(), "astro.config.mjs"), "utf8");
  assert.ok(astroCfg.includes("combo-card-chunk") && astroCfg.includes("workers\\/combo-client"));
});

test("picker grids expose role=list named by their modal heading", () => {
  const bondTpl = fs.readFileSync(path.join(process.cwd(), "src", "components", "modals", "BondModals.astro"), "utf8");
  for (const [id, headingId] of [
    ["servantPickerGrid", "servantModalTitle"],
    ["cePickerGrid", "ceModalTitle"],
  ]) {
    const line = bondTpl.split("\n").find((l) => l.includes(`id="${id}"`));
    assert.ok(line, `${id} must exist in BondModals.astro`);
    assert.ok(line.includes('role="list"'), `${id} must be role=list`);
    assert.ok(line.includes(`aria-labelledby="${headingId}"`), `${id} must be named by ${headingId}`);
  }
});

test("picker items wrap a listitem cell with aria-setsize/posinset around a role=button item", async () => {
  const prevDoc = globalThis.document;

  class FakeEl {
    constructor(tag) {
      this.tagName = tag.toUpperCase();
      this._attrs = {};
      this._classes = new Set();
      this._children = [];
      this._listeners = {};
      this.dataset = {};
      this.style = {};
      this.textContent = "";
      const self = this;
      this.classList = {
        add: (...cs) => cs.forEach((c) => self._classes.add(c)),
        remove: (...cs) => cs.forEach((c) => self._classes.delete(c)),
        contains: (c) => self._classes.has(c),
        toggle: (c, force) => {
          const on = force === undefined ? !self._classes.has(c) : Boolean(force);
          if (on) self._classes.add(c);
          else self._classes.delete(c);
          return on;
        },
      };
    }
    set className(v) {
      this._classes = new Set(String(v).split(/\s+/).filter(Boolean));
    }
    get className() {
      return [...this._classes].join(" ");
    }
    setAttribute(k, v) {
      this._attrs[k] = String(v);
    }
    getAttribute(k) {
      return k in this._attrs ? this._attrs[k] : null;
    }
    appendChild(c) {
      this._children.push(c);
      return c;
    }
    replaceChildren(...cs) {
      this._children = cs;
    }
    addEventListener(ev, fn) {
      (this._listeners[ev] ||= []).push(fn);
    }
    dispatch(ev, payload = {}) {
      (this._listeners[ev] || []).forEach((fn) => fn(payload));
    }
    querySelector(sel) {
      return this.querySelectorAll(sel)[0] || null;
    }
    querySelectorAll(sel) {
      const cls = sel.startsWith(".") ? sel.slice(1) : null;
      const out = [];
      const walk = (node) => {
        for (const child of node._children) {
          if (cls && child._classes.has(cls)) out.push(child);
          walk(child);
        }
      };
      walk(this);
      return out;
    }
  }

  globalThis.document = { createElement: (tag) => new FakeEl(tag) };
  try {
    const { ServantSelector } = await import("../src/scripts/selectors/servant-selector.js");
    const { CESelector } = await import("../src/scripts/selectors/ce-selector.js");

    // Servant picker, single-select: wrapper carries list semantics, inner div stays a button
    ServantSelector._multi = false;
    const servantCell = ServantSelector._createGridItem({ id: "001", name: "Artoria", image: "a.webp" }, 4, 25);
    assert.equal(servantCell.getAttribute("role"), "listitem");
    assert.equal(servantCell.getAttribute("aria-setsize"), "25");
    assert.equal(servantCell.getAttribute("aria-posinset"), "5");
    assert.ok(servantCell.className.includes("servant-picker-listitem"));
    const servantBtn = servantCell.querySelector(".servant-picker-item");
    assert.equal(servantBtn.getAttribute("role"), "button");
    assert.equal(servantBtn.getAttribute("tabindex"), "0");

    // Servant picker, multi-select: click toggles selection on the inner button
    ServantSelector._multi = true;
    ServantSelector._selectedIds = new Set();
    const multiCell = ServantSelector._createGridItem({ id: "002", name: "Mordred", image: "b.webp" }, 0, 3);
    assert.equal(multiCell.getAttribute("aria-setsize"), "3");
    assert.equal(multiCell.getAttribute("aria-posinset"), "1");
    const multiBtn = multiCell.querySelector(".servant-picker-item");
    multiBtn.dispatch("click", {});
    assert.equal(multiBtn.classList.contains("selected"), true);
    assert.equal(ServantSelector._selectedIds.has("002"), true);
    multiBtn.dispatch("click", {});
    assert.equal(multiBtn.classList.contains("selected"), false);
    assert.equal(ServantSelector._selectedIds.has("002"), false);

    // CE picker: wrapper + inner button, click reaches onSelect
    const ceCalls = [];
    const prevClose = CESelector.close;
    CESelector.close = () => {};
    CESelector.activeSlotIndex = 3;
    CESelector._callbacks = { onSelect: (slot, id) => ceCalls.push([slot, id]) };
    try {
      const ceCell = CESelector._createCEItem(
        { id: "9303430", name: "Test CE", image: "c.webp", isGroup: false },
        2,
        10,
      );
      assert.equal(ceCell.getAttribute("role"), "listitem");
      assert.equal(ceCell.getAttribute("aria-setsize"), "10");
      assert.equal(ceCell.getAttribute("aria-posinset"), "3");
      const ceBtn = ceCell.querySelector(".servant-picker-item");
      assert.equal(ceBtn.getAttribute("role"), "button");
      assert.equal(ceBtn.getAttribute("tabindex"), "0");
      ceBtn.dispatch("click", {});
      assert.deepEqual(ceCalls, [[3, "9303430"]]);
    } finally {
      CESelector.close = prevClose;
    }
  } finally {
    globalThis.document = prevDoc;
  }
});
