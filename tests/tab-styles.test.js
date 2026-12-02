import { test, describe } from "node:test";
import assert from "node:assert/strict";

import {
  _resetTabStylesForTest,
  isTabStylesheetLoaded,
  loadTabStylesheet,
  prefetchTabStylesheet,
} from "../src/scripts/tab-styles.js";

function setupDomEnv(cssMap = { bond: "/css/01-bond.css", event: "/css/03-event-shop.css" }) {
  const prevWindow = globalThis.window;
  const prevDocument = globalThis.document;
  const headNodes = [];

  function makeLink(tag = "link") {
    const attrs = {};
    const listeners = {};
    const node = {
      tagName: tag.toUpperCase(),
      rel: "",
      as: "",
      href: "",
      sheet: null,
      setAttribute(k, v) {
        attrs[k] = String(v);
      },
      getAttribute(k) {
        return k in attrs ? attrs[k] : null;
      },
      removeAttribute(k) {
        delete attrs[k];
      },
      addEventListener(ev, fn) {
        if (!listeners[ev]) listeners[ev] = [];
        listeners[ev].push(fn);
      },
      dispatch(ev, payload = {}) {
        const handlers = (listeners[ev] || []).slice();
        listeners[ev] = [];
        handlers.forEach((fn) => fn(payload));
      },
      remove() {
        const idx = headNodes.indexOf(node);
        if (idx >= 0) headNodes.splice(idx, 1);
      },
    };
    return node;
  }

  function matchesSelector(node, selector) {
    return selector.split(",").some((part) => {
      const s = part.trim();
      const m = s.match(/^link\[([^=\]]+)="([^"]+)"\]$/);
      if (!m) return false;
      return node.getAttribute(m[1]) === m[2];
    });
  }

  globalThis.window = { __FGO_TAB_CSS__: cssMap };
  globalThis.document = {
    head: {
      appendChild(node) {
        headNodes.push(node);
        return node;
      },
    },
    createElement: (tag) => makeLink(tag),
    querySelector: (sel) => headNodes.find((n) => matchesSelector(n, sel)) || null,
  };

  _resetTabStylesForTest();

  return {
    headNodes,
    makeLink,
    restore() {
      _resetTabStylesForTest();
      globalThis.window = prevWindow;
      globalThis.document = prevDocument;
    },
  };
}

describe("tab-styles lifecycle and readiness", () => {
  test("isTabStylesheetLoaded tracks load state and SSR/no-URL fallbacks", async () => {
    const env = setupDomEnv();
    try {
      assert.equal(isTabStylesheetLoaded("bond"), false);
      assert.equal(isTabStylesheetLoaded("cefilter"), true, "unconfigured URL resolves immediately");

      const p = loadTabStylesheet("bond");
      assert.equal(env.headNodes.length, 1);
      assert.equal(isTabStylesheetLoaded("bond"), false);

      env.headNodes[0].sheet = {};
      env.headNodes[0].dispatch("load");
      await p;
      assert.equal(isTabStylesheetLoaded("bond"), true);
    } finally {
      env.restore();
    }
  });

  test("existing <link data-tab-css> with sheet=null waits for load, while non-null resolves immediately", async () => {
    const env = setupDomEnv();
    try {
      const existing = env.makeLink("link");
      existing.rel = "stylesheet";
      existing.setAttribute("data-tab-css", "bond");
      existing.sheet = null;
      env.headNodes.push(existing);

      let resolved = false;
      const p = loadTabStylesheet("bond").then(() => {
        resolved = true;
      });
      await Promise.resolve();
      assert.equal(resolved, false, "must wait while existing.sheet is null");
      assert.equal(env.headNodes.length, 1, "must not append duplicate <link>");

      existing.sheet = {};
      existing.dispatch("load");
      await p;
      assert.equal(resolved, true);
      assert.equal(isTabStylesheetLoaded("bond"), true);

      // New pre-existing link with non-null sheet resolves immediately
      _resetTabStylesForTest();
      const loadedLink = env.makeLink("link");
      loadedLink.setAttribute("data-tab-css", "event");
      loadedLink.sheet = {};
      env.headNodes.push(loadedLink);
      assert.equal(isTabStylesheetLoaded("event"), true);
      await loadTabStylesheet("event");
      assert.equal(env.headNodes.length, 2);
    } finally {
      env.restore();
    }
  });

  test("concurrent loadTabStylesheet calls deduplicate <link> and return the same Promise", async () => {
    const env = setupDomEnv();
    try {
      const p1 = loadTabStylesheet("event");
      const p2 = loadTabStylesheet("event");
      assert.equal(p1, p2);
      assert.equal(env.headNodes.length, 1);
      env.headNodes[0].sheet = {};
      env.headNodes[0].dispatch("load");
      await Promise.all([p1, p2]);
      assert.equal(isTabStylesheetLoaded("event"), true);
    } finally {
      env.restore();
    }
  });

  test("error removes <link>, does not mark loaded, and allows retry", async () => {
    const env = setupDomEnv();
    try {
      const p1 = loadTabStylesheet("bond");
      assert.equal(env.headNodes.length, 1);
      env.headNodes[0].dispatch("error");
      await p1;

      assert.equal(env.headNodes.length, 0);
      assert.equal(isTabStylesheetLoaded("bond"), false);

      const p2 = loadTabStylesheet("bond");
      assert.equal(env.headNodes.length, 1);
      env.headNodes[0].sheet = {};
      env.headNodes[0].dispatch("load");
      await p2;
      assert.equal(isTabStylesheetLoaded("bond"), true);
    } finally {
      env.restore();
    }
  });

  test("timeout resolves cleanly without marking _loadedTabs when link.sheet is still null", async (t) => {
    t.mock.timers.enable({ apis: ["setTimeout"] });
    const env = setupDomEnv();
    try {
      const p = loadTabStylesheet("bond");
      assert.equal(env.headNodes.length, 1);

      t.mock.timers.tick(1500);
      await p;

      assert.equal(env.headNodes.length, 1, "link remains in <head> in case it finishes later");
      assert.equal(isTabStylesheetLoaded("bond"), false, "timeout must not poison _loadedTabs");

      // If the link finishes later, existing.sheet becomes truthy and load clears stalled state
      env.headNodes[0].sheet = {};
      env.headNodes[0].dispatch("load");
      assert.equal(env.headNodes[0].getAttribute("data-tab-css-stalled"), null);
      assert.equal(isTabStylesheetLoaded("bond"), true);
    } finally {
      env.restore();
    }
  });

  test("prefetchTabStylesheet preload link is removed once loadTabStylesheet settles", async () => {
    const env = setupDomEnv();
    try {
      prefetchTabStylesheet("bond");
      assert.equal(env.headNodes.length, 1);
      assert.equal(env.headNodes[0].rel, "prefetch");
      assert.equal(env.headNodes[0].getAttribute("data-tab-css-preload"), "bond");

      const pErr = loadTabStylesheet("bond");
      assert.equal(env.headNodes.length, 2);
      env.headNodes[1].dispatch("error");
      await pErr;
      assert.equal(
        env.headNodes.some((n) => n.getAttribute("data-tab-css-preload") === "bond"),
        true,
        "preload link stays when stylesheet errors",
      );

      const p = loadTabStylesheet("bond");
      assert.equal(env.headNodes.length, 2);
      const cssLink = env.headNodes[1];
      cssLink.sheet = {};
      cssLink.dispatch("load");
      await p;

      assert.equal(env.headNodes.length, 1);
      assert.equal(env.headNodes[0].getAttribute("data-tab-css"), "bond");
    } finally {
      env.restore();
    }
  });

  test("retry after 1500ms timeout replaces stalled <link> with a fresh request", async (t) => {
    t.mock.timers.enable({ apis: ["setTimeout"] });
    const env = setupDomEnv();
    try {
      const p1 = loadTabStylesheet("bond");
      const firstLink = env.headNodes[0];
      t.mock.timers.tick(1500);
      await p1;
      assert.equal(firstLink.getAttribute("data-tab-css-stalled"), "1");

      const p2 = loadTabStylesheet("bond");
      assert.equal(env.headNodes.length, 1);
      const secondLink = env.headNodes[0];
      assert.notEqual(secondLink, firstLink, "stalled link must be replaced on retry");
      assert.equal(firstLink.getAttribute("data-tab-css-detached"), "1");

      // Late load on the detached firstLink must NOT poison _loadedTabs while secondLink is pending
      firstLink.sheet = {};
      firstLink.dispatch("load");
      assert.equal(isTabStylesheetLoaded("bond"), false);

      secondLink.sheet = {};
      secondLink.dispatch("load");
      await p2;
      assert.equal(isTabStylesheetLoaded("bond"), true);
    } finally {
      env.restore();
    }
  });

  test("synchronous error inside appendChild does not leak _loadingPromises", async () => {
    const env = setupDomEnv();
    const origAppend = globalThis.document.head.appendChild;
    let first = true;
    globalThis.document.head.appendChild = (node) => {
      origAppend(node);
      if (first) {
        first = false;
        node.dispatch("error");
      }
      return node;
    };
    try {
      await loadTabStylesheet("bond");
      assert.equal(isTabStylesheetLoaded("bond"), false);
      assert.equal(env.headNodes.length, 0);

      const p2 = loadTabStylesheet("bond");
      assert.equal(env.headNodes.length, 1);
      env.headNodes[0].sheet = {};
      env.headNodes[0].dispatch("load");
      await p2;
      assert.equal(isTabStylesheetLoaded("bond"), true);
    } finally {
      env.restore();
    }
  });

  test("in-flight existing <link> removed by an earlier error handler settles immediately without 1500ms stall", async () => {
    const env = setupDomEnv();
    try {
      const existing = env.makeLink("link");
      existing.rel = "stylesheet";
      existing.setAttribute("data-tab-css", "bond");
      existing.sheet = null;
      existing.isConnected = true;
      // Simulate BaseLayout.astro cl.onerror removing the link before attachLinkLifecycle's listener runs
      existing.addEventListener("error", () => {
        existing.isConnected = false;
        existing.remove();
      });
      env.headNodes.push(existing);

      let resolved = false;
      const p = loadTabStylesheet("bond").then(() => {
        resolved = true;
      });
      existing.dispatch("error");
      await p;
      assert.equal(resolved, true);
      assert.equal(isTabStylesheetLoaded("bond"), false);
    } finally {
      env.restore();
    }
  });

  test("prefetchTabStylesheet skips link preload when prefetch is unsupported and uses fetch only when allowPreload is true", async () => {
    const env = setupDomEnv();
    const origCreate = globalThis.document.createElement;
    const origFetch = globalThis.fetch;
    const fetchedCalls = [];
    let statusOk = false;
    let bodyReadCount = 0;
    globalThis.fetch = (url, opts) => {
      fetchedCalls.push({ url, opts });
      return Promise.resolve({
        ok: statusOk,
        text: () => {
          bodyReadCount += 1;
          return Promise.resolve("");
        },
      });
    };
    globalThis.document.createElement = (tag) => {
      const node = origCreate(tag);
      node.relList = { supports: () => false };
      return node;
    };
    try {
      prefetchTabStylesheet("bond");
      assert.equal(env.headNodes.length, 0);
      assert.deepEqual(fetchedCalls, []);

      prefetchTabStylesheet("bond", { allowPreload: true });
      assert.equal(env.headNodes.length, 0, "must not inject <link rel=preload> on Safari/WebKit");
      assert.deepEqual(fetchedCalls, [
        { url: "/css/01-bond.css", opts: { mode: "no-cors", credentials: "same-origin" } },
      ]);
      await Promise.resolve();
      assert.equal(bodyReadCount, 0, "must not consume body on non-OK response");

      // Non-OK HTTP response (e.g. 503) must clear _warmedTabs so retry succeeds
      statusOk = true;
      prefetchTabStylesheet("bond", { allowPreload: true });
      assert.equal(fetchedCalls.length, 2);
      assert.deepEqual(fetchedCalls[1], {
        url: "/css/01-bond.css",
        opts: { mode: "no-cors", credentials: "same-origin" },
      });
      await Promise.resolve();
      assert.equal(bodyReadCount, 1, "must consume response body on OK response to commit HTTP cache");

      // OK response caches tab so repeat hover does not re-fetch
      prefetchTabStylesheet("bond", { allowPreload: true });
      assert.equal(fetchedCalls.length, 2);
    } finally {
      globalThis.fetch = origFetch;
      env.restore();
    }
  });

  test("pre-existing <link> with data-tab-css-loaded=1 and null sheet is replaced immediately without 1500ms stall", async () => {
    const env = setupDomEnv();
    try {
      const existing = env.makeLink("link");
      existing.rel = "stylesheet";
      existing.setAttribute("data-tab-css", "bond");
      existing.setAttribute("data-tab-css-loaded", "1");
      existing.sheet = null;
      env.headNodes.push(existing);

      const p = loadTabStylesheet("bond");
      assert.equal(existing.getAttribute("data-tab-css-detached"), "1");
      assert.equal(env.headNodes.length, 1);
      const replacement = env.headNodes[0];
      assert.notEqual(replacement, existing);
      replacement.sheet = {};
      replacement.dispatch("load");
      await p;
      assert.equal(isTabStylesheetLoaded("bond"), true);
    } finally {
      env.restore();
    }
  });

  test("detached pending <link> settles immediately on load without waiting for 1500ms timeout", async () => {
    const env = setupDomEnv();
    try {
      let resolved = false;
      const p = loadTabStylesheet("bond").then(() => {
        resolved = true;
      });
      const link = env.headNodes[0];
      link.isConnected = false;
      link.remove();
      link.sheet = {};
      link.dispatch("load");
      await p;
      assert.equal(resolved, true);
      assert.equal(isTabStylesheetLoaded("bond"), false);
    } finally {
      env.restore();
    }
  });

  test("prefetchTabStylesheet tolerates partial document mock without querySelector", () => {
    const env = setupDomEnv();
    delete globalThis.document.querySelector;
    try {
      assert.doesNotThrow(() => prefetchTabStylesheet("bond"));
      assert.equal(env.headNodes.length, 1);
      assert.equal(env.headNodes[0].getAttribute("data-tab-css-preload"), "bond");
    } finally {
      env.restore();
    }
  });

  test("late load after 1500ms timeout removes stale preload link", async (t) => {
    t.mock.timers.enable({ apis: ["setTimeout"] });
    const env = setupDomEnv();
    try {
      prefetchTabStylesheet("bond");
      const p = loadTabStylesheet("bond");
      const link = env.headNodes[1];
      t.mock.timers.tick(1500);
      await p;
      assert.equal(
        env.headNodes.some((n) => n.getAttribute("data-tab-css-preload") === "bond"),
        true,
      );

      link.sheet = {};
      link.dispatch("load");
      assert.equal(
        env.headNodes.some((n) => n.getAttribute("data-tab-css-preload") === "bond"),
        false,
      );
      assert.equal(isTabStylesheetLoaded("bond"), true);
    } finally {
      env.restore();
    }
  });

  test("failed <link rel=prefetch> removes itself on error so future prefetch retries", () => {
    const env = setupDomEnv();
    try {
      prefetchTabStylesheet("bond");
      assert.equal(env.headNodes.length, 1);
      const firstLink = env.headNodes[0];
      firstLink.dispatch("error");
      assert.equal(env.headNodes.length, 0, "errored prefetch link must be removed");

      prefetchTabStylesheet("bond");
      assert.equal(env.headNodes.length, 1, "subsequent prefetch must re-append a fresh link");
      assert.notEqual(env.headNodes[0], firstLink);
    } finally {
      env.restore();
    }
  });
});
