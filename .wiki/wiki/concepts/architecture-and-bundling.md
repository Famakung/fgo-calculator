---
title: "Architecture and Bundling"
category: concept
sources:
  - raw/notes/2026-11-24-legacy-claude-md.md
  - raw/notes/2026-11-24-legacy-structure.md
  - raw/notes/archive/2026-11-02-astro-7-migration.md
  - raw/notes/archive/2026-11-03-astro7-migration-ledger.md
  - raw/notes/archive/2026-11-04-fluid-desktop-layout-design.md
  - raw/notes/archive/2026-11-04-fluid-desktop-layout-plan.md
created: 2026-11-24
updated: 2026-12-16
tags: [architecture, sveltekit, svelte-5, vite-rolldown, bundling, lazy-loading, css-layout]
aliases: [3-Layer Architecture, SvelteKit Bundling, Svelte 5 Runes]
confidence: high
volatility: warm
summary: "Defines FGO Calculator's SvelteKit + Svelte 5 runes architecture, three-layer src/lib split, Vite 8 static bundling to dist/_app/immutable, prerendered tab shells with lazy modals, app.html head scripts + postbuild CSP/SW stamping, a single merged stylesheet, and wide-screen CSS zoom. Also documents the native btrfs vs ntfs3 build constraint and code-only branch shipping."
---

# Architecture and Bundling

> FGO Calculator is a static SvelteKit site (`@sveltejs/adapter-static`) deployed to GitHub Pages. Components are Svelte 5 runes-only (`compilerOptions.runes: true`), state lives in runes-class stores, and all four calculator tab shells are prerendered into the single page (`ServantInfoTab` plus pure-markup skeletons for the three inactive tabs, while `CeFilterTab`, `BondTab`, `EventShopTab`, the Changelog modal, the heavy modals, the two workers, and the Thai locale stay lazy). This article replaces the retired Astro 7 / vanilla-JS architecture (see [[project-history-and-decisions|Project History and Decisions]] ([Project History and Decisions](../topics/project-history-and-decisions.md))).

## Three-Layer Module Architecture

Source under `src/lib/` follows a strict three-layer boundary, wired by `package.json` `imports` subpath aliases (`#lib`, `#core`, `#stores`, `#ui`, `#features`, `#data`) that Vite, SvelteKit and Vitest resolve natively; `tsconfig.json` mirrors the same map in `paths` because TypeScript adds no extension for `imports` targets:

| Layer | Key Modules | Responsibility |
|-------|-------------|----------------|
| **Domain (`#core`)** | `core/domain.ts` barrel, `core/domain/*`, `core/ce-matcher.ts`, `core/servant-filters.ts`, `core/event-planner-state.ts`, `core/servant-info/*`, `core/constants.ts`, `core/asset-url.ts` | Pure calculation, validation, filtering, and sorting logic; no DOM access |
| **State (`#stores`)** | `app.svelte.ts`, `bond.svelte.ts`, `ce-data.svelte.ts`, `ce-filter.svelte.ts`, `data.svelte.ts`, `event-planner.svelte.ts`, `servant-info.svelte.ts`, `modal-stack.svelte.ts` | Runes-based state classes exported as singletons (`appState`, `bondState`, `ceFilterState`, `eventPlannerState`, …); `localStorage` persistence, tab lifecycle, modal focus/Escape stack |
| **Presentation (`#features`, `#ui`, `src/routes`)** | `routes/+page.svelte` shell, `features/<tab>/*.svelte`, `features/layout/Navbar.svelte`, `ui/Modal.svelte`, `ui/VirtualGrid.svelte`, `ui/ServantPickerModal.svelte`, `ui/FilterSettingsModal.svelte` | Component tree, event handlers, and modals. `#ui/Modal.svelte` renders nothing while closed (`{#if open}`), so a closed modal contributes zero DOM nodes |

Generated data keeps its own path: the `#data` alias points at `src/scripts/data/` (gitignored, produced by `npm run data:sync`). The only hand-written files left under `src/scripts/` are `constants.js` and the `i18n/` locale modules, which `scripts/validate_data.js` and `scripts/split_data_chunks.js` still import.

## SvelteKit Build, Vite 8, and Lazy Loading

- **Static adapter**: `vite.config.ts` passes `adapter-static` (`pages: "dist"`, `assets: "dist"`, `strict: true`), `paths.base = "/fgo-calculator"`, `files.assets = "public"`, and `compilerOptions.runes: true` (legacy Svelte 4 syntax is rejected) to `sveltekit({...})`; SvelteKit 3 removed `svelte.config.js`, so all Kit config lives in the plugin options. `src/routes/+layout.ts` sets `prerender = true` and `trailingSlash = "always"`; `+page.server.ts` reads build metadata through `#lib/server/build-meta` into the page load.
- **SvelteKit 3 / `$app/paths`**: `+page.svelte` derives the deploy base from `resolve("/")` (the `base` export was removed) and hands it to `setBaseUrl()`; `tsconfig.json` extends `$app/tsconfig` with an explicit `include` (`src`, `tests`, `vite.config.ts`); `Handle` now imports from `@sveltejs/kit/hooks`.
- **Vite 8 / Rolldown**: `vite.config.ts` registers the `sveltekit()` plugin and sets `worker.format: "es"`; dev/preview both bind port 3000. Build output lands in `dist/_app/immutable/{entry,nodes,chunks,assets,workers}` with content-hashed filenames; `npm run build` runs `vite build` then `scripts/postbuild_svelte.js`.
- **Prerendered tab shells, lazy inactive tabs & modals**: `routes/+page.svelte` statically imports `ServantInfoTab` and the pure-markup `CeFilterSkeleton` (`02-ce-filter.css`), `BondSkeleton` (`01-bond.css`), and `EventShopSkeleton` (`03-event-shop.css`), so `prerender = true` emits every tab shell into `dist/index.html` and a saved-tab refresh paints the right panel on frame 1 with no chunk fetch. `CeFilterTab.svelte`, `BondTab.svelte`, `EventShopTab.svelte` (plus their stores, `#stores/ce-data.svelte`, `#core/domain`, and `#core/workers/worker-client`), `ChangelogModal.svelte`, the heavy modals, `markdown-export.ts` (inside `capture.ts`), the two workers, and the Thai locale stay dynamic `import()`s; when `"cefilter"`, `"bond"`, or `"event"` is the saved active tab, `+page.svelte` triggers its lazy tab in `onMount` and holds `__fgoClearPreHydrate` until it mounts. Each tab gates its own data fetches on `appState.activeTab` (plus `pendingNav` for a changelog CE/event jump), so a cold load fetches only the active tab's data; the store constructors eagerly restore what a first frame needs (bond quest/numeric fields, the CE sub-tab skeleton, the event `indexAttempted` flag) and the pre-paint script restores `data-subtab` / `data-bond-quest`, so no panel flashes its fallback; core CSS also drives the blue Servant Select pill from `html[data-subtab="servant"]` before hydration, and `DropRatesCard.svelte` keys its farm grid on `hasFullEvent` so a thin event index stub keeps its skeleton cards until the full snapshot lands.
- **Web Workers**: `vite.worker.format: "es"` emits `combo-worker` and `event-shop-worker` as standalone ES-module chunks; `#core/workers/worker-client.ts` is the shared transport. `combo-client.ts` and `event-shop-client.ts` pass `idleTimeoutMs: 45000`.
- **Service Worker**: `public/sw.js` splits caches into `fgo-app-*`, `fgo-data-*`, `fgo-media-v*`, and `fgo-sg-v*` (Saint Graphs LRU-capped at 50), and calls `self.skipWaiting()` on `install`. `+page.svelte` registers it with `updateViaCache: "none"` and reloads once on `controllerchange` when an upgrade replaces an existing controller; a `vite:preloadError` handler triggers `recoverFromStaleChunk()`.
- **Shell boot runs once; worker payloads stay clone-safe**: `routes/+page.svelte` wraps `appState.initClient()` and `registerServiceWorker()` in `onMount` behind an `_inited` guard, so theme/tab/lang changes never re-run them or stack another `vite:preloadError` listener / SW registration; the lazy `import()`s catch, log, and clear their in-flight guard so a retry can succeed. `ce-filter.svelte.ts::_effectivePickedIds()` returns a plain array clone and `#core/workers/combo-client.ts::computeSharedCEGroups()` defensively clones `pickedIds`, so a `$state` Proxy can never reach `worker.postMessage` (no `DataCloneError`).

## Head Scripts, CSP, and Code-Split Stylesheets

`src/app.html` owns the pre-hydration `<head>`, verified by `npm run check:build`:

1. **Trusted Types `default` passthrough policy** plus the `fgo_reloaded_build` build-refresh checker (skips `localhost`, checks on load and then on a 60 s interval / `visibilitychange` / persisted `pageshow`, drops `fgo-app-*`/`fgo-data-*` caches and reloads once behind a `sessionStorage` loop guard).
2. **Pre-paint boot**: reads `localStorage` to set `data-theme`, `data-tab` (default `servantinfo`), the saved CE sub-tab (`data-subtab="servant"`) and bond quest family (`data-bond-quest`), and the Thai language cloak (`html[lang="th"]` + `data-i18n-pending` with a 1500 ms fail-safe reveal exposed as `window.__fgoClearI18nPending`), then injects `<link rel="preload" as="fetch" crossorigin="anonymous">` for the active tab's data files with the `?v=` build version, before `%sveltekit.head%`. It also stamps `data-pre-hydrate="1"` (fail-safe clear at 1500 ms, exposed as `window.__fgoClearPreHydrate`) plus, on the bond tab, `data-bond-tier` (the saved `customTier`/`raidTier`/`questDiff`, validated against `QUEST_TIERS` / `GRAND_DIFFICULTIES`) and `data-bond-has-party="1"` when the active saved party holds a servant, so `00-core.css` paints the right pill and cloaks the fake `+ Add Servant` slots before `init()` loads the index. On the event tab it stamps `data-event-combo="1"` when the active saved plan is not a raid with a `farmQuest` (falling back to the persisted `fgo_event_combo` flag when no plan exists), so the 4-card `#farmGrid` skeleton paints from frame 0. `routes/+page.svelte` clears `data-pre-hydrate` one `requestAnimationFrame` after `appState.initClient()`.
3. **`postbuild_svelte.js`**: stamps `__FGO_SW_VERSION__` / `__FGO_MEDIA_VERSION__` into `dist/sw.js` and injects the auto-hashed CSP `<meta>` into `dist/index.html` via `scripts/csp_meta.js`. It is fail-closed — it throws when the charset meta is missing or no inline script was hashed. `npm run check:build` asserts the charset < CSP < `fgo_reloaded_build` order, 0 `unsafe-inline`, 0 inline `style=` attributes, and a stamped `dist/sw.js`.
4. **Merged stylesheet**: `routes/+page.svelte` imports `00-core.css` (shell, tokens, above-the-fold layout) and `05-modals.css`; `ServantInfoTab` (`04-servant-info.css`) and the three SSR skeletons (`BondSkeleton` → `01-bond.css`, `CeFilterSkeleton` → `02-ce-filter.css`, `EventShopSkeleton` → `03-event-shop.css`) are static imports, so Vite merges them into one `dist/_app/immutable/assets/2.*.css` asset. There is no runtime stylesheet loader and no inline `<style>` in `dist/index.html`.

The navbar language pill (`features/layout/Navbar.svelte`) is a two-button `role="group"` whose active highlight is driven only by `html:not([lang="th"])` / `html[lang="th"]` in `00-core.css`, so the correct segment paints on the first frame with no JS.

The navbar's mobile/desktop split lives in `00-core.css` at `@media (width >= 940px)` (raised from `760px`, where the four `.navbar-tabs` buttons overflowed the viewport between 760 and 905px and clipped the last tab):

- **Mobile/tablet (`< 940px`)**: `.navbar-controls-desktop` and `.navbar-tabs` are hidden; `#changelogToggle` stays visible in the top bar beside the `.navbar-hamburger`, while the theme + EN/TH toggles live in `.navbar-dropdown-footer` inside `#navbarDropdown`. `Navbar.svelte` closes an open dropdown via `matchMedia("(min-width: 940px)")` when the viewport crosses to desktop.
- **Desktop (`>= 940px`)**: `.navbar-controls-desktop` and `.navbar-tabs` render inline as a single row (inline theme/lang controls + 4 tabs) and the hamburger/dropdown are hidden.

## Desktop Scaling: Rejected Fluid Layout vs Shipped CSS Zoom

> **Status note (`supersedes`):** The 2026-11-04 fluid 1600px layout proposal (`archive/2026-11-04-fluid-desktop-layout-design.md` and `-plan.md`) — which proposed `repeat(auto-fill, minmax(160px, 220px))`, a 12px font floor, stepped root `font-size`, and a `GridColumns` domain helper — was **rejected** by the owner and never built.

Instead, the shipped site keeps the 1120px content rail and scales wide desktop viewports via pure CSS zoom in `src/styles/00-core.css`:

- Under `@media (width >= 1400px)`, `html` applies `zoom: min(2, calc(100vw / 1400px))` (scaling fluidly from `1.0×` at 1400px up to a `2.0×` cap at 2800px+).
- `:root` sets `--screen-h: calc(100dvh / min(2, calc(100vw / 1400px)))` so fixed modals stay within screen height without JS resize listeners.
- `body` reserves the scrollbar with `min-height: calc(var(--screen-h) + 1px)` (not `overflow-y: scroll`, which shrinks `100vw` under `zoom` and pulses the container width, nor `scrollbar-gutter: stable`); while `html[data-pre-hydrate="1"]`, `00-core.css` disables `.tab-btn` / sub-tab / quest-tab / tier-pill / teapot-slider transitions, mirrors the saved pill state with ID-specificity overrides that outrank `01-bond.css` / `02-ce-filter.css`, hides the SSR Bond Quest defaults (`22`/`84`/`855`, `40`/`90`, `All`, `152`/`0`) with `color: transparent` (box geometry kept, so CLS stays 0), and paints the saved teapot switch from `html[data-bond-teapot="1"]`.

## Client Memory Lifecycle

- **Idle worker teardown**: `#core/workers/worker-client.ts` arms an `idleTimeoutMs` timer (`.unref?.()` so it never holds a Node test process open) whenever a live worker exists with nothing queued or running; the timer terminates the worker and `terminateWorker()` clears it. `combo-client.ts` and `event-shop-client.ts` pass `45000`, and the next `run()` respawns transparently. `armIdleTimer()` bails on `!worker`.
- **Bounded caches**: `stores/event-planner.svelte.ts` caps `_snapshotCache` at `SNAPSHOT_CACHE_MAX = 8` (LRU; the active event is pinned and an evicted entry is replaced by its thin index stub, refetching on the next switch), `public/sw.js` prunes `_swrLastFetched` past 128 URLs, and the data layer returns one shared empty set on trait/NP miss paths.
- **Closed-modal DOM release**: `ui/Modal.svelte` renders zero nodes while closed; `stores/servant-info.svelte.ts` keeps `_infoCache` as an LRU (24) and `closeDetail()` releases the detail body, and the CE picker / overlap modals empty their grids and indexes on close. The PNG capture zeroes both canvas backing stores in `finally`.

## Checkout, Environment, and Branch Shipping

- **Filesystem constraint**: build and dev/preview must run in the native btrfs clone at `/home/famakung/dev/fgo-calculator`. A stale copy under `/mnt/storage` (`ntfs3`) has a separate git dir, is behind on commits, and fails `vite build`. Treat it as read-never.
- **Servers**: `npm run dev` / `npm run preview` bind port 3000 (`vite dev` / `vite preview`); `node tools/verify_render.js` serves the static `dist/` itself under base `/fgo-calculator` and stops cleanly afterward.
- **Branch shipping**: `develop` is local-only; `main` deploys to GitHub Pages via GitHub Actions. Because `.claude/`, `.wiki/`, `AGENTS.md`, `GEMINI.md`, `tools/`, and `tests/` belong only on `develop`, changes ship to `main` via `tools/merge_code_only.sh` (or cherry-pick) rather than a plain `git merge develop`.

## Key Config & Gate Files

- `vite.config.ts` — the single SvelteKit config (SvelteKit 3 removed `svelte.config.js`): `sveltekit({ adapter, paths.base, files.assets, compilerOptions.runes })`, plus `worker.format: "es"` and port 3000
- `package.json` `imports` — the single source of the `#lib`/`#core`/`#stores`/`#ui`/`#features`/`#data` subpath aliases (the deprecated `sveltekit()` `alias` option is gone); `tsconfig.json` mirrors the same map in `paths` for `svelte-check`
- `src/app.html` — Trusted Types, build-refresh checker, pre-paint theme/lang/tab boot
- `scripts/postbuild_svelte.js` — stamps `dist/sw.js`, injects the hashed CSP meta
- `src/routes/+page.svelte` — tab shell, static `ServantInfoTab` + SSR tab skeletons, lazy tab & modal loaders
- `scripts/check_build_output.js` & `scripts/build_baseline.json` — `npm run check:build` bundle/HTML assertions over `dist/_app/immutable/`; `stripCodeAndComments()` removes comments, `<script>` and `<style>` bodies with one combined `CODE_AND_COMMENTS_RE` replace inside a `do { prev = s; s = s.replace(...) } while (s !== prev)` loop (a single replace call keeps the loop variable the same for CodeQL's `js/incomplete-multi-character-sanitization`, and the loop still catches reassembled sequences)
- `tools/verify_render.js` — local Chromium render gate (static `dist/`, CLS + RAM/DOM telemetry); `tools/merge_code_only.sh` & `tests/merge-code-only.test.js` — `main` shipping gate

## Post-Rewrite Fixes (2026-12-13)

- **Detached SlotCard forms**: `features/servant-info/capture.ts` mounts each detached `SlotCard` with an `initialForm` prop, so the "Save all ascensions / forms" export renders every card in its own form instead of duplicating Form 0.
- **Thai boot cloak**: `stores/app.svelte.ts::initClient()` no longer optimistically sets `lang = "th"`; it awaits `switchLanguage("th")`, bumps `langVersion`, and clears the i18n cloak one frame later. `ensureThaiLoaded()` is retryable (`_thLoad` resets on failure), and a TH fetch failure caches the EN fallback under `en:${svtId}` so it never poisons the `th:` key.
- **Snapshot QP pruning**: `stores/event-planner.svelte.ts::_prefetchSnapshotJson()` runs `pruneQpOnlyCurrencies()` over a fetched snapshot so QP-only currency dumps drop out of `currencies` / `items` / `trades` / `farm` / `bonusCes`.
- **Worker assertions**: `tools/verify_render.js` records `window.__workerMessages` and asserts both the CE combo worker and the event-shop worker ran in a real `Worker` and returned a `result`, and buckets worker warnings separately.
- **`core/schemas.ts` removed**: `formatServantNo` takes a plain `string` id; the effect tokenizer lives once in `core/servant-info/effect-tokens.ts` and `capture.ts` walks its tokens instead of re-parsing.
- **Lazy tab modals**: each tab shell now `import()`s its dialogs (`FilterSettingsModal`, `ServantPickerModal`, `CePickerModal`, `CeOverlapModal`, `AscensionModal`, `CeSelectorModal`, `EventShopModal`) on first open behind a retryable in-flight guard, so they leave the eager chunk. That re-splits the bundle, so `scripts/build_baseline.json` was re-captured with `node scripts/check_build_output.js --write` (the head's `modulepreload` list feeds `rawTextSha`).
- **Lazy-modal retry + portrait fallback key**: every lazy `import()` now clears its in-flight guard *and* closes the store's open flag in `.catch()` — Svelte 5 skips identical `$state` writes, so a failed chunk previously left the modal wedged until reload. `PartySlots.svelte` records a broken normal portrait under the same `${servantId}:${ascension}` key the fallback branch reads, and `ChangelogModal.ceName` falls back to `CEOptionById`.
- **Cold-load tab isolation & version counters (2026-12-16)**: `appState.clientReady` flips at the end of `initClient()` after `activeTab` resolves from storage, and all four tab fetch `$effect`s gate on it so child `$effect`s never fire the SSR default tab's fetches on another saved tab. `ServantInfoTab.svelte` loads `ServantData.loadIndex()` (never `loadFullTraits()`, since `servants-index.json` carries all core `00`–`04` traits) and gates its card grid on `hasActivated`, while `stores/data.svelte.ts` splits `getIndexVersion()` / `getLocaleVersion()` from `getDataVersion()` so traits/bond loads never tear down unrelated DOM cards.
- **Worker & eager chunk trimming (2026-12-16)**: `core/plain-constants.ts` re-exports `src/scripts/constants.js` with zero `i18n` import so `schema.ts`, `bond.ts`, and `event-shop-helpers.ts` no longer drag `EN_MESSAGES` into `event-shop-worker` (57.4 KB → 37.8 KB); `core/workers/combo-client.ts` lazy-imports `ServantComboCalculator` inside its `fallback`.
- **SW `cacheFirst` JSON & `_app/version.json` unification (2026-12-16)**: `public/sw.js` parses the request URL once, serves `?v=`-versioned `data/` + `servant_info{,_th}/` JSONs via `cacheFirst` (keeping `data/changelog.json` and unversioned dev JSONs on SWR), scopes immutable asset caching to `_app/immutable/`, and explicitly caches non-`no-store` `_app/version.json` requests to absorb SvelteKit's unused unthrottled focus/visibility `updated.check()` while `vite.config.ts` sets `version: { pollInterval: 0 }`. `src/lib/server/build-meta.ts` uses `$app/env`'s `version` for `data-build-id`, `src/app.html` polls `_app/version.json` (`cache: "no-store"`) after `load` + 5 s (5 min interval + `visibilitychange`/`pageshow`), `postbuild_svelte.js` no longer emits `dist/build-id.json`, and `scripts/check_build_output.js` asserts `dist/_app/version.json` matches `data-build-id`.
- **Event Shop lazy split & lazy Markdown export (2026-12-16)**: `EventShopSkeleton.svelte` renders the prerendered Event Shop shell and imports `03-event-shop.css` (with the legacy fallback `.base-row` / `#questDropsGrid` display rules moved out of `DropRatesCard.svelte`'s `<style>` block), while `EventShopTab.svelte` loads on demand (cutting eager JS from 337.9 KB → 278.4 KB raw, 111.8 KB → 95.0 KB gz). `capture.ts` dynamically imports `#core/servant-info/markdown-export` only when a user exports or copies Markdown.
- **Bond & Bond Gain CE lazy split (2026-12-16)**: `BondSkeleton.svelte` (`01-bond.css`) and `CeFilterSkeleton.svelte` (`02-ce-filter.css`) now own SSR and pre-hydration markup for `BondTab` and `CeFilterTab`, matching `EventShopSkeleton.svelte`; `+page.svelte` loads both interactive bodies lazily on tab activation, saved-tab `onMount` (holding `__fgoClearPreHydrate` until mount), or changelog `pendingNav`, automatically moving `#stores/ce-data.svelte` (`craft_essences.js`, `traits.js`), `#core/workers/worker-client.ts`, and `#core/domain` out of eager chunks (278.4 KB → 189.6 KB raw, 94.9 KB → 66.9 KB gz; single merged 81.4 KB `assets/2` CSS preserved).
- **VirtualGrid & Svelte 5 `$state.raw` runtime hygiene (2026-12-16)**: `ui/VirtualGrid.svelte` caps its pre-measure browser render to `INITIAL_BROWSER_SLICE = 36` (avoiding 475-item mount bursts), enables windowing at `cols >= 1` once measured, reads `ResizeObserverEntry.contentRect`, and coalesces `onscroll` updates by row-stride; `ui/ServantPickerModal.svelte` skips filtering while closed, splits `matched`/`sorted`, and uses `Set` membership for `pickedIds`. Wholesale-replaced store payloads use `$state.raw` across `event-planner.svelte.ts`, `servant-info.svelte.ts`, `ce-filter.svelte.ts`, and `bond.svelte.ts`, and `stores/data.svelte.ts` deduplicates name/`_search` assembly via a shared `Set`-based `_buildServantNamesAndSearch()`.

## See Also

- [[security-and-dom-safety|Security and DOM Safety]] ([Security and DOM Safety](../concepts/security-and-dom-safety.md)) — Trusted Types policy and head inline script invariants
- [[zero-commit-data-pipeline|Zero-Commit Data Pipeline]] ([Zero-Commit Data Pipeline](../concepts/zero-commit-data-pipeline.md)) — `check_build_output.js` baseline gate and CI deploy flow
- [[code-style-and-conventions|Code Style and Conventions]] ([Code Style and Conventions](../references/code-style-and-conventions.md)) — CSS tokens, breakpoints, and merge workflow details
- [[project-history-and-decisions|Project History and Decisions]] ([Project History and Decisions](../topics/project-history-and-decisions.md)) — chronological migration and architecture decisions

## Sources

- [CLAUDE.md Project Guide](../../raw/notes/2026-11-24-legacy-claude-md.md) — tech stack, architecture summary, checkout rules, and branch shipping
- [Project Architecture and Module Structure](../../raw/notes/2026-11-24-legacy-structure.md) — 3-layer breakdown, script load order, and Rolldown chunk list
- [Archive Plan: Astro 5 to 7 Migration](../../raw/notes/archive/2026-11-02-astro-7-migration.md) — Astro 7 / Vite 8 Rolldown migration plan and verification gates
- [Archive Ledger: Astro 7 Migration SDD Decisions](../../raw/notes/archive/2026-11-03-astro7-migration-ledger.md) — chunk shrinkage findings, ntfs3 mount root cause, and btrfs clone decision
- [Archive Design (Rejected): Fluid Desktop Layout](../../raw/notes/archive/2026-11-04-fluid-desktop-layout-design.md) — rejected 1600px fluid layout design superseded by CSS zoom
- [Archive Plan (Rejected): Fluid Desktop Layout](../../raw/notes/archive/2026-11-04-fluid-desktop-layout-plan.md) — rejected fluid implementation plan and CSS deletion notes
