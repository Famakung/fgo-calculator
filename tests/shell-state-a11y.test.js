import { test, describe } from "node:test";
import assert from "node:assert/strict";

import { ACTIVE_TAB_KEY, THEME_STORAGE_KEY, VALID_TABS } from "../src/scripts/constants.js";
import { TraitMatcher, computeCEMatchMatrix } from "../src/scripts/ce-matcher.js";

describe("constants storage keys", () => {
  test("exports ACTIVE_TAB_KEY, THEME_STORAGE_KEY, and VALID_TABS", () => {
    assert.equal(ACTIVE_TAB_KEY, "fgo_active_tab");
    assert.equal(THEME_STORAGE_KEY, "fgo_theme");
    assert.deepEqual(VALID_TABS, ["servantinfo", "cefilter", "bond", "event"]);
  });
});

describe("ce-matcher guards (B4)", () => {
  test("TraitMatcher.matches handles missing or non-array traitGroups and traits", () => {
    const traitSet = new Set(["0100", "1001"]);
    assert.equal(TraitMatcher.matches(traitSet, { traits: ["1001"] }), true);
    assert.equal(TraitMatcher.matches(traitSet, { traits: ["9999"], traitGroups: null }), false);
    assert.equal(TraitMatcher.matches(traitSet, {}), true);
  });

  test("computeCEMatchMatrix handles CEs with missing traitGroups", () => {
    const servants = [
      { id: "001", name: "Test", hasAscensions: false, traits: ["0100", "1001"], traitSet: new Set(["0100", "1001"]) },
    ];
    const traitCEs = [{ id: "ce1", traits: ["1001"] }];
    const { results, index } = computeCEMatchMatrix(servants, traitCEs, { 1001: "Female" });
    assert.equal(results.length, 1);
    assert.deepEqual(results[0].matchingCEIds, ["ce1"]);
    assert.deepEqual(index.ce1, [0]);
  });
});

describe("ce-match-worker guards (B4)", () => {
  test("posts error when compute runs before init, and handles valid compute payload with reqId", async () => {
    const posted = [];
    const prevSelf = globalThis.self;
    globalThis.self = {
      postMessage: (msg) => posted.push(msg),
      onmessage: null,
    };
    try {
      await import("../src/scripts/workers/ce-match-worker.js");
      assert.equal(typeof globalThis.self.onmessage, "function");

      // Compute before init -> clean error message
      globalThis.self.onmessage({ data: { type: "compute", reqId: 1 } });
      assert.equal(posted.length, 1);
      assert.equal(posted[0].type, "error");
      assert.equal(posted[0].reqId, 1);

      // Malformed event -> caught cleanly
      globalThis.self.onmessage({ data: null });
      assert.equal(posted.length, 2);
      assert.equal(posted[1].type, "error");

      // Valid compute with payload
      globalThis.self.onmessage({
        data: {
          type: "compute",
          reqId: 2,
          payload: {
            servants: [{ id: "001", name: "A", hasAscensions: false, traits: ["1001"] }],
            traitCEs: [{ id: "ce1", traits: ["1001"] }],
            traitNames: { 1001: "Female" },
          },
        },
      });
      assert.equal(posted.length, 3);
      assert.equal(posted[2].type, "result");
      assert.equal(posted[2].reqId, 2);
      assert.equal(posted[2].result.results.length, 1);
    } finally {
      if (prevSelf === undefined) {
        delete globalThis.self;
      } else {
        globalThis.self = prevSelf;
      }
    }
  });
});

describe("TabNavigator whitelist and roving keyboard nav (B2, S2, A3)", () => {
  function makeClassList(initial = []) {
    const set = new Set(initial);
    return {
      add: (c) => set.add(c),
      remove: (c) => set.delete(c),
      contains: (c) => set.has(c),
      toggle: (c, force) => {
        if (force === undefined) {
          if (set.has(c)) {
            set.delete(c);
            return false;
          }
          set.add(c);
          return true;
        }
        if (force) set.add(c);
        else set.delete(c);
        return Boolean(force);
      },
    };
  }

  function makeEl({ id = "", dataset = {}, classes = [] } = {}) {
    const listeners = {};
    const attrs = {};
    let focused = false;
    return {
      id,
      dataset,
      tabIndex: 0,
      classList: makeClassList(classes),
      addEventListener: (ev, fn) => {
        if (!listeners[ev]) listeners[ev] = [];
        listeners[ev].push(fn);
      },
      dispatch: (ev, payload = {}) => {
        (listeners[ev] || []).forEach((fn) => fn(payload));
      },
      setAttribute: (k, v) => {
        attrs[k] = String(v);
      },
      getAttribute: (k) => (k in attrs ? attrs[k] : null),
      removeAttribute: (k) => {
        delete attrs[k];
      },
      focus: () => {
        focused = true;
      },
      get focused() {
        return focused;
      },
      contains: () => false,
    };
  }

  test("invalid saved tab defaults to servantinfo and Arrow/Home/End switch tabs", async () => {
    const storage = new Map([[ACTIVE_TAB_KEY, "invalid_tab"]]);
    const prevLS = globalThis.localStorage;
    const prevDoc = globalThis.document;

    const tabs = [
      makeEl({ dataset: { tab: "servantinfo" }, classes: ["tab-btn", "active"] }),
      makeEl({ dataset: { tab: "cefilter" }, classes: ["tab-btn"] }),
      makeEl({ dataset: { tab: "bond" }, classes: ["tab-btn"] }),
      makeEl({ dataset: { tab: "event" }, classes: ["tab-btn"] }),
    ];
    const panels = {
      "panel-servantinfo": makeEl({ id: "panel-servantinfo", classes: ["tab-panel"] }),
      "panel-cefilter": makeEl({ id: "panel-cefilter", classes: ["tab-panel"] }),
      "panel-bond": makeEl({ id: "panel-bond", classes: ["tab-panel"] }),
      "panel-event": makeEl({ id: "panel-event", classes: ["tab-panel"] }),
    };
    const hamburger = makeEl({ classes: ["navbar-hamburger"] });
    const dropdown = makeEl({ classes: ["navbar-dropdown"] });
    const themeToggle = makeEl({ classes: ["theme-toggle"] });
    const navbar = {
      ...makeEl({ classes: ["navbar"] }),
      querySelector: (sel) => {
        if (sel === ".navbar-hamburger") return hamburger;
        if (sel === ".navbar-dropdown") return dropdown;
        if (sel === ".theme-toggle") return themeToggle;
        return null;
      },
      querySelectorAll: (sel) => {
        if (sel === ".tab-btn") return tabs;
        if (sel === ".navbar-dropdown-item") return [];
        return [];
      },
    };
    const docEl = makeEl();

    globalThis.localStorage = {
      getItem: (k) => (storage.has(k) ? storage.get(k) : null),
      setItem: (k, v) => storage.set(k, String(v)),
    };
    globalThis.document = {
      documentElement: docEl,
      activeElement: null,
      querySelector: (sel) => (sel === ".navbar" ? navbar : null),
      querySelectorAll: (sel) => (sel === ".tab-panel" ? Object.values(panels) : []),
      getElementById: (id) => panels[id] || null,
      addEventListener: () => {},
    };

    try {
      const { TabNavigator } = await import("../src/scripts/tab-navigator.js");
      const calls = [];
      TabNavigator.init(
        () => calls.push("cefilter"),
        () => calls.push("bond"),
        () => calls.push("event"),
        () => calls.push("servantinfo"),
      );

      // Invalid saved tab falls back to servantinfo
      assert.equal(tabs[0].classList.contains("active"), true);
      assert.equal(tabs[0].getAttribute("aria-selected"), "true");
      assert.equal(tabs[0].tabIndex, 0);
      assert.equal(tabs[1].tabIndex, -1);
      assert.equal(tabs[2].tabIndex, -1);
      assert.equal(panels["panel-servantinfo"].classList.contains("active"), true);

      // ArrowRight from servantinfo -> cefilter
      let prevented = false;
      tabs[0].dispatch("keydown", { key: "ArrowRight", preventDefault: () => (prevented = true) });
      assert.equal(prevented, true);
      assert.equal(tabs[1].focused, true);
      assert.equal(tabs[1].getAttribute("aria-selected"), "true");
      assert.equal(tabs[1].tabIndex, 0);
      assert.equal(tabs[0].getAttribute("aria-selected"), "false");
      assert.equal(tabs[0].tabIndex, -1);
      assert.equal(storage.get(ACTIVE_TAB_KEY), "cefilter");
      assert.deepEqual(calls, ["cefilter"]);

      // End -> event
      tabs[1].dispatch("keydown", { key: "End", preventDefault: () => {} });
      assert.equal(tabs[3].getAttribute("aria-selected"), "true");
      assert.equal(storage.get(ACTIVE_TAB_KEY), "event");

      // Home -> servantinfo
      tabs[3].dispatch("keydown", { key: "Home", preventDefault: () => {} });
      assert.equal(tabs[0].getAttribute("aria-selected"), "true");
      assert.equal(panels["panel-servantinfo"].classList.contains("active"), true);
      assert.equal(storage.get(ACTIVE_TAB_KEY), "servantinfo");
      assert.deepEqual(calls, ["cefilter", "event", "servantinfo"]);

      // Theme toggle persists under THEME_STORAGE_KEY
      themeToggle.dispatch("click");
      assert.equal(storage.get(THEME_STORAGE_KEY), "dark");
    } finally {
      globalThis.localStorage = prevLS;
      globalThis.document = prevDoc;
    }
  });

  test("CSS-gated switchTab defers panel reveal until stylesheet loads and guards stale switches", async () => {
    const storage = new Map([[ACTIVE_TAB_KEY, "servantinfo"]]);
    const prevLS = globalThis.localStorage;
    const prevDoc = globalThis.document;
    const prevWin = globalThis.window;

    const headNodes = [];
    const makeLink = (tag = "link") => {
      const attrs = {};
      const listeners = {};
      const node = {
        tagName: tag.toUpperCase(),
        rel: "",
        href: "",
        sheet: null,
        setAttribute: (k, v) => (attrs[k] = String(v)),
        getAttribute: (k) => (k in attrs ? attrs[k] : null),
        addEventListener: (ev, fn) => {
          if (!listeners[ev]) listeners[ev] = [];
          listeners[ev].push(fn);
        },
        dispatch: (ev) => {
          const fns = (listeners[ev] || []).slice();
          listeners[ev] = [];
          fns.forEach((fn) => fn());
        },
        remove: () => {
          const i = headNodes.indexOf(node);
          if (i >= 0) headNodes.splice(i, 1);
        },
      };
      return node;
    };

    const tabs = [
      makeEl({ dataset: { tab: "servantinfo" }, classes: ["tab-btn", "active"] }),
      makeEl({ dataset: { tab: "cefilter" }, classes: ["tab-btn"] }),
      makeEl({ dataset: { tab: "bond" }, classes: ["tab-btn"] }),
      makeEl({ dataset: { tab: "event" }, classes: ["tab-btn"] }),
    ];
    const panels = {
      "panel-servantinfo": makeEl({ id: "panel-servantinfo", classes: ["tab-panel", "active"] }),
      "panel-cefilter": makeEl({ id: "panel-cefilter", classes: ["tab-panel"] }),
      "panel-bond": makeEl({ id: "panel-bond", classes: ["tab-panel"] }),
      "panel-event": makeEl({ id: "panel-event", classes: ["tab-panel"] }),
    };
    const mainEl = makeEl({ id: "main" });
    const hamburger = makeEl({ classes: ["navbar-hamburger"] });
    const dropdown = makeEl({ classes: ["navbar-dropdown"] });
    const themeToggle = makeEl({ classes: ["theme-toggle"] });
    const navbar = {
      ...makeEl({ classes: ["navbar"] }),
      querySelector: (sel) => {
        if (sel === ".navbar-hamburger") return hamburger;
        if (sel === ".navbar-dropdown") return dropdown;
        if (sel === ".theme-toggle") return themeToggle;
        return null;
      },
      querySelectorAll: (sel) => (sel === ".tab-btn" ? tabs : []),
    };
    const docEl = makeEl();
    const matchesSel = (node, sel) => {
      const m = sel.match(/^link\[([^=\]]+)="([^"]+)"\]$/);
      return m ? node.getAttribute(m[1]) === m[2] : false;
    };

    globalThis.localStorage = {
      getItem: (k) => (storage.has(k) ? storage.get(k) : null),
      setItem: (k, v) => storage.set(k, String(v)),
    };
    globalThis.window = {
      __FGO_TAB_CSS__: {
        cefilter: "/css/02-ce-filter.css",
        bond: "/css/01-bond.css",
        event: "/css/03-event-shop.css",
      },
    };
    globalThis.document = {
      documentElement: docEl,
      activeElement: null,
      head: {
        appendChild: (n) => {
          headNodes.push(n);
          return n;
        },
      },
      createElement: (tag) => makeLink(tag),
      querySelector: (sel) => {
        if (sel === ".navbar") return navbar;
        if (sel === "main") return mainEl;
        if (sel === ".tab-panel.active")
          return Object.values(panels).find((p) => p.classList.contains("active")) || null;
        return headNodes.find((n) => matchesSel(n, sel)) || null;
      },
      querySelectorAll: (sel) => (sel === ".tab-panel" ? Object.values(panels) : []),
      getElementById: (id) => panels[id] || null,
      addEventListener: () => {},
    };

    const { _resetTabStylesForTest } = await import("../src/scripts/tab-styles.js");
    const { TabNavigator } = await import("../src/scripts/tab-navigator.js");
    _resetTabStylesForTest();

    let trackPrefetch = false;
    let prefetchAttempts = 0;
    try {
      const calls = [];
      TabNavigator.init(
        () => calls.push("cefilter"),
        () => calls.push("bond"),
        () => calls.push("event"),
        () => calls.push("servantinfo"),
        {
          event: (intent) => {
            if (!trackPrefetch) return Promise.reject(new Error("not tracking yet"));
            prefetchAttempts += 1;
            if (intent === "hover" && prefetchAttempts === 1) return false;
            if (prefetchAttempts === 2) throw new Error("sync prefetch error");
            if (prefetchAttempts === 3) return Promise.reject(new Error("transient network error"));
            return Promise.resolve();
          },
        },
      );

      // 1. Deferred reveal on bond: button & aria-selected update immediately while panel waits for CSS
      navbar.dispatch("click", { target: { closest: (s) => (s.includes(".tab-btn") ? tabs[2] : null) } });
      assert.equal(tabs[2].classList.contains("active"), true, "tab-btn highlights immediately on click");
      assert.equal(
        tabs[2].getAttribute("aria-selected"),
        "true",
        "aria-selected updates immediately with focus/active",
      );
      assert.equal(tabs[0].getAttribute("aria-selected"), "false");
      assert.deepEqual(calls, [], "tab init waits until panel becomes active");
      assert.equal(panels["panel-bond"].classList.contains("active"), false, "panel stays hidden until CSS loads");
      assert.equal(panels["panel-servantinfo"].classList.contains("active"), true);
      assert.equal(panels["panel-servantinfo"].getAttribute("aria-busy"), "true");
      assert.equal(panels["panel-servantinfo"].getAttribute("inert"), "");
      assert.equal(mainEl.getAttribute("inert"), null, "main must not be inert so modals are not locked");
      assert.equal(storage.get(ACTIVE_TAB_KEY), "bond", "selected tab persists immediately during async switch");

      const bondLink = headNodes.find((n) => n.getAttribute("data-tab-css") === "bond");
      assert.ok(bondLink);
      bondLink.sheet = {};
      bondLink.dispatch("load");
      await Promise.resolve();
      await Promise.resolve();

      assert.equal(tabs[2].classList.contains("active"), true);
      assert.equal(tabs[2].getAttribute("aria-selected"), "true");
      assert.equal(storage.get(ACTIVE_TAB_KEY), "bond");
      assert.deepEqual(calls, ["bond"]);
      assert.equal(panels["panel-bond"].classList.contains("active"), true);
      assert.equal(panels["panel-servantinfo"].classList.contains("active"), false);
      assert.equal(panels["panel-servantinfo"].getAttribute("aria-busy"), null);
      assert.equal(panels["panel-servantinfo"].getAttribute("inert"), null);

      // 2. Stale-switch race: bond (reset) -> event (resolves first) -> bond resolves second
      _resetTabStylesForTest();
      headNodes.length = 0;
      navbar.dispatch("click", { target: { closest: (s) => (s.includes(".tab-btn") ? tabs[0] : null) } });
      assert.equal(panels["panel-servantinfo"].classList.contains("active"), true, "sync fast-path when no URL");

      navbar.dispatch("click", { target: { closest: (s) => (s.includes(".tab-btn") ? tabs[2] : null) } });
      navbar.dispatch("click", { target: { closest: (s) => (s.includes(".tab-btn") ? tabs[3] : null) } });

      const raceBondLink = headNodes.find((n) => n.getAttribute("data-tab-css") === "bond");
      const raceEventLink = headNodes.find((n) => n.getAttribute("data-tab-css") === "event");
      raceEventLink.sheet = {};
      raceEventLink.dispatch("load");
      await Promise.resolve();
      await Promise.resolve();
      assert.equal(panels["panel-event"].classList.contains("active"), true);

      raceBondLink.sheet = {};
      raceBondLink.dispatch("load");
      await Promise.resolve();
      await Promise.resolve();
      assert.equal(panels["panel-event"].classList.contains("active"), true, "stale bond load must not steal active");
      assert.equal(panels["panel-bond"].classList.contains("active"), false);

      // 3. Switch away and back (servantinfo -> bond -> servantinfo)
      _resetTabStylesForTest();
      headNodes.length = 0;
      navbar.dispatch("click", { target: { closest: (s) => (s.includes(".tab-btn") ? tabs[2] : null) } });
      navbar.dispatch("click", { target: { closest: (s) => (s.includes(".tab-btn") ? tabs[0] : null) } });
      assert.equal(panels["panel-servantinfo"].classList.contains("active"), true);
      assert.equal(panels["panel-servantinfo"].getAttribute("aria-busy"), null);

      const backBondLink = headNodes.find((n) => n.getAttribute("data-tab-css") === "bond");
      backBondLink.sheet = {};
      backBondLink.dispatch("load");
      await Promise.resolve();
      await Promise.resolve();
      assert.equal(panels["panel-servantinfo"].classList.contains("active"), true);
      assert.equal(panels["panel-bond"].classList.contains("active"), false);

      // 4. Keyboard roving focus traverses past an unloaded tab and async reveal does not steal focus
      _resetTabStylesForTest();
      headNodes.length = 0;
      tabs[0].dispatch("keydown", { key: "ArrowRight", preventDefault: () => {} });
      assert.equal(tabs[1].focused, true, "ArrowRight moves focus immediately");
      assert.equal(tabs[1].tabIndex, 0, "focused tab gets tabIndex=0");
      assert.equal(tabs[1].getAttribute("aria-selected"), "true", "aria-selected updates immediately on roving nav");
      assert.equal(
        panels["panel-servantinfo"].getAttribute("aria-busy"),
        "true",
        "unloaded cefilter tab triggers async aria-busy",
      );
      assert.equal(
        panels["panel-servantinfo"].getAttribute("inert"),
        "",
        "unloaded cefilter tab sets inert on active panel",
      );
      tabs[1].dispatch("keydown", { key: "ArrowRight", preventDefault: () => {} });
      assert.equal(tabs[2].focused, true, "second ArrowRight traverses past unloaded cefilter tab");
      assert.equal(tabs[2].tabIndex, 0);
      let asyncFocusCalls = 0;
      const origFocus = tabs[2].focus;
      tabs[2].focus = () => {
        asyncFocusCalls += 1;
        origFocus();
      };
      const kbBondLink = headNodes.find((n) => n.getAttribute("data-tab-css") === "bond");
      kbBondLink.sheet = {};
      const kbCefilterLink = headNodes.find((n) => n.getAttribute("data-tab-css") === "cefilter");
      kbCefilterLink.sheet = {};
      kbCefilterLink.dispatch("load");
      kbBondLink.dispatch("load");
      await Promise.resolve();
      await Promise.resolve();
      assert.equal(asyncFocusCalls, 0, "async reveal must not re-focus or steal focus");
      assert.equal(panels["panel-bond"].classList.contains("active"), true);
      assert.equal(tabs[2].getAttribute("aria-selected"), "true");

      // 5. Returning false, throwing synchronously, or rejecting hover prefetch does not lock out retries
      _resetTabStylesForTest();
      headNodes.length = 0;
      trackPrefetch = true;
      prefetchAttempts = 0;
      const flushMicrotasks = () => new Promise((r) => setTimeout(r, 0));
      navbar.dispatch("click", { target: { closest: (s) => (s.includes(".tab-btn") ? tabs[0] : null) } });
      navbar.dispatch("pointerover", { target: { closest: (s) => (s.includes(".tab-btn") ? tabs[3] : null) } });
      await flushMicrotasks();
      assert.equal(prefetchAttempts, 1, "hover skipped via false does not cache");

      navbar.dispatch("pointerover", { target: { closest: (s) => (s.includes(".tab-btn") ? tabs[3] : null) } });
      await flushMicrotasks();
      assert.equal(prefetchAttempts, 2, "second hover retries after false (sync throw)");

      navbar.dispatch("pointerover", { target: { closest: (s) => (s.includes(".tab-btn") ? tabs[3] : null) } });
      await flushMicrotasks();
      assert.equal(prefetchAttempts, 3, "third hover retries after sync throw (async reject)");

      navbar.dispatch("click", { target: { closest: (s) => (s.includes(".tab-btn") ? tabs[3] : null) } });
      await flushMicrotasks();
      assert.equal(prefetchAttempts, 4, "switchTab triggers switch-intent prefetch");

      const retryEventLink = headNodes.find((n) => n.getAttribute("data-tab-css") === "event");
      retryEventLink.sheet = {};
      retryEventLink.dispatch("load");
      await flushMicrotasks();

      // 6. Clicking already-active tab when stylesheet is unloaded/errored does not dim/block and allows retrying init
      _resetTabStylesForTest();
      headNodes.length = 0;
      const callsBeforeSameTab = calls.length;
      navbar.dispatch("click", { target: { closest: (s) => (s.includes(".tab-btn") ? tabs[3] : null) } });
      assert.equal(panels["panel-event"].getAttribute("aria-busy"), null, "already-active tab does not set aria-busy");
      assert.equal(panels["panel-event"].getAttribute("inert"), null, "already-active tab does not set inert");
      assert.equal(panels["panel-event"].classList.contains("active"), true);
      assert.equal(calls.length, callsBeforeSameTab + 1, "already-active tab allows retrying init");
      const sameTabEventLink = headNodes.find((n) => n.getAttribute("data-tab-css") === "event");
      sameTabEventLink?.dispatch("error");
      await flushMicrotasks();
    } finally {
      _resetTabStylesForTest();
      globalThis.localStorage = prevLS;
      globalThis.document = prevDoc;
      globalThis.window = prevWin;
    }
  });
});

describe("BondApp B1 and S1", () => {
  test("onPendingRemove flushes inputs before resetting slot, and saveState warns on error", async () => {
    const prevLS = globalThis.localStorage;
    const prevWarn = console.warn;
    const warnings = [];
    console.warn = (...args) => warnings.push(args);
    globalThis.localStorage = {
      getItem: () => null,
      setItem: () => {
        throw new Error("QuotaExceeded");
      },
    };

    try {
      const { BondApp } = await import("../src/scripts/bond-app.js");
      BondApp.state = {
        slots: [
          { servantId: "001", bondNeeded: 100, type: "normal", maxBond: false, ces: [] },
          { servantId: "002", bondNeeded: 200, type: "normal", maxBond: false, ces: [] },
        ],
      };
      BondApp.elements = {
        slotBond_0: { value: "500" },
        slotBond_1: { value: "750" },
      };
      const prevBuild = BondApp.buildServantSlots;
      BondApp.buildServantSlots = () => {};
      try {
        const cbs = BondApp._createServantCallbacks(0);
        cbs.onPendingRemove();

        // Slot 1's typed bond value was flushed before slot 0 was reset
        assert.equal(BondApp.state.slots[1].bondNeeded, 750);
        assert.equal(BondApp.state.slots[0].servantId, null);

        // saveState warned instead of silently swallowing
        assert.ok(warnings.some((w) => w[0] === "Failed to save bond state:"));
      } finally {
        BondApp.buildServantSlots = prevBuild;
      }
    } finally {
      console.warn = prevWarn;
      globalThis.localStorage = prevLS;
    }
  });
});

describe("createProgressiveLoader", () => {
  test("caps concurrency at 6 and cancels stale generation on re-start", async () => {
    const { createProgressiveLoader } = await import("../src/scripts/presentation.js");
    const makeFakeImg = () => {
      const listeners = new Map();
      return {
        complete: false,
        naturalWidth: 0,
        _src: null,
        set src(v) {
          this._src = v;
        },
        get src() {
          return this._src;
        },
        addEventListener(ev, fn) {
          listeners.set(ev, fn);
        },
        fire(ev) {
          const fn = listeners.get(ev);
          if (fn) {
            listeners.delete(ev);
            fn();
          }
        },
      };
    };

    const loader = createProgressiveLoader(6);
    const batch1 = Array.from({ length: 10 }, (_, i) => ({ img: makeFakeImg(), src: `a/${i}.webp` }));
    loader.start(batch1);

    // Only first 6 receive src immediately
    assert.equal(batch1.filter((t) => t.img.src !== null).length, 6);
    assert.equal(batch1[6].img.src, null);

    // Settling one pumps item #6
    batch1[0].img.fire("load");
    assert.equal(batch1[6].img.src, "a/6.webp");

    // Starting a new batch cancels batch1's remaining items
    const batch2 = Array.from({ length: 3 }, (_, i) => ({ img: makeFakeImg(), src: `b/${i}.webp` }));
    loader.start(batch2);
    assert.equal(batch2.filter((t) => t.img.src !== null).length, 3);

    batch1[1].img.fire("load");
    assert.equal(batch1[7].img.src, null);
  });
});
