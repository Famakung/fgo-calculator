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
updated: 2026-12-12
tags: [architecture, astro-7, vite-rolldown, bundling, lazy-loading, css-layout]
aliases: [3-Layer Architecture, Astro 7 Bundling, Rolldown Code Splitting]
confidence: high
volatility: warm
summary: "Defines FGO Calculator's 3-layer vanilla JS architecture, Astro 7 / Vite 8 Rolldown chunk splitting, lazy tab loading, critical inline CSS + lazy per-tab stylesheet strategy, and wide-screen magnification layout. Also documents the native btrfs vs ntfs3 build environment constraint and code-only branch shipping."
---

# Architecture and Bundling

> FGO Calculator is a static Astro 7 site deployed to GitHub Pages using vanilla ES modules, zero runtime frameworks, and a strict 3-layer separation across four calculator tabs. Critical shell CSS ships inline via `00-core.css`, per-tab stylesheets (`dist/_astro/*.css`) and heavy tabs load lazily, and trait computation runs off the main thread in an ES-module Web Worker.

## Three-Layer Module Architecture

Source modules under `src/scripts/` follow a strict three-layer dependency boundary:

| Layer | Key Modules | Responsibility |
|-------|-------------|----------------|
| **Domain** | `domain.js` barrel re-exporting 15 symbols from `src/scripts/domain/` (`schema.js`, `bond.js`, `combo.js`, `quest.js`, `event-shop.js`), `ce-matcher.js`, and `servant-filters.js` | Pure calculation, validation, filtering, and sorting logic; strictly acyclic DAG, never touches `document` |
| **Application** | `state.js`, `bond-app.js` (+ `src/scripts/bond/` mixins), `ce-filter-app.js` (+ `src/scripts/ce-filter/`), `ce-servant-select.js`, `servant-info-app.js` (+ `src/scripts/servant-info/` mixins), `event-shop*.js`, `event-planner*.js` | State coordination, `localStorage` persistence, and tab lifecycle; circular dependencies broken via callback injection in `main.js` and Object Method Mixins |
| **Presentation** | `src/pages/index.astro` composition root + `src/components/` (`layout/`, `tabs/`, `modals/`, `common/ServantFilterModal.astro`), `presentation.js`, `selectors.js` barrel (+ `src/scripts/selectors/`), `filter-sections.js`, `tab-navigator.js` | DOM creation, event binding, and modal pickers receiving callbacks (`onSelect(slotIndex, id, ascensionOrOptionId)`) at `open()`/`init()` |

## Astro 7, Vite 8 / Rolldown Chunking, and Lazy Loading

Upgrading from Astro 5.18 to Astro 7.4.5 (requiring Node `>= 22.23.4` pinned in `.nvmrc`, `package.json` `engines`, and CI) moved bundling from Rollup to Vite 8 / Rolldown. Because Rolldown removed `build.rollupOptions` and deprecated `output.manualChunks` (which silently dropped 4 of 6 named chunks in Astro 7), `astro.config.mjs` defines `vite.build.rolldownOptions.output.codeSplitting.groups` using path-anchored regexes (`/\/name\.js$/`) and descending `priority` values for first-match-wins resolution:

- **Eager & split chunks**: `i18n-chunk` (`i18n.js`, `i18n/en.js`, `i18n/en-overrides.js`; `i18n/th.js` is excluded so it splits lazily on `switchLanguage("th")`), `constants-chunk` (includes `asset-url.js`), `ce-data-chunk` (`ce-data.js`, `craft_essences.js`, `traits.js`), `data-chunk` (`data.js` / `ServantData`), `tab-navigator-chunk` (`tab-navigator.js`, `tab-styles.js`), `shared-ui-chunk` (`servant-filters.js`, `filter-sections.js`, `presentation.js` without `ComboCardRenderer`), `combo-card-chunk` (`combo-card-renderer.js`, `workers/combo-client.js` — keeping `ce-filter-chunk` decoupled from `selectors-chunk`), `domain-chunk` (`domain.js`, `ce-matcher.js`, `workers/worker-client.js`), `modal-a11y-chunk` (`selectors/modal-a11y.js`; `priority: 3` outranks `selectors-chunk` so the shared modal focus/scroll primitive that `main.js` and `servant-info-grid.js` import statically never pulls the heavy picker selectors into `main-entry`/`servant-info-lazy`, which `check_build_output.js` forbids), `selectors-chunk`, `event-shop-modal-chunk` (`event-shop-modal.js`, `event-planner-parts.js`), `ce-filter-chunk`, and `main-entry`.
- **Lazy tab entry points & modulepreload**: `main.js` keeps only `constants.js`, `data.js`, and `tab-navigator.js` static, detects `activeTab` at module top-level, and starts memoized dynamic `import()` loaders immediately for the active tab (`ce-filter-app.js`, `servant-info-lazy.js`, `bond-lazy.js`, or `event-lazy.js`). Both `BondApp` and `CEFilterApp` load `selectors.js` lazily on interaction (`pointerenter`/`focusin`/`pointerdown` or modal open), `EventPlanner`/`EventShopModal` load `event-shop-modal-loader.js` on demand, and `BaseLayout.astro` prioritizes initial tab stylesheet injection (`fetchPriority="high"`, setting `data-tab-css-pending="1"` on `#main-content` for non-default tabs until `onload`/`onerror`/1500 ms fallback to prevent cold-cache CLS) before preloading per-tab JSONs (`servants-index.json`, `servants-traits.json`, `bond-growth.json`, `event-shop-index.json`, and active `events/<id>.json`) in parallel.
- **Web Worker bundling**: `vite.worker.format: "es"` emits `combo-worker.js` and `event-shop-worker.js` as standalone ES-module chunks via shared `worker-client.js`. `ce-match-worker.js` and `bond-worker.js` were removed because `computeCEMatchMatrix` (6.6 ms) and `computeBondPartyResults` (0.66 ms) are faster synchronously than `structuredClone` IPC. The shared `worker-client.js` handles `worker.onmessageerror` (terminate the worker and route the active request to `resolveFallback`, or resolve `{ stale: true, result: null }` if superseded) and ignores idle `worker.onerror` events (`if (!pending) return;`) so a stray error cannot trigger fallback work with no request outstanding.
- **Service Worker & DOM/CSS optimizations**: `public/sw.js` splits caches into `fgo-app-*` (HTML + `_astro/`), `fgo-data-*`, `fgo-media-v*` (survives code deploys), and `fgo-sg-v*` (LRU-capped at 50 Saint Graphs), and calls `self.skipWaiting()` in `install` so a new deploy activates immediately instead of parking in `waiting`. `BaseLayout.astro` minifies inlined `00-core.css`, `BondTab.astro` guards its inline script on `data-tab === "bond"`, `virtual-grid.js` patches DOM nodes incrementally with cached column counts, `event-shop-farm-names.js` batches write-read-write and ignores height-only `ResizeObserver` events, `ServantInfoGrid` / `CEFilterApp` paginate without re-filtering/re-sorting, and orphaned `servant-info-app.js` was removed.

## Head Script Order, Critical CSS, and Lazy Tab Stylesheets

`src/layouts/BaseLayout.astro` controls the exact `<head>` execution order verified by `npm run check:build`:

1. **`<style is:inline>`**: Critical shell, layout, and FOUC-prevention rules live in `src/styles/00-core.css`, imported via Vite `?raw` in `BaseLayout.astro` and injected into `<style is:inline set:html={inlineCss} />` above all inline scripts (verified by `scripts/check_build_output.js`). Native system font stacks (`system-ui`, `ui-monospace`) eliminate web font downloads and FOUT/FOIT shifts. It also carries the zero-flash language cloak: while `html[data-i18n-pending]` is set, `[data-i18n]` and `select:has(> option[data-i18n])` get `visibility: hidden` and `[data-i18n-placeholder]::placeholder` goes `color: transparent`, so the server-rendered English never paints while `i18n.js` hydrates and box geometry (CLS) is preserved.
2. **Lazy per-tab & modal stylesheets (`dist/_astro/*.css`)**: Tab-specific styles (`01-bond.css`, `02-ce-filter.css`, `03-event-shop.css`, `04-servant-info.css`) and shared closed-modal styles (`05-modals.css`, loaded on modal open, prefetched on idle via `prefetchTabStylesheet("modals", { allowPreload: true })`, and asserted by `check_build_output.js` alongside all four tab stylesheets) are imported via `?url`, mapped to `window.__FGO_TAB_CSS__`, and loaded on demand by `src/scripts/tab-styles.js` (`isTabStylesheetLoaded`, `loadTabStylesheet`, `prefetchTabStylesheet`), keeping `00-core.css` trimmed to shell, tokens, above-the-fold layout, and unhydrated skeleton grids. `TabNavigator.switchTab()` gates `.tab-panel.active` reveal on stylesheet readiness with a synchronous fast-path when loaded, `aria-busy="true"` + `inert` on the outgoing `.tab-panel.active` (falling back to `main`) during async fetches, and a monotonic `switchSeq` guard against rapid-switch races, while `main.js` warms inactive tab stylesheets on idle (`requestIdleCallback`) and `BondApp` warms `selectors-chunk` on `#servantGrid` interaction (`pointerenter`/`focusin`/`pointerdown`/`dragstart`) instead of `requestIdleCallback`. `<link rel="prefetch">` cleans up on `error` so retries aren't blocked, and the Safari/WebKit fallback uses `fetch(..., { mode: "no-cors", credentials: "same-origin" })` to match `<link rel="stylesheet">` cache partitioning.
3. **Inline `<script>` guards** (see [[security-and-dom-safety|Security and DOM Safety]] ([Security and DOM Safety](../concepts/security-and-dom-safety.md))): Trusted Types `'default'` passthrough policy, legacy Service Worker / `CacheStorage` cleanup, and the `fgo_reloaded_build` build-refresh checker (skips `localhost`, checks immediately on load and then on a 60 s interval / `visibilitychange` / persisted `pageshow`, fetches its own URL with `cache: "no-store"`, and when the remote `data-build-id` is strictly newer drops `fgo-app-*`/`fgo-data-*` caches, `skipWaiting`s the SW, and reloads once behind a `sessionStorage` loop guard).
4. **Pre-paint tab & LCP script**: Reads `localStorage` to set `data-theme`, `data-tab` (defaulting to `servantinfo` when unset/invalid across `index.astro`, `BaseLayout.astro`, `astro.config.mjs`, `main.js`, and `tab-navigator.js`), `data-subtab`, `data-bond-quest` (unconditionally, defaulting to `fq`), `data-bond-custom`, and `data-event-combo` on `<html>` before first paint, injects `<link rel="stylesheet" data-tab-css>` for the active tab, and injects `<link rel="preload">` tags for only the first visible row of `servantinfo` or plain `cefilter` (capping preloads prevents image requests from starving JS chunks). It also reads `fgo_lang`; when a saved `th` is present it sets `<html lang="th">` and `data-i18n-pending` with a 1500 ms fail-safe reveal exposed as `window.__fgoClearI18nPending`, and `main.js` starts `switchLanguage("th")` at module top-level and gates the eager active-tab init on that promise so dynamic servant names and filter labels also paint Thai on the first frame. `<html>` also carries `data-data-version` (from `public/data/manifest.json`, `""` when absent), and the `pf(h)` preload helper appends `?v=<dataVersion>` so prefetched `data/*.json` match the runtime `dataUrl()` cache key.
5. **Shared progressive image paint**: `createProgressiveLoader(6)` and `DOMFactory.createDeferredImg` / `createDeferredSwapImg` in `src/scripts/presentation.js` pump deferred `<img>` `src` assignments at concurrency 6 with generation cancellation across Servant Info (first `cols * 2` cards eager, remaining below-the-fold cards native `loading="lazy"`), Bond Gain CE (`cefilter` mirrors the first `cols * 2` eager / below-fold `loading="lazy"` split with `fetchpriority="high"` restricted to row-1 portraits, plus `ServantSelect`), Bond Calculator slots/results, and Event Shop bonus CEs/modal rows, while `DOMFactory.createLazyImg` sets `loading`/`decoding` before `src` and `img:not([src]) { opacity: 0; }` prevents pre-load outline flashes. `public/sw.js` deduplicates concurrent `staleWhileRevalidate` fetches for `data/` JSONs.

The navbar's language control is a paired `EN | TH` segmented pill (`src/components/layout/Navbar.astro`, a `role="group"` holding two `[data-lang-btn]` buttons). Its active highlight is driven only by `html:not([lang="th"])` / `html[lang="th"]` in `00-core.css` — no `.active` class ships in the HTML — so the correct segment is filled on the first painted frame with no JS and no flash, and `tab-navigator.js` merely mirrors `aria-pressed` from `<html lang>` on init and on `onLanguageChange`. A click no-ops when the language already matches, and a failed `switchLanguage` is caught and warned instead of surfacing an unhandled rejection; a `<380px` fallback tightens the pill's padding and the navbar gap so a 320px viewport still has no horizontal overflow.

## Desktop Scaling: Rejected Fluid Layout vs Shipped CSS Zoom

> **Status note (`supersedes`):** The 2026-11-04 fluid 1600px layout proposal (`archive/2026-11-04-fluid-desktop-layout-design.md` and `-plan.md`) — which proposed `repeat(auto-fill, minmax(160px, 220px))`, a 12px font floor, stepped root `font-size`, and a `GridColumns` domain helper — was **rejected** by the owner and never built.

Instead, the shipped site retains the 1120px content rail and scales wide desktop viewports via pure CSS zoom in `BaseLayout.astro`:

- Under `@media (min-width: 1400px)`, `html` applies `zoom: min(2, calc(100vw / 1400px))` (scaling fluidly from `1.0×` at 1400px up to a `2.0×` cap at 2800px+).
- `:root` sets `--screen-h: calc(100dvh / min(2, calc(100vw / 1400px)))` so fixed modals stay within `80vh` of physical screen height without JS resize listeners.

## Client Memory Lifecycle

- **Idle worker teardown**: `worker-client.js` arms an `idleTimeoutMs` timer (`.unref?.()` so it never holds a Node test process open) whenever a live `worker` exists and nothing is queued or running; the timer terminates the worker and `terminateWorker()` clears it, so a burst of one-off computations does not keep a whole isolate resident for the page's lifetime. `combo-client.js` and `event-shop-client.js` pass `45000`, and the next `run()` respawns the worker transparently. `armIdleTimer()` bails on `!worker`, so a `cancel()` (or workerless fallback) that already ran `terminateWorker()` never arms a pointless timer.
- **Bounded caches**: `event-planner.js` caps `_snapshotCache` at `SNAPSHOT_CACHE_MAX = 8` (LRU; the active event is pinned and an evicted entry is replaced by its thin index stub so its full payload is collectable, refetching on the next switch), `public/sw.js` prunes `_swrLastFetched` once it exceeds 128 URLs, and `data.js` returns one shared `EMPTY_SET` for the trait/NP miss paths (every caller only reads the result).
- **Hidden-modal DOM release**: closing a modal drops its rendered DOM — `ServantInfoGrid._closeDetailModal()` empties `#servantInfoModalBody`, `changelog-modal.js close()` empties its body and `renderBody()`/`renderStatus()` are guarded on `.open` so a late language change or fetch resolves into nothing, `CEFilterPicker.close()`/`CEServantOverlap.close()` empty their grids (and the CE→entry index / combo groups), and `virtual-grid.destroy()` clears its items and container. The PNG export (`detail-modal-capture.js _exportNodeAsPng`) trims first, encodes once (`toBlob` → object URL, `toDataURL` only as the mock fallback), and zeroes both canvas backing stores in `finally`.

## Checkout, Environment, and Branch Shipping

- **Filesystem constraint**: Building and running dev/preview servers must happen in the native btrfs clone at `/home/famakung/dev/fgo-calculator`. Under `/mnt/storage` (`ntfs3`), Vite's client-environment dependency optimizer fails during `astro build` on `[MISSING_EXPORT] "loadDevToolbarApps"` and emits duplicate `__vite__injectQuery` console errors in dev.
- **Detached daemons**: Astro 7 runs `astro dev` and `astro preview` as detached background daemons (`stop|status|logs`); `npm run preview` binds port 3000, while `node tools/verify_render.js` targets `npx astro preview --port 4173`.
- **Branch shipping**: `develop` is local-only; `main` deploys to GitHub Pages via GitHub Actions. Because `.claude/`, `.wiki/`, `AGENTS.md`, `GEMINI.md`, `tools/`, and `tests/` belong only on `develop`, changes ship to `main` via `tools/merge_code_only.sh` (or cherry-pick) rather than a plain `git merge develop`.

## Key Config & Gate Files

- `astro.config.mjs` — Rolldown `codeSplitting.groups` and `vite.worker.format: "es"`
- `src/layouts/BaseLayout.astro` — inline `<style is:inline>`, Trusted Types, pre-paint `<head>` scripts, CSS `zoom`
- `src/scripts/main.js` — `DOMContentLoaded` default-tab boot and dynamic `import()` tab loaders
- `scripts/check_build_output.js` & `scripts/build_baseline.json` — `npm run check:build` bundle/HTML assertions. `stripCodeAndComments()` removes comments, `<script>` and `<style>` bodies with one combined `CODE_AND_COMMENTS_RE` replace inside the `do { prev = s; s = s.replace(...) } while (s !== prev)` loop: a single replace call keeps the loop variable the same for CodeQL's `js/incomplete-multi-character-sanitization`, and the loop still catches reassembled sequences (`<<script>script>` → `<script>`, `<!--<!---->` → `<!--`)
- `tools/verify_render.js` — local Chromium render gate; `tools/merge_code_only.sh` & `tests/merge-code-only.test.js` — `main` shipping gate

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
