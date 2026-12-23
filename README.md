# FGO Calculator

A web-based calculator for Fate/Grand Order with four tools: **Servant Info** for browsing servants, skills, Noble Phantasms, profiles, and Saint Graphs, **Bond Gain CE** for looking up eligible servants by CE traits, **Bond Calculator** for planning bond point farming, and **Event Shop Calculator** for optimizing event item farming.

**Live at:** https://famakung.github.io/fgo-calculator/

## Features

### Servant Info
- Servant browser with search by ID or name, sort (ID, Rarity, Class) with newest servants first by default (`collectionNo` descending), trait filter modal, and responsive paginated grid
- Detail modal backed by static offline-synced per-servant JSON (`public/servant_info/<id>.json`) for profile, active skills (with `32×32px` lossless WebP skill icons in `public/skill_icons/`), Noble Phantasm, and class/append passives
- Skill/NP rank-up diff and toggle, card PNG/clipboard capture, and Markdown export from the detail modal
- Lossless WebP Saint Graph viewer (`public/saint_graphs/`) with stage, costume, and form navigation
- Stage/costume/form-synced bordered face icons (`public/servants/`) across the modal header, Saint Graph viewer, and profile/skill/NP forms

### Event Shop Calculator
- **Select Event** card (same pattern as Bond's Select Quest): every active event shop is auto-fetched from Atlas Academy at data-sync time; switch between concurrent events, latest pre-selected, no blank option
- **Per-event plans**: each event keeps its own Required/Held/CE ownership and equip limit save (`fgo_event_shop_data`); switching swaps plans, old saves migrate automatically
- Per-currency **config modal**: click a Required display on a tier card to open that currency's shop items; steppers per item, then **Default** (clear), **Select All** (buy out every limited item), **Cancel** (discard), or **OK** (apply)
- Required fields are read-only displays showing the live per-currency total (Σ require × price); Held stays directly editable, and **Shop Requirements** displays 3★/4★/5★ **Event Bonus CE** cards (`Limit Break (+N)` / `Non-Limit Break (+N)` inputs aligned with currency columns) plus **CE Bonus Equip** (`1–6` CEs per run)
- **Drop Rates per Run**: each currency gets its own card with a quest dropdown (every non-all-covering quest dropping that currency, REC Lv order, community drop data via Atlas) — quest name (single-line slide on overflow), optional `REC Lv.`, and up to two real-data drop lines showing base stack count overlaid on the item icon and base drop rate `amount / run (pct%)`: the card's own currency, plus the quest's second-best shop-currency drop when present (omitted when the quest drops only the card's own currency; event points and QP never offered). A fourth card appears when a quest drops every shop currency. AP stays in the data but off every card
- **Best Farm Runs** results: the CE-and-trade-aware optimizer chooses the best CE combo per quest (within **CE Bonus Equip**) alongside the minimum-play run plan and only the minimum trades needed to cover each shortfall. The card shows **Quests to Play** (farm-style cards with the run count and per-quest `LB ×N` / `NLB ×N` CE combos below it; long quest names slide on a single line), then **Item Receive** (one card with each currency's raw drops from the runs as `×`-counts overlaid on the art — held items and trade results excluded), then **Shop Trades** (per-trade cards with the exchange ratio overlaid on the from/to icons). Required totals live in the Shop Requirements boxes, not the results card
- Item names in English where available (NA server → Atlas EN translation → JP fallback); costume items show the actual costume face
- Tier cards wear event currency images and names; between events the tab falls back to the legacy generic calculator (badges, editable Required, base/primary/secondary drop config)
- Saves inputs to localStorage

### Bond Calculator
- Dynamic servant slots (up to 6) with portraits and drag-to-reorder
- Class icon filter in servant picker modal (multi-select, 15 classes)
- Two servant types: Normal (with independent "Max Bond" and "Bond ≥15" checkboxes), Support (no calculation)
- Multi-ascension support for servants with per-ascension trait differences
- Craft Essence bonus system with trait-based matching
- Frontline bonus (×1.2 multiplier + flat 20% of base) for first 3 slots
- Frontline support bonus (+4% as multiplier and flat per support) applies to all calculated servants
- Max Bond & Bond ≥15 checkboxes: "Max Bond" hides the bond required input, while "Bond ≥15" grants a +25% party bond bonus (usable even while leveling up to Bond 16)
- Visual slot badges: Starting member slots display frontline bonus badges (+20% self for Normal, +4% All for Support); checking "Bond ≥15" displays a "Bond All +25%" badge in any slot (stacked below +self 20% when in starting member)
- Quest presets (Free Quest, Raid Boss / Storm Pod, Grand Duel Lv.100–Lv.120★★★) or custom bond and AP per run
- Bond level planning: **Current Lv.** (0–15) and **Target Lv.** (up to 16) per slot, with every level's cost read from that servant's own Atlas table
- **Bond Point Required** fills itself with the cost of the level you are standing on; overwrite it with the number the game shows when you are partway through a level
- Choosing Current Lv. 15 ticks "Bond ≥15" for you (that is the level paying the +25% party bonus); a lower level unticks it
- Per-servant results with bond breakdown and run count; when the plan crosses more than one level the card lists the runs per stretch (`Bond Lv.0->2` / `1 run`), carrying surplus up to Lv.10 and rounding alone above the bond cap
- **Total AP & Golden Fruit calculation**: Shows total AP required across the party (Free Quest: 22 AP, Grand Duel: 40 AP, or custom AP/run) and Golden Fruit requirement based on configurable **Max AP** (default: 152 AP, positioned on the bottom left of Party Setup)
- **Stargazer's Teapot**: Spend teapots for 2× bond per run; displays boosted phase and unboosted continuation with a static "Out of Stargazer's Teapot" status chip when teapots run out

### Bond Gain CE
- Two sub-tabs: **Craft Essence Select** (CEs → servants, default) and **Servant Select** (servants → shared CEs)
- Servant Select: pick any number of servants, get one card per distinct shared CE list with every servant that can use it
- Servant Select splits multi-ascension servants: when a servant's ascension groups match different CEs, each group shows its own portrait, the same way Craft Essence Select cards it — badge is image only, the ascension names sit in the hover tooltip
- Servant Select defaults to the full servant roster when no servants are picked, keeps your picked servants and active sub-tab across refreshes (`fgo_ce_filter_data`), and "Clear all (N)" empties the list in one click
- Reverse lookup: select CEs to find matching servants
- Selected-CE chips are portrait only, same shape as the Servant Select chips; "Clear all (N)" next to "Add Craft Essence" empties the selection in one click
- Match modes: All (AND), Any (OR), and Custom Match (filter by exact CE match count)
- Dedicated "Filter Settings" modal (`#cefilterFilterModal` in Bond Gain CE, `#servantFilterModal` in Servant Picker, and `#ceOverlapFilterModal` in Overlap Modal) with Rarity, Class, Class Group, Alignment (L/N/C), Alignment (G/B/E/Other), Sub-Attribute, Gender, and CE Bonus filter chips
- Modal action footer with **Default** (clears selections), **Select All** (selects all valid options), **Cancel** (discards draft changes), and **OK** (applies filter changes to background and closes modal); `#servantModal` also includes a multi-select action footer (**Default**, **Select All**, **Cancel**, **OK**) when adding servants in Servant Select
- Direct servant search bar positioned statically above controls row
- Direct search bar and action footer (**Default**, **Cancel**, **OK**) in "Add Craft Essence" modal (`#ceFilterModal`), applying selected CEs to the background only upon clicking OK
- Mobile-optimized 2-per-row grid layout on narrow screens
- CE match count buttons ("1 CE", "2 CE", etc.) disable (`.ce-count-btn--disabled`) when no servant with that match count exists in results, consistent with disabled class and group chips
- CE picker shows grayscale indicator for CEs with no ascension-level overlap with selected CEs
- Class (`3×5` icon grid) and rarity filter buttons disable (`.class-btn--disabled`, `.rarity-btn--disabled`) when no servant with that trait exists in results or outside an active group/quest lock
- Searchable results by servant ID or name
- Shows matching CE badges and trait tags per servant
- Clickable CE badges to add to selection
- Click servant portrait to see other servants sharing the same CEs (overlap modal with combo cards and Filter Settings modal)
- Spiritron costume labels shown alongside ascension labels (e.g. "1st Ascension / 2nd Ascension / Serious Mode") when a spiritron CE is selected
- Paginated results (5 rows per page: 10–30 items based on viewport columns) in both Craft Essence Select and Servant Select with prev/next navigation

## Tech Stack

- **Svelte 5 (Runes)** — runes-only components (`$state`, `$derived`, `$effect`, `$props`); reactive state lives in `.svelte.ts` runes-class stores
- **SvelteKit 2** (`@sveltejs/adapter-static`) — fully prerendered static site, no server runtime, with `paths.base = "/fgo-calculator"` for GitHub Pages
- **Vite 8 (Rolldown)** — code splitting, content-hashed chunks, and ES-module Web Workers
- **TypeScript** — typed `src/lib` modules checked by `svelte-check`
- **Zero web fonts** — Native system font stacks (`system-ui`, `ui-monospace`) for instant rendering and 0 KB font payload
- **All images WebP** — servant portraits, CE thumbnails, UI icons
- **Lighthouse 100/100/100/100** — Performance, Accessibility, Best Practices, SEO

## Usage

### Servant Info
1. Open the Servant Info tab to browse the servant roster
2. Search by ID or name, sort by ID/Rarity/Class, or open **Filter** to narrow by traits
3. Click any servant card to open its detail modal (profile, skills, Noble Phantasm, passives, and Saint Graph viewer)
4. Step through ascension stages, costumes, or forms — the modal's bordered face icon stays synced with the active selection

### Event Shop
1. Open the Event Shop tab — pick an event in **Select Event** (latest is pre-selected)
2. Click a currency's Required display to open its config modal
3. Set how many of each item you want to buy (steppers clamp at the shop limit); **Select All** buys out every limited item, **Default** clears the draft
4. **OK** applies the plan — Required displays and totals update; **Cancel** discards
5. Enter current holdings (Held), owned **Limit Break** / **Non-Limit Break** bonus CEs, and **CE Bonus Equip** (`1–6` CEs per run)
6. Click "Calculate Quest Runs" — **Best Farm Runs** displays **Quests to Play** (cards, run counts, and per-quest CE combos), **Item Receive** (raw run drops before trades), and **Shop Trades** (minimum exchange steps)

### Bond Calculator
1. Add servants and select from the portrait modal
2. Choose servant type (Normal or Support)
3. For Normal servants, toggle "Max Bond" (if already maxed) and/or "Bond ≥15" (+25% party bond bonus)
4. Set **Current Lv.** and **Target Lv.** — **Bond Point Required** fills itself from that servant's table
5. Partway through a level? Replace the box with the number the game shows you; the levels above still come from the table
6. Add Craft Essences for bonus traits
7. Select a quest
8. Click "Calculate Quest Runs" — total runs plus, when more than one level is crossed, the runs per stretch of levels

### Bond Gain CE
1. Click "Add Craft Essence" to select CEs
2. Choose match mode (Match All / Match Any OR / Custom Match)
3. Browse matching servants in the results grid
4. Search by servant ID or name to narrow results
5. Or switch to the "Servant Select" sub-tab, click "Add Servant" and pick servants to see which CE lists they share

## CE Trait Matching

Craft Essences apply bonuses based on servant traits with four modes:

| Mode | Field | Behavior |
|------|-------|----------|
| **OR** | `traits` array | Servant needs ANY matching trait |
| **AND** | `traits` + `matchAll: true` | Servant must have ALL traits |
| **AND/OR** | `traitGroups` | Each group OR-matched; ALL groups must match |
| **Override** | `alsoMatch` array | Instant match if servant has any listed trait (e.g. servant-specific overrides) |

## File Structure

```
fgo-calculator/
├── vite.config.ts             # Vite config: sveltekit plugin (adapter-static, base path, runes-only), port 3000, ES-module workers
├── tsconfig.json              # TypeScript config (extends $app/tsconfig, strict, #imports paths)
├── eslint.config.js           # ESLint flat config (TypeScript + Svelte plugins)
├── package.json               # Scripts + deps (svelte, @sveltejs/kit, adapter-static, vite, modern-screenshot) + #lib/#core/… subpath imports
│
├── src/
│   ├── app.html               # Pre-hydration <head>: Trusted Types policy, theme/tab/lang boot, active-tab data preloads
│   ├── hooks.server.ts        # SvelteKit server hook (build time only)
│   ├── routes/
│   │   ├── +layout.ts         # prerender = true, trailingSlash = "always"
│   │   ├── +page.server.ts    # Reads build metadata (dataVersion, changelogTs) into the page load
│   │   └── +page.svelte       # Single-page shell: navbar + four tab components, service-worker registration, stale-chunk recovery
│   │
│   ├── lib/
│   │   ├── core/              # Domain layer: pure logic, no DOM
│   │   │   ├── domain.ts + domain/   # schema, bond, combo, quest, event-shop, event-shop-helpers, event-shop-solver
│   │   │   ├── ce-matcher.ts, servant-filters.ts, constants.ts, asset-url.ts, event-planner-state.ts
│   │   │   ├── i18n.ts + i18n/       # EN/TH lookup engine + locale modules (en, en-overrides, th)
│   │   │   ├── servant-info/         # formatters, effect-diff, effect-tokens, markdown-export, capture-trim
│   │   │   └── workers/              # worker-client, combo-client + combo-worker, event-shop-client + event-shop-worker
│   │   ├── stores/            # Runes-class state singletons (*.svelte.ts): app, data, bond, ce-data, ce-filter, event-planner, servant-info, modal-stack
│   │   ├── ui/                # Shared components: Modal, VirtualGrid, ServantPickerModal, FilterSettingsModal
│   │   ├── features/          # Per-tab components
│   │   │   ├── servant-info/  # ServantInfoTab, ServantDetailModal, ProfileCard, SaintGraphCard, EffectsList, capture helpers
│   │   │   ├── ce-filter/     # CeFilterTab, CePickerModal, CeOverlapModal, ComboCard
│   │   │   ├── bond/          # BondTab, PartySlots, QuestSelector, BondResults, AscensionModal, CeSelectorModal
│   │   │   ├── event-shop/    # EventShopTab, EventSelectorCard, DropRatesCard, ShopRequirementsCard, FarmResultsCard, modals
│   │   │   ├── changelog/     # ChangelogModal (lazy-loaded)
│   │   │   └── layout/        # Navbar
│   │   └── server/            # build-meta.ts (server-only build metadata)
│   │
│   ├── scripts/
│   │   ├── constants.js       # All constants
│   │   ├── i18n/              # Locale data modules (en, en-overrides, th, th-servants)
│   │   └── data/              # Generated datasets (servants, craft_essences, traits, bond_growth, event_shop) [gitignored]
│   │
│   └── styles/                # 00-core, 01-bond, 02-ce-filter, 03-event-shop, 04-servant-info, 05-modals
│
├── public/                    # Static assets (served as-is)
│   ├── manifest.json, sw.js, robots.txt, .nojekyll, favicon.svg
│   ├── data/                  # Lazy JSON chunks (servants-index, servants-traits, bond-growth, event-shop-index, events/, changelog) [generated]
│   ├── servants/              # Servant portraits ({atlasId}/{stage}.webp) [build-cached]
│   ├── servant_info/, servant_info_th/  # Per-servant static JSON ({id}.json) [build-cached]
│   ├── saint_graphs/, skill_icons/, buff_icons/, craft_essences/, event_shop/  # WebP assets [build-cached]
│   └── icons/                 # UI icons (classes, materials, PWA)
│
├── scripts/                   # Build-time sync, validation, and CI self-check engine
│   ├── ensure_data.js         # Predev/prebuild guard checking generated data presence
│   ├── sync_atlas_data.py     # Incremental Atlas Academy sync (traits, face icons, multi-ascension, bond tables)
│   ├── split_data_chunks.js   # Splits generated JS datasets into lazy JSON chunks under public/data/
│   ├── validate_data.js       # Data integrity, schema, and image existence validator
│   ├── postbuild_svelte.js    # Stamps dist/sw.js versions and injects the hashed CSP <meta> into dist/index.html
│   ├── check_build_output.js  # Asserts dist/ chunks, <head> order, and visible text against build_baseline.json
│   ├── csp_meta.js            # Hashes inline scripts/styles into the build-time CSP <meta>
│   ├── check_data_version.py, ci_cache_delta.py, changelog_builder.py, fetch_bordered_ces.py, atlas_http.py, i18n_tool.py, cli_utils.py, cli_utils.js
│   ├── servant_info_converter/ # Offline exporter generating public/servant_info/<id>.json
│   └── test_*.py, test_node_cli.js # Self-check suites run by CI (public)
│
└── .github/workflows/
    └── deploy.yml             # CI/CD: cache assets, sync data, validate, self-test, build & deploy to Pages
```

## Architecture

The application follows a 3-layer architecture inside `src/lib/`, wired by `package.json` `imports` subpath aliases (`#lib`, `#core`, `#stores`, …) and compiled by SvelteKit:

| Layer | Alias | Modules | Purpose |
|-------|-------|---------|---------|
| **Domain** | `#core` | Schema, validators, calculators (bond, combo, Event Shop solver), TraitMatcher, ServantFilters/Sort, i18n engine, worker clients | Pure business logic, no DOM |
| **State** | `#stores` | `appState`, `dataState`, `bondState`, `ceFilterState`, `eventPlannerState`, `servantInfoState`, `modalStack` (`.svelte.ts` runes classes) | Reactive state, localStorage persistence, tab lifecycle, modal focus stack |
| **Presentation** | `#features`, `#ui`, `src/routes` | `+page.svelte` shell, per-tab components, `Modal`, `VirtualGrid`, picker/filter modals | Component tree, event handlers, modals |

State lives in runes classes exported as singletons; components read them reactively and never touch the DOM directly (Svelte owns the DOM — no `innerHTML`, no `insertAdjacentHTML`).

## Build & Data Commands

```bash
npm install          # Install dependencies
npm run dev          # Vite dev server (localhost:3000)
npm run build        # Vite build + scripts/postbuild_svelte.js (output: dist/)
npm run preview      # Vite preview server (localhost:3000)
npm run check        # svelte-kit sync + svelte-check (type check)
npm run lint         # ESLint (src/lib, src/routes)
npm run format       # Prettier write
npm run format:check # Prettier check
npm run test:py      # Run all public Python script self-tests (each standalone)
npm run verify       # Full pre-commit/merge gate (lint, format:check, check, tests, build, check:build, data:validate)
npm run data:sync    # Sync latest servant, CE & active event shop data from Atlas Academy (--clean-cache)
npm run data:validate # Validate data schema, traits format, and image existence
npm run check:build  # Assert dist/ chunks, <head> order and visible text against build_baseline.json
```

Node `>= 22.23.4` (`.nvmrc`) and Python 3.12 (data-sync scripts; `Pillow`) are required.

SvelteKit/Vite emits a static bundle under `dist/`:
- Eager: `entry/app` + `entry/start`, the prerendered `nodes/0–2`, and the shared `chunks/*`
- Lazy: per-modal chunks (Changelog, pickers, filter/overlap modals) and the Thai locale (`locale/th`)
- Workers: `workers/combo-worker` (combo/overlap grouping) and `workers/event-shop-worker` (farm plan solver)
- Single merged stylesheet: `assets/2.*.css` (all tab stylesheets in one file)

## Technical Details

- Fully prerendered static SvelteKit site (`adapter-static`, `prerender = true`) — no server runtime
- Svelte 5 runes only (`compilerOptions.runes: true`); reactive state in `.svelte.ts` stores
- Native system fonts (`system-ui`, `ui-monospace`) with zero font payload; all images WebP
- Trusted Types `default` policy enforced via inline script in `src/app.html`
- Build-time CSP `<meta>` with `'sha256-…'` hashes for inline scripts/styles (`scripts/csp_meta.js`, stamped by `scripts/postbuild_svelte.js`), guarded by the `check:build` gate over the `dist/_app/immutable/` layout and `<head>` marker order
- Generated data is imported (`src/scripts/data/*.js`) or fetched as lazy JSON (`public/data/*.json`); no runtime HTML sinks
- Schema-based input validation with localStorage sanitization
- Debounced input handlers (100ms)
- Multi-ascension servant support with per-ascension traits, ascension stage face icons, and Spiritron Dress images
- Automated build-time data sync pipeline (`scripts/sync_atlas_data.py`) with polite rate limiting (`0.1s`), automatic multi-ascension detection, full-auto Craft Essence data detection & series grouping, dynamic bordered icon synchronization, and bond point tables converted from Atlas' running totals into per-level-step costs (deduplicated into shared tables)
- Zero-commit binary assets architecture: servant, Saint Graph, skill icon, CE, and event shop images are gitignored, cached ephemerally via GitHub Actions (`actions/cache@v6`), and synced at build time
- PWA manifest with standalone display mode and an offline Service Worker (`public/sw.js`) with versioned caching (`SW_VERSION` / `MEDIA_VERSION`)
- Performance optimized: Web Workers for combo/overlap grouping and the Event Shop solver, prerendered tab shells with lazy modals, `content-visibility: auto`, a single merged stylesheet, zero web-font network overhead, CLS prevention with pre-paint `<html>` attributes (`data-tab`, `data-subtab`, `data-bond-quest`, `data-event-combo`, `data-pre-hydrate`), Event Shop pre-rendered farm-card skeleton, `min-width`, and `tabular-nums`

## Git

- `main` — production (GitHub Pages deploys from this branch)
- `develop` — integration
- `feat/*` — features
- Flow: feat → develop → main → push triggers GitHub Actions auto-build + deploy
- GitHub Pages source: "GitHub Actions" (not branch-based)
- `dist/` is gitignored — CI generates build output
