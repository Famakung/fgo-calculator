---
title: "Thai Translation Guide"
category: reference
sources:
  - raw/notes/2026-11-24-legacy-servant-info-rules.md
created: 2026-12-07
updated: 2026-12-07
tags: [i18n, thai-translation, localization, servant-info, manual-workflow]
aliases: [Thai Translation Guide, Thai Localization, Manual Translation Workflow]
confidence: high
volatility: warm
summary: "Reference for FGO Calculator's two-layer Thai manual translation workflow, Japanese-source accuracy rules, wire tokens, Rank-Up diff parity, canonical Thai FGO glossary, and verification commands."
---

# Thai Translation Guide

> FGO Calculator translates Servant Info and UI into Thai via a **two-layer manual override system** (`locales/th/servants/<atlasId>.json` + `src/scripts/i18n/th.js`), grounded in original Japanese `detail`, `originalName`, and `ruby` strings while keeping untranslated servants in clean English.

## Architecture (Two-Layer Overrides + Frontend i18n)

- **Layer 1 (`scripts/servant_info_converter/locales/th.json`)**: Kept intentionally empty during per-servant manual translation so untranslated servants render clean English instead of half-translated sentences.
- **Layer 2 (`scripts/servant_info_converter/locales/th/servants/<atlasId>.json`)**: Per-servant manual override JSON (`name`, `profile.forms`, `slots[slotKey][tier]` with `cooldown` / `metaLines` / `effects` / `forms[i]` / `forms[i].options[j]`, `bondCEs`, plus translator-only `jpRef`) applied by `apply_servant_override()` in `scripts/servant_info_converter/locale.py`.
- **Frontend (`src/scripts/i18n/th.js`)**: Lazy-loaded on `#langToggle` (`TH_MESSAGES`, `TH_OPTION_LABELS`, `TH_OVERRIDES`, `TH_DIFF_PATTERNS`). Empty values fall back to `en.js`; keep `"nav.title": ""` so the navbar brand stays `"FGO Calculator"`.
- **Generated Output**: `public/servant_info_th/<atlasId>.json` (gitignored) is copied to `dist/servant_info_th/` on `npm run build`.

## Manual Translation Workflow (`scripts/i18n_tool.py`)

1. **Extract**: `python3 scripts/i18n_tool.py extract --lang th --svt <id_or_collectionNo>` generates or updates `scripts/servant_info_converter/locales/th/servants/<atlasId>.json` with embedded `jpRef`.
2. **Translate**: Fill `"th"` values in `locales/th/servants/<atlasId>.json` and add servant/costume/form/option labels in `src/scripts/i18n/th.js`.
3. **Build & Preview**:
   - `python3 scripts/i18n_tool.py build --lang th --svt <atlasId>`
   - `python3 scripts/i18n_tool.py preview --lang th --svt <atlasId>`
   - `python3 scripts/i18n_tool.py status --lang th`
4. **Rebuild `dist/`**: `ASTRO_TELEMETRY_DISABLED=1 npm run build && npm run check:build`

## Japanese Source Accuracy Rules

- **Ground in `jpRef`, cross-check `"en"`**: Always translate from `jpRef` (`originalName`, NP `ruby`, full `detail`, `bondCEs`, `costumes`) while verifying exact numbers and icons against `"en"`. This catches EN converter inaccuracies (e.g. Paladin Mash's `[Threat to Humanity]` enemy-on-field check, Append 2 start-of-battle NP charge, and Bond CE names/traits).
- **Type-Moon / FGO Unique Lore Terms**: Always translate unique lore words (`霊基再臨`, `霊衣`, `概念礼装`/`絆礼装`, `クラススキル`, `人理`, etc.) directly from their original Japanese kanji/reading rather than English localizations.
- **Skill & Noble Phantasm Names**: Never translate active skill or Noble Phantasm names (including inside effect text); always use Atlas English with Japanese (`originalName`) fallback. `scripts/i18n_tool.py extract` omits `title`/`name` on `skill_*` and `np_*` slots, and the frontend (`_resolveSingleSlotTitle` / `detail-modal-combat.js` / `markdown-export.js`) formats `สกิล {n} ({name})` and `สมบัติวีรชน ({name})` automatically.
- **Servant Names**: Full Thai transliteration (e.g., `มาชู คิริเอไลท์`); English names remain searchable automatically via `ServantData._search`.
- **English-Kept Katakana & UI Terms**: Keep universal JP English codes/cards/classes (`HP`, `ATK`, `NP`, `Buster`/`Arts`/`Quick`/`Extra`, `Overcharge`, class names), katakana-only UI/mechanics (`Saint Graph`, `Command Card`, `Append Skill`, `Guts`), and katakana-English proper names (`Ortinax`, `Paladin`, `Bright Voyager`) in English rather than Thai transliteration.
- **Omit Non-Dynamic Subjective Qualifiers**: Omit `อย่างมาก` (`大アップ`), `เล็กน้อย` (`少し`), and `จำนวนมาก` (`大量`) from manual translations because the converter does not apply them dynamically across other servants and exact values are already shown. Dynamic NP damage words (`อย่างรุนแรง` = `np_damage_heavy`) remain allowed.
- **Full Coverage**: Translate all tiers (Tier `0` non-rankup + all Rank-Up tiers), all Ascension / Spiritron Dress forms, and all option branches.

## Wire Tokens, Titles & Rank-Up Diff Contracts

- **Preserve Canonical Wire Tokens Verbatim**: Never translate `{{icon:bufficon_XXX}}`, `[Demerit]`, `[Normal]`, `[When loaded with the Holy Sword]`, or any `[Option]` selector prefix inside effect strings.
- **Note Delimiters**: Wrap scaling notes in `<<...>>` (`.f-overcharge-note`) and state descriptions in `<...>` (`.f-effect-note`).
- **Slot Titles**: `skill_1`–`skill_3` and `np_1` do not carry `title`/`name` in per-servant overrides; translate `"title"` on `passive_1` (`สกิลประจำคลาส`) and `append_1` (`Append Skill`).
- **Rank-Up Diff Parity**: Keep identical Thai wording across Tier `0` → Tier `1`/`2` for unchanged parts of upgraded lines so `normalizeEffectSignature()` matches and inserts `[▲1]` / `[▲2]`. Keep `TH_DIFF_PATTERNS` (`value`, `turn`, `time`, `duration`, `target`) in `src/scripts/i18n/th.js` synced with any new flat-value or target phrasing.

## Type-Moon & FGO Lore Terminology (Original Japanese → Thai)

| Original JP (Reading) | EN Localization | JP Meaning | Canonical Thai |
|---|---|---|---|
| `霊基` (*Reiki*) | Spirit Origin | Spirit foundation / vessel | `รากฐานวิญญาณ` |
| `セイントグラフ` (*Seinto Gurafu*) | Saint Graph | Summoned Servant card | `Saint Graph` |
| `霊基再臨` (*Reiki Sairin*) / `第一〜最終再臨` | Ascension | Re-descent of spirit origin | `การจุติใหม่แห่งรากฐานวิญญาณ` (`จุติใหม่ขั้นที่ 1–3`, `จุติใหม่ขั้นสุดท้าย`, `ทุกขั้นจุติใหม่`) |
| `霊衣` (*Reii*) | Spiritron Dress | Spirit garment / costume | `อาภรณ์วิญญาณ` |
| `礼装` (*Reisō*) / `魔術礼装` (*Majutsu Reisō*) | Formal Craft / Mystic Code | Ritual / magecraft attire & gear | `พิธีภัณฑ์` / `พิธีภัณฑ์เวท` |
| `概念礼装` (*Gainen Reisō*) | Craft Essence | Conceptual ritual equipment | `พิธีภัณฑ์มโนทัศน์` |
| `絆礼装` (*Kizuna Reisō*) | Bond Craft Essence | Bond ritual equipment | `พิธีภัณฑ์สายสัมพันธ์` |
| `宝具` (*Hōgu*) | Noble Phantasm | Heroic Spirit trump card | `สมบัติวีรชน` |
| `クラススキル` (*Kurasu Sukiru*) | Passives | Class-inherent skills | `สกิลประจำคลาส` |
| `アペンドスキル` (*Apendo Sukiru*) | Append Skills | Appended extra skills | `Append Skill` |
| `コマンドカード` (*Komando Kādo*) | Command Card | Battle command card | `Command Card` |
| `人理` (*Jinri*) | Human Order | Principle / order of humanity | `ครรลองมนุษยชาติ` |
| `対粛正防御` (*Tai-Shukusei Bōgyo*) | Anti-Enforcement DEF | Anti-Purge / Enforcement defense | `ป้องกันการชำระล้าง` |
| `人類の脅威` (*Jinrui no Kyōi*) | Threat to Humanity | Threat to humanity | `ภัยคุกคามต่อมนุษยชาติ` |
| `今を生きる人類` (*Ima o Ikiru Jinrui*) | Modern Human | Humanity living in the present | `มนุษยชาติผู้มีชีวิตอยู่ในปัจจุบัน` |
| `属性` (*Zokusei*) | Alignment | Character alignment (`秩序・中立・混沌` / `善・中庸・悪・狂・夏・花嫁`) | `คุณลักษณะ` (`ระเบียบ・เป็นกลาง・โกลาหล` / `ดี・สายกลาง・ชั่วร้าย・คลั่ง・ฤดูร้อน・เจ้าสาว`) |
| `天地人属性` / `隠し属性` | Sub-Attribute | Heaven/Earth/Human/Star/Beast | `คุณลักษณะแฝง` (`ฟ้า・ดิน・มนุษย์・ดวงดาว・สัตว์ร้าย`) |
| `三騎士` / `四騎士` | Three Knights / Four Cavalries | Base class groups | `สามอัศวิน` / `สี่อาชา` |
| `強化` (*Kyōka*) | Rank Up | Strengthening | `เสริมแกร่ง` |
| `聖晶石` (*Seishōseki*) | Saint Quartz | Sacred crystal stone | `ศิลาผลึกศักดิ์สิทธิ์` (or `เซนต์ควอตซ์`) |

## Standard Thai FGO Glossary (Reference: Mash `800100`)

| JP / EN Term | Canonical Thai |
|---|---|
| `秩序・善` / Lawful-Good | `ระเบียบ・ดี` |
| `地` / Earth, `人` / Human | `ดิน`, `มนุษย์` |
| `副属性` / Sub-Attribute | `คุณลักษณะแฝง` |
| `防御力アップ` / Increase DEF | `เพิ่มพลังป้องกัน` |
| `攻撃力アップ` / Increase ATK | `เพิ่มพลังโจมตี` |
| `被ダメージカット` / Incoming Damage Cut | `ลดความเสียหายที่ได้รับ ... หน่วย` (flat damage cut uses unit `หน่วย`, matching HP) |
| `無敵` / Invincible, `無敵貫通` / Ignore Invincible | `อมตะ`, `ทะลุอมตะ` |
| `防御無視` / Ignore DEF | `ไม่สนพลังป้องกัน` |
| `ターゲット集中` / Target Focus | `ดึงดูดเป้าหมาย` |
| `対粛正防御` / Anti-Enforcement DEF | `ป้องกันการชำระล้าง` |
| `宝具` / Noble Phantasm | `สมบัติวีรชน` |
| `クリティカルスター` / Critical Star | `ดาวคริติคอล` |
| `絆礼装` / Bond CE | `พิธีภัณฑ์สายสัมพันธ์` |
| `強化状態を解除` / Remove Buffs | `ลบล้างบัฟ` |
| `弱体無効` / `弱体耐性` | `ภูมิคุ้มกันดีบัฟ` / `ความต้านทานดีบัฟ` |
| `NPを増やす` / `NPを...%チャージ` | `เพิ่ม NP` / `ชาร์จ NP` (Append 2; JP never writes `NPゲージ`) |
| `HPを...減らす` / `HP...回復` | `ลด HP ของตนเองลง ... หน่วย` / `ฟื้นฟู HP ... หน่วย` (HP uses unit `หน่วย`, matching `ดวง` for Critical Stars) |
| `クリティカル威力` / `宝具威力` | `ความแรงคริติคอล` / `ความแรงสมบัติวีรชน` |
| `デメリット` / `[Demerit]` | `ข้อเสีย` |
| `自身に` / `味方全体に` / `味方単体に` / `敵全体に` / `敵単体に` | `ให้ตนเอง` / `ให้พันธมิตรทั้งหมด` / `ให้พันธมิตรหนึ่งคน` / `ใส่ศัตรูทั้งหมด` / `ใส่ศัตรูหนึ่งตัว` |
| `3ターン` / `1回` | `(3 เทิร์น)` / `(1 ครั้ง)` |

### Common Statuses & Mechanics (Servant 002+ Baseline)

| JP / EN Term | Canonical Thai |
|---|---|
| `回避` / Evade | `หลบหลีก` |
| `必中` / Sure Hit | `โจมตีแม่นยำ` |
| `強化無効` / Buff Block | `ปิดกั้นบัฟ` |
| `強化解除耐性` / Buff Removal Resist | `ความต้านทานการลบล้างบัฟ` |
| `弱体解除` / Remove Debuffs | `ลบล้างดีบัฟ` |
| `スタン` / Stun | `มึนงง` |
| `魅了` / Charm | `หลงใหล` |
| `即死` / Instant Death | `ตายทันที` |
| `やけど` / `毒` / `呪い` | `เผาไหม้` / `พิษ` / `คำสาป` |
| `スキル封印` / `宝具封印` | `ผนึกสกิล` / `ผนึกสมบัติวีรชน` |
| `チャージを減らす` / Decrease Charge | `ลดชาร์จ` |

## Zero-CLS Toggle & Verification Gate

- Toggling `EN`/`TH` while `#servantInfoModal` is open re-renders in-place (`_openDetailModal(..., { preserveOpen: true })` in `src/scripts/servant-info-grid.js`), and `src/styles/00-core.css` pins `.lang-toggle`, `.tab-btn`, `.cefilter-filter-btn`, and `.cefilter-sort-select` dimensions to prevent layout shifts.
- Verification commands:
  - `npm run format && npm run lint`
  - `npm test`
  - `python3 -m unittest scripts/test_converter_locale.py`
  - `ASTRO_TELEMETRY_DISABLED=1 npm run build && npm run check:build`
  - `llm-wiki lint --local`

## See Also

- [[servant-info-system|Servant Info System]] ([Servant Info System](../topics/servant-info-system.md)) — converter schema, modal rendering, and Mash `800100` reference
- [[code-style-and-conventions|Code Style and Conventions]] ([Code Style and Conventions](code-style-and-conventions.md)) — JS/Python formatting and `merge_code_only.sh` rules
- [[atlas-academy-fetch-reference|Atlas Academy Fetch Reference]] ([Atlas Academy Fetch Reference](atlas-academy-fetch-reference.md)) — Atlas cache sources and localization chains

## Sources

- [Servant Info Converter and Rendering Rules](../../raw/notes/2026-11-24-legacy-servant-info-rules.md) — converter modules, wire tokens, and UI parser contracts
