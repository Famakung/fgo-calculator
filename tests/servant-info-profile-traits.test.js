import { test } from "node:test";
import assert from "node:assert/strict";

// Minimal DOM mock (same shape as servant-info-modal-preload.test.js).
const elements = new Map();

function createMockElement(tag) {
  let _className = "";
  const el = {
    tagName: tag.toUpperCase(),
    textContent: "",
    hidden: false,
    style: {},
    children: [],
    attributes: {},
    classList: {
      _classes: new Set(),
      add(...cls) {
        cls.forEach((c) => this._classes.add(c));
        _className = [...this._classes].join(" ");
      },
      remove(...cls) {
        cls.forEach((c) => this._classes.delete(c));
        _className = [...this._classes].join(" ");
      },
      toggle(c, force) {
        const next = force !== undefined ? Boolean(force) : !this._classes.has(c);
        if (next) this._classes.add(c);
        else this._classes.delete(c);
        _className = [...this._classes].join(" ");
      },
      contains(c) {
        return this._classes.has(c);
      },
    },
    setAttribute(k, v) {
      this.attributes[k] = v;
    },
    getAttribute(k) {
      return this.attributes[k];
    },
    replaceChildren(...nodes) {
      this.children = [];
      this.append(...nodes);
    },
    appendChild(child) {
      this.append(child);
    },
    append(...nodes) {
      for (const n of nodes) {
        if (n && n.nodeType === 11) {
          this.children.push(...n.children);
          n.children = [];
        } else if (n) {
          this.children.push(n);
        }
      }
    },
    addEventListener() {},
    focus() {},
    querySelectorAll() {
      return [];
    },
  };
  Object.defineProperty(el, "className", {
    get() {
      return _className;
    },
    set(val) {
      _className = val;
      el.classList._classes = new Set(String(val).split(" ").filter(Boolean));
    },
  });
  return el;
}

function getMockElement(id) {
  if (!elements.has(id)) {
    const el = createMockElement("div");
    el.id = id;
    elements.set(id, el);
  }
  return elements.get(id);
}

globalThis.document = {
  getElementById: (id) => getMockElement(id),
  createElement: (tag) => createMockElement(tag),
  createTextNode: (text) => ({ textContent: text }),
  createDocumentFragment: () => ({
    nodeType: 11,
    children: [],
    appendChild(child) {
      this.children.push(child);
    },
  }),
  addEventListener: () => {},
  activeElement: null,
};

const byClass = (el, cls) => el.children.find((c) => c.classList && c.classList.contains(cls));
const badgeTexts = (bar) =>
  bar.children
    .find((c) => c.classList && c.classList.contains("f-profile-traits-container"))
    .children.map((b) => b.textContent);

const svt = {
  id: 100100,
  className: "Saber",
  rarity: 5,
  hpBase: 2222,
  hpMax: 15150,
  atkBase: 1734,
  atkMax: 11221,
  formatted: { profile: {} },
};

test("_buildProfileCard renders a .f-trait-badge per trait and hides .f-traits-bar when there are none", async () => {
  const { ServantInfoGrid: ServantInfoApp } = await import("../src/scripts/servant-info-grid.js");
  await ServantInfoApp._ensureDetailModalLoaded();

  const card = ServantInfoApp._buildProfileCard(
    svt,
    [
      {
        className: "Saber",
        alignment: "Lawful Good",
        subAttr: "Earth",
        gender: "Female",
        rarity: 5,
        cardDeck: "QAABB",
        hits: ["Buster 1 Hit"],
        hpBase: 2222,
        hpMax: 15150,
        atkBase: 1734,
        atkMax: 11221,
        traits: ["Humanoid", "Dragon", "Child Servant (1st)"],
      },
    ],
    false,
    false,
    null,
  );

  const bar = byClass(card, "f-traits-bar");
  assert.ok(bar, "Profile & Status card must contain .f-traits-bar");
  assert.equal(bar.hidden, false);
  assert.equal(bar.children[0].textContent, "Traits", "traits bar heading must use the i18n label");

  const container = byClass(bar, "f-profile-traits-container");
  assert.ok(container, ".f-traits-bar must contain .f-profile-traits-container");
  assert.deepEqual(badgeTexts(bar), ["Humanoid", "Dragon", "Child Servant (1st)"]);
  assert.ok(
    container.children.every((b) => b.classList.contains("f-trait-badge")),
    "every trait entry must be a .f-trait-badge pill",
  );

  const emptyCard = ServantInfoApp._buildProfileCard(
    svt,
    [{ className: "Saber", alignment: "Lawful Good", subAttr: "Earth", rarity: 5, traits: [] }],
    false,
    false,
    null,
  );
  const emptyBar = byClass(emptyCard, "f-traits-bar");
  assert.ok(emptyBar, "traits bar element must still exist when there are no traits");
  assert.equal(emptyBar.hidden, true, "empty traits must hide the bar");
  assert.equal(emptyBar.style.display, "none", "hidden traits bar must not reserve layout space");
});

test("normalizeProfileForms keeps each profile form's trait list", async () => {
  const { normalizeProfileForms } = await import("../src/scripts/servant-info/formatters.js");
  const forms = normalizeProfileForms(
    { className: "Saber", rarity: 5 },
    {
      forms: [
        { className: "Saber", traits: ["Humanoid", "Dragon"] },
        { className: "Saber", traits: ["Humanoid"] },
        { className: "Saber" },
      ],
    },
  );
  assert.deepEqual(forms[0].traits, ["Humanoid", "Dragon"]);
  assert.deepEqual(forms[1].traits, ["Humanoid"]);
  assert.deepEqual(forms[2].traits, []);
});

test("_applyFormIdx repaints trait badges when switching forms", async () => {
  const { ServantInfoGrid: ServantInfoApp } = await import("../src/scripts/servant-info-grid.js");
  await ServantInfoApp._ensureDetailModalLoaded();

  const form0 = {
    className: "Saber",
    alignment: "Lawful Good",
    subAttr: "Earth",
    gender: "Female",
    rarity: 5,
    cardDeck: "QAABB",
    hits: ["Buster 1 Hit"],
    hpBase: 2222,
    hpMax: 15150,
    atkBase: 1734,
    atkMax: 11221,
    label: "",
    globalFormIndex: 0,
    traits: ["Humanoid", "Dragon"],
  };
  const form1 = {
    ...form0,
    label: "Spiritron Dress: Ortinax",
    globalFormIndex: 1,
    traits: ["Humanoid", "Summer Mode Servant (Spiritron Dress)"],
  };

  const card = ServantInfoApp._buildProfileCard(svt, [form0, form1], false, true, {});
  const bar = byClass(card, "f-traits-bar");
  assert.deepEqual(badgeTexts(bar), ["Humanoid", "Dragon"], "initial render must show form 0 traits");

  card._applyFormIdx(1);
  assert.deepEqual(
    badgeTexts(bar),
    ["Humanoid", "Summer Mode Servant (Spiritron Dress)"],
    "switching form must repaint trait badges",
  );

  card._applyFormIdx(0);
  assert.deepEqual(badgeTexts(bar), ["Humanoid", "Dragon"], "switching back must restore form 0 traits");
});
