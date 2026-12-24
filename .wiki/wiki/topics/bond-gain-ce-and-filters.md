---
title: "Bond Gain CE and Servant Filters"
category: topic
sources:
  - raw/notes/2026-11-24-legacy-claude-md.md
  - raw/notes/2026-11-24-legacy-structure.md
  - raw/notes/2026-11-24-legacy-data-rules.md
  - raw/notes/archive/2026-11-03-ce-filter-servant-select-plan.md
  - raw/notes/archive/2026-11-05-filter-settings-rework-design.md
  - raw/notes/archive/2026-11-05-filter-settings-rework-plan.md
created: 2026-11-24
updated: 2026-12-24
tags: [bond-gain-ce, servant-select, filter-modal, web-worker, trait-matching]
aliases: [Bond Gain CE, CE Filter, Servant Select, Filter Settings]
confidence: high
volatility: warm
summary: "Covers the default Bond Gain CE tab, including Craft Essence Select and Servant Select sub-tabs, off-thread Web Worker trait matching and caching, the 8-section Filter Settings modal with availability pruning, and dual-mode localStorage persistence."
---

# Bond Gain CE and Servant Filters

> **Bond Gain CE** (`#panel-cefilter`) is the default landing tab of FGO Calculator. It provides two complementary sub-tabs—**Craft Essence Select** (reverse-lookup from CEs to matching Servants) and **Servant Select** (forward-lookup from picked Servants to shared CE groups)—powered by an off-thread Web Worker match cache, an 8-section Filter Settings modal, and unified `CEFilterStore` persistence.

## Sub-Tab Architecture & Pre-Paint Hydration

Bond Gain CE introduced the application's first nested tab level (`#cefilterSubtabs`, `.cefilter-subtab-btn[data-subtab]`):

- **Craft Essence Select** (`.cefilter-subpanel[data-subpanel="ce"]`, default): Select one or more bond CEs to list every matching Servant and ascension form, with match modes **All** (AND), **Any** (OR), and **Custom Match** (exact CE match count).
- **Servant Select** (`.cefilter-subpanel[data-subpanel="servant"]`): Select any number of Servants (or leave empty to evaluate the entire roster) to compute maximal groups sharing usable CEs.

To eliminate first-paint flicker on refresh when `subTab: "servant"` is saved, an inline `<script>` in `BaseLayout.astro` `<head>` parses `fgo_ce_filter_data` synchronously and sets `data-subtab="servant"` on `<html>`. A rule in the inline stylesheet (`html[data-subtab="servant"] .cefilter-subpanel[data-subpanel="ce"] { display: none; }`) overrides `.cefilter-subpanel[hidden]` (specificity 0-3-0 vs 0-2-0) before first paint, while a tiny inline script immediately after `#cefilterSubtabs` updates `.active` and `aria-pressed` on the buttons. `CEFilterApp._switchSubTab()` synchronizes `document.documentElement.dataset.subtab`, panel `hidden` attributes, and storage.

- **Svelte 5 Port**: Bond Gain CE is implemented as SvelteKit + runes in `src/lib/features/ce-filter/` (`CeFilterTab.svelte`, `ComboCard.svelte`, `CePickerModal.svelte`, `CeOverlapModal.svelte`) over `src/lib/stores/ce-data.svelte.ts` + `src/lib/stores/ce-filter.svelte.ts` (`CeFilterState` class + exported `ceFilterState` singleton; `matrixVersion` is a `$state` class field, `getCeLocaleVersion()` a module getter). The `app.html` FOUC boot snippet is gone: the store sets `<html data-subtab>` at construction, before first render. `CePickerModal` stages picks in a `SvelteSet`, and `FilterSettingsModal`'s `clone()`/`selectAll()` also copy `matchCounts` (stored `string[]`, converted to numbers when filtering). `MAX_SEARCH` moved to `#core/constants.ts`. Covered by `tests-core/ce-filter-store.test.ts`.
- **Thai UI Localization**: `CeFilterTab`/`ComboCard`/`CePickerModal`/`CeOverlapModal` and the shared `ServantPickerModal` read all UI text via `tr()` over `EN_MESSAGES`/`TH_MESSAGES`, with `data-i18n*` cloak attributes on the static sub-tab, match-mode and label markup so an EN↔TH toggle repaints with no English flash. `data-i18n="ceFilter.matchMode"` and the re-used `servantInfo.*` picker keys (`searchPlaceholder`/`searchAria`/`filterBtn`/`sort.*`/`prevPage`/`nextPage`) keep the CE and Servant sub-tabs on one table.
- **Ascension-split entries need a composite `each` key**: `CeFilterTab`/`ComboCard` key rows by `${servant.id}:${matchedAscensions}` because one servant can appear as several ascension/costume entries; keying on `servant.id` alone throws Svelte's `each_key_duplicate` and blanks the grid.
- **Cold refresh onto the Servant sub-tab**: `CeFilterState.ensureLoaded()` awaits the index/traits, hydrates picks, builds the match matrix once, then calls `recomputeCombos()` when the persisted `subTab` is `"servant"` (guarded to return early without `_allCEMatchesCache`), so a reload straight onto Shared Craft Essences renders combo cards. `CeFilterTab` suppresses the empty note while `!indexReady || comboLoading`, and `VirtualGrid.svelte` resets `containerEl.scrollTop` whenever `items` changes so searching/filtering while scrolled down never shows a blank grid. Covered by `tests-core/ce-filter-store.test.ts`.
- **Reserved combo pagination height (no reload shift)**: `CeFilterTab`'s `comboPagination` snippet keeps `#cefilterComboPaginationTop` / `#cefilterComboPaginationBottom` visible while loading — it hides the bar only once `comboGroups.length === 0 && indexReady && !comboLoading`, shows `"1 / –"` until groups exist, and disables both page buttons on an empty list — mirroring Craft Essence Select and Servant Info so the 52px `.cefilter-pagination` bar never collapses and pushes the combo grid down. `tools/verify_render.js` asserts `display: flex` during loading / with combos and `display: none` after an empty settle.
- **Atomic CE selection, split filter/sort & Set-intersected picker (`2026-12-16`)**: `CeFilterState` normalizes `mode` and `matchCustomCounts` atomically via `_normalizeCeSelection()` inside `setSelectedCEs`/`toggleCE`/`clearCEs`/`setMode` (replacing cascading `CeFilterTab` `$effect`s), batches `_pruneActiveFilters()` into one `filters` write, and stores wholesale-replaced `comboGroups`/`comboUnshared`/`overlapEntry`/`overlapGroups`/`selectedCEs`/`pickedServantIds`/`matchCustomCounts` in `$state.raw`. `CeFilterTab.svelte` splits `matched` vs `sorted` `$derived`s and binds one rAF-throttled `window` resize listener; `CePickerModal.svelte` pre-intersects selected CE entry sets once per selection change so `noMatch()` runs in `O(min(|entries|, |intersection|))`.
- **Single-hydration picks, split combo/overlap workers & `MAX_SEARCH` (`2026-12-24`)**: `CeFilterState` guards `_hydrateServantPicks()` with `_picksHydrated` so `ensureLoaded()` never overwrites in-session `pickedServantIds` on tab revisits or Changelog CE jumps; `#core/workers/combo-client.ts` isolates `sharedCEGroups` and `overlapGroups` on independent worker clients (`cancelSharedCECompute`/`cancelOverlapCompute`) to prevent cross-cancellation; `CeFilterTab.svelte` enforces `MAX_SEARCH` (`40`) `.slice()` and `maxlength` clamping.

## Servant/CE Matching, Web Worker & Cache

Trait matching runs off the main thread on initial filter demand via a Vite ESM Web Worker (`src/scripts/ce-match-worker.js`, spawned as `new Worker(new URL("./ce-match-worker.js", import.meta.url), { type: "module" })`), which inlines `TraitMatcher` from `src/scripts/domain.js`.

- **Match Cache (`CEFilterApp._allCEMatchesCache`)**: Populated on first computation via `_processWorkerResults(e.data)`. Each entry represents a Servant or a distinct ascension/costume trait group (`primaryAscension`, merged traits, `matchingCEIds` `Set`).
- **Ascension & Spiritron Costume Grouping**: Multi-ascension Servants whose stages match different CE sets split into separate result entries. **Stage costumes** (trait diff key present in `traits`, e.g., Servant 444 U-Olga Marie `"300": ["0304"]` Earth President) render their own group label via `getAscensionLabel()`, whereas **label-only costumes** (present in `optionLabels` without a trait diff, e.g., Servant 388 Chloe `"300": "Serious Mode"`) append via `ServantData.getSpiritronLabel()` when a spiritron CE (trait `"2780"`) matches the base group.
- **Trait Match Modes (`CE_DATA`)**: Supports default OR (`traits`), AND (`matchAll: true`), AND-of-ORs (`traitGroups`), and instant override (`alsoMatch`). See [[data-schemas-and-traits|Data Schemas and Traits]] ([Data Schemas and Traits](../references/data-schemas-and-traits.md)).
- **`alsoMatch` & Overlap Grouping Fixes (`2026-12-20`)**: `TraitMatcher.matches()` (`src/lib/core/ce-matcher.ts`) returns `false` when `traits` is empty and `alsoMatch` is non-empty (so an `alsoMatch`-only CE never default-matches all servants); `computeCEMatchMatrix()` and `TraitCEs` (`src/lib/stores/ce-data.svelte.ts`) both include `ce.alsoMatch` trait IDs. In `src/lib/core/domain/combo.ts`, `ServantComboCalculator._recordOverlapGroup()` keys groups by matched entry indices (`memberKey`) instead of deduplicated servant IDs so distinct ascension forms stay separate, and `_sortOverlapGroups()` ranks by CE count desc → distinct `servantCount` desc → `otherMembers.length` desc → first CE → first servant.
- **CE Chips & Pagination**: Active CE chips (`#cefilterChips`) render portrait-only (48px `--ce-badge-h`) with `alt` and `aria-label` carrying the CE name, alongside a `Clear all (N)` button (`#cefilterClearBtn`). CEs without ascension-level overlap display in grayscale; clicking a Servant portrait opens `#ceOverlapModal` (`CEServantOverlap` in `selectors.js`, 50ms debounce) to inspect other Servants sharing the same CEs. Results paginate at `cols * 5` (5 rows per page; mobile `.grid-sm` uses 2 columns below 580px). Closing `#ceFilterModal` (`CEFilterPicker.close()`) releases the ~40 rendered portrait cards and the CE→entry index (`_ceMatchEntries = null`), and closing `#ceOverlapModal` (`CEServantOverlap.close()`) drops `_groups` and empties `#ceOverlapGrid`; both rebuild on the next `open()`. `virtual-grid.destroy()` clears its `items` and container (`container.replaceChildren()`).

## Servant Select Sub-Tab & Bitset Engine

Implemented in `src/scripts/ce-servant-select.js` (`ServantSelect`, bundled in `ce-filter-chunk`) and backed by `ServantComboCalculator.buildSharedCEGroups(entries, pickedIds)` in `src/scripts/domain.js`:

1. **All-Servant Default & Multi-Select**: When `pickedIds` is empty (0 picks), evaluates the full roster (`ServantData.servants.map(s => s.id)`). With 1 pick, prompts `"Add one more servant..."`. Clicking **Add Servant** opens `#servantModal` in `multi: true` staged mode (`skipAscension: true`, `#servantModalFooter` with Default, Select All, Cancel, OK).
2. **Bitset Closed-Intersection Engine**: Pre-filters CEs usable by ≥2 distinct picked Servants, groups equivalent members using 32-bit `Uint32Array` bitsets (`_buildBitsetClasses`, `_intersectBitsets`, `_isSubsetMask`), memoizes visited intersections (`seen`), and prunes non-maximal sets while respecting `MAX_COMBO_NODES = 50000` (setting `truncated: true` if hit).
3. **Ascension Splitting & Card Display**: Multi-ascension Servants remain separate member entries (a single Servant split across two forms never forms a combo alone; rows require ≥2 distinct Servants). Member badges render portrait-only (no blue `.cefilter-ascension-label` underneath; stage/costume names live in `title`/`alt`). Clicking any CE chip invokes `CEFilterApp.selectCEFromCombo(ceId)` to switch to Craft Essence Select with that CE selected. Results paginate at `cols * 5` (`#cefilterComboPaginationTop` / `#cefilterComboPaginationBottom`).

## Filter Settings 8-Section Modal & Pruning

Refactored from 3 legacy rows into **eight labelled, 2px-bordered sections** in one scrolling column (`#cefilterFilterModal`), shared with `#servantFilterModal` (7 sections, omitting CE Bonus) and `#ceOverlapFilterModal` via `FilterSections` and `FilterModalController` (`src/scripts/filter-sections.js`):

| # | Section | State Key | Notes |
|---|---|---|---|
| 1 | Rarity | `rarityFilters` | `★0`–`★5` (`0400`–`0405`), 48×36 `.rarity-btn` |
| 2 | Class | `classFilters` | 3×5 grid (`repeat(5, 48px)`) of 48×48 `.class-btn` icons |
| 3 | Class (Group) | `groupClassFilters` | Three Knights, Four Cavalries, Extra I, Extra II (`CLASS_GROUPS`) |
| 4 | Alignment (L/N/C) | `aliFilters` | Lawful (`0300`), Neutral (`0302`), Chaotic (`0301`) |
| 5 | Alignment (G/B/E/Other) | `subAliFilters` | Good (`0303`), Balanced (`0305`), Evil (`0304`), `Other` (`SUB_ALI_OTHER` complement covering Madness `0306` & Summer `0308`) |
| 6 | Sub-Attribute | `subAttrFilters` | Heaven (`0200`) through Beast (`0204`) |
| 7 | Gender | `genderFilters` | Male (`0001`), Female (`0002`), Unknown (`0003`) |
| 8 | CE Bonus | `matchCounts` | Dynamic CE count buttons (48×36 `.ce-count-btn`); Bond Gain CE only |

- **Matching Rules (`ServantFilters.match`)**: Union within a row, AND across rows; empty row = no filter. On Bond Gain CE result cards, reads the resolved ascension's merged traits (`_traitsOf(entry)`), whereas form-agnostic pickers read `ServantData.getAllTraits(id)` so attribute-changing Servants (415, 416, 444, 465) match all their forms.
- **Availability Predicates & Active Filter Pruning**: `createAvailPredicates(avail)` in `filter-sections.js` unifies disabled-chip detection across `renderStandardRows` and `selectAll` (`ServantFilters.rowScope` greys out-of-group classes without deleting existing picks). When CE selection changes, `CEFilterApp._pruneActiveFilters(avail)` removes active filter values that become unavailable, and unavailable `matchCounts` disable via `.ce-count-btn--disabled` instead of disappearing.
- **Draft Modal Footer**: `.cefilter-modal-footer` holds **Default** / **Select All** (left) and **Cancel** / **OK** (right); changes stage in `draftFilters` (or `tempSelected` in `#ceFilterModal`) and commit only on **OK**. Backdrop click-outside dismissal is disabled across all modals.

## Persistence & Sorting

- **`CEFilterStore` (`ce-servant-select.js`)**: Sole Bond Gain CE module touching `localStorage` (`CEFILTER_STORAGE_KEY` = `"fgo_ce_filter_data"`). Uses read-modify-write merging (`read()`, `write(patch)`) for `{ servantPicks, cePicks, ceMode, subTab }`. Restored IDs run through `Validator.validatePicks` (`/^\d{3,}$/`) and `CEData.migrateId()` / `ServantData.getServant()`.
- **Page-Scoped Ephemeral State**: Filter modal selections, `matchCustomCounts`, search query (clamped to `MAX_SEARCH = 40`), and `currentPage` reset on page reload.
- **Unified Comparator**: `CEFilterApp._sortEntries` delegates to `ServantSort.sorted()` (`src/scripts/domain.js`) so the tab grid and `#servantModal` share identical ID/Rarity/Class ordering.
- **Changelog CE Jump (`CEFilterApp.selectSingleCE(ceId)`)**: A `new_ce` changelog row clears the current picks, selects exactly that one CE (guarded by `CEById.has`, returning `false` for an unknown id), resets `currentPage`, and calls `_switchSubTab("ce")` — which persists via `_saveState()` and renders once, the same path `selectCEFromCombo` uses.
- **SSR Skeletons & Progressive Paint**: `#cefilterResults` ships 30 `.servant-info-card-placeholder` skeletons (breakpoint-capped until `data-hydrated="1"`) and `CEFilterApp.renderResults()` / `ServantSelect._paintResults()` pump deferred images via shared `createProgressiveLoader(6)` (`presentation.js`), loading servant portraits before CE match badges.

## Key Files, Symbols & Tests

| Role | Target |
|---|---|
| Main & Servant Select controllers | `src/scripts/ce-filter-app.js` (`CEFilterApp`), `src/scripts/ce-servant-select.js` (`ServantSelect`, `CEFilterStore`) |
| Worker & filter UI | `src/scripts/ce-match-worker.js`, `src/scripts/filter-sections.js` (`FilterSections`, `FilterModalController`, `createAvailPredicates`) |
| Domain matchers & selectors | `src/scripts/domain.js` (`TraitMatcher`, `ServantComboCalculator`, `ServantFilters`, `ServantSort`), `src/scripts/selectors.js` (`CEServantOverlap`) |
| Tests | `tests/ce-atlas-id-migration.test.js`, `tests/ce-filter-modal-avail.test.js`, `tests/ce-filter-store.test.js`, `tests/ce-servant-select.test.js`, `tests/servant-combo.test.js`, `tests/servant-filters.test.js`, `tests/servant-sort.test.js` |

## See Also

- [[bond-calculator|Bond Calculator]] ([Bond Calculator](../topics/bond-calculator.md)) — shares `#servantModal`, `FilterSections`, `ServantFilters`, and `ServantSort`
- [[data-schemas-and-traits|Data Schemas and Traits]] ([Data Schemas and Traits](../references/data-schemas-and-traits.md)) — trait ID conventions, `CE_DATA` match modes, and per-stage sub-attributes
- [[architecture-and-bundling|Architecture and Bundling]] ([Architecture and Bundling](../concepts/architecture-and-bundling.md)) — 3-layer split, `ce-filter-chunk`, and Web Worker bundling
- [[code-style-and-conventions|Code Style and Conventions]] ([Code Style and Conventions](../references/code-style-and-conventions.md)) — modal patterns and double-rAF DOM batching

## Sources

- [CLAUDE.md Project Guide](../../raw/notes/2026-11-24-legacy-claude-md.md) — Bond Gain CE sub-tabs, bitset engine, Filter Settings, and Worker config
- [Project Architecture and Module Structure](../../raw/notes/2026-11-24-legacy-structure.md) — file layout, chunking, and Bond Gain CE UI layout
- [Data Schemas and Trait Rules](../../raw/notes/2026-11-24-legacy-data-rules.md) — `SERVANT_DATA`, `CE_DATA`, and costume/sub-attribute schemas
- [Archive Plan: CE Filter Servant Select Sub-Tab](../../raw/notes/archive/2026-11-03-ce-filter-servant-select-plan.md) — original Servant Select design and review invariants
- [Archive Design: Filter Settings Rework](../../raw/notes/archive/2026-11-05-filter-settings-rework-design.md) — 8-section modal design, alignment `Other`, and `CLASS_GROUPS`
- [Archive Plan: Filter Settings Rework](../../raw/notes/archive/2026-11-05-filter-settings-rework-plan.md) — implementation plan for `ServantFilters` and `filter-sections.js`
