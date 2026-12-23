---
title: "Thai Translation Guide"
category: reference
sources:
  - raw/notes/2026-11-24-legacy-servant-info-rules.md
created: 2026-12-07
updated: 2026-12-23
tags: [i18n, thai-translation, localization, servant-info, manual-workflow]
aliases: [Thai Translation Guide, Thai Localization, Manual Translation Workflow]
confidence: high
volatility: warm
summary: "Reference for FGO Calculator's two-layer Thai manual translation workflow, Japanese-source accuracy rules, wire tokens, Rank-Up diff parity, canonical Thai FGO glossary, and verification commands."
---

# Thai Translation Guide

> FGO Calculator translates Servant Info and UI into Thai via a **two-layer manual override system** (`locales/th/servants/<atlasId>.json` + `src/scripts/i18n/th.js`), grounded in original Japanese `detail`, `originalName`, and `ruby` strings while keeping untranslated servants in clean English.

## Architecture (Two-Layer Overrides + Frontend i18n)

- **Layer 1 (`scripts/servant_info_converter/locales/{en,th}/*.json`)**: Domain-split converter templates (`buffs.json`, `functions.json`, `traits.json`, `targets.json`, `phrases.json`, `labels.json`) assembled natively by `ConverterLocale.assemble_effect()` (`target_order: "before_val"`, `oxford_comma: false`, API-driven Apply=`ให้` / Inflict=`ใส่` / Other=`ของ` target roles) with **zero regex** and **zero post-processing** across all 475 servants. `load_locale()` merges non-recursive `locales/<lang>/*.json` (erroring on duplicate sections, ignoring `servants/`). Inline clause joins go through `ConverterLocale.join_inline_clauses()` (`phrases.json` `inline_clause_sep`: `" & "` EN / `" และ"` TH, the Thai separator taking a space before bracket/ASCII-starting clauses only), and `normalize_thai_latin_spacing()` inserts one space at every Thai↔ASCII-letter boundary (preserving `{{icon:...}}`/`{placeholder}` tokens) on all `target_order == "before_val"` `phrase()`/`assemble_effect()` results — both implemented as char loops so the zero-regex invariant holds.
- **Layer 2 (`scripts/servant_info_converter/locales/th/servants/<atlasId>.json`)**: Optional per-servant override JSON (not used by default; generated `public/servant_info_th/*.json` stays gitignored).
- **Frontend (`src/scripts/i18n/th.js` + `src/scripts/i18n/th-servants.js`)**: Lazy-loaded on `#langToggle` (`TH_MESSAGES`, `TH_OPTION_LABELS`, `TH_OVERRIDES`, `TH_DIFF_PATTERNS`). `th-servants.js` holds full Thai transliterations keyed by the JP `originalName` (`TH_SERVANT_NAMES`, 368 explicit servant entries plus 39 ascension/form names merged in) inside the lazy `th` chunk; `TH_SERVANT_JP_SUFFIXES` maps standard `〔...〕` suffixes (`〔オルタ〕`→`อัลเตอร์`, class names, `〔サンタ〕`…) and trailing `・`-joined suffixes (`ジャンヌ・ダルク・オルタ・サンタ`→`ฌาน ดาร์ก อัลเตอร์ ซานต้า`) so `resolveServantName(id, rawName, jpName)` composes `<base TH> (<suffix TH>)` or `<base TH> <suffixes TH>` and a new servant reusing a known JP name needs no entry, while `TH_SERVANT_NAME_ID_OVERRIDES` stays an empty ID-keyed exception map. Ascension/form display names resolve through `resolveAscensionName(rawName, jpName)` against that same JP-keyed map, using the JP original from `originalOptionNames` / `saintGraphs[].originalName`, so a name that later debuts as a standalone servant translates from day 1; the two EN-only `505600` Prélati form labels live in `TH_OPTION_LABELS` (matched diacritic-insensitively). Resolution order is ID override → exact JP name → composed suffix → EN fallback; `ServantData.refreshLocale()` preserves EN override names in `_search` and `CEFilterApp`, `BondApp`, and `ServantInfoApp` re-render on `onLanguageChange`. Empty values fall back to `en.js`; keep `"nav.title": ""` so the navbar brand stays `"FGO Calculator"`.
- **Svelte 5 UI Localization (`src/lib/core/i18n.ts` + `src/lib/stores/app.svelte.ts`)**: Every Svelte component reads UI text through `tr(key, params)` (`src/lib/stores/app.svelte.ts`, re-reading `appState.langVersion` so an EN↔TH toggle repaints) or `t()` in non-reactive stores, over the same `EN_MESSAGES`/`TH_MESSAGES` tables. Static SSR labels, headings, buttons, `<option>`s and placeholders carry a parallel `data-i18n="<key>"` (or `data-i18n-placeholder` / `data-i18n-aria-label`) attribute — an attribute-presence-only cloak in `00-core.css` cleared by `app.html` — so no English flash paints before hydration. Coverage now spans all four tabs (Servant Info, Bond Gain CE, Bond Calculator, Event Shop) plus `ServantPickerModal`; `src/lib/core/domain/` stays pure (no `t()`), so the `Frontline` `appliedCEs` label and `QUEST_FAMILIES`/`QUEST_TIERS` translate at render time in the component, while `GRAND_CLASSES` (`src/lib/core/constants.ts`) uses locale-aware `get name()` getters tracked with `appState.langVersion`. `tests-core/i18n.test.ts` keeps EN/TH 100% key-for-key and `{placeholder}`-for-`{placeholder}`, and `tools/verify_render.js` drives a `fgo_lang=th` reload asserting Thai headings on all four tabs with zero horizontal overflow at `390x844`/`1600x900`.
- **Generated Output & CI Pipeline**: `sync_atlas_data.py` exports both `public/servant_info/` (EN) and `public/servant_info_th/` (TH, both gitignored); `ensure_data.js`, `validate_data.js`, `check_data_version.py`, and `.github/workflows/deploy.yml` (caching `public/servant_info_th/` and hashing `locales/**/*.json`) keep EN and TH in sync and copy both into `dist/` on `npm run build`.

## Manual Translation Workflow (`scripts/i18n_tool.py`)

1. **Extract**: `python3 scripts/i18n_tool.py extract --lang th --svt <id_or_collectionNo>` hydrates dynamic registries (`hydrate_dynamic_registries()`, also used by `preview`) and generates or updates `scripts/servant_info_converter/locales/th/servants/<atlasId>.json` with embedded `jpRef`.
2. **Translate**: Fill `"th"` values in `locales/th/servants/<atlasId>.json` and add servant/costume/form/option labels in `src/scripts/i18n/th.js`.
3. **Build & Preview**:
   - `python3 scripts/i18n_tool.py build --lang th --svt <atlasId>`
   - `python3 scripts/i18n_tool.py preview --lang th --svt <atlasId>`
   - `python3 scripts/i18n_tool.py status --lang th`
4. **Rebuild `dist/`**: `ASTRO_TELEMETRY_DISABLED=1 npm run build && npm run check:build`

## Japanese Source Accuracy Rules

- **Ground in `jpRef`, cross-check `"en"`**: Always translate from `jpRef` (`originalName`, NP `ruby`, full `detail`, `bondCEs`, `costumes`) while verifying exact numbers and icons against `"en"`. This catches EN converter inaccuracies (e.g. Paladin Mash's `[Threat to Humanity]` enemy-on-field check, Append 2 start-of-battle NP charge, and Bond CE traits/effects).
- **Type-Moon / FGO Unique Lore Terms**: Always translate unique lore words (`霊基再臨`, `霊衣`, `クラススキル`, `人理`, etc.) directly from their original Japanese kanji/reading rather than English localizations.
- **Skill, Noble Phantasm & Bond CE Names**: Never translate active skill, Noble Phantasm, or Bond Craft Essence names (including inside effect text); always use Atlas English with Japanese (`originalName`) fallback. `scripts/i18n_tool.py extract` omits `title`/`name` on `skill_*` and `np_*` slots and `name` on `bondCEs`, and the frontend (`_resolveSingleSlotTitle` / `detail-modal-combat.js` / `markdown-export.js`) formats `สกิล {n} ({name})`, `โฮกุ ({name})`, and `บอนด์คราฟต์เอสเซนส์ ({names})` automatically.
- **Servant Names**: Full Thai transliteration (e.g., `มาชู คิริเอไลท์`) added to `TH_SERVANT_NAMES` keyed by the JP `originalName`; only non-standard forms need `TH_SERVANT_JP_SUFFIXES` or `TH_SERVANT_NAME_ID_OVERRIDES`. Names follow standard FGO TH community spellings (e.g. `เทวรูปหินผู้ยิ่งใหญ่`, `พระอินทร์`, `ผู้กระทำการแทนปริศนา C.I.E.L`). Greek mythological/historical servant names follow Ancient Greek / JP phonetics (e.g. `ไดดาลอส`, `เฮราคลีส`, `คีร์เค`), except where FGO JP itself transliterates from English (`アレキサンダー` → `อเล็กซานเดอร์`, `メディア` → `เมเดีย`). French, Aztec/Nahuatl, Latin/Roman, and Biblical/Mesopotamian names follow source-language / JP-faithful phonetics (e.g. `จิล เดอ เร`, `เคตซัลโคอัตล์`, `เนโร เคลาดิอุส`, `ดาวิด`), keeping deeply entrenched Thai forms (`นาโปเลียน`, `ไกอัส จูเลียส ซีซาร์`). Attach Thai ordinal `ที่` directly to the preceding name with no leading space, then one space and the numeral (`วลาดที่ 3`, `ริชาร์ดที่ 1`, `เอล-เมลลอยที่ 2`). English names remain searchable automatically via `ServantData._search`.
- **English-Kept & Transliterated UI Terms**: Keep universal JP English codes/cards/classes (`HP`, `ATK`, `NP`, `Buster`/`Arts`/`Quick`/`Extra`, `Overcharge`, class names) and katakana-English proper names (`Ortinax`, `Paladin`, `Bright Voyager`) in English. Transliterate `Craft Essence` (`คราฟต์เอสเซนส์` / `บอนด์คราฟต์เอสเซนส์`), `Append Skill` (`แอพเพนด์สกิล`), `Command Card` (`คอมมานด์การ์ด`), `Noble Phantasm` (`โฮกุ`), and `Guts` (`กัทส์`, no leading space after Thai words like `มอบสถานะกัทส์`) into Thai. Translate `Saint Graph` as `ร่างวิญญาณ`.
- **Omit Non-Dynamic Subjective Qualifiers**: Omit `อย่างมาก` (`大アップ`), `เล็กน้อย` (`少し`), and `จำนวนมาก` (`大量`) from manual translations because the converter does not apply them dynamically across other servants and exact values are already shown. Dynamic NP damage words (`อย่างรุนแรง` = `np_damage_heavy` for AOE `強力な攻撃`, `อย่างรุนแรงมาก` = `np_damage_significant` for ST `超強力な攻撃`) remain allowed.
- **Effect Sentence Order (Target Before Value)**: Place the target phrase immediately after the effect verb and icon, before values and durations (e.g., `เพิ่มพลังป้องกัน {{icon:...}} ของพันธมิตรทั้งหมด 15-20% (3 เทิร์น)`). For "Apply a state" lines with quoted or `<...>` descriptions, keep the state description with the verb and place the target right before the turn/time duration (e.g., `มอบสถานะ {{icon:...}} "..." ให้ตนเอง (3 เทิร์น)`). Target preposition rule: **Apply** (`มอบสถานะ...`) uses `ให้`, **Inflict** (`ติดสถานะ...` for status debuffs, plus debuffs/damage on enemies) uses `ใส่`, **Other** (stat/gauge/cooldown/skill/HP changes) uses `ของ`. Exception: NP damage lines keep `ใส่ศัตรู...` at the end.
- **Full Coverage**: Translate all tiers (Tier `0` non-rankup + all Rank-Up tiers), all Ascension / Spiritron Dress forms, and all option branches.

## Wire Tokens, Titles & Rank-Up Diff Contracts

- **Preserve Canonical Wire Tokens Verbatim**: Never translate `{{icon:bufficon_XXX}}`, `[Demerit]`, `[Normal]`, `[When loaded with the Holy Sword]`, `Select N Options (...)` headers (consumed by `parseSkillOptions()` in `src/scripts/servant-info/formatters.js`), `[N% Chance]`, `[Nth Time]`, or any `[Option]` selector prefix inside effect strings; avoid nested `[...]` inside option tags (use `(...)` instead).
- **Direct API Grammar Assembly (Zero Regex / Zero Post-Processor)**: Target-before-value ordering, `ให้`/`ใส่`/`ของ` target prepositions, card/trait prefixes (`card_prefix_overrides` + `target_trait_patterns`), timing phrases (`trig_th_*`), dual-clause NP/HP/charge drains, and special buff inner skills (`deadFunction`, `functionedFunction`, `multiGutsBeforeFunction`, `treasureDevicePostAfterFunction`, `counterFunction`, `reflectionFunction`, `selfturnendFunction`/`selfturnstartFunction` splitting positive `trigger_apply_named_state` `Apply [...]`/`มอบสถานะ [...]` from enemy/demerit `trigger_inflict_state`, `battlePointTrigger`) are assembled directly from Atlas Academy API fields and `locales/th/*.json` templates without any post-processing pass.
- **TH Attack-Trigger Grammar (`_fmt_trigger_phrase` + `fmt_trigger_function`)**: TH-only (`target_order == "before_val"`) trigger phrases map trait `4001`/`4002`/`4003` to command cards, `4004` to `trig_th_with_extra` (`ด้วย Extra Attack`, suppressing the `ปกติ` modifier), and `4005`/`4007` to `trig_th_with_np` (`ด้วยโฮกุ`); `npattackPrevBuff` keeps its card via `trig_th_np_before_card` (`ก่อนโจมตีด้วยโฮกุการ์ด {cards}`); crit/non-crit modifiers are appended in a separate block after the card/NP/Extra block so `cards` + `is_crit` combine. `has_chance_to_trigger` (`ที่มีโอกาส {rate}% ที่จะทำงาน `) and `countdown_chance_prefix` (`ด้วยโอกาส {rate}% `) are separate keys so countdown (`lastSelfturnprogressFunction`) output keeps the latter.
- **TH Enemy-Targeted Trigger Perspective**: For `target_order == "before_val"` enemy-targeted triggers, `child_invert` flips inner `self` targets to `ให้ศัตรูตัวนั้น`/`ของศัตรูตัวนั้น` (`enemy_caster_targets`/`enemy_caster_targets_of`), the outer verb switches to `trigger_inflict_state_plain`/`trigger_inflict_state_tag` (`ติดสถานะ`) with a `role="inflict"` outer target, and `_prepend_th_bracket_verb` prefixes bracketed inner states with `ติดสถานะ ` (enemy inner) or `มอบสถานะ ` (self/ally inner). EN (`after_cond`) output stays byte-identical; `counter_apply_state` uses `จากการกระทำปกติของศัตรู` (matches EN "normal action").
- **`upTolerance` Special Case + Force-Death Trait**: `upTolerance` carries `special_case_ids: (3005, 3004, 3006)` + per-ID `special_case_val_ids: {3005: (3005,)}` (composite `ckOpIndv`+`vals` key `upTolerance:<ckOpIndv>`), and `_resolve_traits_from_config()` tests the guard with `any(v["id"] in req_val_ids for v in buff["vals"])` (not just `vals[0]`). So `upTolerance:3005` renders `Decrease Buff Success Rate when receiving a Buff` / `ลดอัตราสำเร็จบัฟเมื่อได้รับบัฟ` only for the `ckOpIndv=3005`/`vals=3005` `bufficon_506` shape, the 43-buff `ckOpIndv=3005`/`vals=3004` Debuff Resist group still renders via the trait template, and `upTolerance:3004` (Buff: `300500`/`505600`/`1101500`/`703500`) / `upTolerance:3006` (ATK Buffs: `101400`/`700300`) render `ลดอัตราสำเร็จบัฟเมื่อได้รับบัฟ` / `ลดอัตราสำเร็จเมื่อได้รับบัฟโจมตี` (EN keeps the generic `Increase Buff Resist` / `Increase ATK Buffs Resist` path); the `" เมื่อได้รับบัฟ"` `op_cond_str` is auto-suppressed because the TH special-case template already contains it. `np_force_death_trait` (` [{trait}]` EN / ` หากมีสถานะ [{trait}]` TH) localizes the `605200` force-death condition.
- **Batch 5 TH Polish (zero EN change)**: `_resolve_traits_from_config()` places a trait-qualified buff's effect icon with a single leading space via non-regex `str.find()` (only when the preceding char is not already whitespace), fixing 770 `เพิ่มพลังโจมตี{{icon:...}}` → `เพิ่มพลังโจมตี {{icon:...}}`; `remove_state_counted` drops its leading space (`ลบล้าง{labels}`) and `_handle_sub_state`/`np_formatter.subState` re-add a single space only for bracketed labels, so 17 `ลบล้าง ดีบัฟ` gaps close while `ลบล้าง [ตราบาป]` keeps its space; `negative_traits` gains `2887`/`3022`/`10009` (`ยังมี Robin`/`ไม่มีอมตะ`/`ที่ไม่ใช่ชินเซ็นกุมิ`), consulted by the `functvals`-on-self branch (`105200`/`505500`) and `utils.apply_tvals_target()` (`106400`) to replace `[ไม่ใช่ ...]`; and `_with_buff_cond_suffix()` inserts the Type-2 suffix only before a trailing ` [Demerit]` (`res.endswith`), never an inner quoted one. `test_built_th_servant_info_quality_gate` gains 10 effect-only guards across all 475 TH files (`jp_char`, `en_grammar_leak`, `raw_placeholder`, `double_space`, `dup_field_cond`, `no_space_before_icon`, `remove_space_gap`, `buff_resistance`, `awkward_neg_trait`, `unmatched_bracket_tag`).
- **Batch 9 Redundant Inner-State Wrap Fix (`_format_inner_skill_parts`, zero EN/TH scope creep)**: `Sure Hit` (`3019`) and `Buff Success Rate Up` (`3090`) join the generic-buff exclusion tuple, so `505800`/`205100` inner trigger buffs stop redundantly wrapping as `[Sure Hit] <...>` / `[Buff Success Rate Up] <...>` (EN `that "..."`, TH `มอบสถานะ ...`). A zero-regex guard (`if f"[{st_label}]" not in res`) skips the outer `[Name] <...>` wrap when the inner result already contains the same bracketed state, fixing the `2301100` double-wrap (`[Under the Sunlight] <Apply [Under the Sunlight] ...>` / `[ใต้แสงตะวัน] <มอบสถานะ [ใต้แสงตะวัน] ...>`) while `103100` `[Electrolytic Corrosion] <...>` / `[กัดกร่อนไฟฟ้า] <...>` stays byte-identical. Both built-data quality gates gain a `double_wrapped_state` guard `\[([^\]]+)\] <[^<"]*?\[\1\] \{\{icon:` (repeated state label immediately followed by its icon), which still catches the bug but ignores the legitimate `2300400` "special attack vs trait" scaling note `[ดีบัฟทางจิต] <... [ดีบัฟทางจิต] ...>`; `test_trigger_apply_state_tag_en_bracketed_inner` now uses the named trait `10052` and `test_inner_state_wrap_not_redundant` locks all four EN+TH cases.
- **Note Delimiters**: Wrap scaling notes in `<<...>>` (`.f-overcharge-note`) and state descriptions in `<...>` (`.f-effect-note`).
- **Slot Titles**: `skill_1`–`skill_3` and `np_1` do not carry `title`/`name` in per-servant overrides; translate `"title"` on `passive_1` (`สกิลประจำคลาส`) and `append_1` (`แอพเพนด์สกิล`).
- **Rank-Up Diff Parity**: Keep identical Thai wording across Tier `0` → Tier `1`/`2` for unchanged parts of upgraded lines so `normalizeEffectSignature()` matches and inserts `[▲1]` / `[▲2]`. Keep `TH_DIFF_PATTERNS` (`value` including `%`/`หน่วย`/`ดวง`/`ขั้น`, `turn`, `time`, `duration`, `target` including `ของศัตรูหนึ่งตัว`/`ของศัตรูทั้งหมด`) in `src/scripts/i18n/th.js` synced with any new flat-value or target phrasing.
- **Frontend Markdown Export Localization (`markdown-export.js` + `formatters.js`)**: `pushOptionableEffects()` renders parsed option blocks instead of raw effect lines — `Select N Options (...)` → `servantInfo.markdown.selectOptions` (`เลือก 1 จาก {count} ตัวเลือก ({labels})`), `[N% Chance]` → `servantInfo.markdown.chanceOption` (`[โอกาส {pct}%]`), and `[Nth Time]` cycle headers → `resolveOptionLabel` labels; nested option/cycle/weight blocks recurse, shared effects render once, and Thai usable-only tags (`ใช้ได้เฉพาะเมื่อ…`, `ไม่สามารถใช้ตอนเริ่มการต่อสู้ได้…`) stay in `sharedEffects` via `NON_OPTION_TAG_PREFIXES` rather than becoming option pills. Option-block regrouping moves shared effects before the option pills in **both** EN and TH (locked by the Batch 1 spec).
- **Shared Form/Stage Label Layer (`formatters.js`)**: `getFormDisplayLabel(form, { bracketFormNumber, inferMetaFormLabel })`, `formatStageFieldSummary()`, `parseProfileBlocksByStage()`, `groupProfileStages()`, `normalizeProfileForms()`, and `localizeInlineAscensionTags()` are the single pure source shared by `detail-modal-hero.js` and `markdown-export.js`; markdown passes `MARKDOWN_FORM_LABEL_OPTS = { bracketFormNumber: false, inferMetaFormLabel: false }` so `Form N`, `1st&2nd Ascension`, and `AOE`/`Single-Target`/`Special`/`Support` labels localize in both modal and export, while EN form-label output stays byte-identical and bracketed stage blocks group into `1st&2nd`/`3rd` summaries.
- **Localized Save Error**: `detail-modal-capture.js` reports markdown-save failures via `servantInfo.capture.saveMarkdownError` instead of a hardcoded English string.
- **Dynamic Form/Spiritron Dress Labels (`formatters.js` + `i18n.js`)**: `getFormDisplayLabel()` resolves render-time: canonical wire label first (`hasOptionLabel`/`resolveOptionLabel`), then the dynamic `Spiritron Dress: {name}` rule (`servantInfo.spiritronDressForm` — EN `Spiritron Dress: {name}` identity, TH `ชุดวิญญาณ: {name}`), then the existing `Form {n}` path (`servantInfo.modal.formN` / `formBracketN`, never rewritten so EN stays byte-identical and the TH bracket/`ร่าง {n}` wording is unchanged). Transform-only nicknames (`Jekyll`, `Hyde`, `Normal Aoko`, `Super Aoko`) live in `TH_OPTION_LABELS`; `_lookupNormalizedOverride()` in `i18n.js` adds an NFD diacritic-insensitive fallback over the name-keyed `TH_ASCENSION_NAMES`/costume maps (e.g. `François Prélati` → `François Prélati`, `Francois Prelati` → `François Prélati`), scoped to non-EN locales so EN output is untouched and `data-form-label` keeps canonical English for lookup.
- **Per-Servant Form Display Overrides (`i18n.js` + `formatters.js`, zero servant IDs in UI logic)**: `getFormDisplayLabel(form, { svtId })` first consults `overrides.forms[svtId][canonicalWireLabel]` via `tFormOverride()` and returns the mapped label verbatim with no `[ ... ]` bracket wrapping; unmatched or absent `svtId` falls through to the existing `Form {n}` path. The maps live only in locale tables — `EN_FORM_OVERRIDES` (`i18n/en.js`) and `TH_OVERRIDES.forms` (`i18n/th.js`) — wired into `registerLocale()`; Flora `1002000` renders `Flora (Normal)`/`Flora (Underworld Garden)` (EN) and `ฟลอรา (ปกติ)`/`ฟลอรา (สวนดอกไม้ยมโลก)` (TH). Every caller in `src/scripts/servant-info/` (`detail-modal-hero.js`, `detail-modal-combat.js`, `detail-modal-capture.js`, `markdown-export.js`) passes the servant id, while `form.label`/`data-form-label` stay canonical for `_findFormEntry` matching. Covered by `tests/i18n.test.js` (and the Flora case in `tests/servant-info-markdown-export.test.js`).
- **Converter Transform Form Names (`servant_formatter.py` / `skill_formatter.py` / `np_formatter.py` / `locales/{en,th}/traits.json`)**: TH fills the previously-empty transform keys `505600`/`505700` (`ฟร็องซัวส์ เปรลาตี`/`ฟรานเชสกา เปรลาตี`), `600700`/`600710` (`เจคิลล์`/`ไฮด์`), `2501400`/`2501500` (`อาโอโกะ (ปกติ)`/`ซูเปอร์อาโอโกะ`), and both EN+TH differentiate `1002000` (`Flora (Normal)`/`ฟลอรา (ปกติ)`) from `1002100` (`Flora (Underworld Garden)`/`ฟลอรา (สวนดอกไม้ยมโลก)`), so TH `If {name}` labels, `แปลงร่างเป็น [{name}]`, and `functvals`/`ckSelfIndv` conditions (`หาก [ไฮด์]`) match the frontend Thai form selectors. `servant_formatter.build_formatted_servant` sets `formConfig[*].changeName = False` when the two forms share the same Atlas `name` and label base (e.g. Flora), so switching forms never overwrites her header name; a `same_name` guard (`if main_name == trans_name: main_name, trans_name = "Form 1", "Form 2"`) in that same builder and in `skill_formatter.format_skills_structured`/`format_passives_structured`/`np_formatter.format_np_structured` still collapses genuinely same-name transform pairs (covered by a synthetic pair in `test_converter_locale.py`).

## Type-Moon & FGO Lore Terminology (Original Japanese → Thai)

| Original JP (Reading) | EN Localization | JP Meaning | Canonical Thai |
|---|---|---|---|
| `霊基` (*Reiki*) | Spirit Origin | Spirit foundation / vessel | `รากฐานวิญญาณ` |
| `セイントグラフ` (*Seinto Gurafu*) | Saint Graph | Summoned Servant card | `ร่างวิญญาณ` |
| `霊基再臨` (*Reiki Sairin*) / `第一〜最終再臨` | Ascension | Re-descent of spirit origin | `การยกระดับร่างวิญญาณ` (`ยกระดับร่างวิญญาณขั้นที่ 1–3`, `ยกระดับร่างวิญญาณขั้นสุดท้าย`, `ยกระดับร่างวิญญาณทุกขั้น`) |
| `霊衣` (*Reii*) | Spiritron Dress | Spirit garment / costume | `ชุดวิญญาณ` |
| `礼装` (*Reisō*) / `魔術礼装` (*Majutsu Reisō*) | Formal Craft / Mystic Code | Ritual / magecraft attire & gear | `พิธีภัณฑ์` / `พิธีภัณฑ์เวท` |
| `概念礼装` (*Gainen Reisō*) | Craft Essence | Conceptual ritual equipment | `คราฟต์เอสเซนส์` |
| `絆礼装` (*Kizuna Reisō*) | Bond Craft Essence | Bond ritual equipment | `บอนด์คราฟต์เอสเซนส์` |
| `宝具` (*Hōgu*) | Noble Phantasm | Heroic Spirit trump card | `โฮกุ` |
| `クラススキル` (*Kurasu Sukiru*) | Passives | Class-inherent skills | `สกิลประจำคลาส` |
| `アペンドスキル` (*Apendo Sukiru*) | Append Skills | Appended extra skills | `แอพเพนด์สกิล` |
| `コマンドカード` (*Komando Kādo*) | Command Card | Battle command card | `คอมมานด์การ์ด` |
| `人理` (*Jinri*) | Human Order | Principle / order of humanity | `ครรลองมนุษยชาติ` |
| `対粛正防御` (*Tai-Shukusei Bōgyo*) | Anti-Enforcement DEF | Anti-Purge / Enforcement defense | `ป้องกันการทะลุอมตะ` |
| `人類の脅威` (*Jinrui no Kyōi*) | Threat to Humanity | Threat to humanity | `ภัยคุกคามต่อมนุษยชาติ` |
| `今を生きる人類` (*Ima o Ikiru Jinrui*) | Modern Human | Humanity living in the present | `มนุษย์ผู้มีชีวิตอยู่ในปัจจุบัน` |
| `属性` (*Zokusei*) | Alignment | Character alignment (`秩序・中立・混沌` / `善・中庸・悪・狂・夏・花嫁`) | `คุณลักษณะ` (`ระเบียบ・กลาง・โกลาหล` / `ดี・สมดุล・ชั่วร้าย・คลั่ง・ฤดูร้อน・เจ้าสาว`) |
| `天地人属性` / `隠し属性` | Sub-Attribute | Heaven/Earth/Human/Star/Beast | `คุณสมบัติ` (`ฟ้า・ดิน・มนุษย์・ดวงดาว・สัตว์ร้าย`; effect trait brackets `200`–`204` use `[คุณสมบัติฟ้า]` / `[คุณสมบัติดิน]` / `[คุณสมบัติมนุษย์]` / `[คุณสมบัติดวงดาว]` / `[คุณสมบัติสัตว์ร้าย]`) |
| `三騎士` / `四騎士` | Three Knights / Four Cavalries | Base class groups | `สามอัศวิน` / `สี่อาชา` |
| `強化` (*Kyōka*) | Rank Up | Strengthening | `เสริมแกร่ง` |
| `聖晶石` (*Seishōseki*) | Saint Quartz | Sacred crystal stone | `ศิลาผลึกศักดิ์สิทธิ์` (or `เซนต์ควอตซ์`) |

## Standard Thai FGO Glossary (Reference: Mash `800100`)

| JP / EN Term | Canonical Thai |
|---|---|
| `秩序・善` / Lawful-Good | `ระเบียบ・ดี` |
| `地` / Earth, `人` / Human | `ดิน`, `มนุษย์` |
| `副属性` / Sub-Attribute | `คุณสมบัติ` |
| `性別` / Gender (profile) | `เพศ`: `ชาย` / `หญิง` / `ไม่ระบุ` (`labels.json` `gender_labels`, restricted to trait IDs `1`–`3` so internal traits like `2615` `genderCaenisServant` stay out; effect brackets `1`–`3` stay `[เพศชาย]` / `[เพศหญิง]` / `[ไม่ทราบเพศ]`) |
| `防御力アップ` / Increase DEF | `เพิ่มพลังป้องกัน` |
| `攻撃力アップ` / Increase ATK | `เพิ่มพลังโจมตี` |
| `被ダメージカット` / Incoming Damage Cut | `ลดความเสียหายที่ได้รับ ... หน่วย` (flat damage cut uses unit `หน่วย`, matching HP) |
| `無敵` / Invincible, `無敵貫通` / Ignore Invincible | `อมตะ`, `ทะลุอมตะ` |
| `防御無視` / Ignore DEF | `ไม่สนพลังป้องกัน` |
| `ターゲット集中` / Target Focus | `ดึงดูดเป้าหมาย` |
| `対粛正防御` / Anti-Enforcement DEF | `ป้องกันการทะลุอมตะ` |
| `宝具` / Noble Phantasm | `โฮกุ` |
| `クリティカルスター` / Critical Star | `ดาวคริติคอล` |
| `絆礼装` / Bond CE | `บอนด์คราฟต์เอสเซนส์` |
| `強化状態を解除` / Remove Buffs | `ลบล้างบัฟ` |
| `弱体無効` / `弱体耐性` | `ภูมิคุ้มกันดีบัฟ` / `ความต้านทานดีบัฟ` |
| `NPを増やす` / `NPを...%チャージ` | `เพิ่ม NP` / `ชาร์จ NP` (Append 2; JP never writes `NPゲージ`) |
| `HPを...減らす` / `HP...回復` | `ลด HP ของตนเองลง ... หน่วย` / `ฟื้นฟู HP ... หน่วย` (HP uses unit `หน่วย`, matching `ดวง` for Critical Stars) |
| `クリティカル威力` / `宝具威力` | `ความแรงคริติคอล` / `ความแรงโฮกุ` |
| `デメリット` / `[Demerit]` | `ข้อเสีย` |
| `自身に` / `味方全体に` / `味方単体に` / `敵全体に` / `敵単体に` | `ของ/ให้ตนเอง` / `ของ/ให้พันธมิตรทั้งหมด` / `ของ/ให้พันธมิตรหนึ่งคน` / `ของ/ใส่ศัตรูทั้งหมด` / `ของ/ใส่ศัตรูหนึ่งตัว` (Apply=`ให้`, Attack/Inflict status/Death/Seal=`ใส่`, Other stat/buff/charge changes=`ของ`) |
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
| `スキル封印` / `宝具封印` | `ผนึกสกิล` / `ผนึกโฮกุ` |
| `チャージを減らす` / Decrease Charge | `ลดชาร์จ` |

## Zero-CLS Toggle & Verification Gate

- Toggling `EN`/`TH` while `#servantInfoModal` is open re-renders in-place (`_openDetailModal(..., { preserveOpen: true })` in `src/scripts/servant-info-grid.js`), and `src/styles/00-core.css` pins `.lang-toggle`, `.tab-btn`, `.cefilter-filter-btn`, and `.cefilter-sort-select` dimensions to prevent layout shifts.
- Verification commands:
  - `npm run verify` (runs `lint`, `format:check`, `check`, `test`, `scripts/test_node_cli.js`, `test:py` including `test_converter_locale.py`, `build`, `check:build`, and `data:validate`)
  - `llm-wiki lint --local`

## See Also

- [[servant-info-system|Servant Info System]] ([Servant Info System](../topics/servant-info-system.md)) — converter schema, modal rendering, and Mash `800100` reference
- [[code-style-and-conventions|Code Style and Conventions]] ([Code Style and Conventions](code-style-and-conventions.md)) — JS/Python formatting and `merge_code_only.sh` rules
- [[atlas-academy-fetch-reference|Atlas Academy Fetch Reference]] ([Atlas Academy Fetch Reference](atlas-academy-fetch-reference.md)) — Atlas cache sources and localization chains

## Sources

- [Servant Info Converter and Rendering Rules](../../raw/notes/2026-11-24-legacy-servant-info-rules.md) — converter modules, wire tokens, and UI parser contracts
