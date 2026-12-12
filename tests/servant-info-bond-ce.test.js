import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

/* ============================================
   Minimal but faithful DOM mock for the modal builders.
   ============================================ */
class MockClassList {
  constructor() {
    this._classes = new Set();
  }
  add(...names) {
    names.forEach((n) => this._classes.add(n));
  }
  remove(...names) {
    names.forEach((n) => this._classes.delete(n));
  }
  contains(name) {
    return this._classes.has(name);
  }
  get value() {
    return [...this._classes].join(" ");
  }
}

class MockTextNode {
  constructor(text) {
    this.nodeType = 3;
    this._text = String(text);
    this.parentNode = null;
  }
  get textContent() {
    return this._text;
  }
  set textContent(value) {
    this._text = String(value);
  }
  cloneNode() {
    return new MockTextNode(this._text);
  }
}

class MockElement {
  constructor(tagName) {
    this.tagName = String(tagName).toUpperCase();
    this.classList = new MockClassList();
    this.attributes = {};
    this.children = [];
    this.parentNode = null;
    this.style = {};
    this.dataset = {};
    this._listeners = new Map();
    this._text = "";
    this.hidden = false;
    this.tabIndex = 0;
  }
  set className(value) {
    if (value)
      String(value)
        .split(/\s+/)
        .filter(Boolean)
        .forEach((c) => this.classList.add(c));
  }
  get className() {
    return this.classList.value;
  }
  setAttribute(key, value) {
    this.attributes[key] = String(value);
  }
  getAttribute(key) {
    return key in this.attributes ? this.attributes[key] : null;
  }
  removeAttribute(key) {
    delete this.attributes[key];
  }
  appendChild(child) {
    if (child && child.tagName === "#FRAGMENT") {
      child.children.forEach((c) => this.appendChild(c));
      return child;
    }
    child.parentNode = this;
    this.children.push(child);
    return child;
  }
  append(...nodes) {
    nodes.forEach((n) => this.appendChild(n));
  }
  replaceChildren(...nodes) {
    this.children = [];
    nodes.forEach((n) => this.appendChild(n));
  }
  remove() {
    if (!this.parentNode) return;
    const idx = this.parentNode.children.indexOf(this);
    if (idx >= 0) this.parentNode.children.splice(idx, 1);
  }
  cloneNode(deep) {
    const copy = new MockElement(this.tagName);
    copy.classList = new MockClassList();
    this.classList._classes.forEach((c) => copy.classList.add(c));
    copy.attributes = { ...this.attributes };
    copy.style = { ...this.style };
    copy.dataset = { ...this.dataset };
    copy._text = this._text;
    copy.hidden = this.hidden;
    copy.tabIndex = this.tabIndex;
    if (deep) this.children.forEach((c) => copy.appendChild(c.cloneNode(true)));
    return copy;
  }
  addEventListener(type, fn) {
    if (!this._listeners.has(type)) this._listeners.set(type, []);
    this._listeners.get(type).push(fn);
  }
  removeEventListener(type, fn) {
    const list = this._listeners.get(type) || [];
    this._listeners.set(
      type,
      list.filter((l) => l !== fn),
    );
  }
  dispatch(type, event) {
    (this._listeners.get(type) || []).forEach((fn) => fn(event));
  }
  contains(node) {
    if (node === this) return true;
    return this.children.some((c) => c && typeof c.contains === "function" && c.contains(node));
  }
  focus() {
    globalThis.document.activeElement = this;
  }
  get isConnected() {
    return true;
  }
  getBoundingClientRect() {
    return { width: 160, height: 40, left: 0, top: 0 };
  }
  querySelector(selector) {
    const found = this._findAll(selector);
    return found[0] || null;
  }
  querySelectorAll(selector) {
    return this._findAll(selector);
  }
  _findAll(selector) {
    const all = selector === "*";
    const isClass = !all && selector.startsWith(".");
    const target = isClass ? selector.slice(1) : selector.toUpperCase();
    const matches = (child) =>
      all || (isClass ? child.classList && child.classList.contains(target) : child.tagName === target);
    const out = [];
    const walk = (node) => {
      if (!node || !Array.isArray(node.children)) return;
      node.children.forEach((child) => {
        if (matches(child)) out.push(child);
        walk(child);
      });
    };
    walk(this);
    return out;
  }
  set textContent(value) {
    this.children = [];
    this._text = value == null ? "" : String(value);
  }
  get textContent() {
    if (this.children.length) return this.children.map((c) => c.textContent || "").join("");
    return this._text;
  }
}

function makeFragment() {
  return {
    tagName: "#FRAGMENT",
    children: [],
    appendChild(child) {
      if (child && child.tagName === "#FRAGMENT") {
        child.children.forEach((c) => this.appendChild(c));
        return child;
      }
      child.parentNode = this;
      this.children.push(child);
      return child;
    },
  };
}

globalThis.document = {
  body: new MockElement("body"),
  activeElement: null,
  _listeners: new Map(),
  documentElement: (() => {
    const el = new MockElement("html");
    el.dataset = {};
    return el;
  })(),
  createElement: (tag) => new MockElement(tag),
  createTextNode: (text) => new MockTextNode(text),
  createDocumentFragment: () => makeFragment(),
  getElementById: () => null,
  querySelector: () => null,
  addEventListener(type, fn) {
    if (!this._listeners.has(type)) this._listeners.set(type, []);
    this._listeners.get(type).push(fn);
  },
  removeEventListener(type, fn) {
    const list = this._listeners.get(type) || [];
    this._listeners.set(
      type,
      list.filter((l) => l !== fn),
    );
  },
  dispatch(type, event) {
    (this._listeners.get(type) || []).forEach((fn) => fn(event));
  },
};
globalThis.window = {
  innerWidth: 1200,
  innerHeight: 800,
  getComputedStyle: () => ({ zoom: "1" }),
  addEventListener() {},
  removeEventListener() {},
};

const { IMAGE_VERSION } = await import("../src/scripts/constants.js");
const { EMPTY_EFFECTS_FALLBACK } = await import("../src/scripts/servant-info/formatters.js");
const { buildServantMarkdown } = await import("../src/scripts/servant-info/markdown-export.js");
const { detailModalCombatMethods } = await import("../src/scripts/servant-info/detail-modal-combat.js");
const { detailModalCaptureMethods } = await import("../src/scripts/servant-info/detail-modal-capture.js");
const { detailModalHeroMethods } = await import("../src/scripts/servant-info/detail-modal-hero.js");
const { ServantInfoGrid } = await import("../src/scripts/servant-info-grid.js");

const BOND_CE = {
  id: 9300200,
  name: "Sacred Devotion",
  originalName: "\u8056\u306a\u308b\u732e\u8eab",
  equipLine: "Only when equipped on Arash (Archer)",
  effects: ['Apply a state {{icon:bufficon_306}} that "Restore HP by 5000 for all allies" when defeated for yourself'],
};

function buildCtx(overrides = {}) {
  return {
    ...ServantInfoGrid,
    ...detailModalCombatMethods,
    ...detailModalCaptureMethods,
    ...detailModalHeroMethods,
    ...overrides,
  };
}

function findIcon(root) {
  return root.querySelectorAll("img").find((el) => el.classList.contains("f-buff-icon")) || null;
}

function walk(root, fn) {
  fn(root);
  if (!Array.isArray(root.children)) return;
  root.children.forEach((child) => {
    if (child && child.tagName) walk(child, fn);
  });
}

test("Bond CE card renders header, image, and effect bullets from shared renderer", () => {
  const ctx = buildCtx();
  const card = ctx._buildBondCeCard([BOND_CE]);

  assert.ok(card.classList.contains("f-section-box"), "reuses section box container");
  assert.ok(card.textContent.includes(`Bond Craft Essence (${BOND_CE.name})`), "exact header text");
  assert.ok(!card.textContent.includes("\u2605"), "no duplicate rarity stars");
  assert.ok(!card.textContent.includes("Only when equipped"), "no italic equipLine subtitle");

  const img = card.querySelectorAll("img").find((el) => el.classList.contains("servant-info-portrait"));
  assert.ok(img, "bond CE image present");
  assert.equal(img.getAttribute("src"), `craft_essences/${BOND_CE.id}.webp?v=${IMAGE_VERSION}`);
  assert.ok(img.getAttribute("alt").includes(BOND_CE.name), "descriptive alt");
  assert.equal(img.getAttribute("loading"), "lazy");

  const ul = card.querySelector(".f-bullet-list");
  assert.ok(ul, "bullet list rendered");
  assert.equal(ul.children.length, BOND_CE.effects.length);
  const icon = findIcon(ul);
  assert.ok(icon, "inline buff icon rendered via shared appendHighlightedEffect");
  assert.equal(icon.getAttribute("src"), "buff_icons/bufficon_306.webp");

  ctx._closeCaptureMenu();
});

test("Bond CE card renders one body row per CE with a separator before each", () => {
  const ctx = buildCtx();
  const second = { ...BOND_CE, id: 9300300, name: "Second Bond CE" };
  const card = ctx._buildBondCeCard([BOND_CE, second]);

  assert.ok(
    card.textContent.includes(`Bond Craft Essence (${BOND_CE.name} / ${second.name})`),
    "joined header lists every CE name",
  );
  assert.equal(card.querySelectorAll(".f-bond-ce-body").length, 2, "one body row per CE");
  assert.equal(card.querySelectorAll(".f-section-separator").length, 2, "separator before each body row");
  const portraits = card.querySelectorAll("img").filter((el) => el.classList.contains("servant-info-portrait"));
  assert.deepEqual(
    portraits.map((el) => el.getAttribute("src")),
    [`craft_essences/${BOND_CE.id}.webp?v=${IMAGE_VERSION}`, `craft_essences/${second.id}.webp?v=${IMAGE_VERSION}`],
  );

  ctx._closeCaptureMenu();
});

test("Bond CE with altId renders a pure-CSS swap of canonical and male-master art", () => {
  const ctx = buildCtx();
  const withAlt = { ...BOND_CE, altId: 9300201 };
  const card = ctx._buildBondCeCard([withAlt]);

  assert.ok(card.querySelector(".servant-swap-wrap"), "swap wrapper present");
  const portraits = card.querySelectorAll("img").filter((el) => el.classList.contains("servant-info-portrait"));
  assert.equal(portraits.length, 2, "two layered portraits");
  assert.deepEqual(
    portraits.map((el) => el.getAttribute("src")),
    [`craft_essences/${withAlt.id}.webp?v=${IMAGE_VERSION}`, `craft_essences/${withAlt.altId}.webp?v=${IMAGE_VERSION}`],
  );
  assert.ok(portraits[0].classList.contains("servant-swap-a"), "canonical layer is swap-a");
  assert.ok(portraits[1].classList.contains("servant-swap-b"), "alternate layer is swap-b");
  assert.equal(portraits[1].getAttribute("aria-hidden"), "true", "alternate layer is aria-hidden");
  assert.equal(portraits[1].getAttribute("loading"), "lazy");

  walk(card, (node) => {
    assert.equal(node.getAttribute("style"), null, `no inline style= on <${node.tagName}>`);
  });

  ctx._closeCaptureMenu();
});

test("capture clone freezes swap layers to the canonical portrait", () => {
  const layerA = new MockElement("img");
  layerA.classList.add("servant-swap-a");
  const layerB = new MockElement("img");
  layerB.classList.add("servant-swap-b");
  const clone = new MockElement("div");
  clone.append(layerA, layerB);

  detailModalCaptureMethods._freezeSwapLayers(clone);

  assert.equal(layerA.style.opacity, "1", "canonical layer fully opaque");
  assert.equal(layerB.style.opacity, "0", "alternate layer hidden");
  assert.equal(layerA.style.animation, "none");
  assert.equal(layerB.style.animation, "none");
});

// Emulate modern-screenshot inlining both the physical (width/height) and logical (inline-size/block-size) size forms.
function captureSizingStyle(init = {}) {
  const style = {
    removeProperty: (p) => delete style[p],
    setProperty: (p, v) => {
      style[p] = v;
    },
    ...init,
  };
  return style;
}

test("capture clone strips inline sizing on both axes and keeps min-* floors and IMG sizing", () => {
  const header = new MockElement("div");
  header.classList.add("f-section-header");
  header.style = captureSizingStyle({
    width: "768px",
    height: "32px",
    "min-width": "auto",
    "min-height": "32px",
    "inline-size": "768px",
    "block-size": "32px",
    "min-inline-size": "auto",
    "min-block-size": "32px",
  });
  const img = new MockElement("img");
  img.style = captureSizingStyle({ width: "32px", height: "32px" });
  const clone = new MockElement("div");
  clone.appendChild(header);
  clone.appendChild(img);

  detailModalCaptureMethods._prepareCaptureClone(clone);

  assert.equal(header.style.width, undefined, "physical width stripped so inlined widths cannot force early wrap");
  assert.equal(header.style["inline-size"], undefined, "logical inline-size stripped (same early-wrap guard)");
  assert.equal(
    header.style.height,
    undefined,
    "physical height stripped so a frozen height cannot leave a phantom line",
  );
  assert.equal(header.style["block-size"], undefined, "logical block-size stripped (same phantom-height guard)");
  assert.equal(header.style["min-height"], "32px", "min-height floor kept so a short NP header cannot collapse");
  assert.equal(header.style["min-block-size"], "32px", "logical min floor kept");
  assert.equal(header.style["min-width"], "auto", "min-width kept");
  assert.equal(header.style["min-inline-size"], "auto", "logical min-width kept");
  assert.equal(img.style.width, "32px", "IMG sizing kept (glyph/icon geometry must survive)");
  assert.equal(img.style.height, "32px", "IMG height kept");
});

test("capture clone flips descendant lazy imgs to eager so offscreen media loads", () => {
  const liveImg = new MockElement("img");
  liveImg.setAttribute("src", "buff_icons/bufficon_398.webp");
  liveImg.setAttribute("loading", "lazy");
  const nested = new MockElement("div");
  nested.appendChild(liveImg);
  const card = new MockElement("div");
  card.classList.add("f-section-box");
  card.setAttribute("id", "live-card");
  card.appendChild(nested);

  const clone = card.cloneNode(true);
  detailModalCaptureMethods._scrubCaptureClone(clone);

  const cloneImg = clone.querySelectorAll("img")[0];
  assert.ok(cloneImg, "clone keeps the img");
  assert.equal(cloneImg.getAttribute("loading"), "eager", "clone img attribute is eager");
  assert.equal(cloneImg.loading, "eager", "clone img property is eager");
  assert.equal(liveImg.getAttribute("loading"), "lazy", "live card img stays lazy");
});

test("capture export downgrades the modern-screenshot waitUntilLoad timeout to a 3s backstop", () => {
  const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
  const src = fs.readFileSync(path.join(repoRoot, "src/scripts/servant-info/detail-modal-capture.js"), "utf8");
  const fn = src.slice(src.indexOf("async _exportNodeAsPng"), src.indexOf("async _saveCardAsPng"));
  assert.match(fn, /timeout:\s*3000/, "export uses the 3s backstop");
  assert.doesNotMatch(fn, /timeout:\s*10000/, "the old 10s timeout is gone");
  assert.match(fn, /domToCanvas/, "export renders through domToCanvas so the pixel trim can run");
  assert.match(
    fn,
    /CAPTURE_HEIGHT_HEADROOM/,
    "canvas is rendered taller than the measured frame for the trim headroom",
  );
});

test("capture export encodes the final surface once and zeroes both canvas backing stores", () => {
  const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
  const src = fs.readFileSync(path.join(repoRoot, "src/scripts/servant-info/detail-modal-capture.js"), "utf8");
  const fn = src.slice(src.indexOf("async _exportNodeAsPng"), src.indexOf("async _saveCardAsPng"));
  assert.match(fn, /finalCanvas\.toBlob/, "the encode prefers toBlob");
  assert.match(fn, /URL\.createObjectURL/, "the blob path yields an object URL");
  assert.equal((fn.match(/\.toDataURL\(/g) || []).length, 1, "toDataURL survives only as the toBlob fallback");
  assert.match(fn, /canvas\.width = 0/);
  assert.match(fn, /canvas\.height = 0/);
  assert.match(fn, /trimmed\.width = 0/);
  assert.match(fn, /trimmed\.height = 0/);
});

test("Bond CE card falls back when effects are empty and has zero inline style attributes", () => {
  const ctx = buildCtx();
  const card = ctx._buildBondCeCard([{ ...BOND_CE, effects: [] }]);

  const fallback = card.querySelector(".f-table-val");
  assert.ok(fallback, "fallback element present");
  assert.equal(fallback.textContent, EMPTY_EFFECTS_FALLBACK.bondCE);

  walk(card, (node) => {
    assert.equal(node.getAttribute("style"), null, `no inline style= on <${node.tagName}>`);
  });

  ctx._closeCaptureMenu();
});

test("Bond CE card is wireable to the capture menu with a Bond CE label", () => {
  const ctx = buildCtx();
  const card = ctx._buildBondCeCard([BOND_CE]);
  assert.equal(card.tabIndex, -1, "capture marker attached");

  document.body.children = [];
  card.dispatch("contextmenu", {
    preventDefault() {},
    clientX: 20,
    clientY: 20,
    target: card,
  });

  const menu = document.body.children.find((el) => el.classList.contains("f-capture-menu"));
  assert.ok(menu, "capture menu opened");
  const item = menu.querySelector(".f-capture-menu-item");
  assert.equal(item.textContent, "Save Bond CE as Image");

  ctx._closeCaptureMenu();
});

function openCaptureMenu(ctx, type) {
  const card = new MockElement("div");
  card._slot = { type };
  ctx._attachCaptureMenu(card);
  document.body.children = [];
  card.dispatch("contextmenu", { preventDefault() {}, clientX: 20, clientY: 20, target: card });
  const menu = document.body.children.find((el) => el.classList.contains("f-capture-menu"));
  return { card, menu, items: menu.querySelectorAll(".f-capture-menu-item") };
}

test("skill card opens a two-item capture menu with a with-Servant image option", () => {
  const ctx = buildCtx();
  const { items } = openCaptureMenu(ctx, "skill");
  assert.deepEqual(
    items.map((i) => i.textContent),
    ["Save Skill as Image", "Save Skill with Servant as Image"],
  );
  ctx._closeCaptureMenu();
});

test("NP card opens a two-item capture menu with a with-Servant image option", () => {
  const ctx = buildCtx();
  const { items } = openCaptureMenu(ctx, "np");
  assert.deepEqual(
    items.map((i) => i.textContent),
    ["Save NP as Image", "Save NP with Servant as Image"],
  );
  ctx._closeCaptureMenu();
});

test("passive, append, and bond CE cards keep a single-item capture menu", () => {
  const expected = {
    passive: "Save Passive as Image",
    append: "Save Append as Image",
    bondCE: "Save Bond CE as Image",
  };
  for (const [type, label] of Object.entries(expected)) {
    const ctx = buildCtx();
    const { items } = openCaptureMenu(ctx, type);
    assert.equal(items.length, 1, `${type} keeps one item`);
    assert.equal(items[0].textContent, label);
    ctx._closeCaptureMenu();
  }
});

test("the with-Servant menu option dispatches to the composite capture", () => {
  const calls = [];
  const ctx = buildCtx({
    _saveCardAsPng: (card) => calls.push(["single", card]),
    _saveCardWithServantAsPng: (card) => calls.push(["withServant", card]),
  });
  const { card, items } = openCaptureMenu(ctx, "skill");
  items[0].dispatch("click", {});
  items[1].dispatch("click", {});
  assert.deepEqual(calls[0], ["single", card]);
  assert.deepEqual(calls[1], ["withServant", card]);
  ctx._closeCaptureMenu();
});

test("capture menu arrow keys wrap focus between items", () => {
  const ctx = buildCtx();
  const { items } = openCaptureMenu(ctx, "np");
  assert.equal(document.activeElement, items[0], "first item focused on open");
  document.dispatch("keydown", { key: "ArrowDown", preventDefault() {} });
  assert.equal(document.activeElement, items[1], "ArrowDown moves down");
  document.dispatch("keydown", { key: "ArrowDown", preventDefault() {} });
  assert.equal(document.activeElement, items[0], "ArrowDown wraps to first");
  document.dispatch("keydown", { key: "ArrowUp", preventDefault() {} });
  assert.equal(document.activeElement, items[1], "ArrowUp wraps to last");
  ctx._closeCaptureMenu();
});

/* ============================================
   Multi-form / multi-ascension capture
   ============================================ */
function servantModalState() {
  return {
    svt: { formatted: {} },
    activeFormIndex: 0,
    servantForms: [
      { index: 0, label: "Form 1", key: "form 1" },
      { index: 1, label: "Form 2", key: "form 2" },
    ],
    slotCards: [],
  };
}

function servantFormSkillSlot() {
  return {
    slotKey: "skill_1",
    type: "skill",
    tiers: [0],
    activeTier: 0,
    activeTierByForm: {},
    variantsByTier: {
      0: {
        tier: 0,
        type: "skill",
        cleanTitle: "Skill 1",
        cooldown: "Cooldown 7-5 turns",
        effects: ["Increase ATK"],
        forms: [
          { label: "If Form 1", name: "Alpha", effects: ["Increase ATK"] },
          { label: "If Form 2", name: "Beta", effects: ["Increase DEF"] },
        ],
      },
    },
  };
}

function ascensionSkillSlot() {
  return {
    slotKey: "skill_3",
    type: "skill",
    tiers: [0],
    activeTier: 0,
    activeTierByForm: {},
    variantsByTier: {
      0: {
        tier: 0,
        type: "skill",
        cleanTitle: "Skill 3 (Ray Horizon A)",
        cooldown: "",
        effects: ["Deal damage"],
        forms: [
          { label: "1st&2nd Ascension", name: "Ray Horizon A", effects: ["Deal damage"] },
          { label: "3rd Ascension", name: "Ray Horizon A", effects: ["Deal more damage"] },
        ],
      },
    },
  };
}

// Emiya-like NP: same name, device modes only (buttons land in .f-np-options-bar, no ascension/servant form attr).
function npDeviceSlot() {
  return {
    slotKey: "np_1",
    type: "np",
    tiers: [0],
    activeTier: 0,
    activeTierByForm: {},
    variantsByTier: {
      0: {
        tier: 0,
        type: "np",
        cleanTitle: "Noble Phantasm (Unlimited Blade Works)",
        metaLines: ["1 Hit"],
        effects: ["Deal damage"],
        forms: [
          { label: "Buster", name: "Unlimited Blade Works", metaLines: ["1 Hit"], effects: ["Deal damage"] },
          { label: "Arts", name: "Unlimited Blade Works", metaLines: ["1 Hit"], effects: ["Increase NP"] },
        ],
      },
    },
  };
}

function jekyllSkillSlot() {
  return {
    slotKey: "skill_1",
    type: "skill",
    tiers: [0, 1],
    activeTier: 0,
    activeTierByForm: {},
    variantsByTier: {
      0: { tier: 0, type: "skill", cleanTitle: "Skill 1", cooldown: "Cooldown 7-5 turns", effects: [], forms: [] },
      1: {
        tier: 1,
        type: "skill",
        cleanTitle: "Skill 1",
        cooldown: "Cooldown 7-5 turns",
        effects: ["Increase ATK"],
        forms: [
          { label: "If Jekyll", name: "Double Entities A+", effects: ["Increase ATK"] },
          { label: "If Hyde", name: "Double Entities A+", effects: ["Increase Buster"] },
        ],
      },
    },
  };
}

function openSlotMenu(ctx, slot, modalState) {
  const card = new MockElement("div");
  card._slot = slot;
  card._refs = { formBar: new MockElement("div") };
  ctx._modalState = modalState;
  ctx._attachCaptureMenu(card);
  document.body.children = [];
  card.dispatch("contextmenu", { preventDefault() {}, clientX: 20, clientY: 20, target: card });
  const menu = document.body.children.find((el) => el.classList.contains("f-capture-menu"));
  return { card, menu, items: menu.querySelectorAll(".f-capture-menu-item") };
}

test("multi-form and multi-ascension skill cards expose dynamic All Forms/Ascensions labels", () => {
  const cases = [
    { type: "skill", slot: servantFormSkillSlot(), modal: servantModalState(), noun: "Forms" },
    {
      type: "skill",
      slot: ascensionSkillSlot(),
      modal: { svt: { formatted: {} }, servantForms: null, activeFormIndex: 0 },
      noun: "Ascensions",
    },
  ];
  for (const c of cases) {
    const ctx = buildCtx();
    const { items } = openSlotMenu(ctx, c.slot, c.modal);
    const kind = c.type === "np" ? "NP" : "Skill";
    assert.deepEqual(
      items.map((i) => i.textContent),
      [
        `Save ${kind} as Image`,
        `Save ${kind} with Servant as Image`,
        `Save All ${c.noun} as Image`,
        `Save All ${c.noun} with Servant as Image`,
      ],
      `${c.noun} labels`,
    );
    ctx._closeCaptureMenu();
  }
});

test("below-title NP device forms classify as choices, not forms, so the menu offers All Choices", () => {
  const ctx = buildCtx();
  const { items } = openSlotMenu(ctx, npDeviceSlot(), {
    svt: { formatted: {} },
    servantForms: null,
    activeFormIndex: 0,
  });
  assert.deepEqual(
    items.map((i) => i.textContent),
    [
      "Save NP as Image",
      "Save NP with Servant as Image",
      "Save All Choices as Image",
      "Save All Choices with Servant as Image",
    ],
  );
  ctx._closeCaptureMenu();
});

test("inline option choices (Select N / Nth Time / % Chance) append the All Choices menu", () => {
  const cases = [
    { name: "Select N Options", effects: ["Select 2 Options", "[Option 1] Increase ATK", "[Option 2] Increase DEF"] },
    { name: "Nth Time", effects: ["[1st Time]", "Increase ATK", "[2nd Time]", "Increase DEF"] },
    { name: "Percent chance", effects: ["[50% Chance]", "Increase ATK", "[100% Chance]", "Increase DEF"] },
  ];
  for (const c of cases) {
    const ctx = buildCtx();
    const slot = {
      slotKey: "skill_1",
      type: "skill",
      tiers: [0],
      activeTier: 0,
      activeTierByForm: {},
      variantsByTier: { 0: { tier: 0, type: "skill", cleanTitle: "Skill 1", effects: c.effects, forms: [] } },
    };
    const { items } = openSlotMenu(ctx, slot, { svt: { formatted: {} }, servantForms: null, activeFormIndex: 0 });
    assert.deepEqual(
      items.map((i) => i.textContent),
      [
        "Save Skill as Image",
        "Save Skill with Servant as Image",
        "Save All Choices as Image",
        "Save All Choices with Servant as Image",
      ],
      `${c.name}: menu`,
    );
    ctx._closeCaptureMenu();
  }
});

test("a mixed form+choice slot offers both All Forms and All Choices", () => {
  const ctx = buildCtx();
  const slot = servantFormSkillSlot();
  slot.variantsByTier[0].forms[0].effects = ["[1st Time]", "Increase ATK", "[2nd Time]", "Increase DEF"];
  slot.variantsByTier[0].forms[1].effects = ["[1st Time]", "Increase DEF", "[2nd Time]", "Increase ATK"];
  const { items } = openSlotMenu(ctx, slot, servantModalState());
  assert.deepEqual(
    items.map((i) => i.textContent),
    [
      "Save Skill as Image",
      "Save Skill with Servant as Image",
      "Save All Forms as Image",
      "Save All Forms with Servant as Image",
      "Save All Choices as Image",
      "Save All Choices with Servant as Image",
    ],
  );
  ctx._closeCaptureMenu();
});

test("single-form skill/NP cards keep the two-item menu", () => {
  const ctx = buildCtx();
  const slot = {
    slotKey: "skill_1",
    type: "skill",
    tiers: [0],
    activeTier: 0,
    activeTierByForm: {},
    variantsByTier: {
      0: { tier: 0, type: "skill", cleanTitle: "Skill 1", effects: [], forms: [{ label: "Only", name: "A" }] },
    },
  };
  const { items } = openSlotMenu(ctx, slot, { svt: { formatted: {} }, servantForms: null, activeFormIndex: 0 });
  assert.deepEqual(
    items.map((i) => i.textContent),
    ["Save Skill as Image", "Save Skill with Servant as Image"],
  );
  ctx._closeCaptureMenu();
});

test("capture menu adds All Forms items only when the active tier exposes multiple forms", () => {
  const ctx = buildCtx();
  const slot = jekyllSkillSlot();
  const card = new MockElement("div");
  card._slot = slot;
  card._refs = { formBar: new MockElement("div") };
  ctx._modalState = servantModalState();
  ctx._attachCaptureMenu(card);

  document.body.children = [];
  slot.activeTier = 0;
  card.dispatch("contextmenu", { preventDefault() {}, clientX: 20, clientY: 20, target: card });
  let menu = document.body.children.find((el) => el.classList.contains("f-capture-menu"));
  assert.equal(menu.querySelectorAll(".f-capture-menu-item").length, 2, "base tier: two items");
  ctx._closeCaptureMenu();

  document.body.children = [];
  slot.activeTier = 1;
  card.dispatch("contextmenu", { preventDefault() {}, clientX: 20, clientY: 20, target: card });
  menu = document.body.children.find((el) => el.classList.contains("f-capture-menu"));
  assert.deepEqual(
    menu.querySelectorAll(".f-capture-menu-item").map((i) => i.textContent),
    [
      "Save Skill as Image",
      "Save Skill with Servant as Image",
      "Save All Forms as Image",
      "Save All Forms with Servant as Image",
    ],
    "rank-up tier: four items",
  );
  ctx._closeCaptureMenu();
});

test("_saveAllFormsCardAsPng stacks a detached card per form at the active tier without mutating the live slot", async () => {
  const cases = [
    {
      name: "global servant form",
      slot: servantFormSkillSlot(),
      modal: servantModalState(),
      noun: "Forms",
      idx: [0, 1],
    },
    {
      name: "ascension form",
      slot: ascensionSkillSlot(),
      modal: { svt: { formatted: {} }, servantForms: null, activeFormIndex: 0 },
      noun: "Ascensions",
      idx: [0, 1],
    },
  ];
  for (const c of cases) {
    const captured = [];
    const ctx = buildCtx({ _captureCardNodes: async (card, nodes, title) => captured.push({ nodes, title }) });
    ctx._modalState = c.modal;
    const liveCard = new MockElement("div");
    liveCard.classList.add("f-section-box");
    liveCard._slot = c.slot;
    liveCard._refs = { titleText: { textContent: "Slot Title" }, formBar: new MockElement("div") };

    await ctx._saveAllFormsCardAsPng(liveCard, false);

    assert.equal(captured.length, 1, `${c.name}: one capture`);
    const { nodes, title } = captured[0];
    assert.equal(title, `All ${c.noun} Slot Title`, `${c.name}: title`);
    assert.equal(nodes.length, c.idx.length, `${c.name}: one card per form`);
    nodes.forEach((node, i) => {
      const active = node.querySelectorAll(".f-option-btn").filter((b) => b.classList.contains("active"));
      assert.equal(active.length, 1, `${c.name}: exactly one active pill per card`);
      assert.equal(active[0].getAttribute("data-form-idx"), String(c.idx[i]), `${c.name}: form ${c.idx[i]} active`);
    });
    assert.equal(liveCard._slot.activeTier, 0, `${c.name}: live activeTier untouched`);
    assert.deepEqual(liveCard._slot.activeTierByForm, {}, `${c.name}: live tier map untouched`);
  }
});

function choicesCard(slot, { formBarVisible = false } = {}) {
  const card = new MockElement("div");
  card.classList.add("f-section-box");
  card._slot = slot;
  const formBar = new MockElement("div");
  formBar.classList.add("f-form-selector-bar");
  formBar.hidden = !formBarVisible;
  if (formBarVisible) {
    const group = new MockElement("div");
    group.classList.add("f-option-btn-group");
    formBar.appendChild(group);
  }
  card.appendChild(formBar);
  const header = new MockElement("div");
  header.classList.add("f-section-header");
  const title = new MockElement("span");
  title.classList.add("f-title-text");
  title.textContent = "Slot Title";
  header.appendChild(title);
  card.appendChild(header);
  card._refs = { titleText: title, formBar };
  return card;
}

function inlineChoiceSlot(effects) {
  return {
    slotKey: "skill_1",
    type: "skill",
    tiers: [0],
    activeTier: 0,
    activeTierByForm: {},
    variantsByTier: { 0: { tier: 0, type: "skill", cleanTitle: "Skill 1", effects, forms: [] } },
  };
}

test("_getActiveSlotChoicesInfo classifies the three choice sources and rejects non-choice slots", () => {
  const ctx = buildCtx();
  const plain = {
    svt: { formatted: {} },
    servantForms: null,
    activeFormIndex: 0,
  };
  const npCard = choicesCard(npDeviceSlot());
  assert.equal(ctx._getActiveSlotChoicesInfo(npCard, plain).source, "npForms");

  const mashSlot = {
    slotKey: "np_1",
    type: "np",
    tiers: [0],
    activeTier: 0,
    activeTierByForm: {},
    variantsByTier: {
      0: {
        tier: 0,
        type: "np",
        cleanTitle: "Noble Phantasm (Lord Camelot)",
        effects: [],
        forms: [
          {
            label: "Paladin",
            name: "Lord Camelot",
            options: [
              { label: "Arts Special", name: "Lord Camelot", effects: ["Increase DEF"] },
              { label: "Buster AOE", name: "Lord Camelot", effects: ["Deal damage"] },
            ],
          },
        ],
      },
    },
  };
  assert.equal(ctx._getActiveSlotChoicesInfo(choicesCard(mashSlot), plain).source, "npOptions");

  const inlineSlot = inlineChoiceSlot(["[1st Time]", "Increase ATK", "[2nd Time]", "Increase DEF"]);
  assert.equal(ctx._getActiveSlotChoicesInfo(choicesCard(inlineSlot), plain).source, "inline");

  const single = inlineChoiceSlot(["Increase ATK"]);
  assert.equal(ctx._getActiveSlotChoicesInfo(choicesCard(single), plain), null, "no options: null");
});

test("_saveAllChoicesCardAsPng renders one card: header once, a pill bar + meta + effects per choice", async () => {
  const captured = [];
  const ctx = buildCtx({ _captureCardNodes: async (card, nodes, title) => captured.push({ nodes, title }) });
  ctx._modalState = { svt: { formatted: {} }, servantForms: null, activeFormIndex: 0 };
  const npSlot = npDeviceSlot();
  npSlot.variantsByTier[0].forms[1].metaLines = [];
  const card = choicesCard(npSlot);

  await ctx._saveAllChoicesCardAsPng(card, false);

  assert.equal(captured[0].title, "All Choices Slot Title");
  assert.equal(captured[0].nodes.length, 1, "single composite card");
  const box = captured[0].nodes[0];
  assert.ok(box.classList.contains("f-section-box"));
  assert.equal(box.querySelectorAll(".f-section-header").length, 1, "header rendered once");
  assert.equal(box.querySelectorAll(".f-option-selector-bar").length, 2, "one pill bar per choice");
  assert.equal(box.querySelectorAll(".f-section-separator").length, 2, "top separator plus one divider");
  const labels = ["Buster", "Arts"];
  box.querySelectorAll(".f-option-selector-bar").forEach((bar, i) => {
    const active = bar.querySelectorAll(".f-option-btn").filter((b) => b.classList.contains("active"));
    assert.equal(active.length, 1, "exactly one active pill");
    assert.equal(active[0].textContent, labels[i], `choice ${i} active`);
  });
  assert.equal(box.querySelectorAll(".f-hit-badge").length, 1, "only the choice carrying meta gets a badge");
  assert.equal(box.querySelectorAll(".f-effects-container").length, 2, "one effects list per choice");
  assert.equal(npSlot.activeTier, 0, "live slot untouched");
});

test("_saveAllChoicesCardAsPng renders each inline choice's full effects under its own pill bar, no hoisting", async () => {
  const captured = [];
  const ctx = buildCtx({ _captureCardNodes: async (card, nodes, title) => captured.push({ nodes, title }) });
  ctx._modalState = { svt: { formatted: {} }, servantForms: null, activeFormIndex: 0 };
  // parseSkillOptions copies the shared "Increase ATK" line into both options; each choice must still show it in full.
  const card = choicesCard(
    inlineChoiceSlot(["Select 2 Options", "Increase ATK", "[Option 1] Heal", "[Option 2] Damage"]),
  );

  await ctx._saveAllChoicesCardAsPng(card, false);
  const box = captured[0].nodes[0];
  const hosts = box.querySelectorAll(".f-effects-container");
  assert.equal(hosts.length, 2, "one full effects list per choice, nothing hoisted");
  assert.equal(box.querySelectorAll(".f-section-separator").length, 2, "top separator plus one inter-choice divider");
  assert.ok(hosts[0].textContent.includes("Increase ATK"), "choice 0 repeats the shared base line in full");
  assert.ok(hosts[0].textContent.includes("Heal"), "choice 0 renders its own line");
  assert.ok(hosts[1].textContent.includes("Increase ATK"), "choice 1 repeats the shared base line in full");
  assert.ok(hosts[1].textContent.includes("Damage"), "choice 1 renders its own line");

  const bars = box.querySelectorAll(".f-option-selector-bar");
  assert.ok(box.children.indexOf(bars[0]) < box.children.indexOf(hosts[0]), "choice 0's pill bar precedes its effects");
  assert.ok(
    box.children.indexOf(hosts[0]) < box.children.indexOf(bars[1]),
    "no block sits between choice 0's effects and choice 1",
  );

  const hero = new MockElement("div");
  hero.classList.add("servant-info-hero");
  await withModalBody(hero, () => ctx._saveAllChoicesCardAsPng(card, true));
  assert.equal(captured[1].title, "All Choices Slot Title with Servant");
  assert.equal(captured[1].nodes.length, 2, "hero stacked above the choices card");
  assert.ok(captured[1].nodes[0].classList.contains("servant-info-hero"), "hero first");
});

// Elisabeth Báthory (Brave) #138 skill_3 shape: five Chance pills all labelled "20%" with an upgraded shared prefix.
function duplicateLabelTierSlot() {
  const prefix = (pct) => [
    `[Usable only when your NP Gauge is ${pct} or higher]`,
    `Decrease NP Gauge by ${pct} for yourself [Demerit]`,
  ];
  const own = ["Effect A", "Effect B", "Effect C", "Effect D", "Effect E"];
  const withOptions = (pct) => [...prefix(pct), ...own.flatMap((e) => ["[20% Chance]", e])];
  return {
    slotKey: "skill_3",
    type: "skill",
    tiers: [0, 1],
    activeTier: 1,
    activeTierByForm: {},
    variantsByTier: {
      0: { tier: 0, type: "skill", cleanTitle: "Skill 3", effects: withOptions("100%"), forms: [] },
      1: { tier: 1, type: "skill", cleanTitle: "Skill 3", effects: withOptions("50%"), forms: [] },
    },
  };
}

test("tier-1 live options fall back to the clicked index when pill labels collide, keeping the prefix triangle", () => {
  const ctx = buildCtx();
  const slot = duplicateLabelTierSlot();
  const raw0 = slot.variantsByTier[0].effects;
  const raw1 = slot.variantsByTier[1].effects;
  const container = new MockElement("div");
  const render = (idx) =>
    ctx._renderOptionableEffects(
      container,
      raw1,
      { option: String(idx), subOption: "0" },
      (i) => render(i),
      "No effects.",
      [raw0, raw1],
    );
  render(0);

  const own = ["Effect A", "Effect B", "Effect C", "Effect D", "Effect E"];
  own.forEach((expected, k) => {
    container.querySelectorAll(".f-option-btn")[k].dispatch("click", {});
    const bullets = container.querySelectorAll(".f-bullet-item").map((li) => li.textContent);
    assert.ok(
      bullets.some((b) => b.includes(expected)),
      `pill ${k} renders ${expected}, not stuck on option 0`,
    );
    assert.equal(bullets.filter((b) => b.includes(expected)).length, 1, `pill ${k} renders exactly one own line`);
    assert.ok(bullets[0].includes("50%"), `pill ${k} shows the active-tier prefix`);
    assert.ok(bullets[0].includes("\u25b2"), `pill ${k} marks the upgraded prefix with a Rank Up triangle`);
  });
});

test("_saveAllChoicesCardAsPng keeps Rank Up markers on an upgraded inline slot under each pill bar", async () => {
  const captured = [];
  const ctx = buildCtx({ _captureCardNodes: async (card, nodes, title) => captured.push({ nodes, title }) });
  ctx._modalState = { svt: { formatted: {} }, servantForms: null, activeFormIndex: 0 };
  const slot = duplicateLabelTierSlot();
  const card = choicesCard(slot);

  await ctx._saveAllChoicesCardAsPng(card, false);

  const box = captured[0].nodes[0];
  const hosts = box.querySelectorAll(".f-effects-container");
  assert.equal(hosts.length, 5, "one full effects list per choice, no hoisted prefix block");
  assert.equal(box.querySelectorAll(".f-section-separator").length, 5, "top separator plus four inter-choice dividers");
  ["Effect A", "Effect B", "Effect C", "Effect D", "Effect E"].forEach((expected, i) => {
    assert.ok(hosts[i].textContent.includes(expected), `choice ${i} shows its own effect`);
    assert.ok(hosts[i].textContent.includes("50%"), `choice ${i} repeats the active-tier 50% prefix in full`);
    assert.ok(hosts[i].querySelectorAll(".f-rankup-mark").length >= 1, `choice ${i} keeps its Rank Up triangle`);
  });

  const bars = box.querySelectorAll(".f-option-selector-bar");
  assert.equal(bars.length, 5, "one pill bar per choice");
  assert.ok(
    box.children.indexOf(bars[0]) < box.children.indexOf(hosts[0]),
    "first pill bar follows the header separator directly",
  );
});

// Beni-Enma #475 skill_1: six [Nth Time] cycle choices; the 1st nests a [95% Chance]/[5% Chance] block.
function nestedChoiceSlot() {
  const cycle = (nth, inner) => [`[${nth} Time]`, "Gain Critical Stars by 20-30", ...inner];
  return {
    slotKey: "skill_1",
    type: "skill",
    tiers: [0],
    activeTier: 0,
    activeTierByForm: {},
    variantsByTier: {
      0: {
        tier: 0,
        type: "skill",
        cleanTitle: "Skill 1 (Kurakura's Meals A)",
        effects: [
          ...cycle("1st", [
            "[95% Chance]",
            "Increase ATK by 10-20% for all allies",
            "Increases Fullness gauge by 2 for all allies",
            "[5% Chance]",
            "Increase Max HP by 1000-2000 for all allies",
            "Increase NP Gauge by 10-20% for all allies",
          ]),
          ...cycle("2nd", ["Increase Max HP by 1000-2000 for all allies"]),
          ...cycle("3rd", ["Increase NP Gauge by 10-20% for all allies"]),
          ...cycle("4th", ["Increase NP Strength by 10-20%"]),
          ...cycle("5th", ["Increase Critical Strength by 30-50%"]),
          ...cycle("6th", ["Restore HP by 5000-10000 for all allies"]),
        ],
        forms: [],
      },
    },
  };
}

test("_getActiveSlotChoicesInfo attaches depth-2 subChoices only to the nesting outer choice", () => {
  const ctx = buildCtx();
  const plain = { svt: { formatted: {} }, servantForms: null, activeFormIndex: 0 };
  const info = ctx._getActiveSlotChoicesInfo(choicesCard(nestedChoiceSlot()), plain);
  assert.equal(info.source, "inline");
  assert.equal(info.choices.length, 6);
  assert.deepEqual(
    info.choices[0].subChoices.map((s) => s.label),
    ["95%", "5%"],
  );
  [1, 2, 3, 4, 5].forEach((i) => assert.equal(info.choices[i].subChoices, undefined, `choice ${i} has no nesting`));
});

test("_saveAllChoicesCardAsPng expands a nested choice into per-sub blocks pairing outer and inner pill bars", async () => {
  const captured = [];
  const ctx = buildCtx({ _captureCardNodes: async (card, nodes, title) => captured.push({ nodes, title }) });
  const slot = nestedChoiceSlot();
  ctx._modalState = { svt: { formatted: {} }, servantForms: null, activeFormIndex: 0 };
  const card = choicesCard(slot);

  await ctx._saveAllChoicesCardAsPng(card, false);

  const box = captured[0].nodes[0];
  assert.ok(box.classList.contains("f-section-box"), "single section box");
  assert.equal(box.querySelectorAll(".f-section-header").length, 1, "header rendered once");
  assert.equal(
    box.querySelectorAll(".f-option-selector-bar").length,
    9,
    "2 nested sub-blocks x 2 bars + 5 single-bar blocks",
  );
  assert.equal(box.querySelectorAll(".f-section-separator").length, 7, "1 header + 6 inter-block dividers");
  const hosts = box.querySelectorAll(".f-effects-container");
  assert.equal(hosts.length, 7, "one effects list per expanded block");

  const bars = box.querySelectorAll(".f-option-selector-bar");
  const activeLabels = (bar) =>
    bar
      .querySelectorAll(".f-option-btn")
      .filter((b) => b.classList.contains("active"))
      .map((b) => b.textContent);
  assert.deepEqual(activeLabels(bars[0]), ["1st Time"], "block 1 outer active");
  assert.deepEqual(activeLabels(bars[1]), ["95%"], "block 1 inner active");
  assert.deepEqual(activeLabels(bars[2]), ["1st Time"], "block 2 outer active");
  assert.deepEqual(activeLabels(bars[3]), ["5%"], "block 2 inner active");
  assert.equal(
    box.children.indexOf(bars[1]) - box.children.indexOf(bars[0]),
    1,
    "inner bar directly follows outer bar",
  );

  assert.ok(hosts[0].textContent.includes("Increase ATK by 10-20%"), "95% block renders its own effect");
  assert.ok(hosts[1].textContent.includes("Increase Max HP by 1000-2000"), "5% block renders its own effect");
  assert.ok(!box.textContent.includes("[95% Chance]"), "no raw 95% header bullet");
  assert.ok(!box.textContent.includes("[5% Chance]"), "no raw 5% header bullet");
  assert.equal(slot.activeTier, 0, "live slot untouched");
});

// Rank-up nested choice: duplicate inner [50% Chance] labels at both tiers to force index fallback.
function nestedRankUpSlot() {
  const tier = (v) => [
    "[1st Time]",
    `Base ${v}`,
    "[50% Chance]",
    `Effect X ${v}`,
    "[50% Chance]",
    `Effect Y ${v}`,
    "[2nd Time]",
    `Other ${v}`,
  ];
  return {
    slotKey: "skill_1",
    type: "skill",
    tiers: [0, 1],
    activeTier: 1,
    activeTierByForm: {},
    variantsByTier: {
      0: { tier: 0, type: "skill", cleanTitle: "Skill 1", effects: tier("100"), forms: [] },
      1: { tier: 1, type: "skill", cleanTitle: "Skill 1", effects: tier("200"), forms: [] },
    },
  };
}

test("_saveAllChoicesCardAsPng keeps Rank Up markers inside expanded nested sub-blocks (duplicate inner labels fall back by index)", async () => {
  const captured = [];
  const ctx = buildCtx({ _captureCardNodes: async (card, nodes, title) => captured.push({ nodes, title }) });
  ctx._modalState = { svt: { formatted: {} }, servantForms: null, activeFormIndex: 0 };
  await ctx._saveAllChoicesCardAsPng(choicesCard(nestedRankUpSlot()), false);

  const box = captured[0].nodes[0];
  const bars = box.querySelectorAll(".f-option-selector-bar");
  assert.equal(bars.length, 5, "2 nested sub-blocks x 2 bars + 1 flat block");
  const activeLabels = (bar) =>
    bar
      .querySelectorAll(".f-option-btn")
      .filter((b) => b.classList.contains("active"))
      .map((b) => b.textContent);
  assert.deepEqual(activeLabels(bars[1]), ["50%"], "first sub-block selects index 0");
  assert.deepEqual(activeLabels(bars[3]), ["50%"], "second sub-block selects index 1");

  const hosts = box.querySelectorAll(".f-effects-container");
  assert.equal(hosts.length, 3);
  assert.ok(hosts[0].textContent.includes("Effect X 200"), "sub 0 resolves its own tier-1 line, not the duplicate");
  assert.ok(hosts[1].textContent.includes("Effect Y 200"), "sub 1 resolves its own tier-1 line by index");
  assert.ok(hosts[0].textContent.includes("\u25b2"), "sub 0 marks the upgraded line");
  assert.ok(hosts[1].querySelectorAll(".f-rankup-mark").length >= 1, "rank-up triangle survives in nested sub-block");
});

test("_saveAllChoicesCardAsPng preserves Rank Up markers on upgraded below-title NP forms", async () => {
  const captured = [];
  const ctx = buildCtx({ _captureCardNodes: async (card, nodes, title) => captured.push({ nodes, title }) });
  ctx._modalState = { svt: { formatted: {} }, servantForms: null, activeFormIndex: 0 };
  const formsFor = (dmg, np) => [
    { label: "Buster", name: "Unlimited Blade Works", effects: [`Deal damage by ${dmg}`] },
    { label: "Arts", name: "Unlimited Blade Works", effects: [`Increase NP by ${np}`] },
  ];
  const slot = {
    slotKey: "np_1",
    type: "np",
    tiers: [0, 1],
    activeTier: 1,
    activeTierByForm: {},
    variantsByTier: {
      0: {
        tier: 0,
        type: "np",
        cleanTitle: "Noble Phantasm (UBW)",
        effects: [],
        forms: formsFor("300-500%", "300-500%"),
      },
      1: {
        tier: 1,
        type: "np",
        cleanTitle: "Noble Phantasm (UBW)",
        effects: [],
        forms: formsFor("400-600%", "600-900%"),
      },
    },
  };

  await ctx._saveAllChoicesCardAsPng(choicesCard(slot), false);

  const box = captured[0].nodes[0];
  const hosts = box.querySelectorAll(".f-effects-container");
  assert.equal(hosts.length, 2, "one effects list per NP form choice");
  assert.equal(
    hosts[0].textContent.trim(),
    "Deal damage by 400-600% \u25b2",
    "Buster keeps its upgraded value and triangle",
  );
  assert.equal(
    hosts[1].textContent.trim(),
    "Increase NP by 600-900% \u25b2",
    "Arts keeps its upgraded value and triangle",
  );
});

function withModalBody(hero, fn) {
  const body = new MockElement("div");
  if (hero) body.appendChild(hero);
  const prev = document.getElementById;
  document.getElementById = (id) => (id === "servantInfoModalBody" ? body : prev(id));
  try {
    return fn();
  } finally {
    document.getElementById = prev;
  }
}

test("_saveAllFormsCardAsPng with Servant stacks the live hero above every form card and falls back without one", async () => {
  const captured = [];
  const ctx = buildCtx({ _captureCardNodes: async (card, nodes, title) => captured.push({ nodes, title }) });
  ctx._modalState = servantModalState();
  const liveCard = new MockElement("div");
  liveCard.classList.add("f-section-box");
  liveCard._slot = servantFormSkillSlot();
  liveCard._refs = { titleText: { textContent: "Skill 1" }, formBar: new MockElement("div") };

  const hero = new MockElement("div");
  hero.classList.add("servant-info-hero");
  await withModalBody(hero, () => ctx._saveAllFormsCardAsPng(liveCard, true));
  assert.equal(captured[0].title, "All Forms Skill 1 with Servant");
  assert.equal(captured[0].nodes.length, 3, "hero plus two form cards");
  assert.ok(captured[0].nodes[0].classList.contains("servant-info-hero"), "hero stacked first");

  await withModalBody(null, () => ctx._saveAllFormsCardAsPng(liveCard, true));
  assert.equal(captured[1].title, "All Forms Skill 1", "no hero: title drops the with-Servant suffix");
  assert.equal(captured[1].nodes.length, 2, "no hero: form cards only");
});

async function captureThroughFrame(ctx, run, { hero = null, liveWidth = "300px" } = {}) {
  const captured = [];
  const modalBody = new MockElement("div");
  if (hero) modalBody.appendChild(hero);
  const prev = {
    export: ctx._exportNodeAsPng,
    getById: document.getElementById,
    query: document.querySelector,
    gcs: window.getComputedStyle,
  };
  ctx._exportNodeAsPng = async (owner, node, opts) => captured.push({ owner, node, opts });
  document.getElementById = (id) => (id === "servantInfoModalBody" ? modalBody : null);
  document.querySelector = () => null;
  window.getComputedStyle = () => ({ zoom: "1", width: liveWidth, backgroundColor: "rgb(10, 20, 30)" });
  try {
    await run();
  } finally {
    ctx._exportNodeAsPng = prev.export;
    document.getElementById = prev.getById;
    document.querySelector = prev.query;
    window.getComputedStyle = prev.gcs;
  }
  return captured;
}

function makeCaptureCard(type = "skill") {
  const card = new MockElement("div");
  card.classList.add("f-section-box");
  card.setAttribute("id", "live-card");
  card._slot = { type };
  return card;
}

test("single-card capture renders through the padded capture frame with the surface color", async () => {
  const ctx = buildCtx();
  const card = makeCaptureCard("skill");
  const captured = await captureThroughFrame(ctx, () => ctx._saveCardAsPng(card));
  assert.equal(captured.length, 1);
  const { node, opts } = captured[0];
  assert.ok(node.classList.contains("f-capture-composite"), "captures the shared offscreen frame");
  assert.equal(node.style.width, "616px", "frame uses the canonical capture width, ignoring the live card width");
  assert.equal(node.style.backgroundColor, "rgb(10, 20, 30)", "frame carries the surface color");
  assert.equal(opts.backgroundColor, "rgb(10, 20, 30)", "canvas gets the same surface color");
  assert.equal(opts.title, "skill");
  const child = node.children[0];
  assert.equal(child.getAttribute("id"), null, "clone drops the duplicate id");
  assert.equal(child.classList.contains("f-capture-busy"), false, "clone never carries busy state");
  assert.equal(document.body.children.includes(node), false, "frame removed after capture");
});

test("capture frame width is canonical regardless of the live card width", async () => {
  const ctx = buildCtx();
  const mobile = await captureThroughFrame(ctx, () => ctx._saveCardAsPng(makeCaptureCard("skill")), {
    liveWidth: "340px",
  });
  const desktop = await captureThroughFrame(ctx, () => ctx._saveCardAsPng(makeCaptureCard("skill")), {
    liveWidth: "803px",
  });
  assert.equal(mobile[0].node.style.width, "616px", "mobile live width is ignored");
  assert.equal(desktop[0].node.style.width, "616px", "wide desktop live width is ignored");
});

test("capture leaves the html root zoom untouched so wide-viewport saves never flash", async () => {
  const ctx = buildCtx();
  const card = makeCaptureCard("skill");
  const root = document.documentElement;
  delete root.style.zoom;
  const prev = {
    export: ctx._exportNodeAsPng,
    gcs: window.getComputedStyle,
  };
  let zoomDuringExport = "sentinel";
  ctx._exportNodeAsPng = async () => {
    zoomDuringExport = root.style.zoom;
  };
  // Simulate a >=1400px viewport where html { zoom: min(2, 100vw/1400) } resolves above 1.
  window.getComputedStyle = () => ({ zoom: "1.37143", backgroundColor: "rgb(10, 20, 30)" });
  try {
    await ctx._saveCardAsPng(card);
  } finally {
    ctx._exportNodeAsPng = prev.export;
    window.getComputedStyle = prev.gcs;
  }
  assert.equal(zoomDuringExport, undefined, "no inline zoom written while the export runs");
  assert.equal(root.style.zoom, undefined, "root inline style untouched so the live page never zooms out");
  assert.equal(
    document.body.children.some((n) => n.classList.contains("f-capture-composite")),
    false,
    "frame removed",
  );
});

test("with-Servant capture stacks the hero above the card in the same padded frame", async () => {
  const ctx = buildCtx();
  const card = makeCaptureCard("np");
  const hero = new MockElement("div");
  hero.classList.add("servant-info-hero");
  hero.setAttribute("id", "live-hero");
  const captured = await captureThroughFrame(ctx, () => ctx._saveCardWithServantAsPng(card), { hero });
  assert.equal(captured.length, 1);
  const { node, opts } = captured[0];
  assert.ok(node.classList.contains("f-capture-composite"));
  assert.equal(opts.title, "np with Servant");
  assert.equal(node.children.length, 2, "hero and card share one frame");
  const [heroClone, cardClone] = node.children;
  assert.ok(heroClone.classList.contains("servant-info-hero"), "hero is first");
  assert.ok(cardClone.classList.contains("f-section-box"), "card is second");
  assert.equal(heroClone.getAttribute("id"), null, "hero clone drops the duplicate id");
  assert.equal(cardClone.getAttribute("id"), null, "card clone drops the duplicate id");
  assert.equal(heroClone.classList.contains("f-capture-busy"), false);
  assert.equal(cardClone.classList.contains("f-capture-busy"), false);
  assert.equal(document.body.children.includes(node), false, "frame removed after capture");
});

test("hero header renders three neutral pills in No/Class/rarity order, including a 0-rarity servant", () => {
  const ctx = buildCtx();

  const hero = ctx._buildHero(
    { id: "100100", collectionNo: 2, name: "Altria Pendragon", className: "Saber", rarity: 5 },
    null,
    null,
  );
  const badges = hero.querySelector(".servant-info-badges");
  assert.ok(badges, "badge row present");
  assert.equal(badges.children.length, 3, "exactly three hero pills");
  const [noPill, classPill, rarityPill] = badges.children;
  assert.ok(noPill.classList.contains("badge-no"), "No pill first");
  assert.equal(noPill.textContent, "No.002");
  assert.ok(classPill.classList.contains("badge-class"), "Class pill second");
  assert.equal(classPill.textContent, "Saber");
  assert.ok(rarityPill.classList.contains("badge-rarity"), "rarity pill third");
  assert.equal(rarityPill.textContent, "\u26055");

  // A\u014bra Mainiiu (\u26050) must render, not hide.
  const zeroHero = ctx._buildHero(
    { id: "1100100", collectionNo: 107, name: "A\u014bra Mainiiu", className: "Avenger", rarity: 0 },
    null,
    null,
  );
  const zeroRarity = zeroHero.querySelector(".badge-rarity");
  assert.ok(zeroRarity && zeroRarity.classList.contains("badge-rarity"), "0-rarity pill present");
  assert.equal(zeroRarity.textContent, "\u26050", "rarity 0 renders \u26050");
});

test("with-Servant capture keeps the hero rarity pill in the cloned hero", async () => {
  const ctx = buildCtx();
  const hero = ctx._buildHero(
    { id: "100100", collectionNo: 2, name: "Altria Pendragon", className: "Saber", rarity: 5 },
    null,
    null,
  );
  const captured = await captureThroughFrame(ctx, () => ctx._saveCardWithServantAsPng(makeCaptureCard("np")), { hero });
  assert.equal(captured.length, 1);
  const heroClone = captured[0].node.children[0];
  assert.ok(heroClone.classList.contains("servant-info-hero"), "hero cloned first");
  const rarityPills = heroClone.querySelectorAll(".badge-rarity");
  assert.equal(rarityPills.length, 1, "rarity pill survives the capture clone");
  assert.equal(rarityPills[0].textContent, "\u26055");
  assert.deepEqual(
    heroClone.querySelector(".servant-info-badges").children.map((c) => c.className),
    ["badge-no", "badge-class", "badge-rarity"],
    "clone preserves No/Class/rarity order",
  );
});

test("Bond CE card slot lives between Profile & Status and the Skills/NP cards", () => {
  const marker = (name) => {
    const el = new MockElement("div");
    el.classList.add("f-section-box");
    el.setAttribute("data-marker", name);
    return el;
  };
  const ctx = buildCtx({
    _normalizeProfileForms: () => [{ label: "1st Ascension", key: "1" }],
    _resolveServantFormsList: () => [],
    _buildHero: () => marker("hero"),
    _buildProfileCard: () => marker("profile"),
    _buildSlotCard: () => marker("slot"),
  });

  const svt = {
    id: "201300",
    collectionNo: 96,
    name: "Arash",
    formatted: { profile: {}, slots: [{ type: "skill" }] },
    bondCEs: [BOND_CE],
  };
  const bodyEl = new MockElement("div");
  ctx._renderDetailModal(svt, { name: "Arash" }, bodyEl, new MockElement("span"));

  const cardsWrap = bodyEl.children.find((el) => el.classList.contains("servant-info-cards"));
  const order = cardsWrap.children.map(
    (c) => c.getAttribute("data-marker") || (c.textContent.includes("Bond Craft Essence") ? "bond" : "?"),
  );
  assert.deepEqual(order, ["profile", "bond", "slot"]);

  // Omitted entirely when the servant has no bond CE.
  const bodyEl2 = new MockElement("div");
  ctx._renderDetailModal({ ...svt, bondCEs: undefined }, { name: "Arash" }, bodyEl2, new MockElement("span"));
  const cardsWrap2 = bodyEl2.children.find((el) => el.classList.contains("servant-info-cards"));
  assert.ok(!cardsWrap2.textContent.includes("Bond Craft Essence"), "no Bond CE card without data");
  assert.deepEqual(
    cardsWrap2.children.map((c) => c.getAttribute("data-marker")),
    ["profile", "slot"],
  );
});

test("buildServantMarkdown inserts a Bond CE section before skills and strips icon tokens", () => {
  const svt = {
    id: "201300",
    collectionNo: 96,
    name: "Arash",
    formatted: {
      profile: {
        name: "Arash",
        rarityStr: "1\u2605",
        forms: [
          {
            label: "",
            className: "Archer",
            alignment: "Lawful-Balanced",
            subAttr: "Man",
            gender: "Male",
            rarity: 1,
            hpBase: 1000,
            hpMax: 5000,
            atkBase: 1000,
            atkMax: 5000,
            cardDeck: "",
            hits: [],
          },
        ],
      },
      slots: [
        {
          slotNum: 1,
          type: "skill",
          tiers: [0],
          variantsByTier: {
            0: {
              tier: 0,
              type: "skill",
              cleanTitle: "Skill 1 (Clairvoyance)",
              cooldown: "Cooldown 7-5 turns",
              effects: ["Increase Critical Star Drop Rate by 10% for yourself"],
              forms: [],
            },
          },
        },
      ],
    },
    bondCEs: [BOND_CE, { ...BOND_CE, id: 9300300, name: "Second Bond CE" }],
  };

  const markdown = buildServantMarkdown(svt, { displayName: "Arash" });
  assert.ok(markdown.includes(`## Bond Craft Essence (${BOND_CE.name})`), "Bond CE heading present");
  assert.ok(markdown.includes("## Bond Craft Essence (Second Bond CE)"), "second Bond CE gets its own section");
  assert.ok(!markdown.includes("{{icon:"), "icon tokens stripped");
  assert.ok(!markdown.includes("bufficon_306"), "icon stem stripped");
  const bondIdx = markdown.indexOf("## Bond Craft Essence");
  const skillIdx = markdown.indexOf("Skill 1 (Clairvoyance)");
  assert.ok(bondIdx > -1 && skillIdx > bondIdx, "Bond CE section precedes skills");
});

test("buildServantMarkdown emits each Bond CE exactly once for a multi-form servant", () => {
  const form = (n) => ({
    label: `Ascension ${n}`,
    className: "Shielder",
    alignment: "Lawful-Good",
    subAttr: "Man",
    gender: "Female",
    rarity: 4,
    hpBase: 1000 + n,
    hpMax: 5000 + n,
    atkBase: 1000 + n,
    atkMax: 5000 + n,
    cardDeck: "QAABB",
    hits: [],
  });
  const svt = {
    id: "800100",
    collectionNo: 1,
    name: "Mash Kyrielight",
    formatted: {
      profile: { name: "Mash Kyrielight", rarityStr: "4\u2605", forms: [form(1), form(2), form(3)] },
      slots: [],
    },
    bondCEs: [BOND_CE, { ...BOND_CE, id: 9300300, name: "Second Bond CE" }],
  };

  const markdown = buildServantMarkdown(svt, { displayName: "Mash Kyrielight" });
  assert.equal((markdown.match(/^Form: /gm) || []).length, 3, "all three forms exported");
  assert.equal((markdown.match(/## Bond Craft Essence/g) || []).length, 2, "one heading per Bond CE, not per form");
  assert.equal((markdown.match(/## Bond Craft Essence \(Sacred Devotion\)/g) || []).length, 1);
});
