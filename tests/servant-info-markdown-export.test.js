import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { fileURLToPath } from "node:url";
import { buildServantMarkdown, cleanMarkdownLine } from "../src/scripts/servant-info/markdown-export.js";
import { buildMarkdownFilename } from "../src/scripts/servant-info/formatters.js";
import { loadLocale, setLanguage } from "../src/scripts/i18n.js";

const DATA_DIR = fileURLToPath(new URL("../public/servant_info/", import.meta.url));
const TH_DATA_DIR = fileURLToPath(new URL("../public/servant_info_th/", import.meta.url));

function loadServant(id) {
  const path = `${DATA_DIR}${id}.json`;
  if (!fs.existsSync(path)) return null;
  return JSON.parse(fs.readFileSync(path, "utf8"));
}

function loadThServant(id) {
  const path = `${TH_DATA_DIR}${id}.json`;
  if (!fs.existsSync(path)) return null;
  return JSON.parse(fs.readFileSync(path, "utf8"));
}

function makeFixture({ withPassive = true } = {}) {
  const slots = [
    {
      slotNum: 1,
      type: "skill",
      tiers: [0],
      variantsByTier: {
        0: {
          tier: 0,
          type: "skill",
          cleanTitle: "Skill 1 (Test A)",
          cooldown: "Cooldown 7-5 turns",
          effects: [
            "Increase ATK {{icon:bufficon_300}} by 10-20% [▲1] for yourself",
            "[Demerit] Decrease DEF by 5% for yourself",
          ],
          forms: [],
        },
      },
    },
    {
      slotNum: 1,
      type: "np",
      tiers: [0],
      variantsByTier: {
        0: {
          tier: 0,
          type: "np",
          cleanTitle: "Noble Phantasm (Test NP)",
          name: "Test NP",
          metaLines: ["Buster ST 3 Hits"],
          effects: ["Deal damage by 600-1000% <effect increases with Level> to one enemy"],
          forms: [],
        },
      },
    },
    {
      slotNum: 1,
      type: "append",
      tiers: [0],
      variantsByTier: {
        0: {
          tier: 0,
          type: "append",
          cleanTitle: "Append Skills",
          effects: ["Append only effect"],
          forms: [],
        },
      },
    },
  ];
  if (withPassive) {
    slots.push({
      slotNum: 1,
      type: "passive",
      tiers: [0],
      variantsByTier: {
        0: {
          tier: 0,
          type: "passive",
          cleanTitle: "Passives",
          effects: ["Increase Debuff Resist by 10% for yourself"],
          forms: [],
        },
      },
    });
  }
  return {
    id: "123456",
    collectionNo: 42,
    name: "Test Servant",
    className: "Saber",
    rarity: 4,
    hpBase: 1000,
    hpMax: 5000,
    atkBase: 2000,
    atkMax: 8000,
    formatted: {
      profile: {
        name: "Test Servant",
        rarityStr: "4★",
        forms: [
          {
            label: "",
            globalFormIndex: 0,
            className: "Saber",
            alignment: "Lawful-Good",
            subAttr: "Man",
            gender: "Male",
            rarity: 4,
            hpBase: 1000,
            hpMax: 5000,
            atkBase: 2000,
            atkMax: 8000,
            cardDeck: "BAAAQ",
            hits: ["Buster 2 Hits"],
          },
        ],
      },
      slots,
    },
  };
}

test("cleanMarkdownLine strips icon tokens and rank-up marks, keeps notes and [Demerit]", () => {
  assert.equal(
    cleanMarkdownLine("Increase ATK {{icon:bufficon_300}} by 10-20% [▲1] for yourself"),
    "Increase ATK by 10-20% for yourself",
  );
  assert.equal(
    cleanMarkdownLine("Deal damage <effect increases with Level> to one enemy [Demerit]"),
    "Deal damage <effect increases with Level> to one enemy [Demerit]",
  );
});

test("single-form fixture produces exact plain-line markdown with blank-line sections", () => {
  const expected = [
    "Test Servant",
    "No.042",
    "Class Saber",
    "Rarity 4★",
    "Alignment: Lawful-Good",
    "Sub-Attribute: Man",
    "Gender: Male",
    "",
    "HP",
    "Base: 1,000 Max: 5,000",
    "ATK",
    "Base: 2,000 Max: 8,000",
    "",
    "Card BAAAQ",
    "Buster 2 Hits",
    "",
    "Skill 1 (Test A)",
    "Cooldown 7-5 turns",
    "Increase ATK by 10-20% for yourself",
    "[Demerit] Decrease DEF by 5% for yourself",
    "",
    "Noble Phantasm (Test NP)",
    "Buster ST 3 Hits",
    "Deal damage by 600-1000% <effect increases with Level> to one enemy",
    "",
    "Passives",
    "Increase Debuff Resist by 10% for yourself",
  ].join("\n");

  const markdown = buildServantMarkdown(makeFixture());
  assert.equal(markdown, expected);
  assert.ok(!markdown.includes("Append"), "Append Skills are excluded");
  assert.ok(!markdown.includes("Form:"), "single-form servants emit no Form labels");
  assert.ok(!markdown.includes("{{icon:"), "icon tokens are stripped");
  assert.ok(!markdown.includes("[▲"), "rank-up marks are stripped");
  assert.ok(!markdown.includes("#"), "no markdown headings");
});

test("zero passives omit the Passives block with no trailing blank line", () => {
  const markdown = buildServantMarkdown(makeFixture({ withPassive: false }));
  assert.ok(!markdown.includes("Passives"));
  assert.ok(markdown.endsWith("Deal damage by 600-1000% <effect increases with Level> to one enemy"));
  assert.ok(!markdown.endsWith("\n"));
});

test("buildMarkdownFilename matches the PNG naming convention with a .md extension", () => {
  assert.equal(buildMarkdownFilename({ collectionNo: 484, name: "Himiko & Iyo" }), "484_Himiko_&_Iyo.md");
  assert.equal(buildMarkdownFilename({ collectionNo: 1, name: 'Mash: "Shielder"/X' }), "1_Mash_ShielderX.md");
  assert.equal(buildMarkdownFilename({}), "card.md");
  // displayName wins over the raw (possibly JP) name.
  assert.equal(
    buildMarkdownFilename({ collectionNo: 484, name: "卑弥呼＆壱与" }, "Himiko & Iyo"),
    "484_Himiko_&_Iyo.md",
  );
  assert.equal(buildMarkdownFilename({ collectionNo: 484, name: "卑弥呼＆壱与" }), "484_卑弥呼＆壱与.md");
});

test("buildMarkdownFilename stays on the primary name, never the ' / '-joined line", () => {
  const svt = { collectionNo: 312, name: "Mélusine", saintGraphs: [{ form: 0, name: "Tam Lin Lancelot" }] };
  assert.equal(buildMarkdownFilename(svt, "Mélusine"), "312_Mélusine.md");
});

test("live multi-name servant joins ascension names on the first line", () => {
  const melusine = loadServant("304800");
  if (!melusine) return; // generated data absent
  assert.equal(
    buildServantMarkdown(melusine, { displayName: melusine.name }).split("\n")[0],
    "Mélusine / Tam Lin Lancelot",
  );
});

test("displayName overrides the name line, but a changeName form keeps its own name", () => {
  const withName = buildServantMarkdown(makeFixture(), { displayName: "Himiko & Iyo" });
  const lines = withName.split("\n");
  assert.equal(lines[0], "Himiko & Iyo");
  assert.equal(lines[1], "No.042", "other profile lines are unchanged");
  assert.ok(!withName.includes("Test Servant"), "displayName replaces the raw name line");

  const fixture = makeFixture();
  const profileForm = (label) => ({
    label,
    className: "Saber",
    alignment: "Lawful-Good",
    subAttr: "Man",
    gender: "Male",
    rarity: 4,
    hpBase: 1000,
    hpMax: 5000,
    atkBase: 2000,
    atkMax: 8000,
    cardDeck: "",
    hits: [],
  });
  fixture.formatted.formConfig = {
    0: { key: "base", label: "Base", name: "Base Form", changeName: false },
    1: { key: "alt", label: "Alt", name: "Alt Name", changeName: true },
  };
  fixture.formatted.profile.forms = [profileForm("Base"), profileForm("Alt")];
  const multi = buildServantMarkdown(fixture, { displayName: "Himiko & Iyo" }).split("\n");
  assert.equal(multi[multi.indexOf("Form: Base") + 1], "Himiko & Iyo", "changeName=false uses displayName");
  assert.equal(multi[multi.indexOf("Form: Alt") + 1], "Alt Name", "changeName=true keeps its own name");
});

test("multi-name servant joins distinct ascension names with ' / ' and deduplicates", () => {
  const fixture = makeFixture();
  fixture.saintGraphs = [
    { form: 0, name: "Name A" },
    { form: 0, name: "  Name B  " },
    { form: 0, name: "name a" }, // case-insensitive duplicate dropped
    { form: 0, name: "" }, // empty dropped
    { form: 1, name: "Other Form Name" }, // belongs to another form, ignored here
  ];
  const first = buildServantMarkdown(fixture, { displayName: "Base Name" }).split("\n")[0];
  assert.equal(first, "Base Name / Name A / Name B");
});

test("single-name servant keeps one name when JP svt.name differs from the EN displayName", () => {
  const fixture = makeFixture();
  fixture.name = "卑弥呼＆壱与";
  fixture.originalName = "卑弥呼＆壱与";
  const markdown = buildServantMarkdown(fixture, { displayName: "Himiko & Iyo" });
  assert.equal(markdown.split("\n")[0], "Himiko & Iyo");
  assert.ok(!markdown.includes(" / "), "no JP name is appended to the EN display name");
  assert.ok(!markdown.includes("卑弥呼＆壱与"), "the raw JP name never appears");
});

test("multi-form servant keeps each form's stage names on its own name line", () => {
  const fixture = makeFixture();
  fixture.saintGraphs = [
    { form: 0, name: "Form Zero Alt" },
    { form: 1, name: "Form One Alt" },
    { form: 2, name: "Form Two Alt" },
  ];
  fixture.formatted.formConfig = {
    0: { key: "base", label: "Base", name: "Base Name", changeName: false },
    1: { key: "alt", label: "Alt", name: "Alt Name", changeName: true },
    2: { key: "third", label: "Third", name: "Third Name", changeName: true },
  };
  const profileForm = (label) => ({
    label,
    className: "Saber",
    alignment: "Lawful-Good",
    subAttr: "Man",
    gender: "Male",
    rarity: 4,
    hpBase: 1000,
    hpMax: 5000,
    atkBase: 2000,
    atkMax: 8000,
    cardDeck: "",
    hits: [],
  });
  fixture.formatted.profile.forms = [profileForm("Base"), profileForm("Alt"), profileForm("Third")];
  const lines = buildServantMarkdown(fixture, { displayName: "Base Name" }).split("\n");
  assert.equal(lines[lines.indexOf("Form: Base") + 1], "Base Name / Form Zero Alt");
  assert.equal(lines[lines.indexOf("Form: Alt") + 1], "Alt Name / Form One Alt");
  assert.equal(lines[lines.indexOf("Form: Third") + 1], "Third Name / Form Two Alt");
});

test("slot-level multi-form NP emits every sub-form as its own labeled block", () => {
  const ishtar = loadServant("1100900");
  if (!ishtar) return; // generated data absent
  const markdown = buildServantMarkdown(ishtar);
  assert.ok(markdown.includes("Noble Phantasm (Edin Shugurra Quasar) [Arts]"));
  assert.ok(markdown.includes("Noble Phantasm (Edin Shugurra Quasar) [Buster]"));
  assert.ok(markdown.includes("Noble Phantasm (Edin Shugurra Quasar) [Quick]"));
  assert.ok(!markdown.includes("Form:"), "single profile form keeps no Form labels");
  assert.ok(!markdown.includes("{{icon:"));

  const ptolemy = loadServant("205000");
  if (ptolemy) {
    const pto = buildServantMarkdown(ptolemy);
    assert.ok(pto.includes("Noble Phantasm (Pharos Tis Alexandrias) [1st&2nd Ascension]"));
    assert.ok(pto.includes("Noble Phantasm (Bibliothēkē Basileiou) [3rd Ascension]"));
  }
});

test("profile-level multi-form emits every form with a Form label and max rank-up tier", () => {
  const mash = loadServant("800100");
  if (!mash) return; // generated data absent
  const markdown = buildServantMarkdown(mash);
  assert.ok(markdown.includes("Form: All Ascensions"));
  assert.ok(markdown.includes("Form: Spiritron Dress: Ortinax"));
  assert.ok(markdown.includes("Form: Spiritron Dress: Paladin"));
  // Skill 1 tier 1 name proves the latest strengthened tier is used, not tier 0.
  assert.ok(markdown.includes("Skill 1 (Honorable Wall of Snowflakes)"));
  assert.ok(!markdown.includes("Skill 1 (Transient Wall of Snowflakes)"));
  assert.ok(markdown.includes("[Demerit]"), "Demerit survives in multi-form export");
  assert.ok(!markdown.includes("{{icon:"));
  assert.ok(!markdown.includes("[▲"));
  assert.ok(!markdown.includes("Append"));
});

test("live No.484 (Himiko & Iyo) matches line-for-line when data is present", () => {
  const himiko = loadServant("2801400");
  if (!himiko) return; // generated data absent
  const expected = [
    "Himiko & Iyo",
    "No.484",
    "Class Pretender",
    "Rarity 5★",
    "Alignment: Neutral-Summer",
    "Sub-Attribute: Earth",
    "Gender: Female",
    "",
    "HP",
    "Base: 1,985 Max: 13,537",
    "ATK",
    "Base: 1,857 Max: 12,016",
    "",
    "Card QAABB",
    "Buster 3 Hits",
    "Arts 4 Hits",
    "Quick 5 Hits",
    "Extra 5 Hits",
    "",
    "## Bond Craft Essence (放課後邪馬台国)",
    "Increase Arts Card effectiveness by 8% for all allies when you are on the field",
    "Increase Buster Card effectiveness by 8% for all allies when you are on the field",
    "Increase Critical Strength by 10% for all allies when you are on the field",
    "",
    "Skill 1 (光の力 A)",
    "Cooldown 9-7 turns",
    "Increase Arts Card effectiveness by 10-20% (3 turns) for all allies",
    "Increase Buster Card effectiveness by 10-20% (3 turns) for all allies",
    "Increase ATK by 10-20% (3 turns) for all allies",
    "Apply a state where a Command Card becomes unselectable (1 time, 1 turn) for all allies excluding yourself",
    "Redistribute Command Cards",
    "",
    "Skill 2 (闇の力 B)",
    "Cooldown 9-7 turns",
    "Increase NP Strength by 10-20% (3 turns) for all allies",
    "Increase Overcharge by 1 stage when using NP (1 time, 3 turns) for all allies",
    "Increase NP Gauge by 10-20% for all allies",
    "Increase NP Gauge by 20-30% for yourself",
    "Apply a state where a Command Card becomes unselectable (1 time, 1 turn) on all allies other than the one selected ally",
    "Redistribute Command Cards",
    "",
    "Skill 3 (ヤマタイコンビネーション B)",
    "Cooldown 8-6 turns",
    "Increase Extra Card effectiveness by 30-50% (3 turns) for all allies",
    "Increase Critical Strength by 30-50% (3 turns) for all allies",
    "Gain Critical Stars each turn by 4-8 (3 turns) for all allies",
    "Gain Critical Stars by 12-24",
    "",
    "Noble Phantasm (超古代巨神・埴輪ノッブ)",
    "Arts AOE 6 Hits",
    "NP Gain 0.41%",
    "Deal heavy Special Attack [Demonic] by 150-200% damage <Special Attack damage increases with Overcharge> by 450-750% <effect increases with Level> to all enemies",
    "Decrease Arts Card resistance by 20% (3 turns) for all enemies",
    "Decrease Buster Card resistance by 20% (3 turns) for all enemies",
    "Increase NP Gauge by 10% for all allies",
    "Increase Overcharge by 1 stage when using NP (1 time, 3 turns) for all allies",
    "Increase Extra Card effectiveness by 50% (3 turns) for all allies",
    "",
    "Passives",
    "Increase Debuff Resist by 20% for yourself",
    "Increase Arts Card effectiveness by 5% for yourself",
    "Increase NP Strength by 5% for yourself",
    "Apply Debuff Immune (1 time) for yourself",
    "Increase Critical Strength by 5% for yourself",
    "Increase Critical Star Drop Rate by 5% for yourself",
  ].join("\n");

  assert.equal(buildServantMarkdown(himiko, { displayName: "Himiko & Iyo" }), expected);
});

test("B1-2 TH: 1100100 select options are localized and shared effects render once", async () => {
  const svt = loadThServant("1100100");
  if (!svt) return; // generated data absent
  await loadLocale("th");
  setLanguage("th");
  try {
    const markdown = buildServantMarkdown(svt);
    assert.ok(
      markdown.includes("เลือก 1 จาก 3 ตัวเลือก ([ไม่มีกัทส์] / [กัทส์ (ฟื้นฟู HP 50%)] / [กัทส์ (ฟื้นฟู HP 1)])"),
      "select header is localized with every option",
    );
    assert.ok(!markdown.includes("Select 3 Options"), "no raw English select header");
    assert.ok(!markdown.split("\n").includes("[ไม่มีกัทส์]"), "an option with no own effects emits no bare pill line");
    const sharedLine = 'หลังผ่านไป 5 เทิร์น "ทำให้ตายทันที ให้ตนเอง [Demerit]" ให้ตนเอง (5 เทิร์น)';
    assert.equal(markdown.split(sharedLine).length - 1, 1, "shared effect appears exactly once");
  } finally {
    setLanguage("en");
  }
});

test("B1-2 TH: 101000 chance options are localized and usable-only stays a shared line", async () => {
  const svt = loadThServant("101000");
  if (!svt) return; // generated data absent
  await loadLocale("th");
  setLanguage("th");
  try {
    const markdown = buildServantMarkdown(svt);
    assert.equal(markdown.split("[โอกาส 20%]").length - 1, 5, "five localized chance markers");
    assert.ok(!markdown.includes("[20% Chance]"), "no raw English chance marker");
    assert.equal(
      markdown.split("[ใช้ได้เฉพาะเมื่อ NP ตั้งแต่ 50% ขึ้นไป]").length - 1,
      1,
      "usable-only shared effect is not repeated per branch",
    );
  } finally {
    setLanguage("en");
  }
});

test("B1-2 TH: 705300 usage-cycle and nested chance markers are localized", async () => {
  const svt = loadThServant("705300");
  if (!svt) return; // generated data absent
  await loadLocale("th");
  setLanguage("th");
  try {
    const markdown = buildServantMarkdown(svt);
    assert.ok(markdown.includes("[ครั้งที่ 1]"), "first cycle marker");
    assert.ok(markdown.includes("[ครั้งที่ 6 -> ครั้งที่ 1]"), "last cycle marker loops back to the first");
    assert.ok(markdown.includes("[โอกาส 95%]"), "nested 95% chance marker");
    assert.ok(markdown.includes("[โอกาส 5%]"), "nested 5% chance marker");
    assert.ok(!markdown.includes("[1st Time]"), "no raw English cycle marker");
    assert.ok(!markdown.includes("[95% Chance]"), "no raw English chance marker");
  } finally {
    setLanguage("en");
  }
});

test("B1-2 TH: 305600 keeps the Thai usable-only tag as a plain shared effect", async () => {
  const svt = loadThServant("305600");
  if (!svt) return; // generated data absent
  await loadLocale("th");
  setLanguage("th");
  try {
    const markdown = buildServantMarkdown(svt);
    assert.ok(
      markdown.includes(
        "เลือก 1 จาก 3 ตัวเลือก ([เพิ่มพลังการ์ด Quick] / [เพิ่มพลังการ์ด Arts] / [เพิ่มพลังการ์ด Buster])",
      ),
      "select header is localized",
    );
    assert.ok(
      markdown.split("\n").includes("[ใช้ได้เฉพาะเมื่อมีดาวคริติคอลมากกว่า 10 ดวง]"),
      "usable-only tag stays a plain shared effect line, not an option pill",
    );
  } finally {
    setLanguage("en");
  }
});

test("B1-3a TH: 800100 form labels are localized", async () => {
  const svt = loadThServant("800100");
  if (!svt) return; // generated data absent
  await loadLocale("th");
  setLanguage("th");
  try {
    const markdown = buildServantMarkdown(svt);
    assert.ok(markdown.includes("ร่าง: ยกระดับร่างวิญญาณทุกขั้น"));
    assert.ok(markdown.includes("ร่าง: อาภรณ์วิญญาณ: Ortinax"));
    assert.ok(markdown.includes("ร่าง: อาภรณ์วิญญาณ: Paladin"));
    assert.ok(!markdown.includes("All Ascensions"));
    assert.ok(!markdown.includes("Spiritron Dress:"));
  } finally {
    setLanguage("en");
  }
});

test("B1-3a TH: 205000 NP sub-form ascension labels are localized", async () => {
  const svt = loadThServant("205000");
  if (!svt) return; // generated data absent
  await loadLocale("th");
  setLanguage("th");
  try {
    const markdown = buildServantMarkdown(svt);
    assert.ok(markdown.includes("[ยกระดับร่างวิญญาณขั้นที่ 1&2]"));
    assert.ok(markdown.includes("[ยกระดับร่างวิญญาณขั้นที่ 3]"));
    assert.ok(!markdown.includes("Ascension"), "no raw English ascension label");
  } finally {
    setLanguage("en");
  }
});

test("B1-3a TH: 204900 and 2300600 NP target form labels are localized", async () => {
  await loadLocale("th");
  setLanguage("th");
  try {
    const water = loadThServant("204900");
    if (water) {
      const markdown = buildServantMarkdown(water);
      assert.ok(markdown.includes("[โจมตีหมู่]"));
      assert.ok(markdown.includes("[โจมตีเดี่ยว]"));
      assert.ok(!/\[(?:AOE|Single-Target|Special)\]/.test(markdown), "no raw English NP target label");
    }
    const bb = loadThServant("2300600");
    if (bb) {
      const markdown = buildServantMarkdown(bb);
      assert.ok(markdown.includes("[โจมตีหมู่]"));
      assert.ok(markdown.includes("[พิเศษ]"));
      assert.ok(!/\[(?:AOE|Single-Target|Special)\]/.test(markdown), "no raw English NP target label");
    }
  } finally {
    setLanguage("en");
  }
});

test("B1-3a TH: 1002000 Form N labels become Thai form labels", async () => {
  const svt = loadThServant("1002000");
  if (!svt) return; // generated data absent
  await loadLocale("th");
  setLanguage("th");
  try {
    const markdown = buildServantMarkdown(svt);
    assert.ok(markdown.includes("ร่าง: ฟลอรา (ปกติ)"));
    assert.ok(markdown.includes("ร่าง: ฟลอรา (สวนดอกไม้ยมโลก)"));
    assert.ok(!markdown.includes("Form 1"), "no raw English form label");
    assert.ok(!markdown.includes("Form 2"), "no raw English form label");
  } finally {
    setLanguage("en");
  }
});

test("B1-3b TH: 1001700 single-form profile fields are stage-grouped and localized", async () => {
  const svt = loadThServant("1001700");
  if (!svt) return; // generated data absent
  await loadLocale("th");
  setLanguage("th");
  try {
    const markdown = buildServantMarkdown(svt);
    assert.ok(
      markdown.includes(
        "คุณลักษณะ: ระเบียบ-ดี (ยกระดับร่างวิญญาณขั้นที่ 1&2), กลาง-สมดุล (ยกระดับร่างวิญญาณขั้นที่ 3)",
      ),
    );
    assert.ok(
      markdown.includes(
        "คุณสมบัติ: มนุษย์ (ยกระดับร่างวิญญาณขั้นที่ 1), ดิน (ยกระดับร่างวิญญาณขั้นที่ 2), ดวงดาว (ยกระดับร่างวิญญาณขั้นที่ 3)",
      ),
    );
    assert.ok(markdown.includes("เพศ: หญิง (ยกระดับร่างวิญญาณขั้นที่ 1&2), ไม่ระบุ (ยกระดับร่างวิญญาณขั้นที่ 3)"));
    assert.ok(!markdown.includes("Ascension"), "no raw English ascension label");
    assert.ok(
      !markdown.split("\n").some((line) => line.startsWith("ร่าง:")),
      "single block is not duplicated per stage",
    );
  } finally {
    setLanguage("en");
  }
});

test("B1-3b TH: 4000100 bracketed alignment/attribute blocks are stage-grouped", async () => {
  const svt = loadThServant("4000100");
  if (!svt) return; // generated data absent
  await loadLocale("th");
  setLanguage("th");
  try {
    const markdown = buildServantMarkdown(svt);
    assert.ok(
      markdown.includes(
        "คุณลักษณะ: ระเบียบ-ชั่วร้าย (ยกระดับร่างวิญญาณขั้นที่ 1&2), ระเบียบ-ดี (ยกระดับร่างวิญญาณขั้นที่ 3)",
      ),
    );
    assert.ok(
      markdown.includes("คุณสมบัติ: ดวงดาว (ยกระดับร่างวิญญาณขั้นที่ 1&2), มนุษย์ (ยกระดับร่างวิญญาณขั้นที่ 3)"),
    );
  } finally {
    setLanguage("en");
  }
});
