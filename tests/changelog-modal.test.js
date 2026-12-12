import { test, describe } from "node:test";
import assert from "node:assert/strict";

const { shouldShowUnreadBadge, groupEntriesByDate, openChangelogModal, _unsubscribeChangelogForTest } =
  await import("../src/scripts/changelog-modal.js");

/* ============================================
   GAME UPDATES CHANGELOG MODAL
   ============================================ */

/* Minimal DOM: enough for DOMFactory, ModalFocus and the modal's own listeners. */
class MockClassList {
  constructor(initial = []) {
    this._set = new Set(initial);
  }
  add(...cls) {
    cls.forEach((c) => this._set.add(c));
  }
  remove(...cls) {
    cls.forEach((c) => this._set.delete(c));
  }
  contains(c) {
    return this._set.has(c);
  }
  toggle(c, force) {
    const on = force === undefined ? !this._set.has(c) : Boolean(force);
    if (on) this._set.add(c);
    else this._set.delete(c);
    return on;
  }
}

class MockElement {
  constructor(tag = "div", className = "") {
    this.tagName = tag.toUpperCase();
    this.children = [];
    this.textContent = "";
    this.hidden = false;
    this.classList = new MockClassList(className ? className.split(" ") : []);
    this._attrs = new Map();
    this._listeners = new Map();
  }
  setAttribute(k, v) {
    this._attrs.set(k, String(v));
  }
  getAttribute(k) {
    return this._attrs.has(k) ? this._attrs.get(k) : null;
  }
  hasAttribute(k) {
    return this._attrs.has(k);
  }
  append(...nodes) {
    this.children.push(...nodes);
  }
  appendChild(node) {
    this.children.push(node);
    return node;
  }
  replaceChildren(...nodes) {
    this.children = [...nodes];
  }
  addEventListener(type, fn) {
    if (!this._listeners.has(type)) this._listeners.set(type, []);
    this._listeners.get(type).push(fn);
  }
  removeEventListener(type, fn) {
    const list = (this._listeners.get(type) || []).filter((l) => l !== fn);
    this._listeners.set(type, list);
  }
  dispatch(type) {
    for (const fn of this._listeners.get(type) || []) fn({ type, target: this });
  }
  click() {
    this.dispatch("click");
  }
  contains(node) {
    return this.children.includes(node);
  }
  focus() {}
  querySelectorAll(selector) {
    return descendants(this).filter((el) => matches(el, selector));
  }
  querySelector(selector) {
    return this.querySelectorAll(selector)[0] || null;
  }
}

function descendants(root, out = []) {
  for (const child of root.children || []) {
    if (child instanceof MockElement) {
      out.push(child);
      descendants(child, out);
    }
  }
  return out;
}

function matches(el, selector) {
  if (selector.startsWith(".")) return el.classList.contains(selector.slice(1));
  return el.tagName === selector.toUpperCase();
}

const elements = new Map();
function getMock(id) {
  if (!elements.has(id)) elements.set(id, new MockElement("div"));
  return elements.get(id);
}

const docListeners = new Map();
globalThis.document = {
  documentElement: { dataset: { dataVersion: "1" }, lang: "" },
  body: new MockElement("body"),
  head: new MockElement("head"),
  activeElement: null,
  getElementById: (id) => getMock(id),
  createElement: (tag) => new MockElement(tag),
  createDocumentFragment: () => new MockElement("#fragment"),
  querySelector: () => null,
  querySelectorAll: () => [],
  addEventListener: (type, fn) => {
    if (!docListeners.has(type)) docListeners.set(type, []);
    docListeners.get(type).push(fn);
  },
};

function fireDocKeydown(key) {
  const event = { key, preventDefault() {}, stopPropagation() {} };
  for (const fn of docListeners.get("keydown") || []) fn(event);
}

/* Local-time helpers: grouping is by local calendar day, so build ts from local dates. */
function tsDaysAgo(days, hour = 12) {
  const d = new Date();
  d.setHours(hour, 0, 0, 0);
  d.setDate(d.getDate() - days);
  return Math.floor(d.getTime() / 1000);
}

/* Every entry type, so the four unified badges and three day groups are all exercised. */
const CHANGELOG = {
  version: 1,
  updatedAt: tsDaysAgo(0, 13),
  latestTs: tsDaysAgo(0, 13),
  entries: [
    { id: "new_servant:1:", type: "new_servant", ts: tsDaysAgo(0, 13), svtId: "1", rarity: 5, className: "saber" },
    { id: "skill_upgrade:2:1:100", type: "skill_upgrade", ts: tsDaysAgo(0, 12), svtId: "2", slot: 1, skillId: 100 },
    { id: "np_upgrade:3:200", type: "np_upgrade", ts: tsDaysAgo(2, 12), svtId: "3", npId: 200 },
    { id: "new_ce:9403990:", type: "new_ce", ts: tsDaysAgo(2, 12), ceId: "9403990" },
    { id: "new_costume:4:430", type: "new_costume", ts: tsDaysAgo(3, 12), svtId: "4", costumeId: 430 },
    {
      id: "new_event:5:",
      type: "new_event",
      ts: tsDaysAgo(3, 12),
      server: "NA",
      eventId: 5,
      eventName: "Summer",
      eventIcon: "event_shop/item_94164002.webp",
    },
  ],
};

function badgeOf(row) {
  return row.children.find((c) => c.classList.contains("changelog-badge"));
}

function titleOf(row) {
  return row.children.find((c) => c.className === "changelog-row__main").children[0];
}

describe("unread dot invariant", () => {
  test("newest changelog ts newer than last open shows the dot", () => {
    assert.equal(shouldShowUnreadBadge(1795165200, 0), true);
    assert.equal(shouldShowUnreadBadge(1795165200, 1795165200), false);
    assert.equal(shouldShowUnreadBadge(1795165200, 1795165300), false);
    assert.equal(shouldShowUnreadBadge(undefined, undefined), false);
  });
});

describe("date grouping", () => {
  test("newest-first runs of one local day become one group", () => {
    const groups = groupEntriesByDate(CHANGELOG.entries);
    assert.equal(groups.length, 3);
    assert.equal(groups[0].entries.length, 2);
    assert.equal(groups[2].entries.length, 2);
    assert.notEqual(groups[0].key, groups[1].key);
  });
});

globalThis.fetch = async () => ({ ok: true, status: 200, json: async () => CHANGELOG });

describe("modal render and navigation", () => {
  test("every entry renders with one of four badges, grouped by day, and a row click navigates", async () => {
    const navigated = [];
    await openChangelogModal({ onNavigate: (entry, row) => navigated.push({ entry, row }) });

    const modal = document.body.children.at(-1);
    const content = modal.children[0];
    const [title, closeBtn] = content.children[0].children;
    const body = content.children[1]; // no filter bar: the header is followed straight by the list
    assert.equal(title.children[0].textContent, "Game Updates");
    assert.equal(title.children[1].textContent, "Last 90 Days");
    assert.equal(closeBtn.getAttribute("aria-label"), "Close");

    // three day groups: header + 2 rows each
    assert.equal(body.children.length, 9);
    assert.equal(body.children[0].className, "changelog-date-header");
    assert.equal(body.children[3].className, "changelog-date-header");
    assert.equal(body.children[6].className, "changelog-date-header");
    const rows = body.children.filter((c) => c.className === "changelog-row");
    assert.equal(rows.length, 6);

    const labels = rows.map((r) => badgeOf(r).textContent).sort();
    assert.deepEqual(labels, ["Dress", "Event", "New", "New", "Rank Up", "Rank Up"]);
    // both rank-up kinds share the one class; a new servant and a new CE share "new"
    assert.equal(rows.filter((r) => badgeOf(r).classList.contains("changelog-badge--rankup")).length, 2);
    assert.equal(rows.filter((r) => badgeOf(r).classList.contains("changelog-badge--new")).length, 2);
    assert.equal(rows.filter((r) => badgeOf(r).classList.contains("changelog-badge--dress")).length, 1);
    assert.equal(rows.filter((r) => badgeOf(r).classList.contains("changelog-badge--event")).length, 1);

    // The event row shows its own Gold-tier currency art, at the shared 48px thumbnail geometry.
    const eventRow = rows.find((r) => badgeOf(r).textContent === "Event");
    const eventThumb = eventRow.children[0];
    assert.ok(eventThumb.getAttribute("src").includes("event_shop/item_94164002.webp"));
    assert.equal(eventThumb.getAttribute("width"), "48");
    assert.equal(eventThumb.getAttribute("height"), "48");

    // A new-event row carries its region code before the event name.
    const eventTitle = titleOf(eventRow);
    const serverBadge = eventTitle.children[0];
    assert.ok(serverBadge.classList.contains("changelog-server-badge"));
    assert.ok(serverBadge.classList.contains("changelog-server-badge--na"));
    assert.equal(serverBadge.textContent, "NA");
    assert.equal(eventTitle.children[1].textContent, "Summer");

    // A new-costume row shows the Spiritron Dress art, not the servant's base portrait.
    const costumeRow = rows.find((r) => badgeOf(r).textContent === "Dress");
    const costumeThumb = costumeRow.children[0];
    assert.ok(costumeThumb.getAttribute("src").includes("servants/4/c_430.webp"));
    assert.equal(typeof costumeThumb.onerror, "function");

    // A servant row keeps the changelog open and hands the row to the navigator, so the stacked
    // detail modal can restore focus to it on close.
    const servantRow = rows.find((r) => badgeOf(r).textContent === "New");
    servantRow.click();
    assert.equal(navigated.length, 1);
    assert.equal(navigated[0].entry.type, "new_servant");
    assert.equal(navigated[0].row, servantRow);
    assert.equal(modal.classList.contains("open"), true);

    // A new-CE row still closes the changelog before navigating to the CE Filter.
    const ceRow = rows.find((r) => badgeOf(r).textContent === "New" && r !== servantRow);
    ceRow.click();
    assert.equal(navigated.length, 2);
    assert.equal(navigated[1].entry.type, "new_ce");
    assert.equal(modal.classList.contains("open"), false);

    _unsubscribeChangelogForTest();
  });
});

describe("stacked modal escape ordering", () => {
  test("Escape closes only the top modal, so #changelogModal survives a stacked servant detail modal", async () => {
    const fresh = await import("../src/scripts/changelog-modal.js?escape=1");
    const { ModalFocus } = await import("../src/scripts/selectors/modal-a11y.js");
    await fresh.openChangelogModal({});
    const modal = document.body.children.at(-1);
    assert.equal(modal.classList.contains("open"), true);

    // A servant detail modal is pushed above the changelog — what a servant-row click now does.
    const stacked = new MockElement("div");
    stacked.classList.add("servant-modal", "open");
    ModalFocus.open(stacked);

    fireDocKeydown("Escape");
    assert.equal(modal.classList.contains("open"), true, "changelog stays open under the stacked modal");

    ModalFocus.close(stacked, { restore: false });
    fireDocKeydown("Escape");
    assert.equal(modal.classList.contains("open"), false, "changelog closes once it is the top modal again");

    fresh._unsubscribeChangelogForTest();
  });
});

describe("event thumbnail fallback", () => {
  test("an absent or invalid eventIcon keeps the teapot, and a broken icon falls back once", async () => {
    globalThis.fetch = async () => ({
      ok: true,
      status: 200,
      json: async () => ({
        version: 1,
        entries: [
          { id: "new_event:1:", type: "new_event", ts: tsDaysAgo(0, 12), eventId: 1, eventName: "A" },
          {
            id: "new_event:2:",
            type: "new_event",
            ts: tsDaysAgo(0, 11),
            eventId: 2,
            eventName: "B",
            eventIcon: "../../etc/passwd.webp",
          },
          {
            id: "new_event:3:",
            type: "new_event",
            ts: tsDaysAgo(0, 10),
            eventId: 3,
            eventName: "C",
            eventIcon: "event_shop/item_1.svg",
          },
        ],
      }),
    });
    // Fresh module instance: the first one cached its log for the page's lifetime.
    const fresh = await import("../src/scripts/changelog-modal.js?fallback=1");
    await fresh.openChangelogModal({});

    const body = document.body.children.at(-1).children[0].children[1];
    const rows = body.children.filter((c) => c.className === "changelog-row");
    assert.equal(rows.length, 3);
    for (const row of rows) {
      const thumb = row.children[0];
      assert.ok(thumb.getAttribute("src").includes("icons/teapot.webp"));
      assert.equal(typeof thumb.onerror, "function");
    }
    // A validated path that 404s swaps to the teapot exactly once.
    rows[0].children[0].onerror();
    assert.ok(rows[0].children[0].src.includes("icons/teapot.webp"));
    fresh._unsubscribeChangelogForTest();
  });
});

describe("costume thumbnail fallback", () => {
  test("dress art is used when a costumeId is present, else the base portrait, and a broken dress art falls back once", async () => {
    globalThis.fetch = async () => ({
      ok: true,
      status: 200,
      json: async () => ({
        version: 1,
        entries: [
          { id: "new_costume:999999:700", type: "new_costume", ts: tsDaysAgo(0, 12), svtId: "999999", costumeId: 700 },
          { id: "new_costume:888888:", type: "new_costume", ts: tsDaysAgo(0, 11), svtId: "888888" },
        ],
      }),
    });
    // Fresh module instance: the first one cached its log for the page's lifetime.
    const fresh = await import("../src/scripts/changelog-modal.js?costume=1");
    await fresh.openChangelogModal({});

    const body = document.body.children.at(-1).children[0].children[1];
    const rows = body.children.filter((c) => c.className === "changelog-row");
    assert.equal(rows.length, 2);
    const dress = rows[0].children[0];
    assert.ok(dress.getAttribute("src").includes("servants/999999/c_700.webp"));
    assert.equal(typeof dress.onerror, "function");
    // No costumeId: the servant's base portrait, no dress swap.
    assert.ok(rows[1].children[0].getAttribute("src").includes("servants/888888/000.webp"));
    assert.equal(typeof rows[1].children[0].onerror, "undefined");
    // A dress art that 404s swaps to the base portrait exactly once.
    dress.onerror();
    assert.ok(dress.src.includes("servants/999999/000.webp"));
    fresh._unsubscribeChangelogForTest();
  });
});

describe("empty state", () => {
  test("shows the 90-day empty copy when the log carries no entries", async () => {
    globalThis.fetch = async () => ({ ok: true, status: 200, json: async () => ({ version: 1, entries: [] }) });
    // Fresh module instance: the first one cached its log for the page's lifetime.
    const fresh = await import("../src/scripts/changelog-modal.js?empty=1");
    await fresh.openChangelogModal({});

    const body = document.body.children.at(-1).children[0].children[1];
    assert.equal(body.children.length, 1);
    assert.equal(body.children[0].className, "changelog-empty");
    assert.equal(body.children[0].textContent, "No game updates in the last 90 days.");
    fresh._unsubscribeChangelogForTest();
  });
});

describe("hidden modal releases its rows", () => {
  test("close() clears the body, a language change while closed rebuilds nothing, and reopening repopulates", async () => {
    globalThis.fetch = async () => ({ ok: true, status: 200, json: async () => CHANGELOG });
    const { switchLanguage } = await import("../src/scripts/i18n.js");
    const fresh = await import("../src/scripts/changelog-modal.js?release=1");
    await fresh.openChangelogModal({});
    const modal = document.body.children.at(-1);
    const [header] = modal.children[0].children;
    const body = modal.children[0].children[1];
    assert.ok(body.children.length > 0, "open renders rows");

    header.children[1].click();
    assert.equal(modal.classList.contains("open"), false);
    assert.equal(body.children.length, 0, "close releases the rows");

    await switchLanguage("th");
    assert.equal(body.children.length, 0, "a language change while closed must not rebuild rows");
    await switchLanguage("en");

    await fresh.openChangelogModal({});
    assert.equal(modal.classList.contains("open"), true);
    assert.ok(body.children.length > 0, "reopening repopulates the rows");
    fresh._unsubscribeChangelogForTest();
  });
});

describe("cold-cache reveal race", () => {
  test("data arriving before the lazy modals stylesheet reveal still renders once the modal opens", async () => {
    globalThis.fetch = async () => ({ ok: true, status: 200, json: async () => CHANGELOG });
    const { _resetTabStylesForTest } = await import("../src/scripts/tab-styles.js");
    _resetTabStylesForTest();
    const prevWindow = globalThis.window;
    globalThis.window = { __FGO_TAB_CSS__: { modals: "modals.css" } };
    try {
      const fresh = await import("../src/scripts/changelog-modal.js?coldrace=1");
      const opened = fresh.openChangelogModal({});
      const modal = document.body.children.at(-1);

      // The log resolves while the stylesheet link is still loading, so the modal is not open yet.
      await opened;
      assert.equal(modal.classList.contains("open"), false, "the stylesheet reveal is still pending");
      const body = modal.children[0].children[1];
      assert.equal(body.children.length, 0, "nothing renders before the modal opens");

      // Finish the deferred stylesheet load: the reveal callback must render the rows now.
      document.head.children.at(-1).dispatch("load");
      await new Promise((resolve) => setTimeout(resolve, 0));

      assert.equal(modal.classList.contains("open"), true, "the reveal opens the modal");
      assert.ok(body.children.length > 0, "the rows render once the modal opens");
      fresh._unsubscribeChangelogForTest();
    } finally {
      globalThis.window = prevWindow;
      _resetTabStylesForTest();
    }
  });
});
