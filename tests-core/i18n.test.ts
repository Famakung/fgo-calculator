import { test } from "vitest";
import assert from "node:assert/strict";

import {
  getLanguage,
  getServantInfoUrl,
  hasOptionLabel,
  loadLocale,
  onLanguageChange,
  registerLocale,
  resolveAscensionName,
  resolveCeName,
  resolveCostumeLabel,
  resolveOptionLabel,
  resolveSeriesName,
  resolveServantName,
  setLanguage,
  setLanguageAndNotify,
  t,
  translateAscensionStageLabel,
} from "#core/i18n";
import { EN_MESSAGES } from "#core/i18n/en.js";
import { TH_MESSAGES } from "#core/i18n/th.js";
import { annotateRankUpEffects } from "#core/servant-info/effect-diff";
import { cleanMarkdownLine } from "#core/servant-info/markdown-export";

const _placeholders = (value: string): string => (String(value).match(/\{(\w+)\}/g) || []).sort().join(",");

test("EN and TH message tables keep identical keys and {placeholder} sets", () => {
  const enKeys = Object.keys(EN_MESSAGES).sort();
  const thKeys = Object.keys(TH_MESSAGES).sort();
  assert.deepEqual(thKeys, enKeys);
  for (const key of enKeys) {
    assert.equal(_placeholders(TH_MESSAGES[key]), _placeholders(EN_MESSAGES[key]), `placeholder mismatch: ${key}`);
  }
});

test("remaining-tab keys resolve to the current English wording and to Thai", async () => {
  assert.equal(t("picker.selectServant"), "Select Servant");
  assert.equal(t("ceFilter.subtab.ce"), "Craft Essence Select");
  assert.equal(t("ceFilter.sharedTitle"), "Shared Craft Essences");
  assert.equal(t("ceFilter.comboUnshared", { names: "A" }), "No shared CE with: A");
  assert.equal(t("bond.selectQuest"), "Select Quest");
  assert.equal(t("bond.teapot"), "Stargazer's Teapot");
  assert.equal(t("bond.bondLvRange", { from: 1, to: 2 }), "Bond Lv.1→2");
  assert.equal(t("eventShop.selectEvent"), "Select Event");
  assert.equal(t("eventShop.tierQuest", { tier: "Gold" }), "Gold Quest");
  try {
    await loadLocale("th");
    setLanguage("th");
    assert.equal(t("picker.selectServant"), "เลือกเซอร์แวนท์");
    assert.equal(t("ceFilter.sharedTitle"), "Craft Essence ที่ใช้ร่วมกันได้");
    assert.equal(t("bond.selectQuest"), "เลือกเควสต์");
    assert.equal(t("bond.bondLvRange", { from: 1, to: 2 }), "บอนด์ Lv.1→2");
    assert.equal(t("eventShop.selectEvent"), "เลือกอีเวนต์");
    assert.equal(t("eventShop.tierQuest", { tier: "ทอง" }), "เควสต์ทอง");
  } finally {
    setLanguage("en");
  }
});

test("t() interpolates variables and falls back to key when missing", () => {
  assert.equal(t("servantInfo.viewServantAria", { name: "Artoria" }), "View Artoria info");
  assert.equal(t("nonexistent.key"), "nonexistent.key");
});

test("registerLocale() and setLanguage() override strings with EN fallback", () => {
  try {
    registerLocale("th_test", {
      messages: { "nav.title": "คำนวณ FGO", "nav.tab.bond": "" },
      overrides: { servants: { 406000: "ทามาโมะ อาเรีย" } },
    });
    assert.equal(setLanguage("th_test"), "th_test");
    assert.equal(getLanguage(), "th_test");
    assert.equal(t("nav.title"), "คำนวณ FGO");
    assert.equal(t("nav.tab.bond"), "Bond Calculator");
    assert.equal(t("nav.tab.servantinfo"), "Servant Info");
    assert.equal(resolveServantName("406000", "タマモアリア"), "ทามาโมะ อาเรีย");
    assert.equal(resolveServantName("705400", "ダイダロス"), "Daedalus");
  } finally {
    setLanguage("en");
    assert.equal(getLanguage(), "en");
  }
});

test("loadLocale('th') and setLanguageAndNotify() notify listeners and restore EN", async () => {
  const seen: string[] = [];
  const off = onLanguageChange((lang) => seen.push(lang));
  try {
    await loadLocale("th");
    setLanguageAndNotify("th");
    assert.equal(getLanguage(), "th");
    assert.equal(t("nav.title"), "FGO Calculator");
    setLanguageAndNotify("en");
    assert.equal(getLanguage(), "en");
    assert.deepEqual(seen, ["th", "en"]);
  } finally {
    off();
    setLanguage("en");
  }
});

test("name, costume, CE, series, option, and stage resolvers handle overrides and fallbacks", () => {
  assert.equal(resolveServantName("406000", "タマモアリア"), "Tamamo Aria");
  assert.equal(resolveServantName("306500", "ジャンヌ・ダルク・オルタ・サンタ"), "Jeanne d'Arc Alter Santa");
  assert.equal(resolveServantName("506100", "天草四郎〔サンタ〕"), "Amakusa Shirou (Santa)");
  assert.equal(resolveServantName("999999", "Unknown"), "Unknown");
  assert.equal(resolveAscensionName("キューティ駒"), "Cutie Koma");
  assert.equal(resolveAscensionName("Altria"), "Altria");
  assert.equal(resolveCostumeLabel("1101630", "マジモード"), "Serious Mode");
  assert.equal(resolveCostumeLabel("506130", "ローブ・オフ"), "Robe Off");
  assert.equal(resolveCostumeLabel("", "笠・オフ・Re/Q"), "Hat Off Re/Q");
  assert.equal(resolveCeName("9409490", "ガンディーラー"), "Gun Dealer");
  assert.equal(resolveSeriesName("Twilight Portrait"), "Heroic Spirit Encounter");
  assert.equal(resolveSeriesName("英霊逢魔"), "Heroic Spirit Encounter");

  assert.equal(hasOptionLabel("消費しない"), true);
  assert.equal(resolveOptionLabel("10個消費する"), "Expend 10 Critical Stars");
  assert.equal(resolveOptionLabel("25個消費する"), "Expend 25 Critical Stars");
  assert.equal(translateAscensionStageLabel("1st Ascension"), "1st Ascension");
  assert.equal(translateAscensionStageLabel("Stage 5"), "Stage 5");
  assert.equal(getServantInfoUrl("100100"), "servant_info/100100.json");
});

test("getServantInfoUrl, <<...>> scaling, cleanMarkdownLine, and pre-annotated Rank Up pass-through", () => {
  try {
    registerLocale("th_url", { messages: {} });
    setLanguage("th_url");
    assert.equal(getServantInfoUrl("100100"), "servant_info_th_url/100100.json");
  } finally {
    setLanguage("en");
  }

  assert.equal(cleanMarkdownLine("โจมตี <<เพิ่มพลังตาม Overcharge>>"), "โจมตี <เพิ่มพลังตาม Overcharge>");

  const preAnnotated = [["เพิ่ม ATK 10% (3 เทิร์น)"], ["เพิ่ม ATK 20% [▲1] (3 เทิร์น)"]];
  assert.deepEqual(annotateRankUpEffects(preAnnotated), ["เพิ่ม ATK 20% [▲1] (3 เทิร์น)"]);
});

test("th locale translates Mash (800100) overrides and annotates Thai Rank Up diffs", async () => {
  try {
    await loadLocale("th");
    setLanguage("th");
    assert.equal(resolveServantName("800100", "Mash Kyrielight", "マシュ・キリエライト"), "มาชู คิริเอไลท์");
    assert.equal(resolveServantName("506100", "天草四郎〔サンタ〕", "天草四郎〔サンタ〕"), "อามาคุสะ ชิโร่ (ซานต้า)");
    assert.equal(resolveCostumeLabel("506130", "ローブ・オフ"), "ถอดเสื้อคลุม");
    assert.equal(resolveCostumeLabel("800150", "Ortinax (Refurbished)"), "Ortinax (รุ่นปรับปรุง)");
    assert.equal(resolveCostumeLabel("800190", "Paladin"), "Paladin");
    assert.equal(resolveOptionLabel("All Ascensions"), "ยกระดับร่างวิญญาณทุกขั้น");
    assert.equal(resolveOptionLabel("Spiritron Dress: Paladin"), "ชุดวิญญาณ: Paladin");
    assert.equal(resolveOptionLabel("When loaded with the Holy Sword"), "ขณะบรรจุดาบศักดิ์สิทธิ์");
    assert.equal(t("servantInfo.modal.bondCeTitle", { names: "A" }), "บอนด์คราฟต์เอสเซนส์ (A)");
    assert.equal(t("servantInfo.modal.appendSkills"), "แอพเพนด์สกิล");
    assert.equal(t("servantInfo.modal.np"), "โฮกุ");
    assert.equal(t("servantInfo.modal.expendStars", { n: 10 }), "ใช้ดาวคริติคอล 10 ดวง");
    assert.equal(t("servantInfo.capture.saveNp"), "บันทึกโฮกุเป็นรูปภาพ");
    assert.equal(t("filter.title"), "ตั้งค่าตัวกรอง");
    assert.equal(t("term.align.lawful"), "ระเบียบ");
    assert.equal(t("term.align.neutral"), "กลาง");
    assert.equal(t("term.align.balanced"), "สมดุล");
    assert.equal(t("filter.alignmentLnc"), "คุณลักษณะ (ระเบียบ/กลาง/โกลาหล)");
    assert.equal(t("filter.alignmentGbe"), "คุณลักษณะ (ดี/สมดุล/ชั่วร้าย)");
    assert.equal(t("term.class.saber"), "Saber");
    const annotated = annotateRankUpEffects([
      [
        "เพิ่มพลังป้องกัน {{icon:bufficon_301}} 10-15% (3 เทิร์น) ให้พันธมิตรทั้งหมด",
        "ได้รับดาวคริติคอล 10 ดวง",
        "ลด HP ของตนเองลง 2500-500 หน่วย [Demerit]",
        "มอบสถานะลดความเสียหายที่ได้รับ {{icon:bufficon_301}} 100-1000 หน่วย (3 เทิร์น) ให้พันธมิตรทั้งหมด",
      ],
      [
        "เพิ่มพลังป้องกัน {{icon:bufficon_301}} 15-20% (3 เทิร์น) ให้พันธมิตรทั้งหมด",
        "ได้รับดาวคริติคอล 20 ดวง",
        "ลด HP ของตนเองลง 1500-500 หน่วย [Demerit]",
        "มอบสถานะลดความเสียหายที่ได้รับ {{icon:bufficon_301}} 1000-2000 หน่วย (3 เทิร์น) ให้พันธมิตรทั้งหมด",
        "ลดพลังป้องกัน 10% (3 เทิร์น) ใส่ศัตรูทั้งหมด",
      ],
    ]);
    assert.deepEqual(annotated, [
      "เพิ่มพลังป้องกัน {{icon:bufficon_301}} 15-20% [▲1] (3 เทิร์น) ให้พันธมิตรทั้งหมด",
      "ได้รับดาวคริติคอล 20 [▲1] ดวง",
      "ลด HP ของตนเองลง 1500-500 [▲1] หน่วย [Demerit]",
      "มอบสถานะลดความเสียหายที่ได้รับ {{icon:bufficon_301}} 1000-2000 [▲1] หน่วย (3 เทิร์น) ให้พันธมิตรทั้งหมด",
      "ลดพลังป้องกัน 10% (3 เทิร์น) ใส่ศัตรูทั้งหมด [▲1]",
    ]);
  } finally {
    setLanguage("en");
  }
});

test("Thai Select N Options, form labels, and enemy target Rank Up diffs", async () => {
  const { getFormDisplayLabel, parseSkillOptions } = await import("#core/servant-info/formatters");
  try {
    await loadLocale("th");
    setLanguage("th");
    const parsed = parseSkillOptions([
      "Select 2 Options ([สวรรค์ (เสริมพลัง Arts)] / [นรก (เสริมพลัง Buster)])",
      "[สวรรค์ (เสริมพลัง Arts)] เปลี่ยนสนามเป็น [สวรรค์] ของตนเอง (5 เทิร์น)",
      "[นรก (เสริมพลัง Buster)] เปลี่ยนสนามเป็น [นรก] ของตนเอง (5 เทิร์น)",
    ]);
    assert.equal(parsed.hasOptions, true);
    assert.deepEqual(
      parsed.options.map((o) => o.label),
      ["สวรรค์ (เสริมพลัง Arts)", "นรก (เสริมพลัง Buster)"],
    );
    assert.equal(parsed.options[0].effects[0], "เปลี่ยนสนามเป็น [สวรรค์] ของตนเอง (5 เทิร์น)");

    const parsedThHeader = parseSkillOptions([
      "เลือก 2 ตัวเลือก ([สวรรค์ (เสริมพลัง Arts)] / [นรก (เสริมพลัง Buster)])",
      "[สวรรค์ (เสริมพลัง Arts)] เปลี่ยนสนามเป็น [สวรรค์] ของตนเอง (5 เทิร์น)",
      "[นรก (เสริมพลัง Buster)] เปลี่ยนสนามเป็น [นรก] ของตนเอง (5 เทิร์น)",
    ]);
    assert.equal(parsedThHeader.hasOptions, true);
    assert.deepEqual(
      parsedThHeader.options.map((o) => o.label),
      ["สวรรค์ (เสริมพลัง Arts)", "นรก (เสริมพลัง Buster)"],
    );
    assert.equal(parsedThHeader.options[1].effects[0], "เปลี่ยนสนามเป็น [นรก] ของตนเอง (5 เทิร์น)");

    assert.equal(
      getFormDisplayLabel({ label: "Form 1", metaLines: ["Buster โจมตีเดี่ยว 8 ฮิต"] }),
      "Buster โจมตีเดี่ยว",
    );

    const diffed = annotateRankUpEffects([
      [
        "ลดพลังป้องกัน {{icon:bufficon_504}} ของศัตรูหนึ่งตัว 20% (3 เทิร์น)",
        "ได้รับดาวคริติคอลทุกเทิร์น {{icon:bufficon_320}} ของตนเอง 5 ดวง (3 เทิร์น)",
      ],
      [
        "ลดพลังป้องกัน {{icon:bufficon_504}} ของศัตรูทั้งหมด 30% (3 เทิร์น)",
        "ได้รับดาวคริติคอลทุกเทิร์น {{icon:bufficon_320}} ของตนเอง 10 ดวง (3 เทิร์น)",
      ],
    ]);
    assert.deepEqual(diffed, [
      "ลดพลังป้องกัน {{icon:bufficon_504}} ของศัตรูทั้งหมด [▲1] 30% [▲1] (3 เทิร์น)",
      "ได้รับดาวคริติคอลทุกเทิร์น {{icon:bufficon_320}} ของตนเอง 10 ดวง [▲1] (3 เทิร์น)",
    ]);
  } finally {
    setLanguage("en");
  }
});

test("resolveServantName composes standard 〔suffix〕 names and falls back for unseen servants", async () => {
  try {
    await loadLocale("th");
    setLanguage("th");
    // An unseen future ID that reuses an existing JP originalName resolves by JP name.
    assert.equal(resolveServantName("999900", "Jeanne d'Arc", "ジャンヌ・ダルク"), "ฌาน ดาร์ก");
    // An unseen future ID with a standard 〔...〕 suffix composes "<base TH> (<suffix TH>)".
    assert.equal(resolveServantName("999901", "Emiya (Alter)", "エミヤ〔オルタ〕"), "เอมิยะ (อัลเตอร์)");
    assert.equal(resolveServantName("999902", "Nemo (Santa)", "ネモ〔サンタ〕"), "เนโม (ซานต้า)");
    assert.equal(resolveServantName("999903", "Medea (Lily)", "メディア〔リリィ〕"), "เมเดีย (ลิลลี่)");
    assert.equal(
      resolveServantName("999904", "Abigail Williams (Summer)", "アビゲイル・ウィリアムズ〔夏〕"),
      "อบิเกล วิลเลียมส์ (ฤดูร้อน)",
    );
    assert.equal(
      resolveServantName("999905", "Altria Pendragon (Saber)", "アルトリア・ペンドラゴン〔セイバー〕"),
      "อาเธอเรีย เพนดราก้อน (Saber)",
    );
    // Dot-joined JP suffixes (no 〔...〕 brackets) compose with spaces, e.g. servant 488.
    assert.equal(
      resolveServantName("306500", "ジャンヌ・ダルク・オルタ・サンタ", "ジャンヌ・ダルク・オルタ・サンタ"),
      "ฌาน ดาร์ก อัลเตอร์ ซานต้า",
    );
    assert.equal(
      resolveServantName("999913", "Jeanne Alter (Santa)", "ジャンヌ・ダルク・オルタ〔サンタ〕"),
      "ฌาน ดาร์ก อัลเตอร์ (ซานต้า)",
    );
    assert.equal(resolveServantName("999914", "Raw Name", "未知・オルタ"), "Raw Name");
    // A future servant debuting with a JP name that today exists only as an ascension/form
    // overwrite resolves too — that merge into TH_SERVANT_NAMES is the point of the refactor.
    assert.equal(resolveServantName("999910", "Tlaloc", "トラロック"), "ทลาล็อก");
    assert.equal(resolveServantName("999911", "Kali", "カーリー"), "กาลี");
    assert.equal(
      resolveServantName("999912", "Arcueid Brunestud", "アルクェイド・ブリュンスタッド"),
      "อาร์เควด บรุนสตัด",
    );
    // An unseen ID with an unknown JP name falls back cleanly to the raw name.
    assert.equal(resolveServantName("999906", "Brand New Servant", "未知のサーヴァント"), "Brand New Servant");
  } finally {
    setLanguage("en");
  }
});

test("ID override takes precedence over JP-name lookup for non-EN locales", () => {
  try {
    registerLocale("th_override", {
      messages: {},
      overrides: {
        servants: { 999900: "ชื่อที่กำหนดเอง" },
        servantsByJp: { "ジャンヌ・ダルク": "ฌาน ดาร์ก" },
        servantJpSuffixes: { オルタ: "อัลเตอร์" },
      },
    });
    setLanguage("th_override");
    assert.equal(resolveServantName("999900", "Jeanne d'Arc", "ジャンヌ・ダルク"), "ชื่อที่กำหนดเอง");
    // A different ID under the same locale still resolves through the JP name.
    assert.equal(resolveServantName("999902", "Jeanne d'Arc", "ジャンヌ・ダルク"), "ฌาน ดาร์ก");
  } finally {
    setLanguage("en");
  }
});

test("getFormDisplayLabel dynamically localizes Form N, Spiritron Dress, transform and diacritic names", async () => {
  const { getFormDisplayLabel } = await import("#core/servant-info/formatters");
  const opts = { bracketFormNumber: false };
  try {
    // EN stays byte-identical to the canonical wire labels (no dynamic rewrite leaks in).
    setLanguage("en");
    for (const label of [
      "Form 1",
      "Form 3",
      "Spiritron Dress: Ortinax",
      "Spiritron Dress: Future",
      "Normal Aoko",
      "Jekyll",
      "François Prélati",
    ]) {
      assert.equal(getFormDisplayLabel({ label }, opts), label, `EN label must be untouched: ${label}`);
    }

    await loadLocale("th");
    setLanguage("th");

    // Future `Form N` and `Spiritron Dress: X` resolve with no per-servant rule.
    assert.equal(getFormDisplayLabel({ label: "Form 1" }, opts), "ร่าง 1");
    assert.equal(getFormDisplayLabel({ label: "Form 3" }, opts), "ร่าง 3");
    assert.equal(getFormDisplayLabel({ label: "Form 1" }), "[ ร่าง 1 ]");
    assert.equal(getFormDisplayLabel({ label: "Spiritron Dress: Ortinax" }, opts), "ชุดวิญญาณ: Ortinax");
    assert.equal(getFormDisplayLabel({ label: "Spiritron Dress: Astral" }, opts), "ชุดวิญญาณ: Astral");

    // Transform-only form nicknames: the leading "If " is stripped before lookup.
    assert.equal(getFormDisplayLabel({ label: "If Jekyll" }, opts), "เจคิลล์");
    assert.equal(getFormDisplayLabel({ label: "If Hyde" }, opts), "ไฮด์");
    assert.equal(getFormDisplayLabel({ label: "If Normal Aoko" }, opts), "อาโอโกะ (ปกติ)");
    assert.equal(getFormDisplayLabel({ label: "If Super Aoko" }, opts), "ซูเปอร์อาโอโกะ");

    // Named transform partners: exact and diacritic-insensitive ("Francois Prelati" -> "François Prélati").
    assert.equal(getFormDisplayLabel({ label: "If François Prélati" }, opts), "ฟร็องซัวส์ เปรลาตี");
    assert.equal(getFormDisplayLabel({ label: "If Francesca Prélati" }, opts), "ฟรานเชสกา เปรลาตี");
    assert.equal(getFormDisplayLabel({ label: "Francesca Prelati" }, opts), "ฟรานเชสกา เปรลาตี");
    assert.equal(getFormDisplayLabel({ label: "Francois Prelati" }, opts), "ฟร็องซัวส์ เปรลาตี");
  } finally {
    setLanguage("en");
  }
});

test("getFormDisplayLabel applies the per-servant Flora (1002000) form override in EN and TH", async () => {
  const { getFormDisplayLabel } = await import("#core/servant-info/formatters");
  const bare = { bracketFormNumber: false };
  try {
    setLanguage("en");
    for (const svtId of [1002000, "1002000"]) {
      assert.equal(getFormDisplayLabel({ label: "Form 1" }, { ...bare, svtId }), "Flora (Normal)");
      assert.equal(getFormDisplayLabel({ label: "If Form 1" }, { ...bare, svtId }), "Flora (Normal)");
      assert.equal(getFormDisplayLabel({ label: "Form 2" }, { ...bare, svtId }), "Flora (Underworld Garden)");
      assert.equal(getFormDisplayLabel({ label: "If Form 2" }, { ...bare, svtId }), "Flora (Underworld Garden)");
      // The override is returned verbatim: no "[ ... ]" bracket formatting is applied.
      assert.equal(getFormDisplayLabel({ label: "Form 1" }, { svtId }), "Flora (Normal)");
    }

    await loadLocale("th");
    setLanguage("th");
    for (const svtId of [1002000, "1002000"]) {
      assert.equal(getFormDisplayLabel({ label: "Form 1" }, { ...bare, svtId }), "ฟลอรา (ปกติ)");
      assert.equal(getFormDisplayLabel({ label: "If Form 1" }, { ...bare, svtId }), "ฟลอรา (ปกติ)");
      assert.equal(getFormDisplayLabel({ label: "Form 2" }, { ...bare, svtId }), "ฟลอรา (สวนดอกไม้ยมโลก)");
      assert.equal(getFormDisplayLabel({ label: "If Form 2" }, { ...bare, svtId }), "ฟลอรา (สวนดอกไม้ยมโลก)");
      assert.equal(getFormDisplayLabel({ label: "Form 1" }, { svtId }), "ฟลอรา (ปกติ)");
    }
  } finally {
    setLanguage("en");
  }

  // Unknown / future servant ids and an omitted svtId fall back to the generic Form N rule unchanged.
  assert.equal(getFormDisplayLabel({ label: "Form 1" }, bare), "Form 1");
  assert.equal(getFormDisplayLabel({ label: "Form 2" }, bare), "Form 2");
  assert.equal(getFormDisplayLabel({ label: "Form 1" }, { ...bare, svtId: 9999999 }), "Form 1");
  assert.equal(getFormDisplayLabel({ label: "Form 2" }, { ...bare, svtId: 9999999 }), "Form 2");
  assert.equal(getFormDisplayLabel({ label: "Form 1" }, { ...bare, svtId: "9999999" }), "Form 1");
  try {
    await loadLocale("th");
    setLanguage("th");
    assert.equal(getFormDisplayLabel({ label: "Form 1" }, bare), "ร่าง 1");
    assert.equal(getFormDisplayLabel({ label: "Form 2" }, { ...bare, svtId: 9999999 }), "ร่าง 2");
  } finally {
    setLanguage("en");
  }
});

test("GRAND_CLASSES getters reflect active locale dynamically", async () => {
  const { GRAND_CLASSES } = await import("#core/constants");
  try {
    await loadLocale("th");
    setLanguage("th");
    assert.equal(GRAND_CLASSES.find((c) => c.key === "all")?.name, t("bond.classAll"));
    assert.equal(GRAND_CLASSES.find((c) => c.key === "all")?.name, "ทั้งหมด");
    assert.equal(GRAND_CLASSES.find((c) => c.key === "extra")?.name, t("bond.classExtra"));
    assert.equal(GRAND_CLASSES.find((c) => c.key === "0100")?.name, t("term.class.saber"));
  } finally {
    setLanguage("en");
  }
  assert.equal(GRAND_CLASSES.find((c) => c.key === "all")?.name, "All");
});
