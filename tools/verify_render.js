#!/usr/bin/env node
/**
 * tools/verify_render.js
 *
 * End-to-end render gate for the Svelte 5 build. It serves the production `dist/` over a throwaway
 * static server (or points at a running one you pass as the first argument) and drives a real
 * headless Chromium through all four tabs plus the changelog, asserting the things a static check
 * cannot see: zero console/page errors, zero CSP violations, zero failed asset requests, CLS <= 0.001
 * on mobile and both desktop widths, every modal opens and unmounts, the two web workers compute,
 * and saved state survives a reload.
 *
 *   npm run build
 *   node tools/verify_render.js                 # starts its own static server on a random port
 *   node tools/verify_render.js http://localhost:3000/fgo-calculator/
 *
 * It prints one JSON telemetry line (RAM/DOM counters, bundle bytes, CLS per viewport) so the rewrite
 * can be compared against the Astro baseline at a glance. Exits 1 with one `[ERROR] <check>` line per
 * failed check; the report goes to stdout, the telemetry stays a single parseable line.
 */

import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import puppeteer from "puppeteer";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const DIST = path.join(ROOT, "dist");
const BASE = "/fgo-calculator";

const errors = [];
const notes = [];
const ok = (cond, msg) => {
  if (!cond) errors.push(msg);
};
const note = (msg) => notes.push(msg);
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".webp": "image/webp",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon",
  ".woff2": "font/woff2",
  ".txt": "text/plain; charset=utf-8",
  ".webmanifest": "application/manifest+json",
};

/* Serve dist/ under the SvelteKit base path so relative links and base-prefixed fetches both resolve. */
function createStaticServer() {
  return http.createServer((req, res) => {
    let pathname;
    try {
      pathname = decodeURIComponent(new URL(req.url, "http://localhost").pathname);
    } catch {
      res.writeHead(400).end("bad request");
      return;
    }
    if (!pathname.startsWith(BASE)) {
      res.writeHead(404).end("not found");
      return;
    }
    let rel = pathname.slice(BASE.length);
    if (rel === "" || rel === "/") rel = "/index.html";
    if (rel.endsWith("/")) rel += "index.html";
    const file = path.join(DIST, rel);
    if (!file.startsWith(DIST + path.sep)) {
      res.writeHead(403).end("forbidden");
      return;
    }
    fs.readFile(file, (err, buf) => {
      if (err) {
        res.writeHead(404, { "content-type": "text/plain" }).end("404");
        return;
      }
      res.writeHead(200, { "content-type": MIME[path.extname(file)] || "application/octet-stream" });
      res.end(buf);
    });
  });
}

/* ---------------------------------------------------------------- collectors */

const bucket = {
  consoleErrors: [],
  pageErrors: [],
  failedRequests: [],
  badResponses: [],
  csp: [],
  workerWarnings: [],
  /* Worker traffic is collected into `bucket` because each check runs on its own page and the
     long-lived suite page reloads several times, which would wipe a page-local array. */
  workerMessages: [],
};

async function instrument(page) {
  page.on("console", (m) => {
    if (m.type() === "error") bucket.consoleErrors.push(m.text());
    if (m.type() === "warning" && /Worker (postMessage failed|error|computation error|message error|creation failed)/i.test(m.text())) {
      bucket.workerWarnings.push(m.text());
    }
  });
  page.on("pageerror", (e) => bucket.pageErrors.push(e.message));
  page.on("requestfailed", (r) => {
    const text = r.failure()?.errorText || "unknown";
    if (text.includes("ERR_ABORTED")) return; // navigation cancels are benign
    bucket.failedRequests.push(`${text} ${r.url()}`);
  });
  page.on("response", (r) => {
    if (r.status() >= 400) bucket.badResponses.push(`${r.status()} ${r.url()}`);
  });

  await page.exposeFunction("__reportCspViolation", (v) => bucket.csp.push(v));
  await page.exposeFunction("__recordWorkerMessage", (m) => bucket.workerMessages.push(m));
  await page.evaluateOnNewDocument(() => {
    window.__cls = 0;
    try {
      new PerformanceObserver((list) => {
        for (const entry of list.getEntries()) {
          if (!entry.hadRecentInput) window.__cls += entry.value;
        }
      }).observe({ type: "layout-shift", buffered: true });
    } catch {
      /* layout-shift unsupported */
    }
    window.__toBlobCalls = 0;
    const origToBlob = HTMLCanvasElement.prototype.toBlob;
    HTMLCanvasElement.prototype.toBlob = function (...args) {
      window.__toBlobCalls += 1;
      return origToBlob.apply(this, args);
    };
    /* Count shell-boot side effects so a theme/tab/lang change that re-runs initClient() or
       registerServiceWorker() is visible: both must fire exactly once per page load. */
    window.__preloadErrorListeners = 0;
    window.__swRegisters = 0;
    const origAddEventListener = window.addEventListener;
    window.addEventListener = function (type, listener, ...rest) {
      if (type === "vite:preloadError") window.__preloadErrorListeners += 1;
      return origAddEventListener.call(this, type, listener, ...rest);
    };
    try {
      if (navigator.serviceWorker?.register) {
        const origRegister = navigator.serviceWorker.register.bind(navigator.serviceWorker);
        navigator.serviceWorker.register = function (...args) {
          window.__swRegisters += 1;
          return origRegister(...args);
        };
      }
    } catch {
      /* serviceWorker unavailable in this context */
    }
    window.__workerMessages = [];
    const NativeWorker = self.Worker;
    self.Worker = function (url, opts) {
      const worker = new NativeWorker(url, opts);
      worker.addEventListener("message", (e) => {
        const msg = { url: String(url), type: e.data?.type };
        window.__workerMessages.push(msg);
        window.__recordWorkerMessage?.(msg)?.catch?.(() => {});
      });
      return worker;
    };
    const report = window.__reportCspViolation;
    window.addEventListener("securitypolicyviolation", (e) =>
      report({ directive: e.effectiveDirective || e.violatedDirective, blockedURI: e.blockedURI, sample: e.sample }),
    );
  });
}

/* ---------------------------------------------------------------- helpers */

async function loadPage(browser, baseUrl, width, height) {
  const page = await browser.newPage();
  await instrument(page);
  await page.setViewport({ width, height, deviceScaleFactor: 1 });
  await page.goto(baseUrl, { waitUntil: "domcontentloaded", timeout: 60000 });
  await page.waitForSelector("#main-content", { timeout: 30000 });
  return page;
}

async function waitFor(page, fn, timeout = 20000, ...args) {
  try {
    await page.waitForFunction(fn, { timeout }, ...args);
    return true;
  } catch {
    return false;
  }
}

/* Click a tab from either the desktop tablist or the mobile dropdown. */
async function switchTab(page, id) {
  const direct = await page.evaluate((tab) => {
    const btn = document.getElementById(`tab-${tab}`);
    return Boolean(btn && btn.offsetParent !== null);
  }, id);
  if (direct) {
    await page.click(`#tab-${id}`);
    return;
  }
  await page.click(".navbar-hamburger");
  await page.click(`#navbarDropdown [data-tab="${id}"]`);
}

/* ---------------------------------------------------------------- CLS sweep */

async function measureCls(browser, baseUrl, width, height) {
  const page = await loadPage(browser, baseUrl, width, height);
  await sleep(1200); // let images and hydration settle
  const boot = await page.evaluate(() => window.__cls);
  for (const id of ["cefilter", "bond", "event", "servantinfo"]) {
    await switchTab(page, id);
    await sleep(700);
  }
  const after = await page.evaluate(() => window.__cls);
  await page.close();
  return { boot, after };
}

/* The four tab shells are prerendered into dist/index.html, so a refresh paints them before any
   chunk import resolves; a missing marker means a tab fell back to a blank first frame. */
function checkPrerenderedShell() {
  const html = fs.readFileSync(path.join(DIST, "index.html"), "utf8");
  for (const marker of ["cefilterSubtabs", "bondQuestTabs", "eventSelectCard", 'data-i18n="servantInfo.title"']) {
    ok(html.includes(marker), `prerender: dist/index.html is missing ${marker}`);
  }
}

/* A cold load (empty storage) on the default Servant Info tab must fetch only its own data, keep the
   empty combo pagination out of the first frame's layout (its cefilter panel is inactive), and reserve
   the scrollbar gutter. */
async function checkColdServantInfo(browser, baseUrl) {
  const context = await browser.createBrowserContext();
  const page = await context.newPage();
  const requested = [];
  page.on("request", (r) => requested.push(r.url()));
  await page.setViewport({ width: 1600, height: 900, deviceScaleFactor: 1 });
  await page.goto(baseUrl, { waitUntil: "domcontentloaded", timeout: 60000 });
  await page.waitForSelector("#main-content", { timeout: 30000 });
  await sleep(2500);
  const wasted = requested.filter((u) => /event-shop-index\.json|bond-growth\.json|servants-traits\.json/.test(u));
  ok(wasted.length === 0, `cold servantinfo: fetched another tab's data (${wasted.slice(0, 3).join(" | ")})`);
  const polish = await page.evaluate(() => {
    const pager = document.getElementById("cefilterComboPaginationTop");
    const rect = pager ? pager.getBoundingClientRect() : null;
    return {
      pagerHeight: rect ? rect.height : -1,
      overflowY: getComputedStyle(document.documentElement).overflowY,
      scrollbarReserved: document.documentElement.scrollHeight > window.innerHeight,
    };
  });
  ok(
    polish.pagerHeight === 0,
    `cold servantinfo: #cefilterComboPaginationTop occupies ${polish.pagerHeight}px on the first frame, expected 0`,
  );
  ok(
    polish.overflowY !== "scroll",
    `cold servantinfo: html overflow-y is "${polish.overflowY}", expected not "scroll"`,
  );
  ok(
    polish.scrollbarReserved,
    "cold servantinfo: no vertical scrollbar reserved (scrollHeight <= innerHeight)",
  );
  await context.close();
}

/* Hold the matching data fetches back so the cold-load window under test is deterministic instead of
   racing an HTTP-cached response. */
async function delayRequests(page, pattern, ms) {
  await page.setRequestInterception(true);
  page.on("request", async (req) => {
    if (pattern.test(req.url())) await sleep(ms);
    try {
      await req.continue();
    } catch {
      /* request already handled or aborted */
    }
  });
}

/* Servant Select's pagination bar must keep its height across a cold refresh: hidden (display:none)
   only once loading finishes with an empty result, and visible (display:flex) while the combo worker
   runs or when combos exist. */
async function checkColdServantSelectPager(browser, baseUrl) {
  const context = await browser.createBrowserContext();
  const page = await context.newPage();
  await page.setViewport({ width: 1600, height: 900, deviceScaleFactor: 1 });
  await page.goto(baseUrl, { waitUntil: "domcontentloaded", timeout: 60000 });
  await page.evaluate(() => {
    localStorage.setItem("fgo_active_tab", "cefilter");
    /* One picked servant can never share a CE with itself, so the settled combo list is empty. */
    localStorage.setItem("fgo_ce_filter_data", JSON.stringify({ _v: 1, subTab: "servant", servantPicks: ["100100"] }));
  });
  await delayRequests(page, /servants-(index|traits)\.json/, 900);
  await page.reload({ waitUntil: "domcontentloaded", timeout: 60000 });
  const pagerDisplay = () =>
    page.evaluate(() => {
      const pager = document.getElementById("cefilterComboPaginationTop");
      return pager ? getComputedStyle(pager).display : "missing";
    });
  ok(
    await waitFor(page, () => document.getElementById("cefilterComboPaginationTop") !== null, 30000),
    "cold servant-select: pagination bar never mounted",
  );
  const during = await pagerDisplay();
  ok(during === "flex", `cold servant-select: pagination display is "${during}" during loading, expected "flex"`);
  ok(
    await waitFor(
      page,
      () => {
        const pager = document.getElementById("cefilterComboPaginationTop");
        return pager !== null && getComputedStyle(pager).display === "none";
      },
      40000,
    ),
    "cold servant-select: pagination never hid after an empty combo result",
  );
  await context.close();
}

/* A cold refresh onto the event tab with `fgo_event_combo=1` must paint the 4-card combo skeleton from
   frame 0 (the inline script stamps `data-event-combo` before hydration), with no 3->4 card jump. */
async function checkColdEventComboSkeleton(browser, baseUrl) {
  const context = await browser.createBrowserContext();
  const page = await context.newPage();
  await page.setViewport({ width: 1600, height: 900, deviceScaleFactor: 1 });
  await page.goto(baseUrl, { waitUntil: "domcontentloaded", timeout: 60000 });
  await page.evaluate(() => {
    localStorage.setItem("fgo_active_tab", "event");
    localStorage.removeItem("fgo_event_shop_data");
    localStorage.setItem("fgo_event_combo", "1");
  });
  /* Runs before every page script: capture the attribute as the inline script leaves it (still inside
     the pre-hydration window) and count the visible skeleton cards every frame. */
  await page.evaluateOnNewDocument(() => {
    window.__eventComboStamp = null;
    window.__farmSamples = [];
    const sample = () => {
      const grid = document.getElementById("farmGrid");
      if (grid && grid.querySelector(".farm-card--pre-combo")) {
        const cards = [...grid.querySelectorAll(".farm-card")];
        window.__farmSamples.push(cards.filter((c) => getComputedStyle(c).display !== "none").length);
      }
      if (window.__farmSamples.length < 600) requestAnimationFrame(sample);
    };
    requestAnimationFrame(sample);
    document.addEventListener("DOMContentLoaded", () => {
      const root = document.documentElement;
      window.__eventComboStamp = {
        value: root.getAttribute("data-event-combo"),
        preHydrate: root.hasAttribute("data-pre-hydrate"),
      };
    });
  });
  await delayRequests(page, /data\/event/, 900);
  await page.reload({ waitUntil: "domcontentloaded", timeout: 60000 });
  await page.waitForSelector("#farmGrid", { timeout: 30000 });
  await sleep(900);
  const seen = await page.evaluate(() => ({
    stamp: window.__eventComboStamp,
    samples: window.__farmSamples,
  }));
  ok(
    seen.stamp && seen.stamp.value === "1" && seen.stamp.preHydrate === true,
    `cold event: data-event-combo not stamped pre-hydration (${JSON.stringify(seen.stamp)})`,
  );
  ok(seen.samples.length > 0, "cold event: never observed the farm skeleton while loading");
  const bad = seen.samples.find((n) => n !== 4);
  ok(bad === undefined, `cold event: farm skeleton showed ${bad} cards while loading, expected 4`);
  await context.close();
}

/* A filled party slot must not tint on hover, and a plain mouse drag (no 300ms wait) must swap two
   slots without opening the picker. Both run at 1600x900, where `html { zoom }` scales the grid and
   `document.elementFromPoint` can disagree with the slot rects. */
async function checkBondDragSwap(browser, baseUrl) {
  const context = await browser.createBrowserContext();
  const page = await context.newPage();
  await page.setViewport({ width: 1600, height: 900, deviceScaleFactor: 1 });
  await page.goto(baseUrl, { waitUntil: "domcontentloaded", timeout: 60000 });
  await page.waitForSelector("#main-content", { timeout: 30000 });
  await switchTab(page, "bond");
  ok(
    await waitFor(
      page,
      () =>
        document.getElementById("servantGrid")?.dataset.hydrated === "1" &&
        document.querySelectorAll("#servantGrid [data-slot-index]").length > 0,
      30000,
    ),
    "bond dnd: party slots never rendered",
  );

  /* Fill two slots with distinct servants through the real picker. */
  const pick = async (slotIndex, itemIndex) => {
    await page.click(`#servantGrid [data-slot-index="${slotIndex}"]`);
    await waitFor(page, () => Boolean(document.querySelector("#servantModal")));
    const items = await page.$$("#servantPickerGrid .servant-picker-item");
    ok(items.length > itemIndex, `bond dnd: picker has fewer than ${itemIndex + 1} servants`);
    await items[itemIndex].click();
    await waitFor(
      page,
      () => !document.querySelector("#servantModal") || Boolean(document.querySelector("#ascensionModal")),
    );
    if (await page.$("#ascensionModal")) {
      await page.click("#ascensionPickerGrid > *");
      await waitFor(page, () => !document.querySelector("#ascensionModal"));
    }
    await waitFor(page, () => !document.querySelector("#servantModal"));
  };
  await pick(0, 0);
  await pick(1, 1);

  const centerOf = (selector) =>
    page.evaluate((sel) => {
      const el = document.querySelector(sel);
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
    }, selector);
  const slotLabel = (i) =>
    page.$eval(`#servantGrid [data-slot-index="${i}"] .servant-slot-select-btn`, (el) =>
      el.getAttribute("aria-label"),
    );

  const before = [await slotLabel(0), await slotLabel(1)];
  ok(
    before[0] && before[1] && before[0] !== before[1],
    `bond dnd: two distinct servants were not placed (${before.join(" / ")})`,
  );

  /* mousedown, one >8px move into the other slot, mouseup — all well inside the 300ms hold. */
  const from = await centerOf('#servantGrid [data-slot-index="0"] .servant-slot-select-btn');
  const to = await centerOf('#servantGrid [data-slot-index="1"] .servant-slot-select-btn');
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(to.x, to.y, { steps: 8 });
  await page.mouse.up();
  await sleep(250);
  const after = [await slotLabel(0), await slotLabel(1)];
  ok(
    after[0] === before[1] && after[1] === before[0],
    `bond dnd: mouse drag did not swap the slots (${before.join(" / ")} -> ${after.join(" / ")})`,
  );
  ok(!(await page.$("#servantModal")), "bond dnd: mouse drag opened the servant picker");

  /* A short click must still open the picker: the drag must not swallow it. */
  await page.click('#servantGrid [data-slot-index="0"] .servant-slot-select-btn');
  ok(
    await waitFor(page, () => Boolean(document.querySelector("#servantModal"))),
    "bond dnd: a short click on a filled slot did not open the picker",
  );
  await page.click("#servantModalClose");
  await waitFor(page, () => !document.querySelector("#servantModal"));

  /* Hover a filled slot: no shipped rule may tint it, and its live background must stay `--bg`. Headless
     Chromium reports `(hover: hover)` as false, so the computed check alone cannot catch a re-added
     rule; scanning the CSSOM is what actually guards the rule's removal. */
  const hoverAt = await centerOf('#servantGrid [data-slot-index="0"] .servant-slot-select-btn');
  await page.mouse.move(hoverAt.x, hoverAt.y);
  await sleep(150);
  const hoverState = await page.evaluate(() => {
    const tintRules = [];
    const scan = (rules) => {
      for (const rule of rules) {
        if (rule.selectorText && /\.servant-slot:hover/.test(rule.selectorText)) {
          tintRules.push(...rule.selectorText.split(",").filter((s) => /\.servant-slot:hover/.test(s)));
        }
        if (rule.cssRules) scan(rule.cssRules);
      }
    };
    for (const sheet of document.styleSheets) {
      try {
        scan(sheet.cssRules);
      } catch {
        /* cross-origin sheet */
      }
    }
    const slot = document.querySelector("#servantGrid .servant-slot:not(.servant-add-slot)");
    const probe = document.createElement("div");
    probe.style.background = "var(--bg)";
    document.body.appendChild(probe);
    const expected = getComputedStyle(probe).backgroundColor;
    probe.remove();
    return {
      hovered: Boolean(document.querySelector("#servantGrid .servant-slot:hover")),
      tintRules,
      actual: slot ? getComputedStyle(slot).backgroundColor : "missing",
      expected,
    };
  });
  ok(hoverState.hovered, "bond dnd: mouse hover did not register on a party slot");
  ok(
    hoverState.tintRules.length === 0,
    `bond dnd: a filled-slot hover tint rule is still shipped (${hoverState.tintRules.join(" | ")})`,
  );
  ok(
    hoverState.actual === hoverState.expected,
    `bond dnd: hovering a filled slot changed its background (${hoverState.actual} != ${hoverState.expected})`,
  );

  await context.close();
}

/* The Thai UI must paint translated headings on all four tabs (not just Servant Info) with no
   horizontal overflow, at the narrow phone width and a desktop width. The navbar Servant Info label,
   the CE match-mode label, the Bond quest title and the Event selector title prove the remaining
   tabs are wired; `fgo_lang=th` is set before any page script so the load exercises the real path. */
async function checkThaiSmoke(browser, baseUrl, width, height) {
  const context = await browser.createBrowserContext();
  const page = await context.newPage();
  await instrument(page);
  await page.setViewport({ width, height, deviceScaleFactor: 1 });
  await page.evaluateOnNewDocument(() => localStorage.setItem("fgo_lang", "th"));
  await page.goto(baseUrl, { waitUntil: "domcontentloaded", timeout: 60000 });
  await page.waitForSelector("#main-content", { timeout: 30000 });
  ok(
    await waitFor(page, () => document.documentElement.dataset.lang === "th"),
    `th ${width}x${height}: language did not switch to Thai`,
  );
  ok(
    await waitFor(
      page,
      () => (document.getElementById("tab-servantinfo")?.textContent || "").includes("ข้อมูลเซอร์แวนท์"),
    ),
    `th ${width}x${height}: Servant Info navbar label is not Thai`,
  );
  for (const [tab, text] of [
    ["cefilter", "โหมดการจับคู่:"],
    ["bond", "เลือกเควสต์"],
    ["event", "เลือกอีเวนต์"],
  ]) {
    await switchTab(page, tab);
    ok(
      await waitFor(
        page,
        (id, want) => (document.getElementById(id)?.textContent || "").includes(want),
        30000,
        `panel-${tab}`,
        text,
      ),
      `th ${width}x${height}: ${tab} panel never showed "${text}"`,
    );
  }
  const overflow = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    innerWidth: window.innerWidth,
  }));
  ok(
    overflow.scrollWidth <= overflow.innerWidth + 1,
    `th ${width}x${height}: horizontal overflow (scrollWidth ${overflow.scrollWidth} > innerWidth ${overflow.innerWidth})`,
  );
  await context.close();
}

/* ---------------------------------------------------------------- interaction suite */

async function runSuite(page) {
  /* ---- Servant Info ---- */
  const CARD = "#servantInfoResults .servant-info-card:not(.servant-info-card-placeholder)";
  await switchTab(page, "servantinfo");
  ok(
    await waitFor(page, () => document.getElementById("servantInfoResults")?.dataset.hydrated === "1"),
    "servantinfo: results grid never hydrated",
  );
  ok(
    await waitFor(
      page,
      () =>
        document.querySelectorAll("#servantInfoResults .servant-info-card:not(.servant-info-card-placeholder)").length >
        0,
    ),
    "servantinfo: no servant cards rendered",
  );
  const totalCards = await page.evaluate((sel) => document.querySelectorAll(sel).length, CARD);
  note(`servantinfo: ${totalCards} cards on the first page`);

  const firstToken = await page.evaluate(() => {
    const name = document.querySelector("#servantInfoResults .cefilter-servant-name")?.textContent?.trim() || "";
    return (name.split(/\s+/)[0] || "").slice(0, 4);
  });
  if (firstToken) {
    await page.click("#servantInfoSearchInput");
    await page.type("#servantInfoSearchInput", firstToken);
    await sleep(500);
    const searched = await page.evaluate(
      () =>
        document.querySelectorAll("#servantInfoResults .servant-info-card:not(.servant-info-card-placeholder)").length,
    );
    ok(
      searched > 0 && searched < totalCards,
      `servantinfo: search "${firstToken}" did not narrow the grid (${searched}/${totalCards})`,
    );
    await page.evaluate(() => {
      const input = document.getElementById("servantInfoSearchInput");
      input.value = "";
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await sleep(400);
  } else {
    note("servantinfo: no servant name found to search with");
  }

  await page.click("#servantInfoFilterBtn");
  ok(
    await waitFor(page, () => Boolean(document.querySelector("#servantInfoFilterModal"))),
    "servantinfo: filter modal did not open",
  );
  await page.click("#servantInfoFilterModalClose");
  ok(
    await waitFor(page, () => !document.querySelector("#servantInfoFilterModal")),
    "servantinfo: filter modal did not close",
  );

  await page.select("#servantInfoSortSelect", "rarity");
  const orderBefore = await page.$eval("#servantInfoSortDirBtn", (el) => el.dataset.order);
  await page.click("#servantInfoSortDirBtn");
  await sleep(200);
  const orderAfter = await page.$eval("#servantInfoSortDirBtn", (el) => el.dataset.order);
  ok(
    orderAfter !== orderBefore && (orderAfter === "asc" || orderAfter === "desc"),
    `servantinfo: sort direction button did not flip (${orderBefore} -> ${orderAfter})`,
  );

  /* Language toggle sits in the navbar, so switch before the detail modal covers it. */
  await page.click('[data-lang-btn="th"]');
  ok(
    await waitFor(page, () => document.documentElement.dataset.lang === "th"),
    "servantinfo: language did not switch to Thai",
  );

  // Record whether the eager modal shell shows `.servant-info-loading` immediately on 1st open
  // before the lazy detail body chunk and servant JSON finish loading.
  await page.evaluate(() => {
    window.__sawFirstOpenLoading = false;
    const obs = new MutationObserver(() => {
      if (document.querySelector("#servantInfoModal .servant-info-loading")) {
        window.__sawFirstOpenLoading = true;
        obs.disconnect();
      }
    });
    obs.observe(document.body, { childList: true, subtree: true });
    window.__firstOpenObs = obs;
  });
  await page.click("#servantInfoResults .servant-info-card:not(.servant-info-card-placeholder)");
  ok(
    await waitFor(page, () => Boolean(document.querySelector("#servantInfoModal"))),
    "servantinfo: detail modal did not open",
  );
  ok(
    await waitFor(page, () => document.querySelectorAll("#servantInfoModalBody .f-section-box").length > 0),
    "servantinfo: detail modal body stayed empty",
  );
  const sawFirstOpenLoading = await page.evaluate(() => {
    window.__firstOpenObs?.disconnect();
    delete window.__firstOpenObs;
    return Boolean(window.__sawFirstOpenLoading);
  });
  ok(sawFirstOpenLoading, "servantinfo: detail modal skipped loading state on first open");
  const detailTitle = await page.$eval("#servantInfoModalTitle", (el) => el.textContent.trim());
  ok(detailTitle.length > 0, "servantinfo: detail modal title is empty");
  ok(
    await waitFor(page, () =>
      /[\u0E00-\u0E7F]/.test(document.querySelector("#servantInfoModalBody .f-section-box")?.textContent || ""),
    ),
    "servantinfo: detail modal did not re-render in Thai",
  );

  const dispatched = await page.evaluate(() => {
    const card = Array.from(document.querySelectorAll("#servantInfoModalBody .f-section-box")).find((el) =>
      el.querySelector(".f-skill-icon"),
    );
    if (!card) return false;
    card.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 120, clientY: 120 }));
    return true;
  });
  ok(dispatched, "servantinfo: no skill/NP slot card to right-click for capture");
  ok(
    await waitFor(page, () => Boolean(document.querySelector(".f-capture-menu"))),
    "servantinfo: capture menu did not open",
  );
  await page.click(".f-capture-menu-item");
  ok(
    await waitFor(page, () => window.__toBlobCalls > 0, 40000),
    "servantinfo: PNG capture never reached canvas.toBlob",
  );
  await page.evaluate(() => document.body.click());

  await page.click("#servantInfoModalClose");
  ok(
    await waitFor(page, () => !document.querySelector("#servantInfoModal")),
    "servantinfo: detail modal did not close",
  );

  await page.click('[data-lang-btn="en"]');
  ok(
    await waitFor(page, () => document.documentElement.dataset.lang === "en"),
    "servantinfo: language did not switch back to English",
  );

  /* Rank-up toggles on both skills and NPs must flip `aria-pressed` instead of snapping back. */
  await page.click("#servantInfoSearchInput");
  await page.type("#servantInfoSearchInput", "Emiya");
  await sleep(400);
  const emiyaIdx = await page.evaluate((sel) => {
    const cards = [...document.querySelectorAll(sel)];
    return cards.findIndex((c) => c.querySelector(".cefilter-servant-name")?.textContent?.trim() === "Emiya");
  }, CARD);
  const emiyaCards = await page.$$(CARD);
  ok(emiyaIdx >= 0, "servantinfo: search for Emiya did not return Emiya (Archer)");
  if (emiyaIdx >= 0) {
    await emiyaCards[emiyaIdx].click();
    ok(
      await waitFor(page, () => document.querySelectorAll("#servantInfoModalBody .f-strengthen-btn").length >= 2),
      "servantinfo: Emiya modal did not render skill + NP rank-up buttons",
    );
    const rankUpTargets = await page.evaluate(() => {
      const btns = [...document.querySelectorAll("#servantInfoModalBody .f-strengthen-btn")];
      const skillIdx = btns.findIndex((b) =>
        b.closest(".f-section-box")?.querySelector(".f-skill-icon"),
      );
      const npIdx = btns.findIndex((b) =>
        !b.closest(".f-section-box")?.querySelector(".f-skill-icon"),
      );
      return { skillIdx, npIdx };
    });
    for (const [label, idx] of [
      ["skill", rankUpTargets.skillIdx],
      ["np", rankUpTargets.npIdx],
    ]) {
      ok(idx >= 0, `servantinfo: no ${label} rank-up button found`);
      if (idx < 0) continue;
      const btns = await page.$$("#servantInfoModalBody .f-strengthen-btn");
      await btns[idx].click();
      ok(
        await waitFor(
          page,
          (i) =>
            document.querySelectorAll("#servantInfoModalBody .f-strengthen-btn")[i]?.getAttribute("aria-pressed") ===
            "false",
          5000,
          idx,
        ),
        `servantinfo: ${label} rank-up button did not toggle off`,
      );
      await btns[idx].click();
      ok(
        await waitFor(
          page,
          (i) =>
            document.querySelectorAll("#servantInfoModalBody .f-strengthen-btn")[i]?.getAttribute("aria-pressed") ===
            "true",
          5000,
          idx,
        ),
        `servantinfo: ${label} rank-up button did not toggle back on`,
      );
    }
    /* Same-name NP option pills backed by `variant.forms` (e.g. Emiya Buster/Arts) must switch `npForm`. */
    const npOptBtn = await page.$("#servantInfoModalBody .f-np-options-bar .f-option-btn:nth-child(2)");
    ok(Boolean(npOptBtn), "servantinfo: Emiya NP option bar did not render a 2nd choice");
    if (npOptBtn) {
      await npOptBtn.click();
      ok(
        await waitFor(
          page,
          () =>
            document
              .querySelector("#servantInfoModalBody .f-np-options-bar .f-option-btn:nth-child(2)")
              ?.classList.contains("active"),
          5000,
        ),
        "servantinfo: Emiya NP option pill did not activate",
      );
    }
    await page.click("#servantInfoModalClose");
    ok(
      await waitFor(page, () => !document.querySelector("#servantInfoModal")),
      "servantinfo: Emiya detail modal did not close",
    );
  }
  await page.evaluate(() => {
    const input = document.getElementById("servantInfoSearchInput");
    input.value = "";
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await sleep(400);

  /* ---- Changelog: stacked modal, Escape order, and the three jumps ---- */
  await page.click("#changelogToggle");
  ok(await waitFor(page, () => Boolean(document.querySelector("#changelogModal"))), "changelog: modal did not open");
  ok(await waitFor(page, () => document.querySelectorAll(".changelog-row").length > 0), "changelog: no rows rendered");

  const rows = await page.$$(".changelog-row");
  const rowMeta = await Promise.all(
    rows.map((handle) =>
      handle.evaluate((el) => ({
        thumb: el.querySelector(".changelog-row__thumb")?.getAttribute("src") || "",
        badge: el.querySelector(".changelog-badge")?.className || "",
        server: el.querySelector(".changelog-server-badge")?.textContent?.trim() || "",
        title: el.querySelector(".changelog-row__name, .changelog-row__title")?.textContent?.trim() || "",
      })),
    ),
  );
  const idxOf = (pred) => rowMeta.findIndex(pred);
  const servantIdx = idxOf((r) => r.thumb.includes("/servants/") && !r.thumb.includes("/c_"));
  const dressIdx = idxOf((r) => r.thumb.includes("/c_"));
  const ceIdx = idxOf((r) => r.thumb.includes("/craft_essences/"));
  const eventIdx = idxOf((r) => r.badge.includes("changelog-badge--event"));

  if (servantIdx >= 0) {
    await rows[servantIdx].click();
    ok(
      await waitFor(page, () => Boolean(document.querySelector("#servantInfoModal"))),
      "changelog: servant row did not open the detail modal",
    );
    ok(Boolean(await page.$("#changelogModal")), "changelog: servant row closed the changelog (it should stack)");
    const z = await page.evaluate(() => ({
      detail: Number(getComputedStyle(document.getElementById("servantInfoModal")).zIndex),
      changelog: Number(getComputedStyle(document.getElementById("changelogModal")).zIndex),
    }));
    ok(z.detail > z.changelog, `changelog: detail modal z-index ${z.detail} is not above changelog ${z.changelog}`);
    await page.keyboard.press("Escape");
    ok(
      await waitFor(page, () => !document.querySelector("#servantInfoModal")),
      "changelog: first Escape did not close the detail modal",
    );
    ok(Boolean(await page.$("#changelogModal")), "changelog: first Escape also closed the changelog");
    ok(
      await waitFor(page, () => document.activeElement?.classList.contains("changelog-row")),
      "changelog: closing the detail modal did not restore focus to its changelog row",
    );
    await page.keyboard.press("Escape");
    ok(
      await waitFor(page, () => !document.querySelector("#changelogModal")),
      "changelog: second Escape did not close the changelog",
    );
  } else {
    note("changelog: no new-servant row found");
    await page.keyboard.press("Escape");
  }

  const reopen = async () => {
    await page.click("#changelogToggle");
    await waitFor(page, () => document.querySelectorAll(".changelog-row").length > 0);
  };

  if (dressIdx >= 0) {
    await reopen();
    const fresh = await page.$$(".changelog-row");
    await fresh[dressIdx].click();
    ok(
      await waitFor(page, () => Boolean(document.querySelector("#servantInfoModal"))),
      "changelog: dress row did not open the detail modal",
    );
    const dressSrc = await page.evaluate(
      () => document.querySelector("#servantInfoModalBody .servant-info-portrait")?.getAttribute("src") || "",
    );
    ok(!dressSrc.includes("a@1.webp"), `changelog: dress jump rendered the base ascension art (${dressSrc})`);
    await page.keyboard.press("Escape");
    await page.keyboard.press("Escape");
    await waitFor(page, () => !document.querySelector("#changelogModal"));
  } else {
    note("changelog: no spiritron-dress row found");
  }

  if (ceIdx >= 0) {
    await reopen();
    const fresh = await page.$$(".changelog-row");
    await fresh[ceIdx].click();
    ok(
      await waitFor(page, () => !document.querySelector("#changelogModal")),
      "changelog: CE row did not close the changelog",
    );
    ok(
      await waitFor(page, () => document.getElementById("panel-cefilter")?.classList.contains("active")),
      "changelog: CE row did not switch to the Bond Gain CE tab",
    );
    ok(
      await waitFor(page, () => document.querySelectorAll("#cefilterChips > *").length === 1),
      "changelog: CE row did not select exactly one Craft Essence",
    );
  } else {
    note("changelog: no new-CE row found");
  }

  if (eventIdx >= 0) {
    const expected = rowMeta[eventIdx];
    await reopen();
    const fresh = await page.$$(".changelog-row");
    await fresh[eventIdx].click();
    ok(
      await waitFor(page, () => !document.querySelector("#changelogModal")),
      "changelog: event row did not close the changelog",
    );
    ok(
      await waitFor(page, () => document.getElementById("panel-event")?.classList.contains("active")),
      "changelog: event row did not switch to the Event Shop tab",
    );
    ok(
      await waitFor(
        page,
        (server) => document.getElementById("eventServerSelect")?.value === server,
        15000,
        expected.server,
      ),
      `changelog: event row did not select server ${expected.server}`,
    );
    ok(
      await waitFor(page, () => Boolean(document.getElementById("eventSelect")?.value), 15000),
      "changelog: event row did not select an event",
    );
  } else {
    note("changelog: no new-event row found");
  }

  /* ---- Bond Gain CE ---- */
  await switchTab(page, "cefilter");
  ok(
    await waitFor(page, () => document.getElementById("cefilterResults")?.dataset.hydrated === "1"),
    "cefilter: results grid never hydrated",
  );
  ok(
    await waitFor(
      page,
      () =>
        document.querySelectorAll("#cefilterResults .cefilter-servant-card:not(.servant-info-card-placeholder)")
          .length > 0,
    ),
    "cefilter: no results rendered",
  );
  const chipsBeforePicker = await page.evaluate(() => document.querySelectorAll("#cefilterChips > *").length);
  await page.click("#cefilterAddBtn");
  ok(await waitFor(page, () => Boolean(document.querySelector("#ceFilterModal"))), "cefilter: CE picker did not open");
  if (chipsBeforePicker >= 1) {
    ok(
      await waitFor(
        page,
        () => document.querySelectorAll("#ceFilterPickerGrid .ce-filter-picker-item--no-match").length > 0,
      ),
      "cefilter: CE picker did not dim any non-matching Craft Essence",
    );
  } else {
    note("cefilter: no CE preselected, skipped the picker no-match dim check");
  }
  await page.click("#ceFilterPickerGrid [data-ce-id]");
  await page.click("#ceFilterOkBtn");
  ok(await waitFor(page, () => !document.querySelector("#ceFilterModal")), "cefilter: CE picker did not close on OK");
  ok(
    await waitFor(page, () => document.querySelectorAll("#cefilterChips > *").length >= 1),
    "cefilter: picked Craft Essence did not appear as a chip",
  );

  await page.select("#cefilterMode", "any");
  ok((await page.$eval("#cefilterMode", (el) => el.value)) === "any", "cefilter: match mode did not change to any");

  await page.click("#cefilterFilterBtn");
  ok(
    await waitFor(page, () => Boolean(document.querySelector("#cefilterFilterModal"))),
    "cefilter: filter modal did not open",
  );
  await page.keyboard.press("Escape");
  ok(
    await waitFor(page, () => !document.querySelector("#cefilterFilterModal")),
    "cefilter: Escape did not close the filter modal",
  );

  await page.click('#cefilterSubtabs [data-subtab="servant"]');
  ok(
    await waitFor(page, () => document.documentElement.dataset.subtab === "servant"),
    "cefilter: <html data-subtab> did not switch to servant",
  );
  await page.click("#cefilterServantAddBtn");
  ok(
    await waitFor(page, () => Boolean(document.querySelector("#servantModal"))),
    "cefilter: servant picker did not open",
  );
  await page.click("#servantPickerGrid .servant-picker-item");
  const pickerCards = await page.$$("#servantPickerGrid .servant-picker-item");
  if (pickerCards[1]) await pickerCards[1].click();
  await page.click("#servantModalOkBtn");
  ok(
    await waitFor(page, () => !document.querySelector("#servantModal")),
    "cefilter: servant picker did not close on OK",
  );
  ok(
    await waitFor(page, () => document.querySelectorAll("#cefilterComboResults > *").length > 0, 40000),
    "cefilter: servant-select worker produced no combo results",
  );
  ok(
    await waitFor(
      page,
      () =>
        document.querySelectorAll(
          "#cefilterComboResults .cefilter-combo-card:not(.servant-info-card-placeholder)",
        ).length > 0,
      40000,
    ),
    "cefilter: servant-select produced no shared-CE cards",
  );
  const comboPagerDisplay = await page.evaluate(() => {
    const pager = document.getElementById("cefilterComboPaginationTop");
    return pager ? getComputedStyle(pager).display : "missing";
  });
  ok(
    comboPagerDisplay === "flex",
    `cefilter: servant-select pagination display is "${comboPagerDisplay}" with combos, expected "flex"`,
  );

  await page.click('#cefilterSubtabs [data-subtab="ce"]');
  await waitFor(page, () => document.documentElement.dataset.subtab === "ce");
  const overlapOk = await page.evaluate(() => {
    const target = document.querySelector("#cefilterResults .cefilter-portrait-clickable");
    if (!target) return false;
    target.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
    return true;
  });
  if (overlapOk) {
    ok(
      await waitFor(page, () => Boolean(document.querySelector("#ceOverlapModal"))),
      "cefilter: overlap modal did not open",
    );
    await page.click("#ceOverlapFilterBtn");
    ok(
      await waitFor(page, () => Boolean(document.querySelector("#ceOverlapFilterModal"))),
      "cefilter: nested overlap filter modal did not open",
    );
    await page.keyboard.press("Escape");
    ok(
      await waitFor(page, () => !document.querySelector("#ceOverlapFilterModal")),
      "cefilter: Escape did not close the nested overlap filter",
    );
    ok(Boolean(await page.$("#ceOverlapModal")), "cefilter: closing the nested filter also closed the overlap modal");
    await page.keyboard.press("Escape");
    ok(
      await waitFor(page, () => !document.querySelector("#ceOverlapModal")),
      "cefilter: Escape did not close the overlap modal",
    );
  } else {
    note("cefilter: no overlapping servant card to open the overlap modal");
  }

  /* ---- Bond Calculator ---- */
  await switchTab(page, "bond");
  ok(
    await waitFor(page, () => document.getElementById("servantGrid")?.dataset.hydrated === "1", 30000),
    "bond: party grid never hydrated",
  );
  ok(
    await waitFor(page, () => document.querySelectorAll("#servantGrid [data-slot-index]").length > 0, 30000),
    "bond: party slots never rendered",
  );

  for (const family of ["rb", "gd", "fq"]) {
    await page.click(`[data-quest-family="${family}"]`);
    ok(
      await waitFor(page, (f) => document.documentElement.dataset.bondQuest === f, 20000, family),
      `bond: <html data-bond-quest> did not switch to ${family}`,
    );
  }
  await page.click('[data-quest-family="gd"]');
  ok(
    await waitFor(page, () => document.documentElement.dataset.bondQuest === "gd"),
    "bond: <html data-bond-quest> did not switch to gd",
  );
  ok(
    await waitFor(page, () => {
      const sel = document.getElementById("bondGrandClassSelect");
      return Boolean(sel && sel.offsetParent !== null);
    }),
    "bond: Grand Duel class select did not appear",
  );

  const classValues = await page.$$eval("#bondGrandClassSelect option", (opts) => opts.map((o) => o.value));
  const lockedClass = classValues.find((v) => v !== "all") || "all";
  /* The grid is virtualised, so read the real total off each item's aria-setsize, not the DOM count. */
  const countWithClass = async (value) => {
    await page.select("#bondGrandClassSelect", value);
    await sleep(300);
    await page.click("#servantGrid [data-slot-index]");
    await waitFor(page, () => Boolean(document.querySelector("#servantModal")));
    await waitFor(page, () => Boolean(document.querySelector("#servantPickerGrid [aria-setsize]")));
    const count = await page.$eval("#servantPickerGrid [aria-setsize]", (el) =>
      Number(el.getAttribute("aria-setsize")),
    );
    await page.click("#servantModalClose");
    await waitFor(page, () => !document.querySelector("#servantModal"));
    return count;
  };
  const allCount = await countWithClass("all");
  const lockedCount = await countWithClass(lockedClass);
  ok(
    lockedCount > 0 && lockedCount < allCount,
    `bond: Grand Duel class lock did not narrow the picker (${lockedCount} of ${allCount})`,
  );

  await page.select("#bondGrandClassSelect", "all");
  await page.click("#servantGrid [data-slot-index]");
  await waitFor(page, () => Boolean(document.querySelector("#servantModal")));
  await page.click("#servantPickerGrid .servant-picker-item");
  ok(
    await waitFor(
      page,
      () => !document.querySelector("#servantModal") || Boolean(document.querySelector("#ascensionModal")),
    ),
    "bond: servant pick did not resolve (neither set nor ascension modal)",
  );
  if (await page.$("#ascensionModal")) {
    await page.click("#ascensionPickerGrid > *");
    ok(
      await waitFor(page, () => !document.querySelector("#ascensionModal")),
      "bond: ascension picker did not close after picking",
    );
  }
  await waitFor(page, () => !document.querySelector("#servantModal"));

  /* Changing Current Lv. must re-sync the required-bond box from the servant's growth table: the
     action takes the number itself, so the box is never left showing the previous level's cost. */
  const bondBefore = await page.$eval("#slotBond_0", (el) => el.value);
  const lvPicked = await page.evaluate(() => {
    const lv = document.getElementById("slotBondLv_0");
    if (!lv) return null;
    const opts = [...lv.options].map((o) => o.value);
    const next = opts.includes("0") && lv.value !== "0" ? "0" : opts[opts.length - 1];
    if (next === undefined || next === lv.value) return null;
    lv.value = next;
    lv.dispatchEvent(new Event("change", { bubbles: true }));
    return next;
  });
  ok(lvPicked !== null, "bond: no alternative Current Lv. option to select");
  ok(
    await waitFor(page, (prev) => document.getElementById("slotBond_0")?.value !== prev, 5000, bondBefore),
    `bond: changing Current Lv. did not re-sync #slotBond_0 (stayed ${bondBefore})`,
  );

  const ceChip = await page.$(".ce-chip--add");
  if (ceChip) {
    await ceChip.click();
    ok(await waitFor(page, () => Boolean(document.querySelector("#ceModal"))), "bond: CE picker did not open");
    await page.evaluate(() => {
      const input = document.querySelector("#ceFilterArea input");
      input.value = "9400970";
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await sleep(400);
    await page.click("#cePickerGrid .servant-picker-item");
    ok(
      await waitFor(page, () => Boolean(document.querySelector("#ceSubModal"))),
      "bond: grouped CE did not open the sub-modal",
    );
    await page.click("#ceSubPickerGrid .servant-picker-item");
    ok(
      await waitFor(page, () => !document.querySelector("#ceSubModal")),
      "bond: CE sub-modal did not close after picking",
    );
  } else {
    note("bond: no empty CE slot available to test the grouped CE sub-modal");
  }

  await page.click("#bondCalculateBtn");
  ok(
    await waitFor(page, () => document.querySelectorAll("#bondResultContent > *").length > 0, 30000),
    "bond: calculate produced no results",
  );

  await page.evaluate(() => {
    const input = document.getElementById("maxApInput");
    input.value = "123";
    input.dispatchEvent(new Event("input", { bubbles: true }));
    input.dispatchEvent(new Event("change", { bubbles: true }));
  });
  await sleep(400);
  await page.reload({ waitUntil: "domcontentloaded" });
  await page.waitForSelector("#main-content");
  await switchTab(page, "bond");
  ok(
    await waitFor(page, () => document.getElementById("maxApInput")?.value === "123"),
    "bond: Max AP did not survive a reload",
  );

  /* ---- Event Shop ---- */
  await switchTab(page, "event");
  ok(
    await waitFor(page, () => document.querySelectorAll("#eventSelect option").length > 0, 30000),
    "event: event list never populated",
  );
  const eventValue = await page.$eval("#eventSelect", (el) => el.value);
  if (!eventValue) {
    await page.select("#eventSelect", await page.$eval("#eventSelect option", (o) => o.value));
    await sleep(500);
  }
  ok(
    await waitFor(page, () => document.querySelectorAll("#materialsGrid > *").length > 0, 30000),
    "event: shop requirements never rendered",
  );

  const shopOpen = await page.evaluate(() => {
    const btn =
      document.querySelector("#materialsGrid input.eshop-require-display") ||
      document.querySelector(".farm-shop-items-btn");
    if (!btn) return false;
    btn.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
    return true;
  });
  if (shopOpen && (await waitFor(page, () => Boolean(document.querySelector("#eventShopModal"))))) {
    await page.click("#eventShopModalSelectAllBtn");
    await page.click("#eventShopModalOkBtn");
    ok(await waitFor(page, () => !document.querySelector("#eventShopModal")), "event: shop modal did not close on OK");
  } else {
    note("event: no shop-items control to open the shop modal");
  }

  await page.click("#calculateBtn");
  ok(
    await waitFor(
      page,
      () => {
        const results = document.getElementById("results");
        return Boolean(
          results &&
          results.classList.contains("visible") &&
          (results.querySelector(".farm-grid") || results.querySelector(".farm-res-empty")),
        );
      },
      40000,
    ),
    "event: calculate produced no farm plan",
  );

  const savedServer = await page.$eval("#eventServerSelect", (el) => el.value);
  const savedEvent = await page.$eval("#eventSelect", (el) => el.value);
  await page.reload({ waitUntil: "domcontentloaded" });
  await page.waitForSelector("#main-content");
  await switchTab(page, "event");
  ok(
    await waitFor(
      page,
      (server, event) =>
        document.getElementById("eventServerSelect")?.value === server &&
        document.getElementById("eventSelect")?.value === event,
      30000,
      savedServer,
      savedEvent,
    ),
    `event: server/event did not survive a reload (want ${savedServer} / ${savedEvent})`,
  );

  /* ---- Shell boot: one listener set, one SW registration, roving tablist ---- */
  const shellBefore = await page.evaluate(() => ({
    preload: window.__preloadErrorListeners,
    sw: window.__swRegisters,
  }));
  await page.click("#themeToggle");
  await page.click("#themeToggle");
  for (const id of ["cefilter", "bond", "event", "servantinfo"]) await switchTab(page, id);
  await sleep(300);
  const shellAfter = await page.evaluate(() => ({
    preload: window.__preloadErrorListeners,
    sw: window.__swRegisters,
  }));
  ok(shellAfter.preload === 1, `shell: expected exactly 1 vite:preloadError listener, got ${shellAfter.preload}`);
  ok(
    shellAfter.preload === shellBefore.preload,
    `shell: theme/tab toggles stacked vite:preloadError listeners (${shellBefore.preload} -> ${shellAfter.preload})`,
  );
  ok(shellAfter.sw <= 1, `shell: service worker registered ${shellAfter.sw} times`);

  const roving = await page.evaluate(() =>
    [...document.querySelectorAll(".navbar-tabs .tab-btn")].map((b) => ({
      id: b.id,
      tabindex: b.getAttribute("tabindex"),
    })),
  );
  ok(
    roving.filter((r) => r.tabindex === "0").length === 1,
    `navbar: expected exactly one roving tab stop, got ${JSON.stringify(roving)}`,
  );
  await page.focus("#tab-servantinfo");
  await page.keyboard.press("ArrowRight");
  ok(
    await waitFor(page, () => document.activeElement?.id === "tab-cefilter"),
    "navbar: ArrowRight did not move focus to the next tab",
  );
  ok(
    await page.evaluate(() => document.getElementById("tab-cefilter")?.getAttribute("tabindex") === "0"),
    "navbar: the arrow-reached tab did not become the roving tab stop",
  );
  await page.keyboard.press("ArrowLeft");
  ok(
    await waitFor(page, () => document.activeElement?.id === "tab-servantinfo"),
    "navbar: ArrowLeft did not move focus back to the previous tab",
  );

  /* ---- Servant Info: EN<->TH repaints visible card names immediately ---- */
  await switchTab(page, "servantinfo");
  await waitFor(page, () => document.getElementById("servantInfoResults")?.dataset.hydrated === "1");
  await waitFor(page, () => document.querySelectorAll("#servantInfoResults .cefilter-servant-name").length > 0);
  const namesEn = await page.evaluate(() =>
    [...document.querySelectorAll("#servantInfoResults .cefilter-servant-name")]
      .slice(0, 8)
      .map((el) => el.textContent.trim())
      .join("|"),
  );
  await page.click('[data-lang-btn="th"]');
  ok(
    await waitFor(page, () => document.documentElement.dataset.lang === "th"),
    "servantinfo: language did not switch to Thai",
  );
  ok(
    await waitFor(
      page,
      (prev) =>
        [...document.querySelectorAll("#servantInfoResults .cefilter-servant-name")]
          .slice(0, 8)
          .map((el) => el.textContent.trim())
          .join("|") !== prev,
      10000,
      namesEn,
    ),
    "servantinfo: visible card names did not repaint on EN -> TH",
  );
  await page.click('[data-lang-btn="en"]');
  await waitFor(page, () => document.documentElement.dataset.lang === "en");

  /* ---- Servant Info: a slot Ascension pill drives the Saint Graph caption/src ---- */
  await page.click("#servantInfoSearchInput");
  await page.type("#servantInfoSearchInput", "Olga");
  await sleep(600);
  ok(
    await waitFor(page, () =>
      /Olga/i.test(document.querySelector("#servantInfoResults .cefilter-servant-name")?.textContent || ""),
    ),
    "servantinfo: searching for U-Olga Marie returned no card",
  );
  await page.click("#servantInfoResults .servant-info-card:not(.servant-info-card-placeholder)");
  ok(
    await waitFor(page, () => Boolean(document.querySelector("#servantInfoModal"))),
    "servantinfo: U-Olga detail modal did not open",
  );
  ok(
    await waitFor(page, () => document.querySelectorAll("#servantInfoModalBody .f-section-box").length > 0),
    "servantinfo: U-Olga detail body stayed empty",
  );
  const sgBefore = await page.evaluate(() => ({
    caption: document.querySelector("#servantInfoModalBody .f-sg-caption")?.textContent?.trim() || "",
    src: document.querySelector("#servantInfoModalBody .f-sg-img")?.getAttribute("src") || "",
  }));
  const pillClicked = await page.evaluate(() => {
    const bar = document.querySelector('#servantInfoModalBody [data-ascension-form="true"]');
    if (!bar) return false;
    const btn = [...bar.querySelectorAll(".f-option-btn")].find((b) => b.getAttribute("aria-pressed") !== "true");
    if (!btn) return false;
    btn.click();
    return true;
  });
  ok(pillClicked, "servantinfo: U-Olga exposed no non-active Ascension pill to click");
  ok(
    await waitFor(
      page,
      (prev) => {
        const caption = document.querySelector("#servantInfoModalBody .f-sg-caption")?.textContent?.trim() || "";
        const src = document.querySelector("#servantInfoModalBody .f-sg-img")?.getAttribute("src") || "";
        return caption !== prev.caption || src !== prev.src;
      },
      10000,
      sgBefore,
    ),
    "servantinfo: clicking the Ascension pill did not update the Saint Graph caption/src",
  );
  await page.click("#servantInfoModalClose");
  await waitFor(page, () => !document.querySelector("#servantInfoModal"));

  /* ---- Event Shop: NA event names/dates survive a JP hydrate; sliding quest names stay bound ---- */
  await switchTab(page, "event");
  await waitFor(page, () => document.querySelectorAll("#eventServerSelect option").length > 0, 30000);
  const naLabel = async () => {
    await page.select("#eventServerSelect", "NA");
    await waitFor(
      page,
      () => document.getElementById("eventServerSelect")?.value === "NA" && Boolean(document.getElementById("eventSelect")?.value),
      30000,
    );
    return page.$eval("#eventSelect", (el) => el.selectedOptions[0]?.textContent?.trim() || "");
  };
  const naFirst = await naLabel();
  ok(naFirst.length > 0, "event: NA server exposed no event label");
  ok(
    /[A-Za-z]{3}\s\d{4}/.test(naFirst),
    `event: NA event label carries no month/year date ("${naFirst}")`,
  );
  await page.select("#eventServerSelect", "JP");
  await waitFor(page, () => document.getElementById("eventServerSelect")?.value === "JP", 30000);
  await sleep(500);
  const naAgain = await naLabel();
  ok(naAgain === naFirst, `event: switching JP -> NA changed the NA event label ("${naFirst}" -> "${naAgain}")`);

  const questNames = () =>
    [...document.querySelectorAll("#panel-event .farm-quest-name")]
      .slice(0, 12)
      .map((el) => {
        const inner = el.querySelector(".farm-quest-name-text");
        return (inner?.textContent || "").trim();
      });
  const namesBeforeQuestSwitch = await page.evaluate(questNames);
  if (namesBeforeQuestSwitch.length > 0) {
    await page.select("#eventSelect", await page.$eval("#eventSelect option", (o) => o.value));
    await sleep(700);
    const namesAfterQuestSwitch = await page.evaluate(questNames);
    ok(
      namesAfterQuestSwitch.length > 0 && namesAfterQuestSwitch.every((n) => n.length > 0),
      `event: sliding quest names lost their Svelte text binding after an event switch (${JSON.stringify(namesAfterQuestSwitch)})`,
    );
  } else {
    note("event: no farm quest names rendered to check the sliding binding");
  }

  /* ---- Bond Gain CE: a cold refresh straight onto the Servant sub-tab computes the combos ---- */
  await page.evaluate(() =>
    localStorage.setItem("fgo_ce_filter_data", JSON.stringify({ subTab: "servant", _v: 1 })),
  );
  await page.reload({ waitUntil: "domcontentloaded" });
  await page.waitForSelector("#main-content");
  await switchTab(page, "cefilter");
  ok(
    await waitFor(page, () => document.querySelectorAll(".cefilter-combo-card").length > 0, 45000),
    "cefilter: cold refresh on the Servant sub-tab rendered no combo cards",
  );
  ok(
    !bucket.consoleErrors.some((t) => /DataCloneError/i.test(t)) &&
      !bucket.pageErrors.some((t) => /DataCloneError/i.test(t)),
    "cefilter: DataCloneError thrown on the cold Servant sub-tab refresh",
  );

  /* ---- Bond Calculator: a cold reload onto the bond tab paints the saved quest/tier pills and marks
     the party grid hydrated, with no leftover pre-hydration cloak. ---- */
  await page.evaluate(() => {
    localStorage.setItem("fgo_active_tab", "bond");
    localStorage.setItem(
      "fgo_bond_calculator_data",
      JSON.stringify({ questMain: "rb", raidTier: "+", raidAp: 30, raidRecLv: 80, _v: 1 }),
    );
  });
  await page.reload({ waitUntil: "domcontentloaded" });
  await page.waitForSelector("#main-content");
  ok(
    await waitFor(page, () => !document.documentElement.hasAttribute("data-pre-hydrate")),
    "bond: data-pre-hydrate was not cleared after the cold reload",
  );
  ok(
    await waitFor(
      page,
      () => document.querySelector("#bondQuestTabs .bond-quest-tab-btn.active")?.dataset.questFamily === "rb",
    ),
    "bond: cold reload did not paint the saved Raid quest tab",
  );
  ok(
    await waitFor(page, () => document.querySelector("#raidTierPills .bond-tier-pill.active")?.dataset.value === "+"),
    "bond: cold reload did not paint the saved + tier pill",
  );
  ok(
    await waitFor(page, () => document.getElementById("servantGrid")?.dataset.hydrated === "1"),
    "bond: #servantGrid never hydrated after the cold reload",
  );
  /* The saved quest must paint its computed bond with visible text: the pre-hydration cloak hides the
     SSR default until hydration swaps in the real value and clears `data-pre-hydrate`. */
  ok(
    await waitFor(page, () => document.getElementById("bondSummaryBond")?.textContent?.trim() === "1,956"),
    "bond: cold reload did not show the saved raid quest's computed bond (1,956)",
  );
  const bondCloak = await page.evaluate(() => {
    const el = document.getElementById("bondSummaryBond");
    return el ? getComputedStyle(el).color : "missing";
  });
  ok(
    bondCloak !== "missing" && bondCloak !== "rgba(0, 0, 0, 0)",
    `bond: #bondSummaryBond text is still transparent after load ("${bondCloak}")`,
  );
}

/* ---------------------------------------------------------------- telemetry */

function dirBytes(dir, filter) {
  let total = 0;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) total += dirBytes(full, filter);
    else if (!filter || filter(entry.name)) total += fs.statSync(full).size;
  }
  return total;
}

async function domCounters(page) {
  const client = await page.createCDPSession();
  /* The DOM counter includes detached trees still awaiting GC, so collect first or the "closed"
     number is noise from virtualised grids and torn-down modals. */
  await client.send("HeapProfiler.collectGarbage").catch(() => {});
  const dom = await client.send("Memory.getDOMCounters");
  await client.send("Performance.enable");
  const { metrics } = await client.send("Performance.getMetrics");
  const find = (name) => metrics.find((m) => m.name === name)?.value ?? 0;
  await client.detach();
  return { nodes: dom.nodes, jsHeapMB: find("JSHeapUsedSize") / 1e6 };
}

/* ---------------------------------------------------------------- main */

const argUrl = process.argv.slice(2).find((a) => !a.startsWith("--"));
let baseUrl = argUrl;
let server = null;
if (!baseUrl) {
  server = createStaticServer();
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}${BASE}/`;
}

if (!fs.existsSync(path.join(DIST, "index.html"))) {
  process.stderr.write("dist/index.html is missing — run npm run build first\n");
  process.exit(1);
}

checkPrerenderedShell();

const browser = await puppeteer.launch({ headless: true, args: ["--no-sandbox", "--disable-gpu"] });
try {
  await checkColdServantInfo(browser, baseUrl);
  await checkColdServantSelectPager(browser, baseUrl);
  await checkColdEventComboSkeleton(browser, baseUrl);
  await checkBondDragSwap(browser, baseUrl);
  const clsByViewport = {};
  for (const [w, h] of [
    [390, 844],
    [1280, 800],
    [1600, 900],
  ]) {
    const { boot, after } = await measureCls(browser, baseUrl, w, h);
    clsByViewport[`${w}x${h}`] = Number(after.toFixed(5));
    ok(after <= 0.001, `CLS at ${w}x${h} is ${after.toFixed(5)} (max 0.001); boot was ${boot.toFixed(5)}`);
  }

  const page = await loadPage(browser, baseUrl, 1280, 800);
  const bootCounters = await domCounters(page);
  await runSuite(page);

  for (const [w, h] of [
    [390, 844],
    [1600, 900],
  ]) {
    await checkThaiSmoke(browser, baseUrl, w, h);
  }

  // Close everything, then re-measure: every modal uses {#if}, so closed means zero nodes.
  await page.evaluate(() => {
    document.querySelectorAll(".servant-modal.open").forEach((el) => {
      const close = el.querySelector(".servant-modal-close");
      if (close) close.click();
    });
  });
  await switchTab(page, "servantinfo");
  await sleep(800);
  const closedCounters = await domCounters(page);
  const openModals = await page.evaluate(() => document.querySelectorAll(".servant-modal.open").length);
  ok(openModals === 0, `after closing: ${openModals} modal(s) still mounted`);

  ok(bucket.consoleErrors.length === 0, `console errors: ${bucket.consoleErrors.slice(0, 3).join(" | ")}`);
  ok(bucket.pageErrors.length === 0, `page errors: ${bucket.pageErrors.slice(0, 3).join(" | ")}`);
  ok(bucket.csp.length === 0, `CSP violations: ${JSON.stringify(bucket.csp.slice(0, 3))}`);
  ok(bucket.failedRequests.length === 0, `failed requests: ${bucket.failedRequests.slice(0, 3).join(" | ")}`);
  ok(bucket.badResponses.length === 0, `HTTP >=400 responses: ${bucket.badResponses.slice(0, 3).join(" | ")}`);

  const workerMsgs = [...bucket.workerMessages, ...(await page.evaluate(() => window.__workerMessages || []))];
  ok(
    workerMsgs.some((m) => m.url.includes("combo-worker") && m.type === "result"),
    "the CE combo worker ran in a real Worker and returned a result",
  );
  ok(
    workerMsgs.some((m) => m.url.includes("event-shop-worker") && m.type === "result"),
    "the event-shop worker ran in a real Worker and returned a result",
  );
  ok(bucket.workerWarnings.length === 0, `worker warnings: ${bucket.workerWarnings.slice(0, 3).join(" | ")}`);

  const telemetry = {
    bootNodes: bootCounters.nodes,
    afterAllTabsAndModalsClosedNodes: closedCounters.nodes,
    bootJsHeapMB: Number(bootCounters.jsHeapMB.toFixed(2)),
    afterClosedJsHeapMB: Number(closedCounters.jsHeapMB.toFixed(2)),
    distTotalJsBytes: dirBytes(DIST, (n) => n.endsWith(".js")),
    distIndexHtmlBytes: fs.statSync(path.join(DIST, "index.html")).size,
    clsByViewport,
  };

  await page.close();
  for (const n of notes) console.log(`NOTE: ${n}`);
  console.log(`TELEMETRY ${JSON.stringify(telemetry)}`);
  if (errors.length) {
    for (const e of errors) console.log(`[ERROR] ${e}`);
    console.log(`\nFAILED with ${errors.length} error(s)`);
    process.exitCode = 1;
  } else {
    console.log("SUCCESS: all render checks passed");
  }
} finally {
  await browser.close();
  if (server) await new Promise((resolve) => server.close(resolve));
}
