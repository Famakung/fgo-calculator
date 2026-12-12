#!/usr/bin/env node
/**
 * scripts/verify_render.js
 *
 * Renders the PRODUCTION build in a real browser and asserts the parts a static
 * check cannot see: the lazy tab modules actually load, the Bond Gain CE worker
 * actually computes, the critical CSS actually applies, the stale-version poller
 * is still in the page, and the saved sub-tab is correct from the first painted
 * frame (not merely after the module wakes up).
 *
 * Run it against `astro preview` only:
 *   npm run build
 *   npx astro preview
 *   node scripts/verify_render.js
 *
 * WARNING: the HMR dev server is not a valid target. It creates duplicate module
 * instances, so what it renders is not what ships (see the verify-fgo-ui skill).
 * Anything other than the preview build can pass here while the deployed site is
 * broken.
 *
 * Exits 1 with one `[ERROR] <check>` line per failed check.
 */

import puppeteer from "puppeteer";
import { SERVANT_DATA } from "../src/scripts/data/servants.js";
import { ServantSort } from "../src/scripts/servant-filters.js";

const url = process.argv[2] || "http://localhost:3000/fgo-calculator/";
const errors = [];

const browser = await puppeteer.launch({ headless: true, args: ["--no-sandbox"] });
try {
  const page = await browser.newPage();
  const pageErrors = [];
  page.on("pageerror", (e) => pageErrors.push(e.message));

  // Collect CSP violations from every document (the page reloads mid-run) via a
  // page binding so nothing is lost when a navigation replaces window state.
  const cspViolations = [];
  await page.exposeFunction("__reportCspViolation", (v) => cspViolations.push(v));
  await page.evaluateOnNewDocument(() => {
    const report = window.__reportCspViolation;
    window.addEventListener("securitypolicyviolation", (e) => {
      report({
        violatedDirective: e.violatedDirective,
        effectiveDirective: e.effectiveDirective,
        blockedURI: e.blockedURI,
        sourceFile: e.sourceFile,
        lineNumber: e.lineNumber,
        sample: e.sample,
      });
    });
  });

  // Wrap Worker before any app code runs, so the CE match results are visible
  // from outside the module that created it.
  await page.evaluateOnNewDocument(() => {
    const Native = self.Worker;
    self.__workerMessages = [];
    self.Worker = function (url, opts) {
      const w = new Native(url, opts);
      w.addEventListener("message", (e) => self.__workerMessages.push(e.data));
      return w;
    };
  });

  // Lazy chunks are asserted by response status, not by request: a request still
  // fires when the chunk 404s, which is precisely the failure being caught.
  // Record event-lazy from page load so either eager load (when event is the
  // saved active tab) or lazy load on tab click is captured.
  const servantInfoFetched = new Promise((resolve) => {
    page.on("response", (res) => {
      if (/servant-info-lazy/.test(res.url())) resolve(res.status());
    });
    setTimeout(() => resolve("never"), 20000).unref();
  });
  const eventFetched = new Promise((resolve) => {
    page.on("response", (res) => {
      if (/event-lazy/.test(res.url())) resolve(res.status());
    });
    setTimeout(() => resolve("never"), 20000).unref();
  });

  await page.goto(url, { waitUntil: "networkidle0" });

  // Critical CSS must have painted — an unstyled body keeps the default transparent background.
  const bodyBg = await page.evaluate(() => getComputedStyle(document.body).backgroundColor);
  if (bodyBg === "rgba(0, 0, 0, 0)") errors.push("body background is transparent: critical CSS did not apply");

  const hasRefreshChecker = await page.evaluate(() =>
    Array.from(document.scripts).some((s) => (s.textContent || "").includes("fgo_reloaded_build")),
  );
  if (!hasRefreshChecker) errors.push("no inline script contains fgo_reloaded_build: build-refresh checker is gone");

  // Servant Info tab is default: its lazy module loads on initial page load, renders servant cards, and opens/closes the detail modal.
  await page.click('.tab-btn[data-tab="servantinfo"]');
  const servantInfoStatus = await servantInfoFetched;
  let servantInfoCards = 0;
  try {
    await page.waitForFunction(
      () => document.querySelectorAll("#servantInfoResults > .servant-info-card").length > 0,
      { timeout: 15000 },
    );
    servantInfoCards = await page.evaluate(
      () => document.querySelectorAll("#servantInfoResults > .servant-info-card").length,
    );
  } catch {
    errors.push("servantinfo tab: #servantInfoResults never rendered any .servant-info-card");
  }
  console.log(
    `NOTE: servantinfo tab rendered ${servantInfoCards} card(s), servant-info-lazy responded ${servantInfoStatus}`,
  );
  if (servantInfoStatus !== 200) {
    errors.push(`servantinfo tab: servant-info-lazy was not fetched successfully (status ${servantInfoStatus})`);
  }
  if (servantInfoCards > 0) {
    await page.click("#servantInfoResults > .servant-info-card");
    try {
      await page.waitForFunction(
        () =>
          document.getElementById("servantInfoModal")?.classList.contains("open") &&
          document.querySelectorAll("#servantInfoModalBody > *").length > 0,
        { timeout: 15000 },
      );
    } catch {
      errors.push("servantinfo tab: clicking a card did not open #servantInfoModal with body content");
    }
    await page.click("#servantInfoModalClose");
    const closed = await page.evaluate(
      () => !document.getElementById("servantInfoModal")?.classList.contains("open"),
    );
    if (!closed) errors.push("servantinfo tab: #servantInfoModalClose did not close the detail modal");
  }

  // Bond tab must pull its lazy module and render its slots.
  const [bondRes] = await Promise.all([
    page.waitForResponse((r) => /bond-lazy/.test(r.url()), { timeout: 15000 }).catch(() => null),
    page.click('.tab-btn[data-tab="bond"]'),
  ]);
  let bondSlots = 0;
  try {
    await page.waitForFunction(() => document.querySelectorAll("#servantGrid > *").length > 0, { timeout: 15000 });
    bondSlots = await page.evaluate(() => document.querySelectorAll("#servantGrid > *").length);
  } catch {
    errors.push("bond tab: #servantGrid never rendered any children");
  }
  console.log(
    `NOTE: bond tab rendered ${bondSlots} grid children, bond-lazy responded ${bondRes ? bondRes.status() : "never"}`,
  );
  if (!bondRes || bondRes.status() !== 200) {
    errors.push(
      `bond tab: bond-lazy was not fetched successfully (status ${bondRes ? bondRes.status() : "no request"})`,
    );
  }

  // Event tab is lazily imported on first visit (or eagerly when saved as the
  // active tab), so the chunk has to actually come back: a 404 request would still be a request.
  await page.click(".tab-btn[data-tab=event]");
  const eventStatus = await eventFetched;
  const questRows = await page.evaluate(() => document.querySelectorAll("#questGrid > *").length);
  console.log(`NOTE: event tab shows ${questRows} quest-grid node(s), event-lazy responded ${eventStatus}`);
  if (eventStatus !== 200) errors.push(`event tab: event-lazy was not fetched successfully (status ${eventStatus})`);

  // Bond Gain CE tab: the results grid fills.
  await page.click('.tab-btn[data-tab="cefilter"]');
  let cards = 0;
  try {
    await page.waitForFunction(
      () => document.querySelectorAll("#cefilterResults > .cefilter-servant-card").length > 0,
      {
        timeout: 15000,
      },
    );
    cards = await page.evaluate(() => document.querySelectorAll("#cefilterResults > .cefilter-servant-card").length);
  } catch {
    errors.push("ce filter: #cefilterResults never filled with .cefilter-servant-card");
  }
  console.log(`NOTE: ${cards} Bond Gain CE card(s)`);
  if (cards === 0) errors.push("ce filter: #cefilterResults rendered 0 cards");

  /* The frozen card geometry: rows equalize by grid stretch, content stays flush to the top, every card edge
     carries 8px, the result card carries no 208px floor, and the tallest card of each row therefore shows
     exactly 8px under its last child. One grid rule is shared by `.grid`, `.bond-result-servant-grid` and
     `.cefilter-results-grid`, so an `align-items` added there leaks into the Bond tab's five grids — that is
     what failed review, and nothing in the repo pinned it. `padding`, `min-height` and `align-items` come from
     selector matching alone, so the two classes with no element on screen yet are read off a bare probe node
     mounted in its real parent and removed again. */
  const cardCss = await page.evaluate(async () => {
    const f = (n) => Math.round(n * 100) / 100;
    const box = (el) => {
      const cs = getComputedStyle(el);
      return { pad: [cs.paddingTop, cs.paddingRight, cs.paddingBottom, cs.paddingLeft].join(" "), minH: cs.minHeight };
    };
    // The grid repaints inside two frames, so read the rows only after them.
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    const grid = document.getElementById("cefilterResults");
    const cards = [...grid.querySelectorAll(":scope > .cefilter-servant-card")];
    const rows = {};
    cards.forEach((c) => (rows[Math.round(c.offsetTop)] = rows[Math.round(c.offsetTop)] || []).push(c));
    const mk = (cls, parent) => {
      const el = document.createElement("div");
      el.className = cls;
      parent.appendChild(el);
      return el;
    };
    const bondPanel = document.querySelector("#panel-bond .card-inner");
    const bondGridProbe = mk("bond-result-servant-grid", bondPanel);
    const bondCardProbe = mk("bond-result-servant-card", bondGridProbe);
    const comboGridProbe = mk("cefilter-combo-grid", document.getElementById("cefilterComboResults"));
    const comboProbe = mk("cefilter-servant-card cefilter-combo-card", comboGridProbe);
    const out = {
      ceGridAlign: getComputedStyle(grid).alignItems,
      gridAligns: [...document.querySelectorAll(".grid, .bond-result-servant-grid")].map((g) => ({
        id: g.id || null,
        align: getComputedStyle(g).alignItems,
      })),
      cePads: [...new Set(cards.map((c) => box(c).pad))],
      ceMinH: [...new Set(cards.map((c) => box(c).minH))],
      slotPads: [...new Set([...document.querySelectorAll(".servant-slot")].map((s) => box(s).pad))],
      bondCardPad: box(bondCardProbe).pad,
      bondGridAlign: getComputedStyle(bondGridProbe).alignItems,
      comboPad: box(comboProbe).pad,
      comboMinH: getComputedStyle(comboProbe).minHeight,
      rows: Object.entries(rows).map(([top, list]) => {
        // Stretch makes every card in a row the same height, so the row's driver is the card whose own
        // content (children + margins + padding + border) equals that height — the one with no free space.
        const natural = (c) => {
          const kcs = getComputedStyle(c);
          const gap = parseFloat(kcs.rowGap) || 0;
          let n =
            parseFloat(kcs.paddingTop) +
            parseFloat(kcs.paddingBottom) +
            parseFloat(kcs.borderTopWidth) +
            parseFloat(kcs.borderBottomWidth) +
            gap * Math.max(0, c.children.length - 1);
          for (const k of c.children) {
            const kc = getComputedStyle(k);
            n += k.getBoundingClientRect().height + parseFloat(kc.marginTop) + parseFloat(kc.marginBottom);
          }
          return f(n);
        };
        const tallest = list.reduce((a, b) => (natural(a) >= natural(b) ? a : b));
        const cs = getComputedStyle(tallest);
        const last = tallest.children[tallest.children.length - 1];
        return {
          top: Number(top),
          heights: [...new Set(list.map((c) => f(c.getBoundingClientRect().height)))],
          natural: [...new Set(list.map(natural))],
          // border edge -> last child edge = padding-bottom + the child's own bottom margin + pooled free space
          inset: f(
            tallest.getBoundingClientRect().bottom -
              parseFloat(cs.borderBottomWidth) -
              last.getBoundingClientRect().bottom,
          ),
          lastChild: last.className.split(" ").pop(),
          /* Flush-to-top is the other half of the frozen contract: the pooled space may only collect BELOW the
             badges, so every card — not just the row's tallest — keeps its first child 8px under the border edge.
             Without this read a `justify-content: center` on the card passes every other check here, because
             centring splits the slack and the zero-free-space card still bottoms at 8px. */
          cards: list.map((c) => {
            const kcs = getComputedStyle(c);
            const first = c.children[0];
            return {
              name: ((c.querySelector(".cefilter-servant-name") || {}).textContent || "?").trim().slice(0, 18),
              justify: kcs.justifyContent,
              topInset: f(
                first.getBoundingClientRect().top - (c.getBoundingClientRect().top + parseFloat(kcs.borderTopWidth)),
              ),
            };
          }),
        };
      }),
    };
    bondGridProbe.remove();
    comboGridProbe.remove();
    return out;
  });
  const wantPad = "8px 8px 8px 8px";
  if (cardCss.ceGridAlign !== "normal" && cardCss.ceGridAlign !== "stretch") {
    errors.push(
      `ce card css: #cefilterResults computes align-items ${JSON.stringify(cardCss.ceGridAlign)}, want normal (rows must equalize)`,
    );
  }
  const startGrids = cardCss.gridAligns.filter((g) => g.align === "start");
  if (startGrids.length) {
    errors.push(
      `ce card css: align-items:start leaked into ${JSON.stringify(startGrids)} — the shared .grid rule is Bond tab territory`,
    );
  }
  // The leak check above only means something if the grids were actually found: 6 `.grid` containers in the
  // markup plus the `.bond-result-servant-grid` probe. An empty list would pass it vacuously.
  if (cardCss.gridAligns.length < 7) {
    errors.push(
      `ce card css: only ${cardCss.gridAligns.length} grid container(s) read, want 7 (${JSON.stringify(cardCss.gridAligns.map((g) => g.id))}) — nothing to check for a start leak`,
    );
  }
  const everyCard = cardCss.rows.flatMap((r) => r.cards);
  const notFlush = everyCard.filter((c) => c.justify !== "normal" && c.justify !== "flex-start");
  if (notFlush.length) {
    errors.push(
      `ce card css: ${notFlush.length} card(s) are not flush to the top (justify-content ${JSON.stringify([...new Set(notFlush.map((c) => c.justify))])}, want normal/flex-start), e.g. ${JSON.stringify(notFlush.slice(0, 2))}`,
    );
  }
  const topOff = everyCard.filter((c) => Math.abs(c.topInset - 8) > 0.01);
  if (topOff.length) {
    errors.push(
      `ce card css: ${topOff.length} card(s) top inset is not 8px, want 8px, e.g. ${JSON.stringify(topOff.slice(0, 2))}`,
    );
  }
  if (cardCss.bondGridAlign !== "normal") {
    errors.push(
      `ce card css: .bond-result-servant-grid computes align-items ${JSON.stringify(cardCss.bondGridAlign)}, want normal`,
    );
  }
  if (cardCss.cePads.join() !== wantPad)
    errors.push(`ce card css: .cefilter-servant-card padding ${JSON.stringify(cardCss.cePads)}, want ${wantPad}`);
  if (cardCss.ceMinH.some((m) => m !== "auto" && m !== "0px")) {
    errors.push(
      `ce card css: .cefilter-servant-card min-height ${JSON.stringify(cardCss.ceMinH)}, want no floor (auto/0px)`,
    );
  }
  if (cardCss.slotPads.join() !== wantPad)
    errors.push(`ce card css: .servant-slot padding ${JSON.stringify(cardCss.slotPads)}, want ${wantPad}`);
  if (cardCss.bondCardPad !== wantPad)
    errors.push(`ce card css: .bond-result-servant-card padding ${cardCss.bondCardPad}, want ${wantPad}`);
  if (cardCss.comboPad !== wantPad)
    errors.push(`ce card css: .cefilter-combo-card padding ${cardCss.comboPad}, want ${wantPad}`);
  if (cardCss.comboMinH !== "208px")
    errors.push(`ce card css: .cefilter-combo-card min-height ${cardCss.comboMinH}, want 208px`);
  for (const r of cardCss.rows) {
    if (r.heights.length > 1)
      errors.push(`ce card css: row@${r.top} is not equalized, heights ${JSON.stringify(r.heights)}`);
    if (Math.abs(r.inset - 8) > 0.01) {
      errors.push(
        `ce card css: row@${r.top} tallest card bottoms at ${r.inset}px (last child ${r.lastChild}), want 8px`,
      );
    }
    if (!r.natural.includes(r.heights[0])) {
      errors.push(
        `ce card css: row@${r.top} no card carries the row height ${r.heights[0]}, naturals ${JSON.stringify(r.natural)}`,
      );
    }
  }
  console.log(
    // These px figures are measured at the 800x600 default viewport this script runs under.
    `NOTE: ce card css — grid ${cardCss.ceGridAlign}, ${cardCss.gridAligns.length} grid(s) read, card padding ` +
      `${JSON.stringify(cardCss.cePads)}, min-height ${JSON.stringify(cardCss.ceMinH)}, ${cardCss.rows.length} row(s) ` +
      `heights ${JSON.stringify(cardCss.rows.map((r) => r.heights))}, tallest-card bottom inset ${JSON.stringify([...new Set(cardCss.rows.map((r) => r.inset))])}, ` +
      `${everyCard.length} card(s) justify ${JSON.stringify([...new Set(everyCard.map((c) => c.justify))])} top inset ${JSON.stringify([...new Set(everyCard.map((c) => c.topInset))])}, ` +
      `combo ${cardCss.comboPad}/${cardCss.comboMinH}, bond card ${cardCss.bondCardPad}`,
  );

  /* The result cards and the servant picker share one comparator: `CEFilterApp._sortEntries` delegates to
     `ServantSort`, so this tab's own select and order button must still move the grid — and be put back,
     because every block below reads the cards in their default ID order. */
  const ceFirstCard = () =>
    page.evaluate(() => {
      const name = document.querySelector("#cefilterResults > .cefilter-servant-card .cefilter-servant-name");
      return name ? name.textContent.trim() : "";
    });
  const ceIdFirst = await ceFirstCard();
  await page.select("#cefilterSortBy", "class");
  const ceClassFirst = await ceFirstCard();
  await page.click("#cefilterSortOrderToggle");
  const ceDescOrder = await page.evaluate(() => document.getElementById("cefilterSortOrderToggle").dataset.order);
  const ceDescFirst = await ceFirstCard();
  await page.click("#cefilterSortOrderToggle");
  await page.select("#cefilterSortBy", "id");
  const ceRestored = await ceFirstCard();
  // The vertical rhythm the servant picker has to match: search bar to controls row.
  const ceSearchGap = await page.evaluate(() =>
    Math.round(
      document.querySelector("#cefilterSortBy").getBoundingClientRect().top -
        document.querySelector("#cefilterSearchInput").getBoundingClientRect().bottom,
    ),
  );
  if (
    !ceIdFirst ||
    ceClassFirst === ceIdFirst ||
    ceDescOrder !== "desc" ||
    ceDescFirst === ceClassFirst ||
    ceRestored !== ceIdFirst
  ) {
    errors.push(
      `ce sort: ${JSON.stringify({ ceIdFirst, ceClassFirst, ceDescOrder, ceDescFirst, ceRestored })} — want Class ` +
        `to move a different servant to the top than ID does, the order button to read desc and change the top ` +
        `again, and ID ascending to come back on restore`,
    );
  }

  // Servant Select sub-tab: the reverse direction. The sub-tab bar sits in the top-right corner
  // of the controls card on desktop (>= 760px), and renders as a top-center full bar
  // below 760px (both using a unified segmented track). Both cards swap panels together by data-subpanel.
  await page.click('button.cefilter-subtab-btn[data-subtab="servant"]');
  // Notes paint inside ServantSelect.render()'s double rAF, so give it a frame before reading.
  try {
    await page.waitForFunction(
      () => document.querySelectorAll("#cefilterComboResults .cefilter-combo-card").length > 0,
      { timeout: 15000 },
    );
  } catch {
    /* falls through to the hint check below */
  }
  const panels = await page.evaluate(() => {
    const visible = (name) =>
      Array.from(document.querySelectorAll(`.cefilter-subpanel[data-subpanel="${name}"]`)).filter((p) => !p.hidden)
        .length;
    const cards = document.querySelectorAll("#cefilterComboResults .cefilter-combo-card").length;
    const grid = document.querySelector("#cefilterComboResults .cefilter-combo-grid");
    const gridCols = grid
      ? window.getComputedStyle(grid).getPropertyValue("grid-template-columns").trim().split(/\s+/).length
      : 0;
    const pageIndicator =
      document.querySelector("#cefilterComboPaginationTop .cefilter-page-indicator")?.textContent.trim() || "";
    return {
      ce: visible("ce"),
      servant: visible("servant"),
      titles: Array.from(
        document.querySelectorAll("#panel-cefilter > .card .card-inner > .cefilter-subpanel:not([hidden]) .card-title"),
      ).map((t) => t.textContent.trim()),
      activeTab: document.querySelector(".cefilter-subtab-btn.active")?.dataset.subtab,
      tabStyledLikeNavbar: document.querySelector(".cefilter-subtab-btn")?.classList.contains("tab-btn"),
      hintHidden: document.getElementById("cefilterComboEmpty").hidden,
      hintText: document.getElementById("cefilterComboEmpty").textContent.trim(),
      cards,
      gridCols,
      pageIndicator,
    };
  });
  if (panels.activeTab !== "servant") errors.push(`sub-tab: active button is ${panels.activeTab}, expected servant`);
  if (panels.ce !== 0) errors.push(`sub-tab: ${panels.ce} Craft Essence Select panel(s) still visible`);
  if (panels.servant !== 2) errors.push(`sub-tab: expected 2 Servant Select panels visible, saw ${panels.servant}`);
  if (!panels.tabStyledLikeNavbar) errors.push("sub-tab: buttons do not carry the navbar tab style (.tab-btn)");
  if (!panels.titles.includes("Servants") || !panels.titles.includes("Shared Craft Essences")) {
    errors.push(`sub-tab: Servant Select card titles wrong: ${JSON.stringify(panels.titles)}`);
  }
  if (!panels.hintHidden) {
    errors.push(
      `sub-tab: empty hint shown when 0 servants are picked (hidden=${panels.hintHidden}, "${panels.hintText}")`,
    );
  }
  if (panels.cards === 0) {
    errors.push("sub-tab: no combo cards rendered for all-servant combinations with 0 picks");
  }
  if (!panels.pageIndicator) {
    errors.push("sub-tab: #cefilterComboPaginationTop missing page indicator");
  }
  if (panels.gridCols > 0 && panels.cards !== panels.gridCols * 5) {
    errors.push(
      `sub-tab: expected ${panels.gridCols * 5} cards (5 rows x ${panels.gridCols} cols), saw ${panels.cards}`,
    );
  }

  // Picking marks items and keeps the modal open, like the CE picker. 444 U-Olga Marie has
  // ascension-different traits, so she also proves the ascension prompt is bypassed here.
  const pickInModal = (servantId) =>
    page.evaluate(async (id) => {
      const grid = document.getElementById("servantPickerGrid");
      const findItem = () =>
        Array.from(document.querySelectorAll("#servantPickerGrid .servant-picker-item")).find((el) =>
          el.querySelector("img")?.getAttribute("src")?.includes(`servants/${id}/`),
        );
      let item = findItem();
      if (!item && grid) {
        const step = Math.max(200, Math.floor((grid.clientHeight || 400) * 0.7));
        grid.scrollTop = 0;
        let prevTop = -1;
        while (!item && grid.scrollTop !== prevTop) {
          prevTop = grid.scrollTop;
          grid.dispatchEvent(new Event("scroll"));
          await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
          item = findItem();
          if (item || grid.scrollTop + grid.clientHeight >= grid.scrollHeight) break;
          grid.scrollTop = Math.min(grid.scrollHeight, grid.scrollTop + step);
        }
      }
      if (item) item.click();
      return item ? { found: true, selected: item.classList.contains("selected") } : { found: false, selected: false };
    }, servantId);
  const openModal = async () => {
    await page.click("#cefilterServantAddBtn");
    await page.waitForFunction(() => document.getElementById("servantModal").classList.contains("open"), {
      timeout: 15000,
    });
  };
  const closeModal = async () => {
    await page.click("#servantModalClose");
    await page.waitForFunction(() => !document.getElementById("servantModal").classList.contains("open"), {
      timeout: 15000,
    });
  };
  const applyModal = async () => {
    await page.click("#servantModalOkBtn");
    await page.waitForFunction(() => !document.getElementById("servantModal").classList.contains("open"), {
      timeout: 15000,
    });
  };
  const cancelModal = async () => {
    await page.click("#servantModalCancelBtn");
    await page.waitForFunction(() => !document.getElementById("servantModal").classList.contains("open"), {
      timeout: 15000,
    });
  };
  await openModal();
  const picked001 = await pickInModal("800100");
  if (!picked001.found) errors.push("servant select: picker grid has no servant 800100");
  if (!picked001.selected) errors.push("servant select: 800100 picked but not marked selected");
  const footerHidden = await page.evaluate(() => document.getElementById("servantModalFooter").hidden);
  if (footerHidden) errors.push("servant select: #servantModalFooter is hidden in multi-select mode");
  await applyModal();

  // One servant has nobody to share with: the line must ask for one more, and must not name the
  // lone pick as unshared. The note is already visible from the empty-list paint, so waiting on
  // its hidden flag proves nothing — yield the two frames ServantSelect.render() paints on.
  let settled = true;
  try {
    await page.waitForFunction(() => document.querySelectorAll("#cefilterServantChips > .cefilter-chip").length === 1, {
      timeout: 15000,
    });
  } catch {
    settled = false;
  }
  await new Promise((r) => setTimeout(r, 300));
  if (!settled) errors.push("servant select: the first pick never reached #cefilterServantChips");
  const solo = await page.evaluate(() => ({
    chips: document.querySelectorAll("#cefilterServantChips > .cefilter-chip").length,
    hidden: document.getElementById("cefilterComboEmpty").hidden,
    text: document.getElementById("cefilterComboEmpty").textContent.trim(),
    unsharedHidden: document.getElementById("cefilterComboUnshared").hidden,
    unsharedText: document.getElementById("cefilterComboUnshared").textContent.trim(),
    paginationHidden: document.getElementById("cefilterComboPaginationTop").hidden,
    cards: document.querySelectorAll("#cefilterComboResults .cefilter-combo-card").length,
  }));

  // Reopen modal to verify 800100 is selected, then pick 4000100
  await openModal();
  const is001Selected = await page.evaluate(() => {
    const item = Array.from(document.querySelectorAll("#servantPickerGrid .servant-picker-item")).find((el) =>
      el.querySelector("img")?.getAttribute("src")?.includes("servants/800100/"),
    );
    return item?.classList.contains("selected");
  });
  if (!is001Selected) errors.push("servant select: 800100 not marked selected when reopening modal");

  const picked444 = await pickInModal("4000100");
  if (!picked444.found) errors.push("servant select: picker grid has no servant 4000100");
  if (!picked444.selected) errors.push("servant select: 4000100 picked but not marked selected");

  const stateAfter444 = await page.evaluate(() => ({
    modalOpen: document.getElementById("servantModal").classList.contains("open"),
    ascensionOpen: document.getElementById("ascensionModal").classList.contains("open"),
  }));
  if (!stateAfter444.modalOpen) errors.push("servant select: picking 444 closed the modal");
  if (stateAfter444.ascensionOpen) errors.push("servant select: picking 444 opened the ascension prompt");

  await applyModal();

  // Test Cancel staging: open modal, click Default, click Cancel, verify chips still 2
  await openModal();
  await page.click("#servantModalDefaultBtn");
  const selectedCountAfterDefault = await page.evaluate(
    () => document.querySelectorAll("#servantPickerGrid .servant-picker-item.selected").length,
  );
  if (selectedCountAfterDefault !== 0) {
    errors.push(`servant select: Default button did not unselect items (${selectedCountAfterDefault} still selected)`);
  }
  await cancelModal();
  const chipsAfterCancel = await page.evaluate(
    () => document.querySelectorAll("#cefilterServantChips > .cefilter-chip").length,
  );
  if (chipsAfterCancel !== 2) {
    errors.push(`servant select: Cancel button did not discard changes (expected 2 chips, saw ${chipsAfterCancel})`);
  }

  if (solo?.chips === 1) {
    if (solo.hidden || !solo.text.includes("Add one more servant")) {
      errors.push(`servant select: one-pick line wrong (hidden=${solo.hidden}, "${solo.text}")`);
    }
    if (!solo.unsharedHidden) {
      errors.push(`servant select: lone pick named as unshared ("${solo.unsharedText}")`);
    }
    if (!solo.paginationHidden || solo.cards !== 0) {
      errors.push(
        `servant select: pagination not hidden or cards rendered for single pick (cards=${solo.cards}, paginationHidden=${solo.paginationHidden})`,
      );
    }
  }

  try {
    await page.waitForFunction(
      () => document.querySelectorAll("#cefilterComboResults .cefilter-combo-card").length > 0,
      {
        timeout: 15000,
      },
    );
  } catch {
    errors.push("servant select: #cefilterComboResults never filled with .cefilter-combo-card");
  }
  const combos = await page.evaluate(() => ({
    chips: document.querySelectorAll("#cefilterServantChips > .cefilter-chip").length,
    chipHasName: !!document.querySelector("#cefilterServantChips .cefilter-chip span"),
    chipRemove: document.querySelectorAll("#cefilterServantChips .cefilter-chip-remove").length,
    cards: document.querySelectorAll("#cefilterComboResults .cefilter-combo-card").length,
    cardWidth: document.querySelector(".cefilter-combo-card")?.getBoundingClientRect().width || 0,
    onComboGrid: !!document.querySelector("#cefilterComboResults > .cefilter-combo-grid"),
    ceImages: document.querySelectorAll("#cefilterComboResults .cefilter-combo-ce-img").length,
    ceImageHeight: document.querySelector(".cefilter-combo-ce-img")?.getBoundingClientRect().height || 0,
    // No count line, no "N CE shared" caption, no CE name text: the card is portraits + badges.
    ceNames: document.querySelectorAll("#cefilterComboResults .cefilter-combo-ce-name").length,
    captions: document.querySelectorAll("#cefilterComboResults .cefilter-combo-caption").length,
    countEl: !!document.getElementById("cefilterComboCount"),
    servantBadges: document.querySelectorAll("#cefilterComboResults .cefilter-combo-servant-badge").length,
    emptyHidden: document.getElementById("cefilterComboEmpty").hidden,
    unsharedHidden: document.getElementById("cefilterComboUnshared").hidden,
  }));
  console.log(
    // These px figures are measured element sizes at the default 800x600 viewport, not viewport widths.
    `NOTE: servant select ${combos.chips} chip(s), ${combos.cards} card(s) ${Math.round(combos.cardWidth)}px wide, ${combos.ceImages} CE image(s) ${Math.round(combos.ceImageHeight)}px tall, ${combos.servantBadges} servant badge(s)`,
  );
  if (combos.chips !== 2) errors.push(`servant select: expected 2 chips, saw ${combos.chips}`);
  if (combos.cards < 1) errors.push("servant select: Mash and U-Olga Marie share 4 CEs but no card rendered");
  if (!combos.onComboGrid) errors.push("servant select: cards are not inside .cefilter-combo-grid");
  if (combos.ceImages === 0) errors.push("servant select: no CE portraits rendered in the card");
  if (combos.ceNames > 0 || combos.captions > 0 || combos.countEl) {
    errors.push(
      `servant select: card still shows text (names ${combos.ceNames}, captions ${combos.captions}, count line ${combos.countEl})`,
    );
  }
  if (Math.abs(combos.ceImageHeight - 96) > 6) {
    errors.push(`servant select: CE portrait is ${Math.round(combos.ceImageHeight)}px tall, expected 96px`);
  }
  if (combos.cardWidth < 280) {
    errors.push(
      `servant select: card is ${Math.round(combos.cardWidth)}px wide, expected ~2x the 160px CE Select card`,
    );
  }
  if (combos.servantBadges === 0)
    errors.push("servant select: no servant badges rendered (servants must be the badge row)");
  if (combos.emptyHidden === false) errors.push("servant select: empty-state note shown while cards are rendered");
  if (combos.unsharedHidden === false)
    errors.push("servant select: both servants share CEs but the unshared line showed");
  if (combos.chipHasName) errors.push("servant chip shows a visible name; the CE-side chip shape has none");
  if (combos.chipRemove !== combos.chips)
    errors.push(`servant chips: ${combos.chips} chip(s) but ${combos.chipRemove} remove button(s)`);

  // Review Focus 1: 020 Cú Chulainn (Prototype) can use no CE at all, so she must be named,
  // not silently missing. Toggling her back off must clear the note again.
  // The note repaints inside ServantSelect.render()'s double rAF and its input can come back from
  // the worker, so read it only once it has settled: against a deployed target these three reads
  // landed on the previous frame and reported both the stale name and a note that was already gone.
  const waitForUnshared = (shown) =>
    page
      .waitForFunction(
        (want) => document.getElementById("cefilterComboUnshared").hidden === !want,
        { timeout: 15000 },
        shown,
      )
      .catch(() => {});
  await openModal();
  const oddPicked = await pickInModal("300700");
  await applyModal();
  await waitForUnshared(true);
  if (!oddPicked.found) errors.push("servant select: picker grid has no servant 300700");
  const withOdd = await page.evaluate(() => ({
    chips: document.querySelectorAll("#cefilterServantChips > .cefilter-chip").length,
    unshared: document.getElementById("cefilterComboUnshared").hidden
      ? null
      : document.getElementById("cefilterComboUnshared").textContent,
    cards: document.querySelectorAll("#cefilterComboResults .cefilter-combo-card").length,
  }));
  if (withOdd.chips !== 3) errors.push(`servant select: expected 3 chips after adding 300700, saw ${withOdd.chips}`);
  if (withOdd.unshared === null || !/Cú Chulainn \(Prototype\)/.test(withOdd.unshared)) {
    errors.push(
      `servant select: a servant matching no CE was not named as unshared (${JSON.stringify(withOdd.unshared)})`,
    );
  }
  if (withOdd.cards < 1) errors.push("servant select: the two sharing servants lost their card when a third was added");

  await openModal();
  await pickInModal("300700");
  await applyModal();
  await waitForUnshared(false);
  const afterUntoggle = await page.evaluate(() => ({
    chips: document.querySelectorAll("#cefilterServantChips > .cefilter-chip").length,
    unsharedHidden: document.getElementById("cefilterComboUnshared").hidden,
    unsharedText: document.getElementById("cefilterComboUnshared").textContent,
  }));
  if (afterUntoggle.chips !== 2) errors.push(`servant select: untoggle left ${afterUntoggle.chips} chips, expected 2`);
  if (!afterUntoggle.unsharedHidden) errors.push("servant select: unshared note still shown after untoggle");
  if (afterUntoggle.unsharedText !== "")
    errors.push(`servant select: hidden unshared note kept stale text "${afterUntoggle.unsharedText}"`);

  // Clicking a CE badge hands over to Craft Essence Select with that CE selected.
  const ceName = await page.evaluate(() => document.querySelector(".cefilter-combo-ce-img")?.getAttribute("alt"));
  await page.evaluate(() => document.querySelector(".cefilter-combo-ce")?.click());
  const handoff = await page.evaluate((name) => {
    const visible = (n) =>
      Array.from(document.querySelectorAll(`.cefilter-subpanel[data-subpanel="${n}"]`)).filter((p) => !p.hidden).length;
    return {
      servantVisible: visible("servant"),
      ceVisible: visible("ce"),
      // Chips are portrait-only on both sub-tabs, so the name is carried by the image's alt.
      chips: Array.from(document.querySelectorAll("#cefilterChips .cefilter-chip img")).map((i) =>
        i.getAttribute("alt"),
      ),
      cards: document.querySelectorAll("#cefilterResults > .cefilter-servant-card").length,
      name,
    };
  }, ceName);
  if (handoff.ceVisible !== 2 || handoff.servantVisible !== 0) {
    errors.push(`CE hand-off did not switch both cards: ce=${handoff.ceVisible} servant=${handoff.servantVisible}`);
  }
  if (!handoff.chips.some((t) => t.includes(handoff.name))) {
    errors.push(`CE hand-off: ${handoff.name} not selected in Craft Essence Select (${JSON.stringify(handoff.chips)})`);
  }
  if (handoff.cards === 0) errors.push("sub-tab: Craft Essence Select lost its results after the hand-off");

  // The CE side owns the same chip shape plus Clear all, so check it where a CE is actually selected.
  const ceChips = await page.evaluate(() => ({
    count: document.querySelectorAll("#cefilterChips > .cefilter-chip").length,
    hasName: !!document.querySelector("#cefilterChips .cefilter-chip span"),
    removeLabels: Array.from(document.querySelectorAll("#cefilterChips .cefilter-chip-remove")).map((b) =>
      b.getAttribute("aria-label"),
    ),
    clearHidden: document.getElementById("cefilterClearBtn").hidden,
    clearLabel: document.getElementById("cefilterClearBtn").textContent.trim(),
  }));
  console.log(
    `NOTE: ce chips ${ceChips.count} chip(s), label "${ceChips.clearLabel}", visible name ${ceChips.hasName}`,
  );
  if (ceChips.count === 0) errors.push("ce chips: no chip after the hand-off");
  if (ceChips.hasName) errors.push("ce chip shows a visible name; chips are portrait-only on both sub-tabs");
  if (ceChips.removeLabels.length !== ceChips.count || ceChips.removeLabels.some((l) => !l)) {
    errors.push(`ce chips: remove buttons are not all labelled (${JSON.stringify(ceChips.removeLabels)})`);
  }
  if (ceChips.clearHidden) errors.push("ce clear: #cefilterClearBtn hidden while CEs are selected");
  if (ceChips.clearLabel !== `Clear all (${ceChips.count})`) {
    errors.push(`ce clear: label is "${ceChips.clearLabel}", expected "Clear all (${ceChips.count})"`);
  }

  await page.click("#cefilterClearBtn");
  try {
    await page.waitForFunction(() => document.querySelectorAll("#cefilterChips > .cefilter-chip").length === 0, {
      timeout: 15000,
    });
  } catch {
    /* falls through to the checks below */
  }
  const ceCleared = await page.evaluate(() => ({
    chips: document.querySelectorAll("#cefilterChips > .cefilter-chip").length,
    clearHidden: document.getElementById("cefilterClearBtn").hidden,
    clearLabel: document.getElementById("cefilterClearBtn").textContent.trim(),
    cards: document.querySelectorAll("#cefilterResults > .cefilter-servant-card").length,
  }));
  if (ceCleared.chips !== 0) errors.push(`ce clear: ${ceCleared.chips} chip(s) left after Clear all`);
  if (!ceCleared.clearHidden) errors.push("ce clear: button still shown with an empty selection");
  if (ceCleared.clearLabel !== "Clear all") errors.push(`ce clear: label stayed "${ceCleared.clearLabel}"`);
  if (ceCleared.cards === 0) errors.push("ce clear: the servant grid emptied instead of falling back to all servants");

  /* The eight-section Filter Settings modal: labels in order, a class pick that narrows the grid without
     greying any sibling, and a group chip that greys the twelve classes outside it. Everything is toggled
     back off before the blocks below run, since they read the grid unfiltered. */
  await page.evaluate(() => document.getElementById("cefilterFilterBtn").click());
  const ceFilter = await page.evaluate(async () => {
    const wait = () => new Promise((r) => setTimeout(r, 700));
    const row = (id) => [...document.querySelectorAll(`#${id} button`)];
    const pages = () => document.querySelector("#cefilterPaginationTop .cefilter-page-indicator")?.textContent || "";
    const before = pages();
    const sab = row("cefilterClassFilter").find((b) => b.querySelector("img")?.alt === "Saber");
    sab.click();
    document.getElementById("cefilterFilterOkBtn").click();
    await wait();
    const sabOn = {
      pressed: true,
      active: true,
      pages: pages(),
    };
    document.getElementById("cefilterFilterBtn").click();
    await wait();
    const knight = row("cefilterGroupFilter").find((b) => b.textContent.trim() === "Three Knights");
    knight.click();
    await wait();
    const seen = {
      sections: [...document.querySelectorAll("#cefilterFilterModal .cefilter-modal-label")].map((l) => l.textContent),
      dividers: document.querySelectorAll("#cefilterFilterModal .cefilter-modal-divider").length,
      disabledUnderGroup: row("cefilterClassFilter").filter((b) => b.disabled).length,
      sabPressed: sabOn.pressed,
      sabActive: sabOn.active,
      sabPages: sabOn.pages,
      pagesBefore: before,
      pagesBack: "",
      ceBonusRow: row("cefilterMatchCount").length,
    };
    knight.click();
    document.getElementById("cefilterFilterDefaultBtn").click();
    document.getElementById("cefilterFilterOkBtn").click();
    await wait();
    seen.pagesBack = pages();
    document.getElementById("cefilterFilterBtn").click();
    await wait();
    seen.disabledCleared = row("cefilterClassFilter").filter((b) => b.disabled).length;
    return seen;
  });
  await page.evaluate(() => document.getElementById("cefilterFilterModalClose").click());
  const WANT_LABELS = [
    "Rarity",
    "Class",
    "Class (Group)",
    "Alignment (Lawful/Neutral/Chaotic)",
    "Alignment (Good/Balanced/Evil)",
    "Sub-Attribute",
    "Gender",
    "CE Bonus",
  ];
  if (ceFilter.sections.join() !== WANT_LABELS.join()) {
    errors.push(`ce filter: sections read ${JSON.stringify(ceFilter.sections)}, want ${JSON.stringify(WANT_LABELS)}`);
  }
  if (ceFilter.dividers !== 7) errors.push(`ce filter: ${ceFilter.dividers} separators, want 7 between 8 sections`);
  if (ceFilter.disabledUnderGroup !== 12) {
    errors.push(`ce filter: Three Knights greyed ${ceFilter.disabledUnderGroup} class chips, want the 12 outside it`);
  }
  if (ceFilter.disabledCleared !== 0)
    errors.push(`ce filter: clearing the group left ${ceFilter.disabledCleared} greyed`);
  if (!ceFilter.sabPressed || !ceFilter.sabActive) {
    errors.push("ce filter: a class pick did not paint its own chip pressed and active");
  }
  const pageCount = (s) => parseInt((s || "").split("/")[1], 10);
  if (!(pageCount(ceFilter.sabPages) < pageCount(ceFilter.pagesBefore))) {
    errors.push(
      `ce filter: Saber did not change the result pages (${ceFilter.pagesBefore} → ${ceFilter.sabPages} → ${ceFilter.pagesBack})`,
    );
  }
  if (ceFilter.ceBonusRow === 0) errors.push("ce filter: the CE Bonus row built no chips with CEs selected");

  // Re-select a CE from a card badge so the reload below also proves Craft Essence Select persists.
  await page.evaluate(() => document.querySelector("#cefilterResults .cefilter-match-badge")?.click());

  // Picks survive a refresh (the sub-tab does not), and Clear all empties the list in one click.
  await page.reload({ waitUntil: "networkidle0" });
  await page.click('button.cefilter-subtab-btn[data-subtab="servant"]');
  // Rows paint inside the panel's double rAF, so wait on the cards, not the chips.
  try {
    await page.waitForFunction(
      () =>
        document.querySelectorAll("#cefilterServantChips > .cefilter-chip").length > 0 &&
        document.querySelectorAll("#cefilterComboResults .cefilter-combo-card").length > 0,
      { timeout: 15000 },
    );
  } catch {
    /* falls through to the checks below */
  }
  const restored = await page.evaluate(() => ({
    ceChips: document.querySelectorAll("#cefilterChips > .cefilter-chip").length,
    chips: document.querySelectorAll("#cefilterServantChips > .cefilter-chip").length,
    clearHidden: document.getElementById("cefilterServantClearBtn").hidden,
    clearLabel: document.getElementById("cefilterServantClearBtn").textContent.trim(),
    cards: document.querySelectorAll("#cefilterComboResults .cefilter-combo-card").length,
    subTab: document.querySelector(".cefilter-subtab-btn.active")?.dataset.subtab,
  }));
  console.log(
    `NOTE: after reload — ${restored.ceChips} CE chip(s), ${restored.chips} servant chip(s), ` +
      `"${restored.clearLabel}", ${restored.cards} card(s)`,
  );
  if (restored.chips !== 2) errors.push(`persistence: expected 2 restored chips after reload, saw ${restored.chips}`);
  if (restored.ceChips !== 1) {
    errors.push(`persistence: expected 1 restored CE chip after reload, saw ${restored.ceChips}`);
  }
  if (restored.cards < 1) errors.push("persistence: restored picks rendered no shared-CE card");
  if (restored.subTab !== "servant") errors.push("persistence: sub-tab did not follow the explicit click");
  if (restored.clearHidden) errors.push(`clear all: button stayed hidden with ${restored.chips} picks`);
  if (!/\(\s*2\s*\)/.test(restored.clearLabel)) {
    errors.push(`clear all: label should carry the pick count, reads "${restored.clearLabel}"`);
  }

  await page.click("#cefilterServantClearBtn");
  try {
    await page.waitForFunction(
      () =>
        document.querySelectorAll("#cefilterServantChips > .cefilter-chip").length === 0 &&
        document.querySelectorAll("#cefilterComboResults .cefilter-combo-card").length > 0,
      { timeout: 15000 },
    );
  } catch {
    /* falls through to the checks below */
  }
  const cleared = await page.evaluate(() => ({
    chips: document.querySelectorAll("#cefilterServantChips > .cefilter-chip").length,
    cards: document.querySelectorAll("#cefilterComboResults .cefilter-combo-card").length,
    clearHidden: document.getElementById("cefilterServantClearBtn").hidden,
    stored: localStorage.getItem("fgo_ce_filter_data"),
  }));
  if (cleared.chips !== 0) errors.push(`clear all: ${cleared.chips} chip(s) left after clicking`);
  if (cleared.cards === 0) {
    errors.push("clear all: combo grid emptied instead of falling back to all-servant combinations");
  }
  if (!cleared.clearHidden) errors.push("clear all: button still shown with an empty pick list");
  // Both sub-tabs share this key, so each write has to be read-modify-write: the servant Clear all
  // must empty servantPicks and leave the CE side's picks standing.
  let clearedStore = {};
  try {
    clearedStore = JSON.parse(cleared.stored || "{}");
  } catch {
    errors.push(`clear all: stored blob is not JSON: "${cleared.stored}"`);
  }
  if (clearedStore.servantPicks?.length !== 0) {
    errors.push(`clear all: servantPicks not emptied — stored "${cleared.stored}"`);
  }
  if (clearedStore.cePicks?.length !== 1) {
    errors.push(`clear all: the servant write clobbered cePicks — stored "${cleared.stored}"`);
  }

  // The sub-tab restore has to survive a reload and be right before any script runs: Chrome paints
  // while it parses, so panel visibility comes from CSS keyed on <html data-subtab>, which the head
  // script sets. Recording every panel at the instant it first exists catches a restore that only
  // works once the module is awake. The button highlight is the one part JS-only (the is:inline
  // script after #cefilterSubtabs, which no linter covers), so its class and aria state are checked
  // here too.
  await page.evaluateOnNewDocument(() => {
    self.__firstSight = [];
    const seen = new Set();
    new MutationObserver(() => {
      document.querySelectorAll(".cefilter-subpanel").forEach((p) => {
        if (seen.has(p)) return;
        seen.add(p);
        self.__firstSight.push({
          name: p.dataset.subpanel,
          display: getComputedStyle(p).display,
          attr: document.documentElement.getAttribute("data-subtab"),
        });
      });
    }).observe(document, { subtree: true, childList: true });
  });

  await page.evaluate(() => {
    let st = {};
    try {
      st = JSON.parse(localStorage.getItem("fgo_ce_filter_data")) || {};
    } catch {
      /* a corrupt blob is treated as empty, same as CEFilterStore.read() */
    }
    st.subTab = "servant";
    localStorage.setItem("fgo_ce_filter_data", JSON.stringify(st));
  });
  await page.reload({ waitUntil: "networkidle0" });

  const subtabRestore = await page.evaluate(() => {
    const visible = (name) =>
      Array.from(document.querySelectorAll(`.cefilter-subpanel[data-subpanel="${name}"]`)).filter(
        (p) => getComputedStyle(p).display !== "none",
      ).length;
    return {
      firstSight: self.__firstSight,
      attr: document.documentElement.dataset.subtab,
      ce: visible("ce"),
      servant: visible("servant"),
      buttons: Array.from(document.querySelectorAll(".cefilter-subtab-btn")).map((b) => ({
        subtab: b.dataset.subtab,
        active: b.classList.contains("active"),
        pressed: b.getAttribute("aria-pressed"),
      })),
    };
  });
  if (subtabRestore.firstSight.length !== 4) {
    errors.push(`sub-tab restore: recorded ${subtabRestore.firstSight.length} panel(s) at first sight, expected 4`);
  }
  const wrongPaint = subtabRestore.firstSight.filter(
    (f) => (f.name === "ce") !== (f.display === "none") || f.attr !== "servant",
  );
  if (wrongPaint.length) {
    errors.push(`sub-tab restore: CSS was wrong while the page was still parsing: ${JSON.stringify(wrongPaint)}`);
  }
  if (subtabRestore.attr !== "servant") {
    errors.push(`sub-tab restore: <html data-subtab> is "${subtabRestore.attr}" after load`);
  }
  if (subtabRestore.ce !== 0 || subtabRestore.servant !== 2) {
    errors.push(
      `sub-tab restore: after reload ce=${subtabRestore.ce} servant=${subtabRestore.servant} visible, want 0/2`,
    );
  }
  const activeBtns = subtabRestore.buttons.filter((b) => b.active).map((b) => b.subtab);
  if (activeBtns.join() !== "servant") {
    errors.push(`sub-tab restore: active button(s) ${JSON.stringify(activeBtns)}, want servant`);
  }
  for (const b of subtabRestore.buttons) {
    if (b.pressed !== String(b.active)) {
      errors.push(`sub-tab restore: ${b.subtab} button aria-pressed=${b.pressed} but class says ${b.active}`);
    }
  }
  console.log(
    `NOTE: sub-tab restored — <html data-subtab>="${subtabRestore.attr}", ` +
      `${subtabRestore.firstSight.filter((f) => f.display === "none").length}/${subtabRestore.firstSight.length}` +
      ` panel(s) already hidden the moment they were parsed, buttons ` +
      JSON.stringify(subtabRestore.buttons),
  );

  // The bond slot's point-box label sits inside a 160px card, where the earlier longer
  // labels collided. It only exists once a slot holds a servant, so fill one, then assert
  // the shipped text and that nothing clips or overflows at each layout tier.
  await page.click('.tab-btn[data-tab="bond"]');
  await page.waitForSelector(".servant-add-slot");
  /* The Grand Servant tick lives only in a Grand Duel party, and each quest choice owns its own rack, so
     the card the blocks below measure is built inside Grand Duel from here on. */
  await page.click('#bondQuestTabs .bond-quest-tab-btn[data-quest-family="gd"]');
  await page.waitForSelector(".servant-add-slot");
  await page.click(".servant-add-slot");
  await page.waitForSelector("#servantModal.open .servant-picker-item");
  await page.click("#servantModal .servant-picker-item");
  await page.waitForFunction(() => document.querySelectorAll(".bond-input-box-label").length > 0, { timeout: 15000 });
  for (const width of [320, 800, 1120]) {
    await page.setViewport({ width, height: 800 });
    const m = await page.evaluate(() => {
      const labels = Array.from(document.querySelectorAll(".bond-input-box-label"));
      const grid = document.querySelector("#servantGrid");
      return {
        texts: [...new Set(labels.map((l) => l.textContent))],
        clipped: labels.filter((l) => l.scrollWidth > l.clientWidth + 1).length,
        gridOverflow: grid.scrollWidth - grid.clientWidth,
        docOverflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      };
    });
    if (!m.texts.includes("Next Lv. Required")) {
      errors.push(`bond slot @${width}px: labels ${JSON.stringify(m.texts)}, want "Next Lv. Required"`);
    }
    if (m.clipped) errors.push(`bond slot @${width}px: ${m.clipped} label(s) clipped`);
    if (m.docOverflow > 0) errors.push(`bond slot @${width}px: page scrolls sideways by ${m.docOverflow}px`);
    console.log(
      `NOTE: bond slot @${width}px — ${m.texts.join(" / ")} — ${m.clipped} clipped, ` +
        `grid +${m.gridOverflow}px, doc +${m.docOverflow}px`,
    );
  }
  await page.setViewport({ width: 800, height: 600 });

  /* The essences belong to the card: a bordered Craft Essence block under the point box, holding one
     64px portrait chip (two when Grand Servant is ticked) and none of the old name/bonus lines, while
     the separate Craft Essences Bonus card is gone. A blank card carries no block at all. */
  const chipState = () =>
    page.evaluate(() => {
      const block = document.querySelector(".servant-slot .slot-ce-block");
      const chips = block ? [...block.querySelectorAll(".ce-chip")] : [];
      return {
        present: !!block,
        chips: chips.length,
        addTiles: chips.filter((c) => c.classList.contains("ce-chip--add")).length,
        removeBtns: chips.filter((c) => c.querySelector(".ce-chip-x")).length,
        /* What each chip shows, so the survivor of an untick can be recognised: an equipped essence
           carries its name (alt) or its id (fallback text), a blank position carries nothing. */
        keys: chips.map((c) => {
          const img = c.querySelector("img");
          const fb = c.querySelector(".ce-chip-fallback");
          return img ? img.alt : fb ? fb.textContent : "";
        }),
        chipH: chips.length ? Math.round(chips[0].getBoundingClientRect().height) : 0,
      };
    });

  const ce = await page.evaluate(() => {
    const card = document.querySelector(".servant-slot:not(.servant-add-slot)");
    const block = card && card.querySelector(".slot-ce-block");
    const pointBox = card && card.querySelector(".bond-input-box");
    const chips = block ? block.querySelectorAll(".ce-chip").length : 0;
    return {
      grid: !!document.getElementById("ceGrid"),
      inCard: !!block,
      afterPointBox:
        !!block && !!pointBox && Boolean(block.compareDocumentPosition(pointBox) & Node.DOCUMENT_POSITION_PRECEDING),
      chipH: chips ? Math.round(block.querySelector(".ce-chip").getBoundingClientRect().height) : 0,
      chips,
      names: block ? block.querySelectorAll(".ce-slot-name, .ce-slot-bonus").length : -1,
      labels: block
        ? [...block.querySelectorAll(".bond-input-box-label, .bond-checkbox-label")].map((l) => l.textContent)
        : [],
      blankBlocks: document.querySelectorAll(".servant-add-slot .slot-ce-block").length,
    };
  });
  if (ce.grid) errors.push("bond slot CEs: #ceGrid is still in the page — the Craft Essences Bonus card must be gone");
  if (!ce.inCard) errors.push("bond slot CEs: no .slot-ce-block inside the servant slot");
  if (!ce.afterPointBox) errors.push("bond slot CEs: the essence block does not sit after the point box");
  if (ce.chipH !== 64) errors.push(`bond slot CEs: chip measures ${ce.chipH}px tall, want 64px`);
  if (ce.chips !== 1) errors.push(`bond slot CEs: a normal slot shows ${ce.chips} chip(s), want 1`);
  if (ce.names !== 0) errors.push(`bond slot CEs: ${ce.names} name/bonus element(s) inside the block, want 0`);
  if (!ce.labels.includes("Craft Essence")) {
    errors.push(`bond slot CEs: block labels ${JSON.stringify(ce.labels)}, want a "Craft Essence" label`);
  }
  if (!ce.labels.includes("Grand Servant")) {
    errors.push(`bond slot CEs: block labels ${JSON.stringify(ce.labels)}, want a "Grand Servant" checkbox`);
  }
  if (ce.blankBlocks !== 0) errors.push(`bond slot CEs: ${ce.blankBlocks} essence block(s) on an empty slot, want 0`);

  // Equip through the picker, which the card now owns: one filled chip, still removable.
  await page.click(".servant-slot .slot-ce-block .ce-chip--add");
  await page.waitForSelector("#ceModal.open .servant-picker-item");
  await page.click("#ceModal .servant-picker-item");
  const groupPick = await page.evaluate(() => !!document.querySelector("#ceSubModal.open"));
  if (groupPick) await page.click("#ceSubModal .servant-picker-item");
  await page.waitForFunction(() => document.querySelectorAll(".servant-slot .slot-ce-block .ce-chip-x").length === 1, {
    timeout: 15000,
  });
  const equipped = await chipState();
  if (equipped.chips !== 1 || equipped.addTiles !== 0) {
    errors.push(
      `bond slot CEs: after equipping, ${equipped.chips} chip(s) / ${equipped.addTiles} blank tile(s), want 1 filled`,
    );
  }
  if (!equipped.keys[0]) errors.push("bond slot CEs: the equipped chip shows no portrait");

  // Grand raises the capacity to two; unticking drops the second and keeps the first.
  await page.click(".servant-slot .slot-ce-block .bond-checkbox");
  await page.waitForFunction(() => document.querySelectorAll(".servant-slot .slot-ce-block .ce-chip").length === 2, {
    timeout: 15000,
  });
  const grand = await chipState();
  if (grand.chips !== 2 || grand.addTiles !== 1 || grand.keys[0] !== equipped.keys[0]) {
    errors.push(
      `bond slot CEs: ticking Grand gave ${grand.chips} chip(s) (${grand.addTiles} blank), first=${JSON.stringify(grand.keys[0])}`,
    );
  }
  await page.click(".servant-slot .slot-ce-block .bond-checkbox");
  await page.waitForFunction(() => document.querySelectorAll(".servant-slot .slot-ce-block .ce-chip").length === 1, {
    timeout: 15000,
  });
  const trimmed = await chipState();
  if (trimmed.chips !== 1 || trimmed.keys[0] !== equipped.keys[0]) {
    errors.push(
      `bond slot CEs: unticking Grand left ${trimmed.chips} chip(s) first=${JSON.stringify(trimmed.keys[0])}`,
    );
  }

  // And the card's own remove button empties it again.
  await page.click(".servant-slot .slot-ce-block .ce-chip-x");
  await page.waitForFunction(() => document.querySelectorAll(".servant-slot .slot-ce-block .ce-chip-x").length === 0, {
    timeout: 15000,
  });
  const removed = await chipState();
  if (removed.chips !== 1 || removed.addTiles !== 1) {
    errors.push(
      `bond slot CEs: removing the essence left ${removed.chips} chip(s) / ${removed.addTiles} blank tile(s), want 1 blank`,
    );
  }

  /* Support and Max Bond cards must stop reserving the height of the fields they hide: those elements
     leave the layout entirely, the essence block stays the card's last element, and switching back to
     Normal brings the player's own figures with it. The tick row is read as a direct child of the info
     column so the Grand Servant row inside the essence block cannot be mistaken for it. */
  const slotInfo = (index) =>
    page.evaluate((i) => {
      const slot = document.querySelector(`.servant-slot[data-slot-index="${i}"]`);
      const info = slot && slot.querySelector(".servant-slot-info");
      const block = info && info.querySelector(".slot-ce-block");
      const box = info.querySelector(":scope > .bond-input-box input");
      return {
        collapsed: !!block && block === info.lastElementChild,
        chips: block ? block.querySelectorAll(".ce-chip").length : 0,
        levelRow: !!info.querySelector(":scope > .bond-level-row"),
        pointBox: !!info.querySelector(":scope > .bond-input-box"),
        tickRow: !!info.querySelector(":scope > .bond-checkbox-row"),
        points: box ? box.value : "",
        height: Math.round(slot.getBoundingClientRect().height),
      };
    }, index);

  const TICK_ROW = '.servant-slot[data-slot-index="0"] .servant-slot-info > .bond-checkbox-row .bond-checkbox';

  // Max Bond keeps its tick row (the tick has to stay undoable) and loses the level selects and the box.
  // Every handler rebuilds the cards synchronously, so there is nothing to wait for after a click.
  const normal = await slotInfo(0);
  await page.click(TICK_ROW);
  const maxBond = await slotInfo(0);
  if (maxBond.levelRow || maxBond.pointBox) {
    errors.push(`bond slot Max Bond: level row=${maxBond.levelRow} point box=${maxBond.pointBox}, want both gone`);
  }
  if (!maxBond.tickRow) errors.push("bond slot Max Bond: the Max Bond / Bond ≥15 row disappeared — the tick is stuck");
  if (!maxBond.collapsed) errors.push("bond slot Max Bond: the essence block is no longer the card's last element");
  if (maxBond.chips !== normal.chips) errors.push(`bond slot Max Bond: ${maxBond.chips} chip(s), want ${normal.chips}`);
  if (!(maxBond.height < normal.height)) {
    errors.push(`bond slot Max Bond: card is ${maxBond.height}px, no shorter than Normal ${normal.height}px`);
  }

  await page.click(TICK_ROW);

  // Support has no tick row at all, and still wears its essences.
  await page.select("#slotType_0", "support");
  const support = await slotInfo(0);
  if (support.levelRow || support.pointBox) {
    errors.push(`bond slot Support: level row=${support.levelRow} point box=${support.pointBox}, want both gone`);
  }
  if (support.tickRow) errors.push("bond slot Support: the Max Bond / Bond ≥15 row is still reserved");
  if (!support.collapsed) errors.push("bond slot Support: the essence block is no longer the card's last element");
  if (support.chips !== normal.chips) {
    errors.push(
      `bond slot Support: ${support.chips} chip(s), want ${normal.chips} — collapsing fields must keep the essences`,
    );
  }
  if (!(support.height < normal.height)) {
    errors.push(`bond slot Support: card is ${support.height}px, no shorter than Normal ${normal.height}px`);
  }

  // Back to Normal: the fields come back, with the figures the player had.
  await page.select("#slotType_0", "normal");
  const backToNormal = await slotInfo(0);
  if (!backToNormal.levelRow || !backToNormal.pointBox || !backToNormal.tickRow) {
    errors.push(
      `bond slot back to Normal: level row=${backToNormal.levelRow} point box=${backToNormal.pointBox} tick row=${backToNormal.tickRow}`,
    );
  }
  console.log(
    `NOTE: bond slot card height — Normal ${normal.height}px, Max Bond ${maxBond.height}px, ` +
      `Support ${support.height}px, back to Normal ${backToNormal.height}px (${backToNormal.points} pts in the box)`,
  );
  if (backToNormal.points !== normal.points) {
    errors.push(
      `bond slot back to Normal: point box shows ${JSON.stringify(backToNormal.points)}, was ${JSON.stringify(normal.points)}`,
    );
  }

  /* The Bond tab reads quest first, then the party it is spent on, and the calculate button belongs to
     the party card — bottom right of it, not a full-width bar across the page. Since Amendment K the
     Event Shop button is pinned to the SAME house pattern: it rides the Shop Requirements card's
     .bond-card-actions--end with the bond button's auto width (the old full-width pin was retired by
     owner directive). */
  const order = await page.evaluate(() => {
    const quest = document.getElementById("bondQuestTabs").closest(".card");
    const party = document.getElementById("servantGrid").closest(".card");
    const btn = document.getElementById("bondCalculateBtn");
    const partyInner = party.querySelector(".card-inner");
    return {
      questFirst: Boolean(quest.compareDocumentPosition(party) & Node.DOCUMENT_POSITION_FOLLOWING),
      inPartyCard: partyInner.contains(btn),
      label: btn.textContent.trim(),
      ratio: btn.getBoundingClientRect().width / btn.parentElement.clientWidth,
    };
  });
  if (!order.questFirst) errors.push("bond order: the Select Quest card does not come before the Party Setup card");
  if (!order.inPartyCard) errors.push("bond order: #bondCalculateBtn is not inside the Party Setup card");
  if (order.label !== "Calculate Quest Runs") {
    errors.push(`bond order: the button reads ${JSON.stringify(order.label)}, want "Calculate Quest Runs"`);
  }
  if (!(order.ratio > 0 && order.ratio <= 0.5)) {
    errors.push(`bond order: the button spans ${(order.ratio * 100).toFixed(0)}% of its row, want at most half`);
  }

  await page.click('.tab-btn[data-tab="event"]');
  await page.waitForSelector("#panel-event.active", { timeout: 15000 });
  const eventBtn = await page.evaluate(() => {
    const btn = document.getElementById("calculateBtn");
    const actions = btn.parentElement;
    const inner = btn.closest(".card-inner");
    const title = inner ? inner.querySelector(":scope > .card-title") : null;
    const br = btn.getBoundingClientRect();
    const ar = actions.getBoundingClientRect();
    return {
      inActions:
        actions.classList.contains("bond-card-actions") && actions.classList.contains("bond-card-actions--end"),
      lastChild: actions === inner.lastElementChild,
      card: title ? title.textContent.trim() : null,
      ratio: br.width / actions.clientWidth,
      rightGap: Math.round(ar.right - br.right),
    };
  });
  await page.click('.tab-btn[data-tab="bond"]');
  await page.waitForSelector("#panel-bond.active", { timeout: 15000 });
  if (!eventBtn.inActions || eventBtn.card !== "Shop Requirements")
    errors.push(
      `event tab(K5): #calculateBtn is not inside the Shop Requirements .bond-card-actions--end — ${JSON.stringify(eventBtn)}`,
    );
  if (!eventBtn.lastChild)
    errors.push("event tab(K5): the actions row is not the last child of the Shop Requirements card-inner");
  if (!(eventBtn.ratio > 0 && eventBtn.ratio <= 0.5))
    errors.push(
      `event tab(K5): #calculateBtn spans ${(eventBtn.ratio * 100).toFixed(0)}% of its row, want at most half — bond-button parity`,
    );
  if (Math.abs(eventBtn.rightGap) > 1.5)
    errors.push(
      `event tab(K5): the button's right edge is ${eventBtn.rightGap}px off the row's right edge, want flush`,
    );
  console.log(
    `NOTE: bond tab order — quest card first, button ${JSON.stringify(order.label)} at ` +
      `${(order.ratio * 100).toFixed(0)}% of the party card; event button ${(eventBtn.ratio * 100).toFixed(0)}% of its row, right gap ${eventBtn.rightGap}px`,
  );

  /* An essence worn by a borrowed support servant pays that CE's friend-side rate: 0910 Chaldea Teatime
     gives +5% when your own servant wears it and +15% when you borrow a servant wearing it. The state is
     seeded the way a returning player's save arrives (loadState() -> buildServantSlots), so a stripped
     `supportBonus` field in CEList, a pool that forgets whose servant wears the essence, or a label that
     stops reading SlotCEs.rate all fail here — the picker path above never equips a Support slot. */
  await page.evaluate(() =>
    localStorage.setItem(
      "fgo_bond_calculator_data",
      JSON.stringify({
        slots: [
          { servantId: "800100", bondNeeded: 5000, type: "normal", bondLevel: 0, targetLevel: 1, ces: ["0910"] },
          { servantId: "100100", type: "support", ces: ["0910"] },
        ],
        questMain: "fq",
        customRecLv: 90,
      }),
    ),
  );
  await page.reload({ waitUntil: "networkidle0" });
  await page.click('.tab-btn[data-tab="bond"]');
  try {
    await page.waitForFunction(
      () => document.querySelectorAll(".servant-slot .slot-ce-block .ce-chip-x").length === 2,
      { timeout: 15000 },
    );
  } catch {
    errors.push("support CE rate: neither slot restored its 0910 essence after reload");
  }
  await page.click("#bondCalculateBtn");
  await page.waitForSelector("#bondResultContent .bond-result-servant-card", { timeout: 15000 });
  const split = await page.evaluate(() => {
    const chips = [...document.querySelectorAll(".servant-slot .slot-ce-block .ce-chip")].map((c) => c.title);
    const badges = Array.from(document.querySelectorAll("#bondResultContent .bond-result-ce-img"))
      .map((i) => i.getAttribute("title"))
      .filter((t) => t && t.includes("Teatime"));
    const info = document.querySelector("#bondResultContent .bond-result-bond-info");
    return { chips, badges, bonus: info ? (info.textContent.match(/\(\+([\d,]+)\)/) || [])[1] : null };
  });
  const chipWants = ["Chaldea Teatime · +5% All", "Chaldea Teatime · +15% All"];
  if (JSON.stringify(split.chips.slice(0, 2)) !== JSON.stringify(chipWants)) {
    errors.push(
      `support CE rate: slot chips read ${JSON.stringify(split.chips.slice(0, 2))}, want ${JSON.stringify(chipWants)}`,
    );
  }
  if (JSON.stringify([...split.badges].sort()) !== JSON.stringify(["Chaldea Teatime +15%", "Chaldea Teatime +5%"])) {
    errors.push(
      `support CE rate: the result card shows ${JSON.stringify(split.badges)}, want one +5% and one +15% badge`,
    );
  }
  // 5%+15% = 183 of the 915-point base (REC Lv.90), x1.24 frontline (one borrowed support in the first three),
  // +183 frontline flat and +36 for that support's +4% (floor(915 * 0.04) = 36). Both essences boost the one calculated servant.
  const wantBonus = Math.floor(183 * 1.24) + 183 + 36;
  const gotBonus = Number((split.bonus || "").replace(/,/g, ""));
  if (gotBonus !== wantBonus) {
    errors.push(
      `support CE rate: bond bonus is ${split.bonus} per run, want ${wantBonus} ` +
        "(both essences paid self rate, both paid friend rate, or one was dropped)",
    );
  }
  console.log(
    `NOTE: support CE rate — chips ${JSON.stringify(split.chips.slice(0, 2))}, badges ${JSON.stringify(split.badges)}, ` +
      `bonus +${split.bonus}/run`,
  );

  /* Stargazer's Teapot doubles what a run pays while the party still holds one, and the plan splits
     where the stock runs out: the boosted stretch, a centred "Out of Stargazer's Teapot" chip, then
     the ordinary rate for what is left — and both stretches name their own bond levels. Slot 0 is Mash
     on a 1,000-point quest: 1,200 bond a run ordinary, 2,400 on a teapot run, 2,500 typed at Lv.0,
     Lv.3 wanted. One teapot pays a single boosted run and leaves two ordinary ones behind it. */
  await page.evaluate(() =>
    localStorage.setItem(
      "fgo_bond_calculator_data",
      JSON.stringify({
        slots: [{ servantId: "800100", bondNeeded: 2500, type: "normal", bondLevel: 0, targetLevel: 3, ces: [] }],
        questMain: "fq",
        customRecLv: 90,
      }),
    ),
  );
  await page.reload({ waitUntil: "networkidle0" });
  await page.click('.tab-btn[data-tab="bond"]');
  await page.waitForFunction(() => Boolean(document.getElementById("slotBond_0")), { timeout: 15000 });

  /* The teapot controls belong beside the button that spends them, not parked on the far side of the
     row: one line, and only the flex gap between them. */
  const teapotPlace = await page.evaluate(() => {
    const t = document.querySelector(".bond-teapot").getBoundingClientRect();
    const b = document.getElementById("bondCalculateBtn").getBoundingClientRect();
    return { gap: Math.round(b.left - t.right), sameLine: Math.abs(b.top - t.top) < 8 };
  });
  if (!teapotPlace.sameLine || teapotPlace.gap > 16) {
    errors.push(`teapot: the settings are not beside #bondCalculateBtn (${JSON.stringify(teapotPlace)})`);
  }

  const readTeapot = () =>
    page.evaluate(() => {
      const grid = (el) => {
        if (!el) return null;
        const card = el.querySelector(".bond-result-servant-card");
        if (!card) return null;
        return {
          info: card.querySelector(".bond-result-bond-info").textContent,
          runs: card.querySelector(".bond-result-runs").textContent,
          teapot: [...card.querySelectorAll(".bond-result-ce-img")].some((i) => (i.alt || "").includes("Teapot")),
          levels: [...card.querySelectorAll(".bond-result-level-label")].map((l) => l.textContent),
          levelRuns: [...card.querySelectorAll(".bond-result-level-runs")].map((r) => r.textContent),
        };
      };
      const grids = [...document.querySelectorAll("#bondResultContent .bond-result-servant-grid")];
      const badge = document.querySelector(".bond-teapot-badge");
      const chipImg = badge ? badge.querySelector("img") : null;
      return {
        grids: grids.length,
        boosted: grid(grids[0]),
        plain: grid(grids[1]),
        exhaust: badge
          ? {
              label: badge.textContent.trim(),
              img: Boolean(chipImg),
              imgH: chipImg ? Math.round(chipImg.getBoundingClientRect().height) : 0,
            }
          : null,
      };
    });
  const setTeapotCount = (n) =>
    page.evaluate((value) => {
      const box = document.getElementById("teapotCountInput");
      box.value = String(value);
      box.dispatchEvent(new Event("change"));
    }, n);

  const waitBondCalcDone = () =>
    page.waitForFunction(
      () => document.getElementById("bondCalculateBtn")?.getAttribute("aria-busy") !== "true",
      { timeout: 15000 },
    );

  await setTeapotCount(1);
  await page.click("#teapotToggle");
  if (!(await page.evaluate(() => document.getElementById("teapotToggle").checked))) {
    errors.push("teapot: clicking the switch did not leave #teapotToggle checked");
  }
  await page.click("#bondCalculateBtn");
  await waitBondCalcDone();
  await page.waitForSelector("#bondResultContent .bond-result-servant-card", { timeout: 15000 });
  const teapotSplit = await readTeapot();
  if (teapotSplit.grids !== 2) {
    errors.push(
      `teapot: ${teapotSplit.grids} result grid(s) with 1 teapot held, want the boosted plan and the continuation`,
    );
  }
  if (!teapotSplit.exhaust || teapotSplit.exhaust.label !== "Out of Stargazer's Teapot" || !teapotSplit.exhaust.img) {
    errors.push(
      `teapot: the stock ran out and no centred "Out of Stargazer's Teapot" + image was drawn (${JSON.stringify(teapotSplit.exhaust)})`,
    );
  }
  if (teapotSplit.exhaust && teapotSplit.exhaust.imgH !== 48) {
    errors.push(
      `teapot: the "Out of" chip draws its teapot ${teapotSplit.exhaust.imgH}px tall, want 48px (--ce-badge-h)`,
    );
  }
  // The one teapot buys one 2,196-point run (REC Lv.90 = 915 base), which does not clear Lv.0->1 — so it names no level at all.
  if (
    !teapotSplit.boosted ||
    teapotSplit.boosted.info !== "915(+1,281)" ||
    teapotSplit.boosted.runs !== "1 run" ||
    !teapotSplit.boosted.teapot ||
    teapotSplit.boosted.levels.length !== 0
  ) {
    errors.push(
      `teapot: the boosted block reads ${JSON.stringify(teapotSplit.boosted)}, want "915(+1,281)", "1 run", ` +
        `teapot badge and NO level row (the run cleared no level)`,
    );
  }
  // The continuation keeps the bond levels the teapots never got through, and their own run counts.
  if (
    !teapotSplit.plain ||
    teapotSplit.plain.info !== "915(+183)" ||
    teapotSplit.plain.runs !== "3 runs" ||
    teapotSplit.plain.teapot ||
    JSON.stringify(teapotSplit.plain.levels) !== JSON.stringify(["Bond Lv.0->1", "Bond Lv.1->2", "Bond Lv.2->3"]) ||
    JSON.stringify(teapotSplit.plain.levelRuns) !== JSON.stringify(["1 run", "1 run", "1 run"])
  ) {
    errors.push(
      `teapot: the continuation reads ${JSON.stringify(teapotSplit.plain)}, want "915(+183)" / "3 runs" ` +
        `with Lv.0->1 (1 run), Lv.1->2 (1 run) and Lv.2->3 (1 run)`,
    );
  }

  await page.click("#teapotToggle");
  await page.click("#bondCalculateBtn");
  await waitBondCalcDone();
  const teapotRemoved = await readTeapot();
  const afterRemove = await page.evaluate(() => ({
    checked: document.getElementById("teapotToggle").checked,
    saved: JSON.parse(localStorage.getItem("fgo_bond_calculator_data")).teapotOn,
  }));
  if (afterRemove.checked || afterRemove.saved) {
    errors.push(`teapot: Remove left the switch on (dom ${afterRemove.checked}, saved ${afterRemove.saved})`);
  }
  if (
    teapotRemoved.grids !== 1 ||
    teapotRemoved.exhaust ||
    !teapotRemoved.boosted ||
    teapotRemoved.boosted.info !== "915(+183)" ||
    teapotRemoved.boosted.runs !== "5 runs" ||
    teapotRemoved.boosted.teapot ||
    JSON.stringify(teapotRemoved.boosted.levels) !== JSON.stringify(["Bond Lv.0->1", "Bond Lv.1->2", "Bond Lv.2->3"])
  ) {
    errors.push(
      `teapot: after Remove it drew ${JSON.stringify(teapotRemoved)}, want one plain grid "915(+183)" / "5 runs" ` +
        `over Lv.0->1, Lv.1->2 and Lv.2->3`,
    );
  }

  /* Turning the teapot on must NOT re-price by itself: results stay as the last Calculate left them
     (the plain 5-run plan above) until the button is pressed. */
  await setTeapotCount(99);
  await page.click("#teapotToggle");
  const idle = await readTeapot();
  if (idle.boosted && idle.boosted.info === "915(+1,281)") {
    errors.push("teapot: flipping the switch re-priced the plan without a Calculate click");
  }

  /* A stock that reaches the end of the plan pays every run, so one boosted block, its own level
     breakdown, and no Remove row — but only once Calculate is clicked. */
  await page.click("#bondCalculateBtn");
  await waitBondCalcDone();
  const enough = await readTeapot();
  if (
    enough.grids !== 1 ||
    enough.exhaust ||
    !enough.boosted ||
    enough.boosted.info !== "915(+1,281)" ||
    enough.boosted.runs !== "3 runs" ||
    !enough.boosted.teapot ||
    JSON.stringify(enough.boosted.levels) !== JSON.stringify(["Bond Lv.0->2", "Bond Lv.2->3"]) ||
    JSON.stringify(enough.boosted.levelRuns) !== JSON.stringify(["2 runs", "1 run"])
  ) {
    errors.push(
      `teapot: with the stock covering the plan it drew ${JSON.stringify(enough)}, ` +
        `want one boosted grid "915(+1,281)" / "3 runs" with its Lv.0->2 and Lv.2->3 rows`,
    );
  }
  console.log(
    `NOTE: teapot — 1 held: ${JSON.stringify(teapotSplit.boosted)} then ${JSON.stringify(teapotSplit.plain)}, ` +
      `chip ${JSON.stringify(teapotSplit.exhaust)}; after switch toggle: ${JSON.stringify(teapotRemoved.boosted)}; ` +
      `99 held: ${JSON.stringify(enough.boosted)}`,
  );

  /* The quest card cascades and the Grand Duel class choice reaches into the party: the picker must open
     already filtered to the allowed classes, the wrong-class servant must be refused, and the three picks
     must come back from localStorage. Driven through the selects, so a label that stops reading
     Quest.classIds, or a picker that forgets its lock, fails here. */
  const questDialogs = [];
  const onQuestDialog = (d) => {
    questDialogs.push(d.message());
    d.dismiss();
  };
  page.on("dialog", onQuestDialog);

  const questRowFlags = () =>
    page.evaluate(() => {
      const shown = (id) => {
        const panel = document.getElementById(id)?.closest(".bond-quest-panel");
        return Boolean(panel && getComputedStyle(panel).display !== "none");
      };
      return {
        ap: shown("customApPerRun"),
        recLv: shown("freeQuestRecLv"),
        bondDisplay: getComputedStyle(document.getElementById("bondSummaryBond")).display !== "none",
        gdClass: shown("bondGrandClassSelect"),
        gdDiff: shown("bondGrandDiffPills"),
      };
    });

  /* How many slots are still blank — one number that says whether the rack on screen is this class's own. */
  const blankSlots = () => page.evaluate(() => document.querySelectorAll(".servant-add-slot").length);

  /* The Grand Servant tick is Grand Duel's own: the block keeps its label and its chip everywhere, but only
     a Grand Duel party builds the row that opens the second position, and no label may point at a control
     that is not there. */
  const ceTickState = () =>
    page.evaluate(() => {
      // Each slot has one block and one tick of its own, so the three counts can never drift apart when a
      // rack mixes a Grand Duel card with a Free Quest one.
      const blocks = [...document.querySelectorAll(".slot-ce-block")];
      return {
        blocks: blocks.length,
        ticks: blocks.filter((b) => b.querySelector(".bond-checkbox")).length,
        chips: blocks.reduce((n, b) => n + b.querySelectorAll(".ce-chip").length, 0),
        labels: blocks.map((b) => (b.querySelector(":scope > .bond-input-box-label") || {}).textContent || ""),
        orphans: [...document.querySelectorAll(".slot-ce-block label[for]")].filter(
          (l) => !document.getElementById(l.getAttribute("for")),
        ).length,
      };
    });

  /* The class and rarity rows sit in a Filter sub-modal behind the Filter button, the same shape the Bond
     Gain CE tab uses, so every read opens that first and peels the layers off in order. */
  const openFilterSubModal = async () => {
    await page.click("#servantPickerFilterBtn");
    await page.waitForSelector("#servantFilterModal.open", { timeout: 15000 });
  };
  const closePicker = async () => {
    // One Escape closes the sub-modal and leaves the picker under it; the second closes the picker.
    if (await page.evaluate(() => document.getElementById("servantFilterModal").classList.contains("open"))) {
      await page.keyboard.press("Escape");
      await page.waitForSelector("#servantFilterModal:not(.open)", { timeout: 5000 });
    }
    await page.keyboard.press("Escape");
    await page.waitForSelector("#servantModal:not(.open)", { timeout: 5000 });
  };

  const pickerState = async () => {
    await page.click(".servant-add-slot");
    await page.waitForSelector("#servantModal.open", { timeout: 15000 });
    await openFilterSubModal();
    const seen = await page.evaluate(() => ({
      row: document.getElementById("servantClassFilter").children.length > 0,
      classes: Array.from(document.querySelectorAll("#servantClassFilter .class-btn")).map((b) =>
        b.classList.contains("active"),
      ),
      /* The class row always shows all fifteen; outside a group or a quest lock the chips are greyed,
         never absent, so the count that is clickable is the count the bound allows. */
      enabled: [...document.querySelectorAll("#servantClassFilter .class-btn")].filter((b) => !b.disabled).length,
      disabled: document.querySelectorAll("#servantClassFilter .class-btn:disabled").length,
      groups: document.querySelectorAll("#servantGroupFilter .ce-group-btn").length,
      sections: document.querySelectorAll("#servantFilterModal .cefilter-modal-section").length,
      cards: Number(
        document.getElementById("servantPickerGrid").dataset.totalItems ??
          document.getElementById("servantPickerGrid").children.length,
      ),
    }));
    await closePicker();
    return seen;
  };

  /* The group row opens unselected and still shows every class, the out-of-group ones greyed; picking the
     first clickable class narrows to it, and clearing it returns to the group — never to the full roster. */
  const pickerNarrow = async () => {
    await page.click(".servant-add-slot");
    await page.waitForSelector("#servantModal.open", { timeout: 15000 });
    await openFilterSubModal();
    const seen = await page.evaluate(async () => {
      const wait = () => new Promise((r) => setTimeout(r, 50));
      const btns = [...document.querySelectorAll("#servantClassFilter .class-btn")];
      const live = btns.filter((b) => !b.disabled);
      const grid = document.getElementById("servantPickerGrid");
      const active = () => btns.filter((b) => b.classList.contains("active")).length;
      const cards = () => Number(grid.dataset.totalItems ?? grid.children.length);
      const start = { active: active(), cards: cards() };
      live[0].click();
      const oneOnActive = active();
      const oneOnPainted = live[0].classList.contains("active");
      document.getElementById("servantFilterOkBtn").click();
      await wait();
      const oneOn = { active: oneOnActive, cards: cards(), painted: oneOnPainted };
      document.getElementById("servantPickerFilterBtn").click();
      await wait();
      const btnsAfter = [...document.querySelectorAll("#servantClassFilter .class-btn")];
      const liveAfter = btnsAfter.filter((b) => !b.disabled);
      liveAfter[0].click();
      const clearedActive = btnsAfter.filter((b) => b.classList.contains("active")).length;
      document.getElementById("servantFilterOkBtn").click();
      await wait();
      return { start, oneOn, cleared: { active: clearedActive, cards: cards() } };
    });
    await closePicker();
    return seen;
  };

  await page.click('#bondQuestTabs .bond-quest-tab-btn[data-quest-family="fq"]');
  const fqRows = await questRowFlags();
  if (!fqRows.ap || !fqRows.recLv || !fqRows.bondDisplay || fqRows.gdClass || fqRows.gdDiff) {
    errors.push(`quest cascade: Free Quest drew ${JSON.stringify(fqRows)}, want AP, REC Lv., Bond/Run rows only`);
  }

  await page.click('#bondQuestTabs .bond-quest-tab-btn[data-quest-family="gd"]');
  const grandRows = await questRowFlags();
  await page.select("#bondGrandClassSelect", "extra1");
  await page.click('#bondGrandDiffPills .bond-tier-pill[data-value="1"]');
  if (!grandRows.gdClass || !grandRows.gdDiff || grandRows.ap || grandRows.recLv || !grandRows.bondDisplay) {
    errors.push(
      `quest cascade: Grand Duel drew ${JSON.stringify(grandRows)}, want class, difficulty, and shared summary`,
    );
  }

  /* Entering Grand Duel opens a rack of its own: the Mash picked under Free Quest does not follow, and a
     class nobody has filled yet starts empty. */
  const grandBlank = await blankSlots();
  if (grandBlank !== 6) {
    errors.push(`party per class: Extra I opened with ${6 - grandBlank} servant(s), want an empty rack`);
  }

  const extra1 = await pickerState();
  const narrow = await pickerNarrow();
  await page.select("#bondGrandClassSelect", "0100");
  const saber = await pickerState();
  await page.select("#bondGrandClassSelect", "all");
  const every = await pickerState();
  if (
    !extra1.row ||
    extra1.classes.length !== 15 ||
    extra1.enabled !== 4 ||
    extra1.disabled !== 11 ||
    extra1.groups !== 4 ||
    extra1.sections !== 7 ||
    extra1.classes.some((a) => a) ||
    narrow.start.active !== 0 ||
    narrow.oneOn.active !== 1 ||
    !narrow.oneOn.painted ||
    !(narrow.oneOn.cards < narrow.start.cards) ||
    narrow.cleared.active !== 0 ||
    narrow.cleared.cards !== narrow.start.cards ||
    !(narrow.start.cards > 0 && narrow.start.cards < every.cards) ||
    !saber.row ||
    saber.enabled !== 1 ||
    saber.disabled !== 14 ||
    !(saber.cards > 0 && saber.cards < every.cards) ||
    every.classes.length !== 15 ||
    every.enabled !== 15 ||
    every.disabled !== 0 ||
    every.classes.some((a) => a) ||
    !(every.cards > saber.cards && every.cards > extra1.cards)
  ) {
    errors.push(
      `class filter: Extra I ${JSON.stringify([extra1, narrow])}, Saber ${JSON.stringify(saber)}, ` +
        `All ${JSON.stringify(every)} — want all fifteen class chips present with only the four Extra I ones ` +
        `clickable, one of them narrowing to a single class and clearing back to the group, a single-class ` +
        `quest leaving exactly one clickable chip, and seven labelled sections in the picker's filter modal`,
    );
  }

  /* The filter row remembers itself for the page: pick a class and a rarity, then read them back after a
     close and a reopen, and prove a refresh wipes them — and that a pick cannot leak into a Grand Duel
     group that does not contain it. */
  const pfRead = (setup) =>
    page.evaluate((spec) => {
      const all = [...document.querySelectorAll("#servantClassFilter .class-btn, #servantRarityFilter .rarity-btn")];
      /* `FilterSections.chipEl` carries the name on the button's `title` and the icon's `alt`; an icon chip
         has no textContent, so the old `img.title` reader matched nothing and a pick died on undefined. */
      const labelOf = (b) => b.title || (b.querySelector("img") || {}).alt || b.textContent.trim();
      const byLabel = (label) => {
        const btn = all.find((b) => labelOf(b) === label);
        if (!btn) throw new Error(`picker filter modal has no ${label} chip`);
        return btn;
      };
      (spec.pick || []).forEach((label) => byLabel(label).click());
      (spec.unpick || []).forEach((label) => byLabel(label).click());
      if ((spec.pick || []).length > 0 || (spec.unpick || []).length > 0) {
        document.getElementById("servantFilterOkBtn").click();
      }
      const on = (sel) =>
        [...document.querySelectorAll(sel)].filter((b) => b.classList.contains("active")).map(labelOf);
      return {
        classes: on("#servantClassFilter .class-btn"),
        rarities: on("#servantRarityFilter .rarity-btn"),
        cards: Number(
        document.getElementById("servantPickerGrid").dataset.totalItems ??
          document.getElementById("servantPickerGrid").children.length,
      ),
      };
    }, setup || {});

  const pfOpen = async (setup) => {
    await page.click(".servant-add-slot");
    await page.waitForSelector("#servantModal.open", { timeout: 15000 });
    await openFilterSubModal();
    const seen = await pfRead(setup);
    await closePicker();
    return seen;
  };

  const pfSame = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  const pfPicked = await pfOpen({ pick: ["Saber", "★5"] });
  const pfReopen = await pfOpen();
  await page.reload({ waitUntil: "networkidle0" });
  await page.click('.tab-btn[data-tab="bond"]');
  await page.waitForSelector(".servant-slot", { timeout: 15000 });
  const pfReload = await pfOpen();
  // Saber picked again after the refresh, so the group check below has something to refuse.
  await pfOpen({ pick: ["Saber"] });
  await page.select("#bondGrandClassSelect", "extra1");
  const pfGroup = await pfOpen();
  // Leaving the group resets filters on class swap (fix(bond): reset servant filter on quest or class swap).
  await page.select("#bondGrandClassSelect", "all");
  const pfBack = await pfOpen();
  /* Each expectation names itself, so a failure says which one moved instead of printing four objects and
     leaving the reader to diff them against a ten-term condition. */
  const pfWants = [
    ["pick shows Saber", pfPicked.classes.join() === "Saber"],
    ["pick shows ★5", pfPicked.rarities.join() === "★5"],
    [`pick narrows the grid under ${every.cards}`, pfPicked.cards > 0 && pfPicked.cards < every.cards],
    ["reopen keeps the pick", pfSame(pfReopen, pfPicked)],
    ["refresh clears classes", pfReload.classes.length === 0],
    ["refresh clears rarities", pfReload.rarities.length === 0],
    [`refresh restores ${every.cards} cards`, pfReload.cards === every.cards],
    ["Extra I ignores the Saber pick", pfGroup.classes.length === 0],
    ["Extra I clears rarities", pfGroup.rarities.length === 0],
    [`Extra I shows its own ${extra1.cards} cards`, pfGroup.cards === extra1.cards],
    ["leaving the group resets filters", pfBack.classes.length === 0 && pfBack.cards === every.cards],
  ].filter(([, ok]) => !ok);
  if (pfWants.length) {
    errors.push(
      `picker filters: ${pfWants.map(([what]) => what).join("; ")} — ` +
        JSON.stringify([pfPicked, pfReopen, pfReload, pfGroup, pfBack]),
    );
  }

  /* The sort row beside the Filter button: the grid re-orders on it, the choice is remembered with the rest
     of the picker row, and a Grand Duel group that names one class greys Class out and falls back to ID. */
  const cnoOf = (id) => (SERVANT_DATA[id] ? SERVANT_DATA[id].collectionNo : 0);
  const rarityOf = (id) => {
    const t = SERVANT_DATA[id]?.traits;
    return ServantSort.rarity(Array.isArray(t) ? t : Object.values(t || {}).flat());
  };
  const isSortedBy = (ids, cmp) => ids.every((id, i) => i === 0 || cmp(ids[i - 1], id) <= 0);
  const gridIds = () =>
    page.evaluate(() =>
      [...document.querySelectorAll("#servantPickerGrid .servant-picker-item")].map((item) => {
        const img = item.querySelector("img");
        const match = ((img || {}).getAttribute ? img.getAttribute("src") : "").match(/servants\/([^/]+)\//);
        return match ? match[1] : "";
      }),
    );
  // The virtual grid paints only its viewport window (12-18 nodes), so card counts must come from the
  // container's data-total-items, not the painted node count.
  const gridTotal = () =>
    page.evaluate(() => Number(document.getElementById("servantPickerGrid")?.dataset.totalItems || 0));
  const setSort = (value) =>
    page.evaluate((v) => {
      const select = document.getElementById("servantPickerSortBy");
      select.value = v;
      select.dispatchEvent(new Event("change"));
    }, value);
  const sortFlags = () =>
    page.evaluate(() => {
      const select = document.getElementById("servantPickerSortBy");
      const order = document.getElementById("servantPickerSortOrder");
      return {
        by: select.value,
        order: order.dataset.order,
        classDisabled: select.querySelector('option[value="class"]').disabled,
        searchVisible: Boolean(document.getElementById("servantPickerSearch").offsetParent),
        collapsible: Boolean(document.querySelector("#servantModal .filter")),
        subOpen: document.getElementById("servantFilterModal").classList.contains("open"),
      };
    });

  // A refresh blanks the picker row, so the sort story starts from its defaults.
  await page.reload({ waitUntil: "networkidle0" });
  await page.click('.tab-btn[data-tab="bond"]');
  await page.waitForSelector(".servant-slot", { timeout: 15000 });
  await page.select("#bondGrandClassSelect", "all");
  await page.click(".servant-add-slot");
  await page.waitForSelector("#servantModal.open", { timeout: 15000 });
  const sDefault = await sortFlags();
  const ascIds = await gridIds();
  const ascTotal = await gridTotal();
  const pickerSearchGap = await page.evaluate(() =>
    Math.round(
      document.querySelector("#servantPickerSortBy").getBoundingClientRect().top -
        document.querySelector("#servantPickerSearch").getBoundingClientRect().bottom,
    ),
  );

  await page.click("#servantPickerFilterBtn");
  await page.waitForSelector("#servantFilterModal.open", { timeout: 5000 });
  const underFilter = await page.evaluate(() => ({
    main: document.getElementById("servantModal").classList.contains("open"),
    sub: document.getElementById("servantFilterModal").classList.contains("open"),
  }));
  await page.keyboard.press("Escape");
  await page.waitForSelector("#servantFilterModal:not(.open)", { timeout: 5000 });
  const topPeeled = await page.evaluate(() => document.getElementById("servantModal").classList.contains("open"));

  await setSort("rarity");
  const rarityAsc = await gridIds();
  await page.click("#servantPickerSortOrder");
  const rarityFlags = await sortFlags();
  const rarityDesc = await gridIds();
  await closePicker();
  await page.click(".servant-add-slot");
  await page.waitForSelector("#servantModal.open", { timeout: 15000 });
  const reopened = await sortFlags();
  await setSort("class");
  const classAsc = await gridIds();
  const classTotal = await gridTotal();
  await closePicker();

  await page.select("#bondGrandClassSelect", "0100");
  await page.click(".servant-add-slot");
  await page.waitForSelector("#servantModal.open", { timeout: 15000 });
  const saberSort = await sortFlags();
  await closePicker();

  await page.select("#bondGrandClassSelect", "extra1");
  await page.reload({ waitUntil: "networkidle0" });
  await page.click('.tab-btn[data-tab="bond"]');
  await page.waitForSelector(".servant-slot", { timeout: 15000 });
  await page.click(".servant-add-slot");
  await page.waitForSelector("#servantModal.open", { timeout: 15000 });
  const reloaded = await sortFlags();
  await closePicker();

  if (
    pickerSearchGap !== ceSearchGap ||
    sDefault.by !== "id" ||
    sDefault.order !== "asc" ||
    sDefault.classDisabled ||
    !sDefault.searchVisible ||
    sDefault.collapsible ||
    sDefault.subOpen ||
    ascTotal < 2 ||
    ascIds.join() !==
      ascIds
        .slice()
        .sort((a, b) => cnoOf(a) - cnoOf(b))
        .join() ||
    !underFilter.main ||
    !underFilter.sub ||
    topPeeled !== true ||
    rarityAsc.join() === ascIds.join() ||
    rarityFlags.by !== "rarity" ||
    rarityFlags.order !== "desc" ||
    !isSortedBy(rarityAsc, (a, b) => rarityOf(a) - rarityOf(b) || cnoOf(a) - cnoOf(b)) ||
    !isSortedBy(rarityDesc, (a, b) => rarityOf(b) - rarityOf(a) || cnoOf(b) - cnoOf(a)) ||
    rarityOf(rarityDesc[0]) <= rarityOf(rarityAsc[0]) ||
    reopened.by !== "rarity" ||
    reopened.order !== "desc" ||
    classTotal !== ascTotal ||
    classAsc.join() === rarityDesc.join() ||
    saberSort.classDisabled !== true ||
    saberSort.by !== "id" ||
    reloaded.classDisabled !== false ||
    reloaded.by !== "id" ||
    reloaded.order !== "asc"
  ) {
    const sortSeen = {
      ceGap: ceSearchGap,
      pickerGap: pickerSearchGap,
      default: sDefault,
      underFilter,
      topPeeled,
      asc: ascIds.slice(0, 4),
      ascTotal,
      classTotal,
      rarityAsc: rarityAsc.slice(0, 4),
      rarityDesc: rarityDesc.slice(0, 4),
      rarityFlags,
      reopened,
      classAsc: classAsc.slice(0, 4),
      saberSort,
      reloaded,
    };
    errors.push(
      `picker sort: ${JSON.stringify(sortSeen)}, want the search bar sitting exactly as far above the controls row ` +
        `as it does on the Bond Gain CE tab, ID ascending at first paint, a Rarity sort that reverses when ` +
        `its order button is pressed, that choice held across a close and a reopen and wiped by a refresh, the Filter ` +
        `button opening a sub-modal over the picker with Escape peeling only that layer, and Class greyed out with ` +
        `the sort back on ID under a single-class quest`,
    );
  }

  console.log(
    `NOTE: picker sort row — search-to-controls gap ${pickerSearchGap}px against the tab's ${ceSearchGap}px, ` +
      `at open ${JSON.stringify(sDefault)} over ${ascTotal} cards ` +
      `(${ascIds.slice(0, 3)}…), Filter button ${JSON.stringify(underFilter)} and Escape left the picker ` +
      `${topPeeled}, rarity ${rarityAsc.slice(0, 3)}… then ${JSON.stringify(rarityFlags)} ${rarityDesc.slice(0, 3)}…, ` +
      `reopen ${JSON.stringify(reopened)}, class ${classAsc.slice(0, 3)}…, Saber ${JSON.stringify(saberSort)}, ` +
      `after a refresh ${JSON.stringify(reloaded)}`,
  );

  /* Each class files its own party. Mash is stored under Saber (a class it does not belong to, which only
     a hand-written save can do) and under All, so Saber must refuse it, All must price it, and a class
     that was never filled must come back blank. */
  await page.evaluate(() => {
    const data = JSON.parse(localStorage.getItem("fgo_bond_calculator_data"));
    const mash = [{ servantId: "800100", bondNeeded: 2500, type: "normal", bondLevel: 0, targetLevel: 3, ces: [] }];
    // Merged, not replaced: parties[""] holds the Free Quest rack this block parked on entry, and the
    // last check below reads it back.
    data.parties = { ...data.parties, "0100": mash, all: mash.map((s) => ({ ...s })) };
    data.slots = mash;
    data.questMain = "gd";
    data.questClass = "0100";
    data.questDiff = "1";
    localStorage.setItem("fgo_bond_calculator_data", JSON.stringify(data));
  });
  await page.reload({ waitUntil: "networkidle0" });
  await page.click('.tab-btn[data-tab="bond"]');
  await page.waitForFunction(() => document.querySelectorAll(".servant-slot").length === 6, { timeout: 15000 });
  const saberBlank = await blankSlots();
  if (saberBlank !== 5) {
    errors.push(`party per class: Saber's own save loaded ${6 - saberBlank} servant(s), want the one Mash`);
  }

  await page.click("#bondCalculateBtn");
  if (!questDialogs.some((m) => m.includes("Mash Kyrielight cannot join a Grand Duel Saber party"))) {
    errors.push(`class lock: a Shielder in a Saber quest passed unnoticed — dialogs ${JSON.stringify(questDialogs)}`);
  }

  await page.select("#bondGrandClassSelect", "extra1");
  const awayBlank = await blankSlots();
  await page.select("#bondGrandClassSelect", "0100");
  const backBlank = await blankSlots();
  if (awayBlank !== 6 || backBlank !== 5) {
    errors.push(
      `party per class: leaving Saber left ${6 - awayBlank} servant(s) on screen and coming back drew ` +
        `${6 - backBlank}, want an empty Extra I rack and Saber's Mash restored`,
    );
  }

  await page.select("#bondGrandClassSelect", "all");
  const allBlank = await blankSlots();
  if (allBlank !== 5) {
    errors.push(`party per class: All opened with ${6 - allBlank} servant(s), want its own filed Mash`);
  }
  const gdTicks = await ceTickState();
  if (gdTicks.blocks !== 1 || gdTicks.ticks !== 1 || gdTicks.orphans || !gdTicks.labels.includes("Craft Essence")) {
    errors.push(
      `Grand Servant tick: a Grand Duel party drew ${JSON.stringify(gdTicks)}, want 1 block, 1 tick, no dangling label`,
    );
  }
  await page.click("#bondCalculateBtn");
  await waitBondCalcDone();
  const gdPlan = await readTeapot();
  if (!gdPlan.boosted || !/^3,164\(/.test(gdPlan.boosted.info)) {
    errors.push(
      `quest table: Rank-Up Training Battle I priced ${JSON.stringify(gdPlan.boosted)}, want base "3,164(…)"`,
    );
  }
  await page.reload({ waitUntil: "networkidle0" });
  await page.click('.tab-btn[data-tab="bond"]');
  await page.waitForSelector(".servant-slot", { timeout: 15000 });
  const questRestored = await page.evaluate(() => ({
    main: document.querySelector("#bondQuestTabs .bond-quest-tab-btn.active")?.dataset.questFamily,
    klass: document.getElementById("bondGrandClassSelect").value,
    diff: document.querySelector("#bondGrandDiffPills .bond-tier-pill.active")?.dataset.value,
    servant: 6 - document.querySelectorAll(".servant-add-slot").length,
  }));
  if (questRestored.main !== "gd" || questRestored.klass !== "all" || questRestored.diff !== "1") {
    errors.push(`quest save: after reload the selects read ${JSON.stringify(questRestored)}, want gd / all / 1`);
  }
  if (questRestored.servant !== 1) {
    errors.push(`party per class: after reload All held ${questRestored.servant} servant(s), want its own Mash`);
  }
  const lv100 = await page.evaluate(() => document.getElementById("bondSummaryBond").textContent);
  if (!lv100.replace(/,/g, "").includes("3164")) {
    errors.push(`quest table: Lv.100 difficulty reads "${lv100}", want 3164 pts`);
  }
  // And the shared party is still where it was parked: back to Free Quest, the Mash returns.
  await page.click('#bondQuestTabs .bond-quest-tab-btn[data-quest-family="fq"]');
  const fqShared = 6 - (await blankSlots());
  if (fqShared !== 1) {
    errors.push(`party per class: Free Quest reopened with ${fqShared} servant(s), want the parked Mash`);
  }
  const fqTicks = await ceTickState();
  if (fqTicks.blocks !== 1 || fqTicks.ticks !== 0 || fqTicks.chips !== 1 || !fqTicks.labels.includes("Craft Essence")) {
    errors.push(
      `Grand Servant tick: Free Quest drew ${JSON.stringify(fqTicks)}, want the block, one chip, its label and no tick`,
    );
  }

  /* The fallback for a save written while the tick sat in every card: the shared party carries
     `grand: true` and two essences, and loadState() must strip both — otherwise the card shows a second
     chip that no longer has a tick to untick it. The same save's Grand Duel party keeps both, so the strip
     is scoped to the party that cannot use it and is not a blanket wipe. */
  await page.evaluate(() => {
    const data = JSON.parse(localStorage.getItem("fgo_bond_calculator_data"));
    const mash = [
      {
        servantId: "800100",
        bondNeeded: 2500,
        type: "normal",
        bondLevel: 0,
        targetLevel: 3,
        ces: ["0910", "1080"],
        grand: true,
      },
    ];
    data.slots = mash;
    data.parties = { all: mash.map((s) => ({ ...s })) };
    data.questMain = "fq";
    data.customRecLv = 83;
    localStorage.setItem("fgo_bond_calculator_data", JSON.stringify(data));
  });
  await page.reload({ waitUntil: "networkidle0" });
  await page.click('.tab-btn[data-tab="bond"]');
  await page.waitForSelector(".slot-ce-block", { timeout: 15000 });
  const legacyFq = await ceTickState();
  if (legacyFq.blocks !== 1 || legacyFq.ticks !== 0 || legacyFq.chips !== 1 || legacyFq.orphans) {
    errors.push(
      `Grand Servant fallback: an old Free Quest save with grand:true drew ${JSON.stringify(legacyFq)}, ` +
        `want one block, one chip, no tick`,
    );
  }
  await page.click('#bondQuestTabs .bond-quest-tab-btn[data-quest-family="gd"]');
  await page.waitForSelector(".slot-ce-block", { timeout: 15000 });
  const legacyGd = await ceTickState();
  if (legacyGd.blocks !== 1 || legacyGd.ticks !== 1 || legacyGd.chips !== 2) {
    errors.push(
      `Grand Servant fallback: the same save's Grand Duel party drew ${JSON.stringify(legacyGd)}, ` +
        `want its tick and both essences intact`,
    );
  }
  console.log(
    `NOTE: quest cascade — Free ${JSON.stringify(fqRows)}, Grand ${JSON.stringify(grandRows)}; ` +
      `Extra I picker ${JSON.stringify(extra1)} → narrow ${JSON.stringify(narrow)}; Saber ${JSON.stringify(saber)}; ` +
      `All ${every.classes.length} buttons / ${every.cards} cards; filters ${JSON.stringify([pfPicked, pfReload, pfGroup])}; ` +
      `refusal ${JSON.stringify(questDialogs)}; ` +
      `parties: Grand ${6 - grandBlank} servant(s) on entry, Saber held ${6 - saberBlank}, Extra I ${6 - awayBlank} ` +
      `while away and ${6 - backBlank} back, All ${6 - allBlank}, Free Quest again ${fqShared}; ` +
      `Grand Servant tick: gd ${JSON.stringify(gdTicks)}, fq ${JSON.stringify(fqTicks)}, ` +
      `old save fq ${JSON.stringify(legacyFq)} → gd ${JSON.stringify(legacyGd)}; ` +
      `restored ${JSON.stringify(questRestored)} on "${lv100}" — priced ${JSON.stringify(gdPlan.boosted)}`,
  );

  // Dark mode toggle: positioned immediately to the right of .navbar-title, toggles data-theme="dark" and aria-pressed
  const themeLayout = await page.evaluate(() => {
    const toggle = document.querySelector(".theme-toggle");
    const title = document.querySelector(".navbar-title");
    if (!toggle || !title) return null;
    const tr = toggle.getBoundingClientRect();
    const nr = title.getBoundingClientRect();
    return {
      titleRight: nr.right,
      toggleLeft: tr.left,
      pressed: toggle.getAttribute("aria-pressed"),
      theme: document.documentElement.dataset.theme || null,
      bg: getComputedStyle(document.body).backgroundColor,
    };
  });
  if (!themeLayout) {
    errors.push("dark mode: .theme-toggle or .navbar-title missing");
  } else {
    if (themeLayout.titleRight > themeLayout.toggleLeft) {
      errors.push(
        `dark mode: .theme-toggle (left=${themeLayout.toggleLeft}) should be to the right of .navbar-title (right=${themeLayout.titleRight})`,
      );
    }
    await page.click(".theme-toggle");
    const darkState = await page.evaluate(() => ({
      theme: document.documentElement.dataset.theme || null,
      pressed: document.querySelector(".theme-toggle")?.getAttribute("aria-pressed"),
      bg: getComputedStyle(document.body).backgroundColor,
    }));
    if (darkState.theme !== "dark" || darkState.pressed !== "true" || darkState.bg === themeLayout.bg) {
      errors.push(`dark mode: toggle on failed (${JSON.stringify(darkState)} vs light bg ${themeLayout.bg})`);
    }
    await page.click(".theme-toggle");
    const lightState = await page.evaluate(() => ({
      theme: document.documentElement.dataset.theme || null,
      pressed: document.querySelector(".theme-toggle")?.getAttribute("aria-pressed"),
      bg: getComputedStyle(document.body).backgroundColor,
    }));
    if (lightState.theme || lightState.pressed !== "false" || lightState.bg !== themeLayout.bg) {
      errors.push(`dark mode: toggle off failed (${JSON.stringify(lightState)})`);
    }
  }

  if (pageErrors.length) for (const e of pageErrors) errors.push(`pageerror: ${e}`);

  /* Changelog stacked modal. A servant row must keep #changelogModal open and open #servantInfoModal
     above it; z-index alone does not prove painting order across the page, so the empirical proof is
     elementFromPoint at the detail modal's centre. Escape must close only the top modal and return
     focus to the clicked row, and a new_ce row must switch to the CE Filter with that one CE selected.
     Runs last: the CE jump overwrites the persisted picks the earlier CE checks read back.
     Opening the changelog re-renders its body, and a closed modal keeps its rows, so wait for `.open`
     and find+click the row in one in-page pass: a handle or index captured earlier can be stale, and
     waiting on row count alone would race the toggle's async open. */
  const openChangelog = async () => {
    await page.click("#changelogToggle");
    await page.waitForFunction(
      () =>
        document.getElementById("changelogModal")?.classList.contains("open") &&
        document.querySelectorAll("#changelogModal .changelog-row").length > 0,
      { timeout: 15000 },
    );
  };
  const clickRowBy = (predicate) =>
    page.evaluate((source) => {
      const test = new Function("r", `return (${source})(r)`);
      const row = [...document.querySelectorAll("#changelogModal .changelog-row")].find(test);
      if (!row) return false;
      row.click();
      return true;
    }, predicate.toString());
  const ceRowPredicate = (r) =>
    (r.querySelector("img")?.getAttribute("src") || "").includes("craft_essences/");
  const servantRowPredicate = (r) => {
    const badge = r.querySelector(".changelog-badge");
    const isServantBadge =
      badge?.classList.contains("changelog-badge--rankup") || badge?.classList.contains("changelog-badge--dress");
    return isServantBadge || (badge?.classList.contains("changelog-badge--new") && !ceRowPredicate(r));
  };

  try {
    await openChangelog();
    const clicked = await clickRowBy(servantRowPredicate);
    if (!clicked) {
      errors.push("changelog: no servant row to click");
    } else {
      await page.waitForFunction(
        () =>
          document.getElementById("servantInfoModal")?.classList.contains("open") &&
          document.querySelectorAll("#servantInfoModalBody > *").length > 0,
        { timeout: 15000 },
      );
      const stack = await page.evaluate(() => {
        const detail = document.getElementById("servantInfoModal");
        const changelog = document.getElementById("changelogModal");
        const r = detail.getBoundingClientRect();
        const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
        return {
          changelogOpen: changelog.classList.contains("open"),
          detailZ: getComputedStyle(detail).zIndex,
          changelogZ: getComputedStyle(changelog).zIndex,
          hitInDetail: detail.contains(hit),
          hitInChangelog: changelog.contains(hit),
        };
      });
      if (!stack.changelogOpen) errors.push("changelog: a servant row closed #changelogModal");
      if (stack.detailZ !== "1050" || stack.changelogZ !== "1000") {
        errors.push(`changelog: z-index detail=${stack.detailZ} changelog=${stack.changelogZ}, want 1050 / 1000`);
      }
      if (!stack.hitInDetail || stack.hitInChangelog) {
        errors.push(`changelog: #servantInfoModal does not paint above #changelogModal (${JSON.stringify(stack)})`);
      }
      await page.keyboard.press("Escape");
      const afterFirst = await page.evaluate(() => ({
        detailOpen: document.getElementById("servantInfoModal").classList.contains("open"),
        changelogOpen: document.getElementById("changelogModal").classList.contains("open"),
        focusIsRow: Boolean(document.activeElement?.classList.contains("changelog-row")),
      }));
      if (afterFirst.detailOpen) errors.push("changelog: Escape did not close the stacked detail modal");
      if (!afterFirst.changelogOpen) {
        errors.push("changelog: Escape closed #changelogModal while the detail modal was on top");
      }
      if (!afterFirst.focusIsRow) {
        errors.push("changelog: closing the detail modal did not return focus to the clicked row");
      }
      await page.keyboard.press("Escape");
      const changelogClosed = await page.evaluate(
        () => !document.getElementById("changelogModal").classList.contains("open"),
      );
      if (!changelogClosed) errors.push("changelog: Escape did not close #changelogModal once it was the top modal");
      console.log(`NOTE: changelog stacked modal passed (${JSON.stringify(stack)})`);
    }
  } catch (e) {
    errors.push(`changelog: stacked servant detail flow threw: ${e.message}`);
  }

  /* Changelog Spiritron Dress jump. A new_costume row must open #servantInfoModal on that dress's
     Saint Graph, not Ascension 1. Track saint_graphs requests across the click to prove the
     Ascension-1 art was never fetched, and confirm the changelog stays open underneath. */
  try {
    await openChangelog();
    const dress = await page.evaluate(() => {
      const row = [...document.querySelectorAll("#changelogModal .changelog-row")].find((r) =>
        r.querySelector(".changelog-badge")?.classList.contains("changelog-badge--dress"),
      );
      if (!row) return null;
      const src = row.querySelector("img")?.getAttribute("src") || "";
      const m = src.match(/c_(\d+)\.webp/);
      row.click();
      return { costumeId: m ? m[1] : null };
    });
    if (!dress) {
      console.log("NOTE: changelog dress jump skipped (no new_costume row in the last 90 days)");
    } else if (!dress.costumeId) {
      errors.push("changelog: a dress row has no c_<costumeId>.webp thumbnail to derive the id from");
    } else {
      const sgRequests = [];
      const onSgRequest = (req) => {
        if (req.url().includes("saint_graphs/")) sgRequests.push(req.url());
      };
      page.on("request", onSgRequest);
      try {
        await page.waitForFunction(
          (costumeId) => {
            const img = document.querySelector("#servantInfoModalBody .f-sg-img");
            return (
              document.getElementById("servantInfoModal")?.classList.contains("open") &&
              Boolean(img) &&
              (img.getAttribute("src") || "").includes(costumeId)
            );
          },
          { timeout: 15000 },
          dress.costumeId,
        );
        const dressJump = await page.evaluate((costumeId) => ({
          changelogOpen: document.getElementById("changelogModal").classList.contains("open"),
          src: document.querySelector("#servantInfoModalBody .f-sg-img")?.getAttribute("src") || "",
          caption: document.querySelector("#servantInfoModalBody .f-sg-caption")?.textContent || "",
          costumeId,
        }), dress.costumeId);
        const ascension1Fetched = sgRequests.some((u) => /a@1\.webp/.test(u));
        if (!dressJump.changelogOpen) errors.push("changelog: a new_costume row closed #changelogModal");
        if (!dressJump.src.includes(`saint_graphs/`)) {
          errors.push(`changelog: dress jump did not mount a Saint Graph (${dressJump.src})`);
        }
        if (ascension1Fetched) {
          errors.push(`changelog: dress jump fetched Ascension 1 art (${JSON.stringify(sgRequests)})`);
        }
        if (/^(1st|2nd|3rd|Final)\s+Ascension$/i.test(dressJump.caption.trim())) {
          errors.push(`changelog: dress jump caption is an ascension (${dressJump.caption})`);
        }
        console.log(`NOTE: changelog dress jump opened "${dressJump.caption}" (${dressJump.src})`);
        await page.keyboard.press("Escape");
        await page.keyboard.press("Escape");
      } finally {
        page.off("request", onSgRequest);
      }
    }
  } catch (e) {
    errors.push(`changelog: dress jump threw: ${e.message}`);
  }

  try {
    await openChangelog();
    const clicked = await clickRowBy(ceRowPredicate);
    if (!clicked) {
      errors.push("changelog: no new_ce row to click");
    } else {
      await page.waitForFunction(
        () =>
          document.documentElement.dataset.subtab === "ce" &&
          document.querySelectorAll("#cefilterChips > .cefilter-chip").length === 1,
        { timeout: 15000 },
      );
      const ceJump = await page.evaluate(() => ({
        changelogOpen: document.getElementById("changelogModal").classList.contains("open"),
        activeTab: document.querySelector(".tab-btn.active")?.dataset.tab,
        stored: JSON.parse(localStorage.getItem("fgo_ce_filter_data") || "{}").cePicks,
      }));
      if (ceJump.changelogOpen) errors.push("changelog: a new_ce row left #changelogModal open");
      if (ceJump.activeTab !== "cefilter") {
        errors.push(`changelog: new_ce row left tab ${ceJump.activeTab}, expected cefilter`);
      }
      if (!Array.isArray(ceJump.stored) || ceJump.stored.length !== 1) {
        errors.push(`changelog: new_ce row stored cePicks ${JSON.stringify(ceJump.stored)}, want exactly 1`);
      }
      console.log(`NOTE: changelog new_ce jump selected ${JSON.stringify(ceJump.stored)}`);
    }
  } catch (e) {
    errors.push(`changelog: new_ce jump threw: ${e.message}`);
  }

  // CSS-gated tab switching & FOUC check: hold each lazy stylesheet on a fresh servantinfo page per tab
  // and verify panels stay hidden until we release it and the CSS applies cleanly.
  const foucStartErrors = errors.length;
  const runFoucCheck = async (targetTab, viewport, triggerSwitch, checkActive) => {
    const ctx = await browser.createBrowserContext();
    const foucPage = await ctx.newPage();
    const foucErrors = [];
    const pendingTimers = new Set();
    foucPage.on("pageerror", (e) => foucErrors.push(e.message));
    try {
      await foucPage.setViewport(viewport);
      await foucPage.evaluateOnNewDocument(() => {
        localStorage.setItem("fgo_active_tab", "servantinfo");
        localStorage.setItem("fgo_bond_calculator_data", JSON.stringify({ questMain: "rb" }));
        localStorage.setItem("fgo_ce_filter_data", JSON.stringify({ subTab: "servant" }));
        self.__foucLayoutShifts = [];
        if ("PerformanceObserver" in self) {
          try {
            new PerformanceObserver((list) => {
              for (const entry of list.getEntries()) {
                if (!entry.hadRecentInput) {
                  self.__foucLayoutShifts.push({ value: entry.value, time: entry.startTime });
                }
              }
            }).observe({ type: "layout-shift", buffered: false });
          } catch {}
        }
      });
      await foucPage.setCacheEnabled(false);
      await foucPage.setRequestInterception(true);
      const cssPatternByTab = {
        servantinfo: /_astro\/04-servant-info[^/]*\.css/,
        bond: /_astro\/01-bond[^/]*\.css/,
        cefilter: /_astro\/02-ce-filter[^/]*\.css/,
        event: /_astro\/03-event-shop[^/]*\.css/,
      };
      const cssPattern = cssPatternByTab[targetTab];
      if (!cssPattern) throw new Error(`runFoucCheck: unknown targetTab ${targetTab}`);
      let allowTargetCss = false;
      // Hold the target stylesheet instead of releasing it on a timer: the app must stay aria-busy with the
      // panel hidden until we release it ourselves, right after the whileLoading snapshot below.
      const heldCssRequests = [];
      const releaseTargetCss = () => {
        for (const held of heldCssRequests.splice(0)) held.continue().catch(() => {});
      };
      foucPage.on("request", (req) => {
        if (cssPattern.test(req.url())) {
          if (!allowTargetCss || req.resourceType() !== "stylesheet") {
            req
              .respond({ status: 204, contentType: "text/css", headers: { "cache-control": "no-store" }, body: "" })
              .catch(() => {});
            return;
          }
          heldCssRequests.push(req);
        } else {
          req.continue().catch(() => {});
        }
      });
      await foucPage.goto(url, { waitUntil: "domcontentloaded" });
      await foucPage.waitForFunction(
        () =>
          document.documentElement.dataset.tabsReady === "1" &&
          document.querySelectorAll("#servantInfoResults > .servant-info-card:not(.servant-info-card-placeholder)").length > 0,
        {
          timeout: 5000,
        },
      );
      await foucPage.evaluate(
        () =>
          new Promise((resolve) =>
            requestAnimationFrame(() =>
              requestAnimationFrame(() => {
                self.__foucLayoutShifts = [];
                resolve();
              }),
            ),
          ),
      );
      allowTargetCss = true;
      // Safety net only: normally releaseTargetCss runs right after the snapshot below, well before the
      // app's 1500ms stall timeout would fail it open.
      const cssFallback = setTimeout(releaseTargetCss, 1200);
      pendingTimers.add(cssFallback);
      await triggerSwitch(foucPage);
      const whileLoading = await foucPage.evaluate(
        (tab) => ({
          active: document.getElementById(`panel-${tab}`)?.classList.contains("active"),
          busy:
            document.querySelector(".tab-panel.active")?.getAttribute("aria-busy") ??
            document.querySelector("main")?.getAttribute("aria-busy"),
        }),
        targetTab,
      );
      releaseTargetCss();
      clearTimeout(cssFallback);
      pendingTimers.delete(cssFallback);
      if (whileLoading.active) {
        errors.push(`fouc: #panel-${targetTab} became .active before its lazy CSS finished loading`);
      }
      if (whileLoading.busy !== "true") {
        errors.push(`fouc: .tab-panel.active[aria-busy] was ${JSON.stringify(whileLoading.busy)} while ${targetTab} CSS was loading, expected "true"`);
      }
      await foucPage.waitForFunction(
        (tab) => document.getElementById(`panel-${tab}`)?.classList.contains("active"),
        { timeout: 5000 },
        targetTab,
      );
      await foucPage.waitForFunction(
        (tab) => {
          if (tab === "bond") return document.getElementById("servantGrid")?.dataset.hydrated === "1";
          if (tab === "cefilter") {
            return (
              document.getElementById("cefilterComboEmpty")?.hidden === false ||
              document.querySelectorAll("#cefilterComboResults > *").length > 0
            );
          }
          if (tab === "event") return document.querySelectorAll("#bronzeIcon > *").length > 0;
          return true;
        },
        { timeout: 10000 },
        targetTab,
      );
      await checkActive(foucPage);
      await foucPage.evaluate(
        () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
      );
      for (const e of foucErrors) errors.push(`fouc(${targetTab}) pageerror: ${e}`);
      const clsTotal = await foucPage.evaluate(() =>
        (self.__foucLayoutShifts || []).reduce((sum, s) => sum + s.value, 0),
      );
      if (clsTotal > 0.05) {
        errors.push(`fouc(${targetTab}): unexpected non-input CLS total ${clsTotal.toFixed(4)} (> 0.05)`);
      }
      return clsTotal;
    } finally {
      for (const id of pendingTimers) clearTimeout(id);
      pendingTimers.clear();
      await ctx.close();
    }
  };

  const clsBond = await runFoucCheck(
    "bond",
    { width: 1200, height: 900 },
    (p) => p.click('.tab-btn[data-tab="bond"]'),
    async (p) => {
      const s = await p.evaluate(() => {
        const link = document.querySelector('link[data-tab-css="bond"]');
        const raidPanel = document.querySelector(".bond-quest-panel--raid");
        const questTabs = document.querySelector(".bond-quest-tabs");
        return {
          hasSheet: Boolean(link?.sheet),
          raidDisplay: raidPanel ? getComputedStyle(raidPanel).display : null,
          tabsDisplay: questTabs ? getComputedStyle(questTabs).display : null,
        };
      });
      if (!s.hasSheet) errors.push("fouc: bond link[data-tab-css='bond'].sheet is null after reveal");
      if (s.raidDisplay !== "block") errors.push(`fouc: .bond-quest-panel--raid display=${s.raidDisplay}, expected block`);
      if (s.tabsDisplay !== "flex") errors.push(`fouc: .bond-quest-tabs display=${s.tabsDisplay}, expected flex`);
    },
  );

  const clsCefilter = await runFoucCheck(
    "cefilter",
    { width: 360, height: 800 },
    async (p) => {
      await p.click(".navbar-hamburger");
      await p.click('.navbar-dropdown-item[data-tab="cefilter"]');
    },
    async (p) => {
      const s = await p.evaluate(() => {
        const link = document.querySelector('link[data-tab-css="cefilter"]');
        const ceSub = document.querySelector('.cefilter-subpanel[data-subpanel="ce"]');
        const svtSub = document.querySelector('.cefilter-subpanel[data-subpanel="servant"]');
        let comboGrid = document.querySelector("#cefilterComboResults .cefilter-combo-grid");
        let probed = false;
        if (!comboGrid) {
          comboGrid = document.createElement("div");
          comboGrid.className = "cefilter-combo-grid";
          document.getElementById("cefilterComboResults")?.appendChild(comboGrid);
          probed = true;
        }
        const comboPadding = comboGrid ? getComputedStyle(comboGrid).paddingTop : null;
        if (probed) comboGrid.remove();
        return {
          hasSheet: Boolean(link?.sheet),
          ceDisplay: ceSub ? getComputedStyle(ceSub).display : null,
          svtDisplay: svtSub ? getComputedStyle(svtSub).display : null,
          comboPadding,
        };
      });
      if (!s.hasSheet) errors.push("fouc: cefilter link[data-tab-css='cefilter'].sheet is null after reveal");
      if (s.ceDisplay !== "none" || s.svtDisplay !== "block") {
        errors.push(`fouc: cefilter subpanels wrong (${s.ceDisplay} / ${s.svtDisplay})`);
      }
      if (s.comboPadding !== "4px") {
        errors.push(`fouc: <380px .cefilter-combo-grid paddingTop=${s.comboPadding}, expected 4px`);
      }
    },
  );

  const clsEvent = await runFoucCheck(
    "event",
    { width: 1200, height: 900 },
    (p) => p.click('.tab-btn[data-tab="event"]'),
    async (p) => {
      const s = await p.evaluate(() => {
        const link = document.querySelector('link[data-tab-css="event"]');
        const farmGrid = document.getElementById("farmGrid");
        return {
          hasSheet: Boolean(link?.sheet),
          farmGridDisplay: farmGrid ? getComputedStyle(farmGrid).display : null,
        };
      });
      if (!s.hasSheet) errors.push("fouc: event link[data-tab-css='event'].sheet is null after reveal");
      if (s.farmGridDisplay !== "grid") {
        errors.push(`fouc: #farmGrid display=${s.farmGridDisplay}, expected grid`);
      }
    },
  );

  if (errors.length === foucStartErrors) {
    console.log(
      `NOTE: FOUC gated-switch check passed (CLS bond=${clsBond.toFixed(4)}, cefilter=${clsCefilter.toFixed(4)}, event=${clsEvent.toFixed(4)})`,
    );
  } else {
    console.log(
      `NOTE: FOUC gated-switch check failed (CLS bond=${clsBond.toFixed(4)}, cefilter=${clsCefilter.toFixed(4)}, event=${clsEvent.toFixed(4)})`,
    );
  }

  for (const v of cspViolations) {
    errors.push(
      `CSP violation: ${v.violatedDirective} (effective ${v.effectiveDirective}) blocked ${v.blockedURI}` +
        ` at ${v.sourceFile || "?"}:${v.lineNumber}${v.sample ? ` sample=${JSON.stringify(v.sample)}` : ""}`,
    );
  }
  console.log(`NOTE: CSP violations observed: ${cspViolations.length}`);
} finally {
  await browser.close();
}

if (errors.length) {
  console.error(`\nFAILED with ${errors.length} error(s):`);
  for (const e of errors) console.error(`  [ERROR] ${e}`);
  process.exit(1);
}

console.log("SUCCESS: rendered UI verified");
