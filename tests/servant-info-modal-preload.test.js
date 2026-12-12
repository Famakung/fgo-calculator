import { test } from "node:test";
import assert from "node:assert/strict";

const elements = new Map();
const createdImages = [];
let imageBehavior = "load"; // "load" | "error" | "manual" | "decodeReject"

function createMockElement(tag) {
  let _className = "";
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
    complete: false,
    naturalWidth: 0,
    onload: null,
    onerror: null,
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
      if (this.tagName === "IMG" && k === "src") {
        createdImages.push(this);
        if (imageBehavior === "load") {
          queueMicrotask(() => {
            this.complete = true;
            this.naturalWidth = 512;
            if (typeof this.onload === "function") this.onload();
          });
        } else if (imageBehavior === "error") {
          queueMicrotask(() => {
            this.complete = true;
            this.naturalWidth = 0;
            if (typeof this.onerror === "function") this.onerror();
          });
        } else if (imageBehavior === "decodeReject") {
          this.decode = () => Promise.reject(new Error("decode failed"));
          queueMicrotask(() => {
            this.complete = true;
            this.naturalWidth = 512;
            if (typeof this.onload === "function") this.onload();
          });
        }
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

test("_openDetailModal: awaits only JSON, loads only visible images on-demand, and guards against stale renders", async () => {
  const { IMAGE_VERSION } = await import("../src/scripts/constants.js");
  const { ServantInfoGrid: ServantInfoApp } = await import("../src/scripts/servant-info-grid.js");
  await ServantInfoApp._ensureDetailModalLoaded();

  ServantInfoApp._infoCache.clear();
  createdImages.length = 0;
  imageBehavior = "manual";

  const modal = getMockElement("servantInfoModal");
  const titleEl = getMockElement("servantInfoModalTitle");
  const bodyEl = getMockElement("servantInfoModalBody");
  getMockElement("servantInfoModalClose");

  const servant = {
    id: "100100",
    collectionNo: 2,
    name: "Altria Pendragon",
    image: `servants/100100/000.webp?v=${IMAGE_VERSION}`,
  };

  const payload = {
    id: 100100,
    collectionNo: 2,
    name: "Altria Pendragon",
    originalName: "アルトリア・ペンドラゴン",
    className: "Saber",
    rarity: 5,
    cost: 16,
    saintGraphs: [
      { key: "1", label: "1st Ascension", file: "100100a@1.webp", kind: "ascension", form: 0, face: "100100/000.webp" },
      { key: "2", label: "2nd Ascension", file: "100100a@2.webp", kind: "ascension", form: 0, face: "100100/001.webp" },
      { key: "3", label: "3rd Ascension", file: "100100a@3.webp", kind: "ascension", form: 0, face: "100100/002.webp" },
      {
        key: "4",
        label: "Final Ascension",
        file: "100100b@1.webp",
        kind: "ascension",
        form: 0,
        face: "100100/003.webp",
      },
    ],
    formatted: { profile: { forms: [] }, slots: [] },
  };

  let fetchCalls = 0;
  let resolveFetch;
  const origFetch = globalThis.fetch;
  globalThis.fetch = () => {
    fetchCalls++;
    return new Promise((resolve) => {
      resolveFetch = resolve;
    });
  };

  try {
    const openPromise = ServantInfoApp._openDetailModal(servant);
    await new Promise((r) => setTimeout(r, 10));

    assert.equal(modal.classList.contains("open"), true);
    assert.equal(titleEl.textContent, "No.002 Altria Pendragon");
    assert.equal(bodyEl.children.length, 1);
    assert.equal(
      bodyEl.children[0].classList.contains("servant-info-loading"),
      true,
      "Modal must remain in loading state while JSON fetch is pending",
    );

    // Resolve JSON fetch — modal renders immediately without waiting for images
    resolveFetch({ ok: true, status: 200, json: async () => payload });
    await openPromise;

    assert.equal(
      bodyEl.children[0].classList.contains("servant-info-loading"),
      false,
      "Modal must render detail content as soon as JSON resolves",
    );
    assert.equal(bodyEl.children[0].classList.contains("servant-info-hero"), true);

    // Only visible images are requested on open; off-screen ascensions and faces are NOT predownloaded
    const requestedSrcs = createdImages.map((img) => img.getAttribute("src"));
    assert.deepEqual(requestedSrcs, [
      `servants/100100/000.webp?v=${IMAGE_VERSION}`,
      `saint_graphs/100100a@1.webp?v=${IMAGE_VERSION}`,
    ]);
    assert.equal(
      requestedSrcs.some((s) => s.includes("100100a@2") || s.includes("100100/001")),
      false,
    );

    // Repeat open with warm _infoCache renders synchronously without calling fetch() again
    ServantInfoApp._closeDetailModal();
    createdImages.length = 0;
    await ServantInfoApp._openDetailModal(servant);
    assert.equal(fetchCalls, 1, "Warm _infoCache must not re-fetch JSON");
    assert.equal(bodyEl.children[0].classList.contains("servant-info-hero"), true);
    ServantInfoApp._closeDetailModal();
    assert.equal(bodyEl.children.length, 0, "_closeDetailModal releases the rendered body for GC");

    // Stale render guard: closing modal while JSON fetch is in flight prevents detail render
    ServantInfoApp._infoCache.clear();
    createdImages.length = 0;
    let resolveStaleFetch;
    globalThis.fetch = () =>
      new Promise((resolve) => {
        resolveStaleFetch = resolve;
      });
    const staleOpen = ServantInfoApp._openDetailModal(servant);
    await new Promise((r) => setTimeout(r, 10));
    ServantInfoApp._closeDetailModal();
    resolveStaleFetch({ ok: true, status: 200, json: async () => payload });
    await staleOpen;
    assert.equal(modal.classList.contains("open"), false);
    assert.equal(
      bodyEl.children.length,
      0,
      "A closed modal drops its body and the stale JSON fetch must not render into it",
    );
  } finally {
    globalThis.fetch = origFetch;
  }
});

test("_buildSlotCard & _renderSkillContent: renders 32px skill icon before Skill X, updates on strengthen tier and form switch, and hides when absent", async () => {
  const { IMAGE_VERSION } = await import("../src/scripts/constants.js");
  const { ServantInfoGrid: ServantInfoApp } = await import("../src/scripts/servant-info-grid.js");
  await ServantInfoApp._ensureDetailModalLoaded();

  const modalState = {
    svt: { formatted: {} },
    activeFormIndex: 0,
    servantForms: null,
    slotCards: [],
  };

  const skillSlot = {
    slotKey: "skill_1",
    type: "skill",
    slotNum: 1,
    tiers: [0, 1],
    maxTier: 1,
    activeTier: 1,
    activeTierByForm: {},
    variantsByTier: {
      0: {
        tier: 0,
        type: "skill",
        cleanTitle: "Skill 1 (Charisma B)",
        cooldown: "Cooldown 7-5 turns",
        icon: "skill_icons/skill_00300.webp",
        effects: ["Increase ATK"],
        forms: [],
      },
      1: {
        tier: 1,
        type: "skill",
        cleanTitle: "Skill 1 (Knight of Utopia EX)",
        cooldown: "Cooldown 7-5 turns",
        icon: "skill_icons/skill_00301.webp",
        effects: ["Increase ATK + NP"],
        forms: [
          {
            label: "1st&2nd Ascension",
            name: "Form A Skill",
            cooldown: "Cooldown 7-5 turns",
            icon: "skill_icons/skill_00301.webp",
            effects: ["Effect A"],
          },
          {
            label: "3rd Ascension",
            name: "Form B Skill",
            cooldown: "Cooldown 6-4 turns",
            icon: "skill_icons/skill_00302.webp",
            effects: ["Effect B"],
          },
        ],
      },
    },
  };

  const card = ServantInfoApp._buildSlotCard(skillSlot, modalState);
  const { skillIconEl, titleText, strengthenWrap } = card._refs;
  assert.ok(skillIconEl, "skillIconEl must be created in slot card refs");
  assert.equal(skillIconEl.tagName, "IMG");
  assert.equal(skillIconEl.classList.contains("f-skill-icon"), true);
  assert.equal(skillIconEl.getAttribute("width"), "32");
  assert.equal(skillIconEl.getAttribute("height"), "32");

  // Verify skillIconEl is placed immediately before titleText inside .f-section-title
  const headerIdx = card.children.findIndex((c) => c.classList && c.classList.contains("f-section-header"));
  assert.notEqual(headerIdx, -1);
  const header = card.children[headerIdx];
  const separator = card.children[headerIdx + 1];
  assert.ok(
    separator && separator.classList.contains("f-section-separator"),
    "separator must immediately follow header",
  );
  assert.equal(separator.getAttribute("aria-hidden"), "true");
  assert.equal(
    header.children.some((c) => c.classList && c.classList.contains("f-section-separator")),
    false,
    "separator must not be nested inside .f-section-header",
  );
  const titleWrap = header.children[0];
  assert.equal(titleWrap.children[0], skillIconEl, "skillIconEl must be the first child before titleText");
  assert.equal(titleWrap.children[1], titleText, "titleText must immediately follow skillIconEl");
  assert.equal(titleWrap.children[2], strengthenWrap);

  // Initial render uses maxTier (1) and form 0
  assert.equal(skillIconEl.hidden, false);
  assert.equal(skillIconEl.style.display, "");
  assert.equal(skillIconEl.getAttribute("src"), `skill_icons/skill_00301.webp?v=${IMAGE_VERSION}`);
  assert.equal(titleText.textContent, "Skill 1 (Form A Skill)");

  // Switch skill form to form 1 -> icon updates to skill_00302.webp
  ServantInfoApp._renderSkillContent(card, skillSlot.variantsByTier[1], "1", "0", modalState);
  assert.equal(skillIconEl.hidden, false);
  assert.equal(skillIconEl.getAttribute("src"), `skill_icons/skill_00302.webp?v=${IMAGE_VERSION}`);
  assert.equal(titleText.textContent, "Skill 1 (Form B Skill)");

  // Switch to tier 0 (base) -> icon updates to skill_00300.webp
  ServantInfoApp._renderSkillContent(card, skillSlot.variantsByTier[0], "0", "0", modalState);
  assert.equal(skillIconEl.hidden, false);
  assert.equal(skillIconEl.getAttribute("src"), `skill_icons/skill_00300.webp?v=${IMAGE_VERSION}`);
  assert.equal(titleText.textContent, "Skill 1 (Charisma B)");

  // Passive or skill without icon hides skillIconEl gracefully
  const passiveSlot = {
    slotKey: "passive_1",
    type: "passive",
    tiers: [0],
    maxTier: 0,
    activeTier: 0,
    activeTierByForm: {},
    variantsByTier: {
      0: {
        tier: 0,
        type: "passive",
        cleanTitle: "Passives",
        effects: ["Magic Resistance A"],
        forms: [],
      },
    },
  };
  const passiveCard = ServantInfoApp._buildSlotCard(passiveSlot, modalState);
  assert.equal(passiveCard._refs.skillIconEl.hidden, true);
  assert.equal(passiveCard._refs.skillIconEl.style.display, "none");
});

test("parseSkillOptions, OPTION_TRANSLATIONS, and appendHighlightedEffect: ignores [unknown ...] lines, translates JP option labels, and highlights scaling notes", async () => {
  const { ServantInfoGrid: ServantInfoApp } = await import("../src/scripts/servant-info-grid.js");
  await ServantInfoApp._ensureDetailModalLoaded();

  const modalState = {
    svt: { formatted: {} },
    activeFormIndex: 0,
    servantForms: null,
    slotCards: [],
  };

  // 1. Non-option [unknown ...] lines without Select header must NOT create option tabs
  const unknownSkillSlot = {
    slotKey: "skill_1",
    type: "skill",
    slotNum: 1,
    tiers: [0],
    maxTier: 0,
    activeTier: 0,
    activeTierByForm: {},
    variantsByTier: {
      0: {
        tier: 0,
        type: "skill",
        cleanTitle: "Skill 1",
        cooldown: "Cooldown 7-5 turns",
        effects: [
          "Increase ATK by 20% (3 turns) for all allies",
          "[unknown buff type: downStarweight] for yourself",
          "[unknown func type: extendBuffturn (id: 21123)] for all allies",
        ],
        forms: [],
      },
    },
  };

  const unknownCard = ServantInfoApp._buildSlotCard(unknownSkillSlot, modalState);
  const unknownEffectsWrap = unknownCard._refs.effectsContainer;
  assert.equal(
    unknownEffectsWrap.children.some((c) => c.classList && c.classList.contains("f-option-selector-bar")),
    false,
    "[unknown ...] lines without Select header must not render an option selector bar",
  );
  const bulletList = unknownEffectsWrap.children[0];
  assert.equal(bulletList.children.length, 3, "All 3 lines must render directly as bullet items");

  // 2. Real selectable skills (Select X Options with JP labels AND Mash [Normal]/[When loaded with the Holy Sword]) create translated option tabs
  const jpSelectVariant = {
    tier: 1,
    type: "skill",
    cleanTitle: "Skill 3",
    cooldown: "Cooldown 8-6 turns",
    effects: [
      "Select 3 Options ([ガッツなし] / [ガッツ50%回復] / [ガッツ1回復])",
      "Apply Quick Card effectiveness up (3 turns) for yourself",
      "[ガッツ50%回復] Apply Guts by 50% (1 time, 6 turns) for yourself",
      "[ガッツ1回復] Apply Guts by 1 (1 time, 6 turns) for yourself",
    ],
    forms: [],
  };
  ServantInfoApp._renderSkillContent(unknownCard, jpSelectVariant, "0", "0", modalState);
  const optBar = unknownEffectsWrap.children.find((c) => c.classList && c.classList.contains("f-option-selector-bar"));
  assert.ok(optBar, "Select 3 Options skill must render option selector bar");
  const optButtons = optBar.children[0].children;
  assert.equal(optButtons.length, 3);
  assert.equal(optButtons[0].textContent, "No Guts");
  assert.equal(optButtons[1].textContent, "Guts (50% HP)");
  assert.equal(optButtons[2].textContent, "Guts (1 HP)");

  // Check additional JP option labels (e.g. Dante, Charlotte, Barghest, Flora, Lilith, Aśvatthāman, Van Gogh Miner)
  const extraOptionLabels = [
    ["無敵", "ガッツ", "Invincible", "Guts"],
    ["Artsアップ", "クリティカル威力アップ", "Arts Up", "Critical STR Up"],
    ["宝具威力アップ", "Quickアップ", "NP STR Up", "Quick Up"],
    ["Busterアップ", "単体化しない", "Buster Up", "Do not change to Single-Target"],
    ["単体化する", "付与しない", "Change to Single-Target", "Do not apply"],
    ["付与する", "通常状態", "Apply", "Normal State"],
    ["〔冥界の花園〕状態", "天国化(Arts強化)", "[Underworld Flower Garden] State", "Heaven (Arts Up)"],
    ["地獄化(Buster強化)", "消費しない", "Hell (Buster Up)", "Do not expend"],
  ];
  for (const [rawA, rawB, expA, expB] of extraOptionLabels) {
    ServantInfoApp._renderSkillContent(
      unknownCard,
      {
        tier: 0,
        type: "skill",
        cleanTitle: "Skill 1",
        effects: [`Select 2 Options ([${rawA}] / [${rawB}])`, `[${rawA}] Effect A`, `[${rawB}] Effect B`],
        forms: [],
      },
      "0",
      "0",
      modalState,
    );
    const bar = unknownEffectsWrap.children.find((c) => c.classList && c.classList.contains("f-option-selector-bar"));
    assert.ok(bar);
    assert.equal(bar.children[0].children[0].textContent, expA);
    assert.equal(bar.children[0].children[1].textContent, expB);
  }

  // Mash [Normal] / [When loaded with the Holy Sword] (no Select header, known option tags) still splits into 2 options
  ServantInfoApp._renderSkillContent(
    unknownCard,
    {
      tier: 0,
      type: "skill",
      cleanTitle: "Skill 2",
      effects: [
        "[Normal] Increase NP Gauge by 20% for a single ally",
        "[When loaded with the Holy Sword] Increase NP Strength by 50-100% (3 turns) for yourself",
      ],
      forms: [],
    },
    "0",
    "0",
    modalState,
  );
  const mashBar = unknownEffectsWrap.children.find((c) => c.classList && c.classList.contains("f-option-selector-bar"));
  assert.ok(mashBar, "Mash [Normal] / [When loaded with the Holy Sword] must still render option tabs");
  assert.equal(mashBar.children[0].children[0].textContent, "Normal");
  assert.equal(mashBar.children[0].children[1].textContent, "When loaded with the Holy Sword");

  // 3. appendHighlightedEffect highlights [Demerit] and scaling notes, but keeps <Apply a state ...> and <Change NP Card type ...> as plain text
  ServantInfoApp._renderEffectsList(unknownEffectsWrap, [
    "Deal heavy damage <Special Attack damage increases with Overcharge> by 300-500% <effect increases with Level> [Demerit]",
    "Increase ATK <effect increases when HP is low> & <strength increases with Overcharge> & <times increase with Overcharge> & <cooldown turns reduced increase with Overcharge>",
    "Deal damage <STR increases by 5% based on the number of [Likes!] states (Max 10) on yourself> & <Special Attack damage increases by 10% with each [Burn] status (Maximum 10) on the target> & <increases by 25%>",
    'Inflict state <Apply a state that "Inflict Curse" at turn end> and <Change NP Card type to [Buster]>',
  ]);
  const renderedUl = unknownEffectsWrap.children[0];
  const li0 = renderedUl.children[0];
  const li0Notes = li0.children.filter((c) => c.tagName === "EM" && c.classList.contains("f-overcharge-note"));
  const li0Demerits = li0.children.filter((c) => c.tagName === "SPAN" && c.classList.contains("f-demerit-tag"));
  assert.equal(li0Notes.length, 2);
  assert.equal(li0Notes[0].textContent, "<Special Attack damage increases with Overcharge>");
  assert.equal(li0Notes[1].textContent, "<effect increases with Level>");
  assert.equal(li0Demerits.length, 1);
  assert.equal(li0Demerits[0].textContent, "Demerit");

  const li1Notes = renderedUl.children[1].children.filter(
    (c) => c.tagName === "EM" && c.classList.contains("f-overcharge-note"),
  );
  assert.equal(li1Notes.length, 4);

  const li2Notes = renderedUl.children[2].children.filter(
    (c) => c.tagName === "EM" && c.classList.contains("f-overcharge-note"),
  );
  assert.equal(li2Notes.length, 3);

  const li3Notes = renderedUl.children[3].children.filter(
    (c) => c.tagName === "EM" && c.classList.contains("f-overcharge-note"),
  );
  assert.equal(li3Notes.length, 0, "<Apply a state ...> and <Change NP Card type ...> must not be italicized");
});

test("_buildSaintGraphCard & _buildProfileCard: place .f-section-separator immediately after .f-section-header", async () => {
  const { ServantInfoGrid: ServantInfoApp } = await import("../src/scripts/servant-info-grid.js");
  await ServantInfoApp._ensureDetailModalLoaded();

  const assertSeparatorSibling = (card, label) => {
    const headerIdx = card.children.findIndex((c) => c.classList && c.classList.contains("f-section-header"));
    assert.notEqual(headerIdx, -1, `${label}: .f-section-header must exist`);
    const header = card.children[headerIdx];
    const separator = card.children[headerIdx + 1];
    assert.ok(
      separator && separator.classList.contains("f-section-separator"),
      `${label}: .f-section-separator must immediately follow .f-section-header`,
    );
    assert.equal(separator.getAttribute("aria-hidden"), "true");
    assert.equal(
      header.children.some((c) => c.classList && c.classList.contains("f-section-separator")),
      false,
      `${label}: .f-section-separator must not be nested inside .f-section-header`,
    );
  };

  const sgCard = ServantInfoApp._buildSaintGraphCard(
    [{ label: "1st Ascension", file: "100100_01.webp", ascensionStage: "1" }],
    "Artoria Pendragon",
    null,
  );
  assertSeparatorSibling(sgCard, "Saint Graph");

  const profileCard = ServantInfoApp._buildProfileCard(
    {
      id: 100100,
      className: "Saber",
      rarity: 5,
      cost: 16,
      hpBase: 2222,
      hpMax: 15150,
      atkBase: 1734,
      atkMax: 11221,
      formatted: { profile: {} },
    },
    [{ className: "Saber", alignment: "Lawful Good", subAttr: "Earth", traits: ["King"], voice: "Ayako Kawasumi" }],
    false,
    false,
    null,
  );
  assertSeparatorSibling(profileCard, "Profile & Status");
});

test("f-section-separator uses 2px border-top with height 0 for border-snapping consistency", async () => {
  const { readFileSync } = await import("node:fs");
  const css = readFileSync(new URL("../src/styles/04-servant-info.css", import.meta.url), "utf8");
  const match = css.match(/\.f-section-separator\s*\{([^}]*)\}/);
  assert.ok(match, ".f-section-separator rule must exist in 04-servant-info.css");
  const body = match[1];
  assert.match(body, /\bheight\s*:\s*0\s*;/);
  assert.match(body, /\bborder-top\s*:\s*2px\s+solid\s+var\(--border\)\s*;/);
  assert.doesNotMatch(body, /\bheight\s*:\s*2px\s*;/);
  assert.doesNotMatch(body, /\bbackground\s*:\s*var\(--border\)\s*;/);
});

/* ============================================
   CHANGELOG SPIRITRON-DRESS JUMP (new_costume)
   ============================================ */

const DRESS_ENTRIES = [
  { key: "1", label: "1st Ascension", file: "100100a@1.webp", kind: "ascension", form: 0 },
  { key: "2", label: "2nd Ascension", file: "100100a@2.webp", kind: "ascension", form: 0 },
  { key: "100130", label: "Innocent Flower", file: "100130a.webp", kind: "costume", form: 0 },
];

const sgSrcs = () => createdImages.map((i) => i.getAttribute("src") || "").filter((s) => s.includes("saint_graphs/"));

test("resolveSaintGraphIndex: matches a costume by key, and falls back to 0 when missing or unknown", async () => {
  const { resolveSaintGraphIndex } = await import("../src/scripts/servant-info/formatters.js");
  assert.equal(resolveSaintGraphIndex(DRESS_ENTRIES, "100130"), 2);
  assert.equal(resolveSaintGraphIndex(DRESS_ENTRIES, 100130), 2, "numeric costumeId matches the string key");
  assert.equal(resolveSaintGraphIndex(DRESS_ENTRIES, "999999"), 0, "unknown id falls back to index 0");
  assert.equal(resolveSaintGraphIndex(DRESS_ENTRIES, undefined), 0, "missing id falls back to index 0");
  assert.equal(resolveSaintGraphIndex(DRESS_ENTRIES, null), 0);
  assert.equal(resolveSaintGraphIndex(null, "100130"), 0);
});

test("_buildSaintGraphCard: a costumeId starts on the dress and never requests Ascension 1", async () => {
  const { ServantInfoGrid } = await import("../src/scripts/servant-info-grid.js");
  await ServantInfoGrid._ensureDetailModalLoaded();
  createdImages.length = 0;
  imageBehavior = "manual";

  const modalState = { activeFormIndex: 0, lastSgIdxByForm: {}, slotCards: [], heroRefs: null, svt: {} };
  ServantInfoGrid._buildSaintGraphCard(DRESS_ENTRIES, "Nero", modalState, "100130");

  assert.equal(sgSrcs().length, 1, "only the dress image is mounted");
  assert.ok(sgSrcs()[0].includes("saint_graphs/100130a.webp"), "the carousel starts on the dress, not Ascension 1");
  assert.equal(modalState.activeSgEntry.key, "100130", "the caption/identity follows the dress entry");
});

test("_buildSaintGraphCard: an unknown or absent costumeId falls back to Ascension 1", async () => {
  const { ServantInfoGrid } = await import("../src/scripts/servant-info-grid.js");
  await ServantInfoGrid._ensureDetailModalLoaded();
  imageBehavior = "manual";

  const build = (costumeId) => {
    createdImages.length = 0;
    const modalState = { activeFormIndex: 0, lastSgIdxByForm: {}, slotCards: [], heroRefs: null, svt: {} };
    ServantInfoGrid._buildSaintGraphCard(DRESS_ENTRIES, "Nero", modalState, costumeId);
    return { srcs: sgSrcs(), entry: modalState.activeSgEntry };
  };

  const unknown = build("999999");
  assert.ok(unknown.srcs[0].includes("saint_graphs/100100a@1.webp"), "unknown id opens on Ascension 1");
  assert.equal(unknown.entry.key, "1");

  const absent = build(null);
  assert.ok(absent.srcs[0].includes("saint_graphs/100100a@1.webp"), "no id opens on Ascension 1");
  assert.equal(absent.entry.key, "1");
});

test("openById: forwards the dress jump's { costumeId } to _openDetailModal", async () => {
  const { ServantInfoGrid } = await import("../src/scripts/servant-info-grid.js");
  const { ServantData } = await import("../src/scripts/data.js");
  const origGet = ServantData.getServant;
  const origOpen = ServantInfoGrid._openDetailModal;
  let captured = null;
  ServantData.getServant = () => ({ id: "100100", collectionNo: 2, name: "Nero" });
  ServantInfoGrid._openDetailModal = async (servant, openerEl, options) => {
    captured = { servant, options };
  };
  try {
    const ok = await ServantInfoGrid.openById("100100", null, { costumeId: "100130" });
    assert.equal(ok, true);
    assert.deepEqual(captured.options, { costumeId: "100130" });
  } finally {
    ServantData.getServant = origGet;
    ServantInfoGrid._openDetailModal = origOpen;
  }
});
