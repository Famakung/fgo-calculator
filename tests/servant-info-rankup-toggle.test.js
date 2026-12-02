import { test } from "node:test";
import assert from "node:assert/strict";

const elements = new Map();

function matchesSimple(el, part) {
  if (!el || !el.classList) return false;
  const attrs = [];
  const attrRe = /\[([^\]]+)\]/g;
  let m;
  while ((m = attrRe.exec(part))) attrs.push(m[1]);
  let rest = part.replace(/\[[^\]]+\]/g, "");

  const tagMatch = rest.match(/^[a-zA-Z][a-zA-Z0-9-]*/);
  if (tagMatch) {
    if (el.tagName !== tagMatch[0].toUpperCase()) return false;
    rest = rest.slice(tagMatch[0].length);
  }
  for (const cls of rest.split(".").filter(Boolean)) {
    if (!el.classList.contains(cls)) return false;
  }
  for (const attr of attrs) {
    const eqIdx = attr.indexOf("=");
    if (eqIdx === -1) {
      if (el.getAttribute(attr) == null) return false;
      continue;
    }
    const name = attr.slice(0, eqIdx).trim();
    let val = attr.slice(eqIdx + 1).trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1);
    }
    if (el.getAttribute(name) !== val) return false;
  }
  return true;
}

function matchesSelector(el, selector) {
  if (!el || !el.classList) return false;
  const parts = String(selector).trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return false;
  if (parts.length === 1) return matchesSimple(el, parts[0]);
  if (!matchesSimple(el, parts[parts.length - 1])) return false;
  let ancestor = el.parentNode;
  for (let i = parts.length - 2; i >= 0; i--) {
    let found = false;
    while (ancestor) {
      if (matchesSimple(ancestor, parts[i])) {
        found = true;
        ancestor = ancestor.parentNode;
        break;
      }
      ancestor = ancestor.parentNode;
    }
    if (!found) return false;
  }
  return true;
}

function collectMatches(root, selector, out = []) {
  for (const child of root.children || []) {
    if (matchesSelector(child, selector)) out.push(child);
    collectMatches(child, selector, out);
  }
  return out;
}

function createMockElement(tag) {
  let _className = "";
  const listeners = new Map();
  const el = {
    tagName: tag.toUpperCase(),
    textContent: "",
    hidden: false,
    disabled: false,
    tabIndex: 0,
    dataset: {},
    style: {},
    children: [],
    attributes: {},
    parentNode: null,
    _listeners: listeners,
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
      this.attributes[k] = String(v);
      if (k.startsWith("data-")) {
        const camel = k.slice(5).replace(/-([a-z])/g, (_, c) => c.toUpperCase());
        this.dataset[camel] = String(v);
      }
    },
    getAttribute(k) {
      return this.attributes[k];
    },
    removeAttribute(k) {
      delete this.attributes[k];
    },
    replaceChildren(...nodes) {
      this.children = [];
      this.append(...nodes);
    },
    appendChild(child) {
      this.append(child);
      return child;
    },
    append(...nodes) {
      for (const n of nodes) {
        if (n && n.nodeType === 11) {
          for (const c of n.children) {
            c.parentNode = this;
            this.children.push(c);
          }
          n.children = [];
        } else if (n) {
          n.parentNode = this;
          this.children.push(n);
        }
      }
    },
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, []);
      listeners.get(type).push(fn);
    },
    click() {
      const evt = { target: this };
      let cur = this;
      while (cur) {
        for (const fn of (cur._listeners && cur._listeners.get("click")) || []) {
          fn(evt);
        }
        cur = cur.parentNode;
      }
    },
    closest(selector) {
      let cur = this;
      while (cur) {
        if (matchesSelector(cur, selector)) return cur;
        cur = cur.parentNode;
      }
      return null;
    },
    focus() {},
    querySelectorAll(selector) {
      return collectMatches(this, selector);
    },
    querySelector(selector) {
      return collectMatches(this, selector)[0] || null;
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

globalThis.window = { innerWidth: 1280 };
globalThis.document = {
  getElementById: (id) => getMockElement(id),
  createElement: (tag) => createMockElement(tag),
  createTextNode: (text) => ({ textContent: text, parentNode: null }),
  createDocumentFragment: () => ({
    nodeType: 11,
    children: [],
    appendChild(child) {
      this.children.push(child);
      return child;
    },
    append(...nodes) {
      for (const n of nodes) {
        if (n) this.children.push(n);
      }
    },
  }),
};

function makeNpSlot(tiers) {
  const variantsByTier = {};
  for (const tier of tiers) {
    const name = tier === 0 ? "Base NP" : `Rank Up ${tier} NP`;
    variantsByTier[tier] = {
      tier,
      type: "np",
      cleanTitle: `Noble Phantasm (${name})`,
      name,
      metaLines: ["Buster AOE 3 Hits", "NP Gain 0.86%"],
      effects: [`NP effect tier ${tier}`],
      forms: [],
    };
  }
  return {
    slotKey: "np_1",
    type: "np",
    tiers,
    maxTier: Math.max(...tiers),
    activeTier: Math.max(...tiers),
    variantsByTier,
  };
}

function makeSkillSlot(slotNum, tiers) {
  const variantsByTier = {};
  for (const tier of tiers) {
    const name = tier === 0 ? `Skill ${slotNum} Base` : `Skill ${slotNum} Rank Up ${tier}`;
    variantsByTier[tier] = {
      tier,
      type: "skill",
      cleanTitle: `Skill ${slotNum} (${name})`,
      name,
      cooldown: "7-5",
      icon: "skill_icons/skill_00100.webp",
      effects: [`Skill effect tier ${tier}`],
      forms: [],
    };
  }
  return {
    slotKey: `skill_${slotNum}`,
    type: "skill",
    slotNum,
    tiers,
    maxTier: Math.max(...tiers),
    activeTier: Math.max(...tiers),
    variantsByTier,
  };
}

function buildServantFixture(slots) {
  const baseServant = {
    id: "100100",
    collectionNo: 2,
    name: "Altria Pendragon",
    image: "servants/100100/000.webp",
    className: "Saber",
    rarity: 5,
    cost: 16,
    hpBase: 2222,
    hpMax: 15150,
    atkBase: 1734,
    atkMax: 11221,
  };
  const svt = {
    ...baseServant,
    saintGraphs: [
      {
        label: "1st Ascension",
        kind: "ascension",
        ascensionStage: "1",
        image: "saint_graphs/100100_000.webp",
        face: "servants/100100/000.webp",
      },
    ],
    formatted: {
      profile: {
        forms: [
          {
            label: "Default",
            className: "Saber",
            alignment: "Lawful-Good",
            subAttr: "Earth",
            gender: "Female",
            rarity: 5,
            hpBase: 2222,
            hpMax: 15150,
            atkBase: 1734,
            atkMax: 11221,
            cardDeck: "QAABB",
            hits: ["Q 2", "A 2", "B 1", "EX 3"],
          },
        ],
      },
      slots,
      passives: [],
    },
  };
  return { baseServant, svt };
}

function getBtns(card) {
  return card._refs.strengthenWrap.querySelectorAll(".f-strengthen-btn");
}

function assertBtnState(btn, { colored, src, label }) {
  assert.equal(btn.classList.contains(colored ? "active" : "inactive"), true);
  assert.equal(btn.classList.contains(colored ? "inactive" : "active"), false);
  assert.equal(btn.getAttribute("aria-pressed"), String(colored));
  assert.equal(btn.getAttribute("aria-label"), label);
  assert.equal(btn.getAttribute("title"), label);
  const img = btn.querySelector("img.f-strengthen-icon");
  assert.ok(img, "expected .f-strengthen-icon inside button");
  assert.equal(img.getAttribute("src"), src);
  assert.equal(img.getAttribute("width"), "24");
  assert.equal(img.getAttribute("height"), "24");
  assert.equal(img.getAttribute("alt"), "");
}

test("1-rank-up Skill and NP render single 24px icon toggle defaulting ON", async () => {
  const { ServantInfoGrid: ServantInfoApp } = await import("../src/scripts/servant-info-grid.js");
  await ServantInfoApp._ensureDetailModalLoaded();

  const bodyEl = getMockElement("servantInfoModalBody");
  const titleEl = getMockElement("servantInfoModalTitle");
  const { baseServant, svt } = buildServantFixture([
    makeNpSlot([0, 1]),
    makeSkillSlot(1, [0, 1]),
    makeSkillSlot(2, [0]),
  ]);

  ServantInfoApp._renderDetailModal(svt, baseServant, bodyEl, titleEl);
  const [npCard, s1Card, s2Card] = ServantInfoApp._modalState.slotCards;

  // Base-only slot hides strengthenWrap
  assert.equal(s2Card._refs.strengthenWrap.hidden, true);
  assert.equal(getBtns(s2Card).length, 0);

  // 1-rank-up NP
  let npBtns = getBtns(npCard);
  assert.equal(npBtns.length, 1);
  assert.equal(npCard._slot.activeTier, 1);
  assertBtnState(npBtns[0], { colored: true, src: "icons/rankup_np.webp", label: "Rank Up" });
  assert.equal(npCard._refs.titleText.textContent, "Noble Phantasm (Rank Up 1 NP)");

  npBtns[0].click();
  npBtns = getBtns(npCard);
  assert.equal(npCard._slot.activeTier, 0);
  assertBtnState(npBtns[0], { colored: false, src: "icons/rankup_np.webp", label: "Rank Up" });
  assert.equal(npCard._refs.titleText.textContent, "Noble Phantasm (Base NP)");

  npBtns[0].click();
  npBtns = getBtns(npCard);
  assert.equal(npCard._slot.activeTier, 1);
  assertBtnState(npBtns[0], { colored: true, src: "icons/rankup_np.webp", label: "Rank Up" });
  assert.equal(npCard._refs.titleText.textContent, "Noble Phantasm (Rank Up 1 NP)");

  // 1-rank-up Skill
  let s1Btns = getBtns(s1Card);
  assert.equal(s1Btns.length, 1);
  assert.equal(s1Card._slot.activeTier, 1);
  assertBtnState(s1Btns[0], { colored: true, src: "icons/rankup_skill.webp", label: "Rank Up" });
  assert.equal(s1Card._refs.titleText.textContent, "Skill 1 (Skill 1 Rank Up 1)");

  s1Btns[0].click();
  s1Btns = getBtns(s1Card);
  assert.equal(s1Card._slot.activeTier, 0);
  assertBtnState(s1Btns[0], { colored: false, src: "icons/rankup_skill.webp", label: "Rank Up" });
  assert.equal(s1Card._refs.titleText.textContent, "Skill 1 (Skill 1 Base)");

  s1Btns[0].click();
  s1Btns = getBtns(s1Card);
  assert.equal(s1Card._slot.activeTier, 1);
  assertBtnState(s1Btns[0], { colored: true, src: "icons/rankup_skill.webp", label: "Rank Up" });
  assert.equal(s1Card._refs.titleText.textContent, "Skill 1 (Skill 1 Rank Up 1)");
});

test("2-rank-up Skill and NP handle all cumulative toggle transitions", async () => {
  const { ServantInfoGrid: ServantInfoApp } = await import("../src/scripts/servant-info-grid.js");
  await ServantInfoApp._ensureDetailModalLoaded();

  const bodyEl = getMockElement("servantInfoModalBody");
  const titleEl = getMockElement("servantInfoModalTitle");
  const { baseServant, svt } = buildServantFixture([makeNpSlot([0, 1, 2]), makeSkillSlot(1, [0, 1, 2])]);

  ServantInfoApp._renderDetailModal(svt, baseServant, bodyEl, titleEl);
  const [npCard, s1Card] = ServantInfoApp._modalState.slotCards;

  for (const [card, src, baseTitle, ru1Title, ru2Title] of [
    [
      npCard,
      "icons/rankup_np.webp",
      "Noble Phantasm (Base NP)",
      "Noble Phantasm (Rank Up 1 NP)",
      "Noble Phantasm (Rank Up 2 NP)",
    ],
    [
      s1Card,
      "icons/rankup_skill.webp",
      "Skill 1 (Skill 1 Base)",
      "Skill 1 (Skill 1 Rank Up 1)",
      "Skill 1 (Skill 1 Rank Up 2)",
    ],
  ]) {
    // Default: both colored, Rank Up 2
    let btns = getBtns(card);
    assert.equal(btns.length, 2);
    assert.equal(card._slot.activeTier, 2);
    assertBtnState(btns[0], { colored: true, src, label: "Rank Up 1" });
    assertBtnState(btns[1], { colored: true, src, label: "Rank Up 2" });
    assert.equal(card._refs.titleText.textContent, ru2Title);

    // Both colored -> click 1st icon -> both monochrome (Base)
    btns[0].click();
    btns = getBtns(card);
    assert.equal(card._slot.activeTier, 0);
    assertBtnState(btns[0], { colored: false, src, label: "Rank Up 1" });
    assertBtnState(btns[1], { colored: false, src, label: "Rank Up 2" });
    assert.equal(card._refs.titleText.textContent, baseTitle);

    // Both monochrome -> click 2nd icon -> both colored (Rank Up 2)
    btns[1].click();
    btns = getBtns(card);
    assert.equal(card._slot.activeTier, 2);
    assertBtnState(btns[0], { colored: true, src, label: "Rank Up 1" });
    assertBtnState(btns[1], { colored: true, src, label: "Rank Up 2" });
    assert.equal(card._refs.titleText.textContent, ru2Title);

    // Both colored -> click 2nd icon -> 1st colored, 2nd monochrome (Rank Up 1)
    btns[1].click();
    btns = getBtns(card);
    assert.equal(card._slot.activeTier, 1);
    assertBtnState(btns[0], { colored: true, src, label: "Rank Up 1" });
    assertBtnState(btns[1], { colored: false, src, label: "Rank Up 2" });
    assert.equal(card._refs.titleText.textContent, ru1Title);

    // 1st colored, 2nd monochrome -> click 1st icon -> both monochrome (Base)
    btns[0].click();
    btns = getBtns(card);
    assert.equal(card._slot.activeTier, 0);
    assertBtnState(btns[0], { colored: false, src, label: "Rank Up 1" });
    assertBtnState(btns[1], { colored: false, src, label: "Rank Up 2" });
    assert.equal(card._refs.titleText.textContent, baseTitle);

    // Both monochrome -> click 1st icon -> 1st colored, 2nd monochrome (Rank Up 1)
    btns[0].click();
    btns = getBtns(card);
    assert.equal(card._slot.activeTier, 1);
    assertBtnState(btns[0], { colored: true, src, label: "Rank Up 1" });
    assertBtnState(btns[1], { colored: false, src, label: "Rank Up 2" });
    assert.equal(card._refs.titleText.textContent, ru1Title);

    // 1st colored, 2nd monochrome -> click 2nd icon -> both colored (Rank Up 2)
    btns[1].click();
    btns = getBtns(card);
    assert.equal(card._slot.activeTier, 2);
    assertBtnState(btns[0], { colored: true, src, label: "Rank Up 1" });
    assertBtnState(btns[1], { colored: true, src, label: "Rank Up 2" });
    assert.equal(card._refs.titleText.textContent, ru2Title);
  }
});

test("multi-form slots with [1] hide toggles and [1, 2] toggle strictly between 2 and 1", async () => {
  const { ServantInfoGrid: ServantInfoApp } = await import("../src/scripts/servant-info-grid.js");
  await ServantInfoApp._ensureDetailModalLoaded();

  const bodyEl = getMockElement("servantInfoModalBody");
  const titleEl = getMockElement("servantInfoModalTitle");

  const singleNonZeroSlot = makeNpSlot([0, 1]);
  singleNonZeroSlot.variantsByTier[0].forms = [{ label: "Form A", name: "Base A", effects: ["Base A"] }];
  singleNonZeroSlot.variantsByTier[1].forms = [
    { label: "Form A", name: "RU1 A", effects: ["RU1 A"] },
    { label: "Form B", name: "RU1 B", effects: ["RU1 B"] },
  ];

  const nonZeroPairSlot = makeSkillSlot(1, [0, 1, 2]);
  nonZeroPairSlot.variantsByTier[0].forms = [{ label: "Form A", name: "S1 Base A", effects: ["S1 Base A"] }];
  nonZeroPairSlot.variantsByTier[1].forms = [
    { label: "Form A", name: "S1 RU1 A", effects: ["S1 RU1 A"] },
    { label: "Form B", name: "S1 RU1 B", effects: ["S1 RU1 B"] },
  ];
  nonZeroPairSlot.variantsByTier[2].forms = [
    { label: "Form A", name: "S1 RU2 A", effects: ["S1 RU2 A"] },
    { label: "Form B", name: "S1 RU2 B", effects: ["S1 RU2 B"] },
  ];

  const { baseServant, svt } = buildServantFixture([singleNonZeroSlot, nonZeroPairSlot]);
  svt.formatted.profile.forms = [
    { ...svt.formatted.profile.forms[0], label: "Form A" },
    { ...svt.formatted.profile.forms[0], label: "Form B" },
  ];
  svt.formatted.formConfig = {
    0: { label: "Form A" },
    1: { label: "Form B" },
  };

  ServantInfoApp._renderDetailModal(svt, baseServant, bodyEl, titleEl);

  // Switch to Form B so supported tiers are [1] for NP and [1, 2] for Skill 1
  const formBBtn = bodyEl.querySelector('.f-form-selector-bar .f-option-btn[data-form-idx="1"]');
  assert.ok(formBBtn, "expected Form B selector button");
  formBBtn.click();

  const [npCard, s1Card] = ServantInfoApp._modalState.slotCards;

  // Supported tiers [1] -> strengthenWrap hidden, 0 buttons
  assert.equal(npCard._refs.strengthenWrap.hidden, true);
  assert.equal(getBtns(npCard).length, 0);
  assert.equal(npCard._slot.activeTier, 1);

  // Supported tiers [1, 2] -> 1 toggle button toggling strictly between 2 and 1 (never 0)
  let s1Btns = getBtns(s1Card);
  assert.equal(s1Card._refs.strengthenWrap.hidden, false);
  assert.equal(s1Btns.length, 1);
  assert.equal(s1Card._slot.activeTier, 2);
  assertBtnState(s1Btns[0], { colored: true, src: "icons/rankup_skill.webp", label: "Rank Up" });

  s1Btns[0].click();
  s1Btns = getBtns(s1Card);
  assert.equal(s1Card._slot.activeTier, 1);
  assertBtnState(s1Btns[0], { colored: false, src: "icons/rankup_skill.webp", label: "Rank Up" });

  s1Btns[0].click();
  s1Btns = getBtns(s1Card);
  assert.equal(s1Card._slot.activeTier, 2);
  assertBtnState(s1Btns[0], { colored: true, src: "icons/rankup_skill.webp", label: "Rank Up" });
});
