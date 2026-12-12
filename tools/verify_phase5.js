#!/usr/bin/env node
/**
 * tools/verify_phase5.js
 *
 * Phase 5 exit-gate browser verification for the Svelte 5 Event Shop Calculator tab.
 * Runs headless Chromium against the PRODUCTION static build served at
 * http://localhost:3000/fgo-calculator/ (start `npm run preview` first, after `npm run build`).
 *
 * Checks (plan §Step 4.4):
 *   - 0 console errors, 0 page errors, 0 CSP violations, 0 failed asset requests.
 *   - #tab-event mounts the tab: #eventServerSelect / #eventSelect populate with synced events,
 *     #farmGrid swaps the .farm-card--pre skeletons for real currency/combo cards, #materialsGrid
 *     fills the three tier cards.
 *   - #bronzeNeed opens #eventShopModal with .eshop-item rows; Select All + OK close and unmount the
 *     modal and raise #bronzeNeed above 0.
 *   - Held / bonus CE / CE equip limit edits + #calculateBtn render #results.visible with farm cards.
 *   - Reload restores server, event, requires and held from fgo_event_shop_data.
 *   - Server and event switches update the cards and hide the stale #results.
 *   - #questTypeSelect toggles free <-> raid on an event with raids.
 *   - A changelog new_event row switches to the tab and selects that exact server & event.
 *   - EN <-> TH toggle on the tab stays error-free.
 *
 * Exits 1 with one line per failed check.
 */

import puppeteer from "puppeteer";

const BASE = "http://localhost:3000/fgo-calculator/";
const STORAGE_KEY = "fgo_event_shop_data";
const JP_EVENT = "80639";
const NA_FIRST_EVENT = "80506";
const NA_SECOND_EVENT = "80494";

const failures = [];
let passed = 0;
function assert(condition, message) {
  if (condition) {
    passed += 1;
    console.log(`  \u2705 PASS: ${message}`);
  } else {
    failures.push(message);
    console.error(`  \u274c FAIL: ${message}`);
  }
}

const browser = await puppeteer.launch({ headless: true, args: ["--no-sandbox", "--disable-setuid-sandbox"] });
const page = await browser.newPage();
await page.setViewport({ width: 1100, height: 900 });

const consoleErrors = [];
const pageErrors = [];
const failedRequests = [];
page.on("console", (m) => {
  if (m.type() === "error") consoleErrors.push(m.text());
});
page.on("pageerror", (e) => pageErrors.push(e.message));
page.on("requestfailed", (r) => failedRequests.push(`${r.url()} :: ${r.failure()?.errorText}`));
await page.evaluateOnNewDocument(() => {
  window.__cspViolations = [];
  document.addEventListener("securitypolicyviolation", (e) => {
    window.__cspViolations.push(`${e.violatedDirective} :: ${e.blockedURI}`);
  });
});

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function reset() {
  await page.goto(BASE, { waitUntil: "networkidle0" });
  await page.evaluate(async () => {
    localStorage.clear();
    sessionStorage.clear();
    if (window.caches) {
      for (const k of await caches.keys()) await caches.delete(k);
    }
    if (navigator.serviceWorker) {
      for (const r of await navigator.serviceWorker.getRegistrations()) await r.unregister();
    }
  });
  await page.goto(BASE, { waitUntil: "networkidle0" });
}

async function openEvent() {
  await page.evaluate(() => document.querySelector('.tab-btn[data-tab="event"]').click());
  await page.waitForFunction(
    () =>
      document.getElementById("panel-event")?.classList.contains("active") &&
      document.getElementById("eventSelect")?.options.length > 0 &&
      document.getElementById("farmGrid")?.querySelector(".farm-card:not(.farm-card--pre)") &&
      document.querySelectorAll("#materialsGrid .material-card").length === 3,
    { timeout: 20000 },
  );
}

async function click(selector) {
  await page.evaluate((s) => {
    const el = document.querySelector(s);
    if (!el) throw new Error(`missing element ${s}`);
    el.click();
  }, selector);
}

async function setInput(selector, value, events = ["input", "change"]) {
  await page.evaluate(
    ([s, v, evs]) => {
      const el = document.querySelector(s);
      if (!el) throw new Error(`missing input ${s}`);
      el.value = String(v);
      for (const name of evs) el.dispatchEvent(new Event(name, { bubbles: true }));
    },
    [selector, value, events],
  );
}

async function setSelect(selector, value) {
  await page.evaluate(
    ([s, v]) => {
      const el = document.querySelector(s);
      if (!el) throw new Error(`missing select ${s}`);
      el.value = String(v);
      el.dispatchEvent(new Event("change", { bubbles: true }));
    },
    [selector, value],
  );
}

const gridState = () =>
  page.evaluate(() => ({
    server: document.getElementById("eventServerSelect")?.value ?? null,
    serverOptions: document.getElementById("eventServerSelect")?.options.length ?? 0,
    event: document.getElementById("eventSelect")?.value ?? null,
    eventOptions: document.getElementById("eventSelect")?.options.length ?? 0,
    questType: document.getElementById("questTypeSelect")?.value ?? null,
    questTypeDisabled: document.getElementById("questTypeSelect")?.disabled ?? null,
    preCards: document.querySelectorAll("#farmGrid .farm-card--pre").length,
    realCards: document.querySelectorAll("#farmGrid .farm-card:not(.farm-card--pre)").length,
    tierNames: [...document.querySelectorAll("#materialsGrid .material-card .farm-quest-name-text")].map((el) =>
      el.textContent.trim(),
    ),
    bonusCes: document.querySelectorAll("#bonusCeGrid .bonus-ce-card").length,
    combo: document.documentElement.getAttribute("data-event-combo"),
  }));

try {
  /* ============================================================
     SUITE A: tab mounts and the cards populate
     ============================================================ */
  console.log("\n=== A: tab mount + cards ===");
  await reset();
  await openEvent();

  const a = await gridState();
  assert(a.server === "JP" && a.serverOptions === 5, `A server select defaults to JP with 5 options (got ${a.server}/${a.serverOptions})`);
  assert(a.event === JP_EVENT && a.eventOptions > 0, `A event select lists the JP events (got ${a.event}, ${a.eventOptions} options)`);
  assert(a.preCards === 0 && a.realCards >= 3, `A #farmGrid replaces the skeletons (pre=${a.preCards}, real=${a.realCards})`);
  assert(
    a.tierNames.length === 3 && a.tierNames.every((n) => n.length > 0),
    `A #materialsGrid tier cards have names (got ${JSON.stringify(a.tierNames)})`,
  );
  assert(a.bonusCes === 3, `A #bonusCeGrid lists the event's bonus CEs (got ${a.bonusCes})`);
  assert(a.questTypeDisabled === false, "A #questTypeSelect is enabled for an event with raids");

  /* ============================================================
     SUITE B: shop-items modal (Required -> Select All -> OK)
     ============================================================ */
  console.log("\n=== B: shop-items modal ===");
  await click("#bronzeNeed");
  await page.waitForFunction(() => !!document.getElementById("eventShopModal"), { timeout: 8000 });
  const bOpen = await page.evaluate(() => ({
    modal: !!document.getElementById("eventShopModal"),
    items: document.querySelectorAll("#eventShopModalList .eshop-item").length,
  }));
  assert(bOpen.modal && bOpen.items > 0, `B #bronzeNeed opens #eventShopModal with rows (got ${bOpen.items})`);

  await click("#eventShopModalSelectAllBtn");
  await click("#eventShopModalOkBtn");
  await page.waitForFunction(() => !document.getElementById("eventShopModal"), { timeout: 8000 });
  const bNeed = await page.evaluate(() => Number(document.getElementById("bronzeNeed").value));
  assert(bNeed > 0, `B OK closes the modal and commits the required total (got ${bNeed})`);

  /* ============================================================
     SUITE C: held / CE / equip limit -> calculate
     ============================================================ */
  console.log("\n=== C: calculate ===");
  await setInput("#bronzeHave", "5");
  await setInput("#bonusCe_9409680_lb", "1");
  await setInput("#ceBonusEquipInput", "3");
  await click("#calculateBtn");
  await page.waitForFunction(() => document.getElementById("results")?.classList.contains("visible"), {
    timeout: 20000,
  });
  const c = await page.evaluate(() => {
    const runs = [...document.querySelectorAll("#results .farm-res-play-count")].map((el) => el.textContent.trim());
    return {
      visible: document.getElementById("results").classList.contains("visible"),
      plays: document.querySelectorAll("#results .farm-res-quests .farm-card").length,
      runs,
      empty: !!document.querySelector("#results .farm-res-empty"),
    };
  });
  assert(c.visible, "C #results becomes visible after Calculate");
  assert(c.plays >= 1, `C a farm card per recommended quest (got ${c.plays})`);
  assert(
    c.runs.some((r) => Number(String(r).replace(/,/g, "")) > 0),
    `C at least one non-zero run count (got ${JSON.stringify(c.runs)})`,
  );

  /* ============================================================
     SUITE D: persistence across reload
     ============================================================ */
  console.log("\n=== D: persistence across reload ===");
  const savedRaw = await page.evaluate((k) => localStorage.getItem(k), STORAGE_KEY);
  assert(!!savedRaw, "D fgo_event_shop_data is written");
  const saved = JSON.parse(savedRaw);
  assert(
    saved.selectedServer === "JP" && saved.selectedEventId === Number(JP_EVENT),
    `D saved server/event (got ${saved.selectedServer}/${saved.selectedEventId})`,
  );
  assert(
    Number(saved.plans?.[JP_EVENT]?.held?.["94164000"]) === 5,
    `D saved held figure (got ${saved.plans?.[JP_EVENT]?.held?.["94164000"]})`,
  );

  await page.goto(BASE, { waitUntil: "networkidle0" });
  await openEvent();
  const d = await page.evaluate(() => ({
    server: document.getElementById("eventServerSelect").value,
    event: document.getElementById("eventSelect").value,
    have: Number(document.getElementById("bronzeHave").value),
    need: Number(document.getElementById("bronzeNeed").value),
  }));
  assert(d.server === "JP" && d.event === JP_EVENT, `D reload restores server/event (got ${d.server}/${d.event})`);
  assert(d.have === 5 && d.need > 0, `D reload restores held + required (have=${d.have}, need=${d.need})`);

  /* ============================================================
     SUITE E: server / event switch hides stale results
     ============================================================ */
  console.log("\n=== E: server / event switch ===");
  await click("#calculateBtn");
  await page.waitForFunction(() => document.getElementById("results")?.classList.contains("visible"), {
    timeout: 20000,
  });
  await setSelect("#eventServerSelect", "NA");
  await page.waitForFunction(
    (id) => document.getElementById("eventSelect")?.value === id,
    { timeout: 20000 },
    NA_FIRST_EVENT,
  );
  const eServer = await page.evaluate(() => ({
    server: document.getElementById("eventServerSelect").value,
    event: document.getElementById("eventSelect").value,
    visible: document.getElementById("results").classList.contains("visible"),
  }));
  assert(eServer.server === "NA" && eServer.event === NA_FIRST_EVENT, `E server switch loads the NA list (got ${eServer.server}/${eServer.event})`);
  assert(eServer.visible === false, "E server switch hides the stale #results");

  await setSelect("#eventSelect", NA_SECOND_EVENT);
  await page.waitForFunction(
    (id) => document.getElementById("eventSelect")?.value === id,
    { timeout: 20000 },
    NA_SECOND_EVENT,
  );
  const eEvent = await page.evaluate(() => ({
    event: document.getElementById("eventSelect").value,
    realCards: document.querySelectorAll("#farmGrid .farm-card:not(.farm-card--pre)").length,
  }));
  assert(eEvent.event === NA_SECOND_EVENT, `E event switch selects the new event (got ${eEvent.event})`);
  assert(eEvent.realCards >= 1, `E event switch repaints #farmGrid (got ${eEvent.realCards} cards)`);

  /* ============================================================
     SUITE F: free <-> raid quest type
     ============================================================ */
  console.log("\n=== F: quest type toggle ===");
  await reset();
  await openEvent();
  await setSelect("#questTypeSelect", "raid");
  await page.waitForFunction(
    () => document.querySelector("#farmGrid .farm-raid-ended-row") && document.querySelector("#farmGrid select[id^='raidQuestSelect_']"),
    { timeout: 15000 },
  );
  const fRaid = await page.evaluate(() => ({
    questType: document.getElementById("questTypeSelect").value,
    raidCards: document.querySelectorAll("#farmGrid .farm-raid-ended-row").length,
  }));
  assert(fRaid.questType === "raid" && fRaid.raidCards >= 1, `F raid mode renders raid cards (got ${fRaid.raidCards})`);

  await setSelect("#questTypeSelect", "free");
  await page.waitForFunction(() => !document.querySelector("#farmGrid .farm-raid-ended-row"), { timeout: 15000 });
  const fFree = await page.evaluate(() => ({
    questType: document.getElementById("questTypeSelect").value,
    realCards: document.querySelectorAll("#farmGrid .farm-card:not(.farm-card--pre)").length,
  }));
  assert(fFree.questType === "free" && fFree.realCards >= 3, `F free mode restores the currency cards (got ${fFree.realCards})`);

  /* ============================================================
     SUITE G: changelog new_event navigation
     ============================================================ */
  console.log("\n=== G: changelog event navigation ===");
  await reset();
  await click("#changelogToggle");
  await page.waitForFunction(
    () => document.getElementById("changelogModal") && document.querySelectorAll(".changelog-row").length > 0,
    { timeout: 15000 },
  );
  const gRow = await page.evaluate(() => {
    const row = [...document.querySelectorAll(".changelog-row")].find((r) => r.querySelector(".changelog-badge--event"));
    if (!row) throw new Error("no new_event row in the changelog");
    const server = row.querySelector(".changelog-server-badge")?.textContent.trim() || null;
    row.click();
    return { server };
  });
  await page.waitForFunction(
    () => document.getElementById("panel-event")?.classList.contains("active") && !!document.getElementById("eventSelect"),
    { timeout: 20000 },
  );
  /* The tab mounts on the default JP event first; the pendingNav effect switches server/event
     asynchronously, so wait for the selects to catch up before reading them. */
  await page.waitForFunction((server) => document.getElementById("eventServerSelect")?.value === server, { timeout: 20000 }, gRow.server);
  const gSavedEvent = await page.evaluate((k) => JSON.parse(localStorage.getItem(k) || "{}").selectedEventId ?? null, STORAGE_KEY);
  await page.waitForFunction((id) => document.getElementById("eventSelect")?.value === id, { timeout: 20000 }, String(gSavedEvent));
  const gNav = await page.evaluate((k) => {
    const persisted = JSON.parse(localStorage.getItem(k) || "{}");
    return {
      modalGone: !document.getElementById("changelogModal"),
      server: document.getElementById("eventServerSelect").value,
      event: document.getElementById("eventSelect").value,
      savedServer: persisted.selectedServer ?? null,
      savedEvent: persisted.selectedEventId ?? null,
    };
  }, STORAGE_KEY);
  assert(gNav.modalGone, "G the changelog modal closes on an event row");
  assert(
    gNav.server === gRow.server && gNav.event === String(gNav.savedEvent),
    `G the tab selects that exact server & event (server=${gNav.server}, event=${gNav.event}, saved=${gNav.savedServer}/${gNav.savedEvent})`,
  );
  assert(gNav.savedServer === gRow.server, `G the selection is persisted (saved=${gNav.savedServer})`);

  /* ============================================================
     SUITE H: EN <-> TH locale toggle
     ============================================================ */
  console.log("\n=== H: locale toggle ===");
  await click('#langToggle [data-lang-btn="th"]');
  await page.waitForFunction(() => document.documentElement.dataset.lang === "th", { timeout: 10000 });
  await click('#langToggle [data-lang-btn="en"]');
  await page.waitForFunction(() => document.documentElement.dataset.lang === "en", { timeout: 10000 });
  assert(true, "H EN <-> TH toggle on the Event Shop tab stays error-free");

  /* ============================================================
     SUITE I: page health
     ============================================================ */
  console.log("\n=== I: page health ===");
  const csp = await page.evaluate(() => window.__cspViolations || []);
  assert(consoleErrors.length === 0, `I 0 console errors (got: ${consoleErrors.slice(0, 5).join(" | ") || "none"})`);
  assert(pageErrors.length === 0, `I 0 page errors (got: ${pageErrors.slice(0, 5).join(" | ") || "none"})`);
  assert(csp.length === 0, `I 0 CSP violations (got: ${csp.slice(0, 5).join(" | ") || "none"})`);
  assert(
    failedRequests.length === 0,
    `I 0 failed asset requests (got: ${failedRequests.slice(0, 5).join(" | ") || "none"})`,
  );
} finally {
  await browser.close();
}

console.log("\n============================================================");
console.log(`PHASE 5 VERIFY: passed=${passed} failed=${failures.length}`);
console.log("============================================================");
if (failures.length > 0) {
  failures.forEach((f) => console.error(`  - ${f}`));
  process.exit(1);
}
console.log("PHASE 5 VERIFY: PASSED");
process.exit(0);
