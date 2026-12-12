import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

import {
  applyI18n,
  getLanguage,
  getServantInfoUrl,
  hasOptionLabel,
  loadLocale,
  onLanguageChange,
  readSavedLanguage,
  registerLocale,
  resolveAscensionName,
  resolveCeName,
  resolveCostumeLabel,
  resolveOptionLabel,
  resolveSeriesName,
  resolveServantName,
  setLanguage,
  switchLanguage,
  t,
  translateAscensionStageLabel,
} from "../src/scripts/i18n.js";
import { annotateRankUpEffects, appendHighlightedEffect } from "../src/scripts/servant-info/effect-diff.js";
import { cleanMarkdownLine } from "../src/scripts/servant-info/markdown-export.js";
import { ServantData } from "../src/scripts/data.js";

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

test("loadLocale('th') and switchLanguage() notify listeners and restore EN", async () => {
  const seen = [];
  const off = onLanguageChange((lang) => seen.push(lang));
  try {
    await loadLocale("th");
    await switchLanguage("th");
    assert.equal(getLanguage(), "th");
    assert.equal(t("nav.title"), "FGO Calculator");
    await switchLanguage("en");
    assert.equal(getLanguage(), "en");
    assert.deepEqual(seen, ["th", "en"]);
  } finally {
    off();
    setLanguage("en");
  }
});

test("readSavedLanguage() returns the saved fgo_lang and defaults to 'en' when storage is unavailable", () => {
  const prev = globalThis.localStorage;
  try {
    delete globalThis.localStorage;
    assert.equal(readSavedLanguage(), "en");
    globalThis.localStorage = { getItem: () => "th" };
    assert.equal(readSavedLanguage(), "th");
    globalThis.localStorage = { getItem: () => "en" };
    assert.equal(readSavedLanguage(), "en");
  } finally {
    if (prev === undefined) delete globalThis.localStorage;
    else globalThis.localStorage = prev;
  }
});

test("switchLanguage() reveals the <head> i18n cloak on both success and failure", async () => {
  const prevWindow = globalThis.window;
  const prevDocument = globalThis.document;
  const clears = [];
  try {
    globalThis.window = { __fgoClearI18nPending: () => clears.push("cleared") };

    await switchLanguage("th");
    assert.equal(clears.length, 1, "success path must reveal the page");

    // applyI18n() walks `document`; a throwing querySelectorAll stands in for any failure
    // after the locale resolves, which must still reveal the page instead of leaving it cloaked.
    globalThis.document = {
      documentElement: { lang: "", dataset: {} },
      querySelectorAll() {
        throw new Error("applyI18n failed");
      },
    };
    await assert.rejects(() => switchLanguage("th"), /applyI18n failed/);
    assert.equal(clears.length, 2, "failure path must still reveal the page");
  } finally {
    setLanguage("en");
    if (prevWindow === undefined) delete globalThis.window;
    else globalThis.window = prevWindow;
    if (prevDocument === undefined) delete globalThis.document;
    else globalThis.document = prevDocument;
  }
});

test("BaseLayout cloaks translated nodes for a saved non-EN locale and i18n.js reveals them", () => {
  const layout = fs.readFileSync(path.join(process.cwd(), "src", "layouts", "BaseLayout.astro"), "utf8");
  const coreCss = fs.readFileSync(path.join(process.cwd(), "src", "styles", "00-core.css"), "utf8");
  const i18nSrc = fs.readFileSync(path.join(process.cwd(), "src", "scripts", "i18n.js"), "utf8");
  const mainSrc = fs.readFileSync(path.join(process.cwd(), "src", "scripts", "main.js"), "utf8");

  // <head> bootstrap: cloak only for a saved "th", with a fail-safe reveal and an exposed hook.
  assert.ok(layout.includes('lg=localStorage.getItem("fgo_lang")||"en"'), "must read the saved language");
  assert.ok(layout.includes('if(lg==="th"){document.documentElement.lang="th";'), "must cloak only non-EN");
  assert.ok(layout.includes('setAttribute("data-i18n-pending","")'), "must set the pending marker");
  assert.ok(layout.includes("i18nT=setTimeout(clearI18n,1500)"), "must ship a fail-safe reveal timer");
  assert.ok(layout.includes("window.__fgoClearI18nPending=clearI18n"), "must expose the reveal hook");

  // Zero-CLS cloak: visibility keeps geometry, placeholder text goes transparent.
  assert.match(coreCss, /html\[data-i18n-pending\]\s*\[data-i18n\]\s*\{\s*visibility:\s*hidden;/);
  assert.match(
    coreCss,
    /html\[data-i18n-pending\]\s*\[data-i18n-placeholder\]::placeholder\s*\{\s*color:\s*transparent;/,
  );

  // i18n.js clears the cloak in a finally; main.js waits for the locale before the first tab render.
  assert.match(i18nSrc, /\}\s*finally\s*\{[\s\S]*?_clearI18nPending\(\);/, "clear must live in a finally");
  assert.ok(mainSrc.includes("initialLangReady.finally(startActiveTab)"), "active tab must wait for the locale");
});

test("Navbar ships a paired EN/TH toggle highlighted from <html lang>, not a hardcoded class", () => {
  const navbar = fs.readFileSync(path.join(process.cwd(), "src", "components", "layout", "Navbar.astro"), "utf8");
  const coreCss = fs.readFileSync(path.join(process.cwd(), "src", "styles", "00-core.css"), "utf8");

  assert.ok(navbar.includes('role="group"'), "the pair must be a labelled group");
  assert.ok(navbar.includes('data-lang-btn="en"'), "must render the EN segment");
  assert.ok(navbar.includes('data-lang-btn="th"'), "must render the TH segment");
  // No `.active` in the markup: the highlight has to come from CSS so frame 1 is correct.
  assert.ok(!/\blang-toggle\b[^>]*\bactive\b/.test(navbar), "must not hardcode an active segment");

  // Highlight is driven by <html lang>, which the <head> bootstrap sets before first paint.
  assert.match(coreCss, /html:not\(\[lang="th"\]\)\s*\.lang-toggle-btn\[data-lang-btn="en"\]/);
  assert.match(coreCss, /html\[lang="th"\]\s*\.lang-toggle-btn\[data-lang-btn="th"\]/);
});

test("ServantData.refreshLocale() updates servant names and _search on language switch", () => {
  try {
    registerLocale("th_refresh", {
      overrides: { servants: { 100100: "อาเธอเรีย" } },
    });
    ServantData.load({
      100100: { name: "Altria Pendragon", collectionNo: 2, np: [], traits: [] },
    });
    assert.equal(ServantData.byId.get("100100").name, "Altria Pendragon");
    setLanguage("th_refresh");
    ServantData.refreshLocale();
    const svt = ServantData.byId.get("100100");
    assert.equal(svt.name, "อาเธอเรีย");
    assert.ok(svt._search.includes("อาเธอเรีย"));
    assert.ok(svt._search.includes("altria pendragon"));
  } finally {
    setLanguage("en");
    ServantData.refreshLocale();
  }
});

test("applyI18n() updates textContent, aria-label, placeholder, and title", () => {
  const attrs = (initial = {}) => {
    const map = { ...initial };
    return {
      textContent: "",
      getAttribute: (k) => (k in map ? map[k] : null),
      setAttribute: (k, v) => {
        map[k] = String(v);
      },
      _map: map,
    };
  };

  const textEl = attrs({ "data-i18n": "nav.title" });
  const ariaEl = attrs({ "data-i18n-aria-label": "filter.close" });
  const phEl = attrs({ "data-i18n-placeholder": "servantInfo.searchPlaceholder" });
  const titleEl = attrs({ "data-i18n-title": "servantInfo.sortDesc" });

  const fakeRoot = {
    querySelectorAll: (sel) => {
      if (sel === "[data-i18n]") return [textEl];
      if (sel === "[data-i18n-aria-label]") return [ariaEl];
      if (sel === "[data-i18n-placeholder]") return [phEl];
      if (sel === "[data-i18n-title]") return [titleEl];
      return [];
    },
  };

  applyI18n(fakeRoot);
  assert.equal(textEl.textContent, "FGO Calculator");
  assert.equal(ariaEl._map["aria-label"], "Close");
  assert.equal(phEl._map.placeholder, "Search by ID or name...");
  assert.equal(titleEl._map.title, "Sort descending");
});

test("name, costume, CE, series, option, and stage resolvers handle overrides and fallbacks", () => {
  assert.equal(resolveServantName("406000", "タマモアリア"), "Tamamo Aria");
  assert.equal(resolveServantName("999999", "Unknown"), "Unknown");
  assert.equal(resolveAscensionName("キューティ駒"), "Cutie Koma");
  assert.equal(resolveAscensionName("Altria"), "Altria");
  assert.equal(resolveCostumeLabel("1101630", "マジモード"), "Serious Mode");
  assert.equal(resolveCostumeLabel("", "笠・オフ・Re/Q"), "Hat Off Re/Q");
  assert.equal(resolveCeName("9409490", "ガンディーラー"), "Gun Dealer");
  assert.equal(resolveSeriesName("Twilight Portrait"), "Heroic Spirit Encounter");
  assert.equal(resolveSeriesName("英霊逢魔"), "Heroic Spirit Encounter");

  assert.equal(hasOptionLabel("消費しない"), true);
  assert.equal(resolveOptionLabel("10個消費する"), "Expend 10 Critical Stars");
  assert.equal(resolveOptionLabel("25個消費する"), "Expend 25 Critical Stars");
  assert.equal(translateAscensionStageLabel("1st Ascension"), "1st Ascension");
  assert.equal(translateAscensionStageLabel("Stage 5"), "Stage 5");
});

test("scripts/translations.py is removed and Astro templates import i18n.js", () => {
  assert.equal(fs.existsSync(path.join(process.cwd(), "scripts", "translations.py")), false);
  for (const rel of [
    "src/components/tabs/ServantInfoTab.astro",
    "src/components/modals/ServantInfoModals.astro",
    "src/components/common/ServantFilterModal.astro",
    "src/components/layout/Navbar.astro",
  ]) {
    const src = fs.readFileSync(path.join(process.cwd(), rel), "utf8");
    assert.ok(src.includes("i18n.js"), `${rel} must import i18n.js`);
  }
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

  const prevDoc = globalThis.document;
  try {
    const makeEl = (tag) => {
      const el = {
        tagName: tag.toUpperCase(),
        className: "",
        children: [],
        attributes: {},
        _text: "",
        appendChild(c) {
          this.children.push(c);
          return c;
        },
        setAttribute(k, v) {
          this.attributes[k] = String(v);
        },
        addEventListener() {},
      };
      Object.defineProperty(el, "textContent", {
        get() {
          return this._text;
        },
        set(v) {
          this._text = String(v);
        },
      });
      return el;
    };
    globalThis.document = {
      createElement: makeEl,
      createTextNode: (text) => ({ nodeType: 3, textContent: String(text) }),
    };

    const host = makeEl("div");
    appendHighlightedEffect(host, "เพิ่มพลัง <<ตาม Overcharge {{icon:bufficon_300}}>>");
    const em = host.children.find((c) => c.tagName === "EM" && c.className === "f-overcharge-note");
    assert.ok(em, "Expected <em class='f-overcharge-note'> for <<...>>");
    assert.ok(em.children.some((c) => c.tagName === "IMG" && c.attributes.src === "buff_icons/bufficon_300.webp"));
  } finally {
    globalThis.document = prevDoc;
  }
});

test("th locale translates Mash (800100) overrides and annotates Thai Rank Up diffs", async () => {
  try {
    await loadLocale("th");
    setLanguage("th");
    assert.equal(resolveServantName("800100", "Mash Kyrielight", "マシュ・キリエライト"), "มาชู คิริเอไลท์");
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

test("single-form skill/NP headers localize prefix while keeping EN/JP names", async () => {
  const { detailModalHeroMethods } = await import("../src/scripts/servant-info/detail-modal-hero.js");
  const { buildServantMarkdown } = await import("../src/scripts/servant-info/markdown-export.js");
  const skillSlot = { slotKey: "skill_1", slotNum: 1, type: "skill" };
  const skillVar = { cleanTitle: "Skill 1 (Charisma B)", effects: [] };
  const npSlot = { slotKey: "np_1", type: "np" };
  const npVar = { cleanTitle: "Noble Phantasm (対魔力)", effects: [] };

  try {
    await loadLocale("th");
    setLanguage("th");
    assert.equal(detailModalHeroMethods._resolveSingleSlotTitle(skillSlot, skillVar, null), "สกิล 1 (Charisma B)");
    assert.equal(detailModalHeroMethods._resolveSingleSlotTitle(npSlot, npVar, null), "โฮกุ (対魔力)");

    const md = buildServantMarkdown({
      id: 100100,
      collectionNo: 2,
      name: "Altria Pendragon",
      className: "saber",
      rarity: 5,
      hpBase: 2222,
      hpMax: 15150,
      atkBase: 1734,
      atkMax: 11221,
      formatted: {
        profile: { alignmentBlocks: ["Alignment: Lawful-Good"] },
        slots: [
          {
            slotKey: "skill_1",
            slotNum: 1,
            type: "skill",
            tiers: [0],
            variantsByTier: {
              0: {
                cleanTitle: "Skill 1 (Charisma B)",
                cooldown: "คูลดาวน์ 7-5 เทิร์น",
                effects: ["เพิ่มพลังโจมตี 9-18%"],
              },
            },
          },
          {
            slotKey: "np_1",
            type: "np",
            tiers: [0],
            variantsByTier: {
              0: { cleanTitle: "Noble Phantasm (Excalibur)", name: "Excalibur", metaLines: [], effects: ["โจมตีหมู่"] },
            },
          },
        ],
      },
    });
    assert.ok(md.includes("สกิล 1 (Charisma B)"));
    assert.ok(md.includes("โฮกุ (Excalibur)"));
  } finally {
    setLanguage("en");
  }
});

test("Thai Select N Options, form labels, and enemy target Rank Up diffs", async () => {
  const { getFormDisplayLabel, parseSkillOptions } = await import("../src/scripts/servant-info/formatters.js");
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

test("th locale translates every playable servant and ascension name and keeps EN searchable", async () => {
  const { TH_SERVANT_NAMES } = await import("../src/scripts/i18n/th-servants.js");
  ServantData.load();
  assert.ok(ServantData.servants.length >= 475, `Expected full servant dataset, got ${ServantData.servants.length}`);
  try {
    await loadLocale("th");
    setLanguage("th");
    ServantData.refreshLocale();

    const cjkRe = /[\u3040-\u30ff\u4e00-\u9fff]/;
    // Names resolve from the JP originalName (or a composed standard 〔suffix〕), so assert the
    // resolved name exists and carries no leftover JP characters rather than an ID-keyed entry.
    const missingServants = ServantData.servants
      .filter((s) => {
        const resolved = resolveServantName(s.id, s.rawName, s.originalName);
        return !resolved || !resolved.trim() || cjkRe.test(resolved);
      })
      .map((s) => `${s.id}:${s.rawName}`);
    assert.deepEqual(missingServants, [], `Missing TH servant names: ${missingServants.join(", ")}`);

    const missingAscensions = [];
    for (const s of ServantData.servants) {
      const orig = s.rawOriginalOptionNames || {};
      for (const [stage, rawOpt] of Object.entries(s.rawOptionNames || {})) {
        const resolved = resolveAscensionName(rawOpt, orig[stage]);
        if (!rawOpt || !resolved || !resolved.trim() || cjkRe.test(resolved)) {
          missingAscensions.push(`${s.id}:${rawOpt}->${resolved}`);
        }
      }
    }
    assert.deepEqual(missingAscensions, [], `Missing TH ascension names: ${missingAscensions.join(", ")}`);

    const leaked = Object.entries(TH_SERVANT_NAMES).filter(([, v]) => cjkRe.test(v));
    assert.deepEqual(leaked, [], `Untranslated CJK chars found: ${JSON.stringify(leaked)}`);

    assert.equal(resolveServantName("100100", "Altria Pendragon", "アルトリア・ペンドラゴン"), "อาเธอเรีย เพนดราก้อน");
    assert.equal(resolveServantName("406000", "タマモアリア"), "ทามาโมะ อาเรีย");
    // Ascension/form names resolve from the JP original; a NA rename ("Cutie Koma") or a JP-only
    // raw name still lands on the same Thai string.
    assert.equal(resolveAscensionName("Tam Lin Gawain", "妖精騎士ガウェイン"), "อัศวินภูต กาเวน");
    assert.equal(resolveAscensionName("Beach Queen Morgan", "水妃モルガン"), "ราชินีวารี มอร์แกน");
    assert.equal(resolveAscensionName("Cutie Koma", "キューティ駒"), "คิวตี้ โคมะ");
    assert.equal(resolveAscensionName("キューティ駒"), "คิวตี้ โคมะ");

    const aria = ServantData.getServant("406000");
    assert.equal(aria.name, "ทามาโมะ อาเรีย");
    assert.ok(aria._search.includes("tamamo aria"), "EN override must stay searchable in TH mode");
    assert.ok(aria._search.includes("ทามาโมะ อาเรีย"), "TH name must be searchable in TH mode");

    const rikyu = ServantData.getServant("2501700");
    assert.equal(rikyu.name, "ไดนาไมต์ ริคิว");
    assert.equal(rikyu.optionNames["001"], "คิวตี้ โคมะ");
    assert.ok(rikyu._search.includes("cutie koma"), "EN ascension override must stay searchable in TH mode");
  } finally {
    setLanguage("en");
    ServantData.refreshLocale();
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
  const { getFormDisplayLabel } = await import("../src/scripts/servant-info/formatters.js");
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
  const { getFormDisplayLabel } = await import("../src/scripts/servant-info/formatters.js");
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
