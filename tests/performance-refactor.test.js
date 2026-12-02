import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

import { createWorkerClient } from "../src/scripts/workers/worker-client.js";
import { computeFarmPlan } from "../src/scripts/workers/event-shop-client.js";
import { computeSharedCEGroups } from "../src/scripts/workers/combo-client.js";
import { computeBondParty } from "../src/scripts/workers/bond-client.js";
import { ServantComboCalculator, computeBondPartyResults } from "../src/scripts/domain.js";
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

  const bondPayload = {
    bondPerRun: 855,
    teapotStock: 0,
    maxBondBonus: 0,
    maxBondServants: [],
    frontlineSupports: [],
    partyPool: [],
    ceMap: {},
    slots: [
      {
        index: 0,
        servantId: "100100",
        bondNeeded: 1000,
        bondLevel: 0,
        targetLevel: 1,
        isFrontline: true,
        name: "Altria Pendragon",
        image: "servants/100100/000.webp",
        altImage: null,
        altName: null,
        traits: ["0002", "0100"],
        growth: BOND_TABLES[BOND_TABLE_BY_SVT["100100"]],
      },
    ],
  };
  const directBond = computeBondPartyResults(bondPayload);
  const workerBond = await computeBondParty(bondPayload);
  assert.equal(workerBond.stale, false);
  assert.deepEqual(workerBond.result, directBond);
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

test("public/sw.js: contains Cache-First, SWR, no-store bypass, scoped eviction, and SKIP_WAITING", () => {
  const sw = fs.readFileSync(path.join(process.cwd(), "public", "sw.js"), "utf8");
  assert.ok(sw.includes("SW_VERSION"));
  assert.ok(sw.includes('request.cache === "no-store"'));
  assert.ok(sw.includes("cacheFirst"));
  assert.ok(sw.includes("staleWhileRevalidate"));
  assert.ok(sw.includes("self.registration.scope"));
  assert.ok(sw.includes("CACHE_PREFIXES"));
  assert.ok(sw.includes("SKIP_WAITING"));
  assert.ok(sw.includes("FGO_STALE_CHUNK"));
  const installBlock = sw.slice(sw.indexOf('addEventListener("install"'), sw.indexOf('addEventListener("message"'));
  assert.ok(!installBlock.includes("skipWaiting"), "install should not call skipWaiting unconditionally");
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

  try {
    const grid = createVirtualGrid({
      container,
      itemHeight: 136,
      renderItem: (item) => ({ item }),
    });

    const items = Array.from({ length: 100 }, (_, i) => i);
    grid.setItems(items);
    assert.equal(children.length, 40, "0-height fallback renders initial 40 items");

    // Transition from display: none (0x0) to visible (400px tall)
    container.clientHeight = 400;
    roCallback();
    assert.ok(children.length < 40, "visible virtualized window renders fewer than 40 nodes");
    assert.equal(children[children.length - 1].attrs["aria-hidden"], "true", "bottomSpacer appended");

    // Scroll down then filter to short list -> scrollTop resets and items render
    container.scrollTop = 3000;
    grid.setItems([1, 2, 3]);
    assert.equal(container.scrollTop, 0);
    assert.equal(children.length, 3);

    // Transition to hidden (0x0) -> ResizeObserver must not re-render
    const prevChildren = children;
    container.clientHeight = 0;
    roCallback();
    assert.equal(children, prevChildren);

    // Destroy tears down ResizeObserver and scroll listener
    grid.destroy();
    assert.equal(roDisconnected, true);
    assert.equal(listeners.has("scroll"), false);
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
    layout.includes('rel="preload" as="fetch" crossorigin="anonymous" href={`${baseUrl}data/servants-index.json`}'),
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

test("Bond selectors load dynamically, CE match worker uses createWorkerClient, and modals CSS is lazy", async () => {
  const bondLazy = fs.readFileSync(path.join(process.cwd(), "src", "scripts", "bond-lazy.js"), "utf8");
  assert.ok(!bondLazy.includes("./selectors.js"), "bond-lazy.js must not statically import selectors.js");

  const astroCfg = fs.readFileSync(path.join(process.cwd(), "astro.config.mjs"), "utf8");
  assert.ok(
    astroCfg.includes('bond: [findChunk("bond-lazy")]'),
    "astro.config.mjs must not modulepreload selectors-chunk on bond tab",
  );

  const { computeCEMatchInWorker } = await import("../src/scripts/ce-filter/worker-client.js");
  const { ServantData } = await import("../src/scripts/data.js");
  const prevServants = ServantData.servants;
  ServantData.servants = [{ id: "100100", name: "Altria Pendragon", hasAscensions: false, traits: ["0002", "0100"] }];
  try {
    const res = await computeCEMatchInWorker();
    assert.equal(res.stale, false);
    assert.ok(Array.isArray(res.result.results) && res.result.results.length === 1);
  } finally {
    ServantData.servants = prevServants;
  }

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
