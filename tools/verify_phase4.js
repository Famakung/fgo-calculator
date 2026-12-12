#!/usr/bin/env node
/**
 * tools/verify_phase4.js
 *
 * Phase 4 exit-gate browser verification for the Svelte 5 Bond Calculator tab.
 * Runs headless Chromium against the PRODUCTION static build served at
 * http://localhost:3000/fgo-calculator/ (start `npm run preview` first, after `npm run build`).
 *
 * Checks (plan §Step 4.4):
 *   - 0 console errors, 0 page errors, 0 CSP violations, 0 failed asset requests.
 *   - Quest family tabs fq -> rb -> gd -> fq move <html data-bond-quest>, show the matching panel
 *     and repaint #bondSummaryAp / #bondSummaryRecLv / #bondSummaryBond.
 *   - Tier pills and Grand Duel class/diff pills update the summary live.
 *   - #servantModal opens from an empty slot; a plain servant picks in one click; a servant with
 *     ascensions stacks #ascensionModal on top and only closes after the ascension is chosen.
 *   - #ceModal picks a normal CE; a grouped CE opens #ceSubModal (Escape #1 closes the sub, Escape #2
 *     closes the parent).
 *   - #bondCalculateBtn renders #bondResults with cards and a non-zero run count.
 *   - Reload restores quest, slots, bond needed and CEs from fgo_bond_calculator_data.
 *   - Grand Duel exposes #slotGrand_0 and allows two essences.
 *   - EN <-> TH toggle repaints servant/CE names.
 *
 * Exits 1 with one line per failed check.
 */

import puppeteer from "puppeteer";

const BASE = "http://localhost:3000/fgo-calculator/";
const STORAGE_KEY = "fgo_bond_calculator_data";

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

async function openBond() {
  await page.evaluate(() => document.querySelector('.tab-btn[data-tab="bond"]').click());
  /* `data-bond-quest` lands in `bondState.init()`, which runs after the servant/CE data load. */
  await page.waitForFunction(
    () =>
      document.getElementById("maxApInput") &&
      document.querySelectorAll("#servantGrid .servant-slot").length === 6 &&
      !!document.documentElement.dataset.bondQuest,
    { timeout: 15000 },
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

async function pickFirst(gridSelector) {
  await page.evaluate((s) => {
    const item = document.querySelector(`${s} .servant-picker-item`);
    if (!item) throw new Error(`no item in ${s}`);
    item.click();
  }, gridSelector);
}

const questState = () =>
  page.evaluate(() => ({
    attr: document.documentElement.dataset.bondQuest,
    panels: Object.fromEntries(
      [...document.querySelectorAll(".bond-quest-panel")].map((p) => [p.dataset.questPanel, getComputedStyle(p).display]),
    ),
    ap: document.getElementById("bondSummaryAp").textContent.trim(),
    rec: document.getElementById("bondSummaryRecLv").textContent.trim(),
    bond: document.getElementById("bondSummaryBond").textContent.trim(),
  }));

const slotInfo = (i) =>
  page.evaluate((idx) => {
    const slot = document.querySelector(`.servant-slot[data-slot-index="${idx}"]`);
    if (!slot) return null;
    return {
      name: slot.querySelector(".servant-slot-name")?.textContent.trim() ?? null,
      bondValue: document.getElementById(`slotBond_${idx}`)?.value ?? null,
      ceChips: [...slot.querySelectorAll(".ce-chip:not(.ce-chip--add)")].map((c) => c.getAttribute("title") || ""),
      addChips: slot.querySelectorAll(".ce-chip--add").length,
      hasGrand: !!document.getElementById(`slotGrand_${idx}`),
    };
  }, i);

try {
  /* ============================================================
     SUITE A: quest family tabs + panels + summary
     ============================================================ */
  console.log("\n=== A: quest family tabs ===");
  await reset();
  await openBond();

  const aFq = await questState();
  assert(aFq.attr === "fq", `A mount sets data-bond-quest=fq (got ${aFq.attr})`);
  assert(
    aFq.panels.fq !== "none" && aFq.panels.rb === "none" && aFq.panels.gd === "none",
    `A only the fq panel is shown (got ${JSON.stringify(aFq.panels)})`,
  );
  assert(aFq.ap === "22" && aFq.bond === "855", `A fq summary AP 22 / Bond 855 (got ${aFq.ap}/${aFq.bond})`);

  await click('.bond-quest-tab-btn[data-quest-family="rb"]');
  const aRb = await questState();
  assert(aRb.attr === "rb", `A rb sets data-bond-quest=rb (got ${aRb.attr})`);
  assert(
    aRb.panels.rb !== "none" && aRb.panels.fq === "none" && aRb.panels.gd === "none",
    `A only the rb panel is shown (got ${JSON.stringify(aRb.panels)})`,
  );
  assert(aRb.ap === "40", `A rb summary AP 40 (got ${aRb.ap})`);

  await click('.bond-quest-tab-btn[data-quest-family="gd"]');
  const aGd = await questState();
  assert(aGd.attr === "gd", `A gd sets data-bond-quest=gd (got ${aGd.attr})`);
  assert(
    aGd.panels.gd !== "none" && aGd.panels.fq === "none" && aGd.panels.rb === "none",
    `A only the gd panel is shown (got ${JSON.stringify(aGd.panels)})`,
  );
  assert(aGd.rec === "100" && aGd.bond === "3,164", `A gd default diff Lv.100 / 3,164 (got ${aGd.rec}/${aGd.bond})`);

  await click('.bond-quest-tab-btn[data-quest-family="fq"]');
  const aBack = await questState();
  assert(aBack.attr === "fq" && aBack.panels.fq !== "none", `A gd -> fq returns to the free panel (got ${aBack.attr})`);

  /* ============================================================
     SUITE B: pills update the summary live
     ============================================================ */
  console.log("\n=== B: tier / grand pills ===");
  const bBefore = await questState();
  await click('#freeQuestTierPills .bond-tier-pill[data-value="+++"]');
  const bTier = await questState();
  assert(
    Number(bTier.bond.replace(/,/g, "")) > Number(bBefore.bond.replace(/,/g, "")),
    `B free tier pill raises Bond/Run (${bBefore.bond} -> ${bTier.bond})`,
  );

  await click('.bond-quest-tab-btn[data-quest-family="gd"]');
  const cBefore = await questState();
  await click('#bondGrandDiffPills .bond-tier-pill[data-value="9"]');
  const cAfter = await questState();
  assert(
    cBefore.rec === "100" && cAfter.rec === "120\u2605\u2605\u2605" && cAfter.bond === "5,436",
    `B grand diff pill updates REC Lv. + Bond (${cBefore.rec}/${cBefore.bond} -> ${cAfter.rec}/${cAfter.bond})`,
  );
  await page.evaluate(() => {
    const sel = document.getElementById("bondGrandClassSelect");
    sel.value = "0100";
    sel.dispatchEvent(new Event("change", { bubbles: true }));
  });
  const cClass = await questState();
  assert(
    cClass.rec === "120\u2605\u2605\u2605" && cClass.bond === "5,436",
    `B grand class select keeps the summary coherent (${cClass.rec}/${cClass.bond})`,
  );

  /* ============================================================
     SUITE C: servant picker (plain + ascension)
     ============================================================ */
  console.log("\n=== C: servant picker ===");
  await click('.bond-quest-tab-btn[data-quest-family="fq"]');
  await click('.servant-slot[data-slot-index="0"].servant-add-slot');
  await page.waitForFunction(() => !!document.getElementById("servantModal"), { timeout: 8000 });
  const cOpen = await page.evaluate(() => ({
    modal: !!document.getElementById("servantModal"),
    grid: !!document.getElementById("servantPickerGrid"),
  }));
  assert(cOpen.modal && cOpen.grid, "C empty slot opens #servantModal with #servantPickerGrid");

  await setInput("#servantPickerSearch", "100100");
  await sleep(400);
  await pickFirst("#servantPickerGrid");
  await page.waitForFunction(() => !document.getElementById("servantModal"), { timeout: 8000 });
  const cPlain = await slotInfo(0);
  assert(
    !cPlain.hasGrand && cPlain.name && cPlain.name.length > 0,
    `C plain servant set in slot 0 without an ascension modal (name=${cPlain.name})`,
  );
  assert(cPlain.bondValue !== null && Number(cPlain.bondValue) > 0, `C bond needed seeded (got ${cPlain.bondValue})`);

  await click('.servant-slot[data-slot-index="1"].servant-add-slot');
  await page.waitForFunction(() => !!document.getElementById("servantModal"), { timeout: 8000 });
  await setInput("#servantPickerSearch", "306000");
  await sleep(400);
  await pickFirst("#servantPickerGrid");
  await page.waitForFunction(() => !!document.getElementById("ascensionModal"), { timeout: 8000 });
  const cStack = await page.evaluate(() => ({
    asc: !!document.getElementById("ascensionModal"),
    svt: !!document.getElementById("servantModal"),
    options: document.querySelectorAll("#ascensionPickerGrid .servant-picker-item").length,
  }));
  assert(cStack.asc && cStack.svt, "C ascension servant stacks #ascensionModal over #servantModal");
  assert(cStack.options >= 2, `C ascension grid lists the options (got ${cStack.options})`);
  await pickFirst("#ascensionPickerGrid");
  await page.waitForFunction(
    () => !document.getElementById("ascensionModal") && !document.getElementById("servantModal"),
    { timeout: 8000 },
  );
  const cAsc = await slotInfo(1);
  assert(cAsc.name && cAsc.name.length > 0, `C ascension pick sets slot 1 (name=${cAsc.name})`);

  /* ============================================================
     SUITE D: CE picker (normal + grouped + Escape stack)
     ============================================================ */
  console.log("\n=== D: CE picker ===");
  await click('.servant-slot[data-slot-index="0"] .ce-chip--add');
  await page.waitForFunction(() => !!document.getElementById("ceModal"), { timeout: 8000 });
  assert(
    await page.evaluate(() => !!document.getElementById("cePickerGrid")),
    "D .ce-chip--add opens #ceModal with #cePickerGrid",
  );
  await setInput('#ceModal .search-filter', "9401970");
  await sleep(400);
  await pickFirst("#cePickerGrid");
  await page.waitForFunction(() => !document.getElementById("ceModal"), { timeout: 8000 });
  const dNormal = await slotInfo(0);
  assert(
    dNormal.ceChips.length === 1 && /Chaldea Lunchtime/.test(dNormal.ceChips[0]),
    `D normal CE equipped (chips=${JSON.stringify(dNormal.ceChips)})`,
  );

  await click('.servant-slot[data-slot-index="0"] .ce-chip:not(.ce-chip--add)');
  await page.waitForFunction(() => !!document.getElementById("ceModal"), { timeout: 8000 });
  await setInput('#ceModal .search-filter', "9308100");
  await sleep(400);
  await pickFirst("#cePickerGrid");
  await page.waitForFunction(() => !!document.getElementById("ceSubModal"), { timeout: 8000 });
  const dSub = await page.evaluate(() => ({
    sub: !!document.getElementById("ceSubModal"),
    parent: !!document.getElementById("ceModal"),
    title: document.getElementById("ceSubModalTitle")?.textContent.trim() ?? null,
  }));
  assert(dSub.sub && dSub.parent, `D grouped CE stacks #ceSubModal over #ceModal (title=${dSub.title})`);

  await page.keyboard.press("Escape");
  await page.waitForFunction(() => !document.getElementById("ceSubModal"), { timeout: 8000 });
  assert(
    await page.evaluate(() => !!document.getElementById("ceModal")),
    "D Escape #1 closes #ceSubModal, #ceModal stays open",
  );
  await page.keyboard.press("Escape");
  await page.waitForFunction(() => !document.getElementById("ceModal"), { timeout: 8000 });
  assert(true, "D Escape #2 closes #ceModal");

  await click('.servant-slot[data-slot-index="0"] .ce-chip:not(.ce-chip--add)');
  await page.waitForFunction(() => !!document.getElementById("ceModal"), { timeout: 8000 });
  await setInput('#ceModal .search-filter', "9308100");
  await sleep(400);
  await pickFirst("#cePickerGrid");
  await page.waitForFunction(() => !!document.getElementById("ceSubModal"), { timeout: 8000 });
  await pickFirst("#ceSubPickerGrid");
  await page.waitForFunction(
    () => !document.getElementById("ceSubModal") && !document.getElementById("ceModal"),
    { timeout: 8000 },
  );
  const dGrouped = await slotInfo(0);
  assert(
    dGrouped.ceChips.length === 1 && /Saber/.test(dGrouped.ceChips[0]),
    `D grouped CE option equipped (chips=${JSON.stringify(dGrouped.ceChips)})`,
  );

  /* ============================================================
     SUITE E: calculate
     ============================================================ */
  console.log("\n=== E: calculate ===");
  await setInput("#slotBond_0", "2000");
  await setInput("#slotBond_1", "2000");
  await setInput("#teapotCountInput", "1");
  await click("#teapotToggle");
  await click("#bondCalculateBtn");
  await page.waitForFunction(
    () => document.getElementById("bondResults")?.classList.contains("visible"),
    { timeout: 8000 },
  );
  const eRes = await page.evaluate(() => {
    const cards = [...document.querySelectorAll("#bondResultContent .bond-result-servant-card")];
    return {
      visible: document.getElementById("bondResults").classList.contains("visible"),
      cards: cards.length,
      runs: cards.map((c) => c.querySelector(".bond-result-runs")?.textContent.trim() ?? null),
      ap: cards.map((c) => c.querySelector(".bond-result-ap")?.textContent.trim() ?? null),
    };
  });
  assert(eRes.visible, "E #bondResults is visible after Calculate");
  assert(eRes.cards >= 2, `E a result card per priced servant (got ${eRes.cards})`);
  assert(
    eRes.runs.every((r) => r && /^\d+ runs?$/.test(r) && Number(r.split(" ")[0]) > 0),
    `E every card has a non-zero run count (got ${JSON.stringify(eRes.runs)})`,
  );

  /* ============================================================
     SUITE F: reload restores saved state
     ============================================================ */
  console.log("\n=== F: persistence across reload ===");
  const savedRaw = await page.evaluate((k) => localStorage.getItem(k), STORAGE_KEY);
  assert(!!savedRaw, "F fgo_bond_calculator_data is written");
  const saved = JSON.parse(savedRaw);
  assert(
    saved.questMain === "fq" && Array.isArray(saved.slots) && saved.slots.length === 6,
    `F saved payload shape (questMain=${saved.questMain}, slots=${saved.slots?.length})`,
  );
  assert(
    saved.slots[0].bondNeeded === 2000 && saved.slots[0].servantId === "100100",
    `F saved slot 0 (servantId=${saved.slots[0].servantId}, bondNeeded=${saved.slots[0].bondNeeded})`,
  );

  await page.goto(BASE, { waitUntil: "networkidle0" });
  await openBond();
  const fReload = await page.evaluate(() => ({
    attr: document.documentElement.dataset.bondQuest,
    teapot: document.getElementById("teapotToggle")?.checked ?? null,
    count: document.getElementById("teapotCountInput")?.value ?? null,
  }));
  const fSlot0 = await slotInfo(0);
  const fSlot1 = await slotInfo(1);
  assert(fReload.attr === "fq", `F reload restores quest family (got ${fReload.attr})`);
  assert(fSlot0.name && fSlot0.bondValue === "2000", `F reload restores slot 0 (name=${fSlot0.name}, bond=${fSlot0.bondValue})`);
  assert(fSlot1.name && fSlot1.name.length > 0, `F reload restores slot 1 (name=${fSlot1.name})`);
  assert(
    fSlot0.ceChips.length === 1 && /Saber/.test(fSlot0.ceChips[0]),
    `F reload restores the grouped CE (chips=${JSON.stringify(fSlot0.ceChips)})`,
  );
  assert(fReload.teapot === true && fReload.count === "1", `F reload restores teapot (on=${fReload.teapot}, count=${fReload.count})`);

  /* ============================================================
     SUITE G: Grand Duel class lock + two essences
     ============================================================ */
  console.log("\n=== G: Grand Duel ===");
  await click('.bond-quest-tab-btn[data-quest-family="gd"]');
  await click('.servant-slot[data-slot-index="0"].servant-add-slot');
  await page.waitForFunction(() => !!document.getElementById("servantModal"), { timeout: 8000 });
  await setInput("#servantPickerSearch", "100100");
  await sleep(400);
  await pickFirst("#servantPickerGrid");
  await page.waitForFunction(() => !document.getElementById("servantModal"), { timeout: 8000 });
  const gBefore = await slotInfo(0);
  assert(gBefore.hasGrand, "G Grand Duel shows #slotGrand_0");
  assert(gBefore.addChips === 1, `G one essence slot before ticking Grand (got ${gBefore.addChips})`);
  await click("#slotGrand_0");
  const gAfter = await slotInfo(0);
  assert(
    (await page.evaluate(() => document.getElementById("slotGrand_0").checked)) === true,
    "G #slotGrand_0 ticks",
  );
  assert(gAfter.addChips === 2, `G Grand Servant opens a second essence slot (got ${gAfter.addChips})`);

  await click('.servant-slot[data-slot-index="0"] .ce-chip--add');
  await page.waitForFunction(() => !!document.getElementById("ceModal"), { timeout: 8000 });
  await setInput('#ceModal .search-filter', "9401970");
  await sleep(400);
  await pickFirst("#cePickerGrid");
  await page.waitForFunction(() => !document.getElementById("ceModal"), { timeout: 8000 });
  const gCe = await slotInfo(0);
  assert(
    gCe.ceChips.length === 1 && gCe.addChips === 1,
    `G first of two essences equipped (chips=${gCe.ceChips.length}, adds=${gCe.addChips})`,
  );

  /* ============================================================
     SUITE H: EN <-> TH locale repaint
     ============================================================ */
  console.log("\n=== H: locale toggle ===");
  const hEn = (await slotInfo(0)).name;
  await click('#langToggle [data-lang-btn="th"]');
  await page.waitForFunction(
    (en) => {
      const el = document.querySelector('.servant-slot[data-slot-index="0"] .servant-slot-name');
      return document.documentElement.dataset.lang === "th" && el && el.textContent.trim() !== en;
    },
    { timeout: 10000 },
    hEn,
  );
  const hTh = (await slotInfo(0)).name;
  assert(hTh !== hEn, `H TH toggle repaints the servant name (${hEn} -> ${hTh})`);
  await click('#langToggle [data-lang-btn="en"]');
  await page.waitForFunction(
    (th) => {
      const el = document.querySelector('.servant-slot[data-slot-index="0"] .servant-slot-name');
      return document.documentElement.dataset.lang === "en" && el && el.textContent.trim() !== th;
    },
    { timeout: 10000 },
    hTh,
  );
  assert((await slotInfo(0)).name === hEn, "H EN toggle restores the English name");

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
console.log(`PHASE 4 VERIFY: passed=${passed} failed=${failures.length}`);
console.log("============================================================");
if (failures.length > 0) {
  failures.forEach((f) => console.error(`  - ${f}`));
  process.exit(1);
}
console.log("PHASE 4 VERIFY: PASSED");
process.exit(0);
