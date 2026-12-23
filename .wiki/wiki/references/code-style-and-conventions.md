---
title: "Code Style and Conventions"
category: reference
sources:
  - raw/notes/2026-11-24-legacy-code-style.md
  - raw/notes/2026-11-24-legacy-structure.md
  - raw/notes/2026-11-24-legacy-claude-md.md
created: 2026-11-24
updated: 2026-12-23
tags: [code-style, eslint, prettier, css-conventions, state-patterns, git-workflow]
aliases: [Coding Conventions, CSS Tokens and Breakpoints, Merge Code Only]
confidence: high
volatility: warm
summary: "Reference for FGO Calculator's TypeScript/Svelte 5 formatting, ESLint/Prettier configuration, naming conventions, immutable state and UI patterns, code-split CSS tokens and responsive breakpoints, SvelteKit conventions, and code-only git merge rules."
---

# Code Style and Conventions

> FGO Calculator uses TypeScript and Svelte 5 runes under `src/lib/` (plain ES modules under `src/scripts/`) with 2-space indentation, double quotes, and strict DOM safety, paired with code-split per-tab stylesheets under `src/styles/` and a denylist-based merge script keeping `develop`-only docs and tests out of `main`.

## JavaScript, Linting, and Formatting

- **Runtime**: Svelte 5 runes components plus TypeScript modules under `src/lib/` (subpath-import aliases `#core`/`#stores`/`#ui`/`#features`); `src/scripts/` keeps plain ES modules for the generated data, `constants.js`, and the `i18n/` locale data. `vite.config.ts` passes `compilerOptions.runes: true` to `sveltekit()` (SvelteKit 3 removed `svelte.config.js`), and `npm run check` runs `svelte-kit sync && svelte-check` against `tsconfig.json` (which extends `$app/tsconfig`).
- **Prettier (`.prettierrc`)**: `singleQuote: false` (double quotes), `trailingComma: "all"`, `printWidth: 120`, `endOfLine: "lf"`, 2-space indent (`npm run format` / `npm run format:check` cover `src/lib/**`, `src/routes/**`, `tests/**/*.js`, `tests-core/**/*.ts`, `*.mjs`, and `*.ts`; `src/scripts/` and `scripts/` are formatted manually).
- **ESLint (`eslint.config.js`)**: `typescript-eslint` + `eslint-plugin-svelte` flat config; `semi: ["error", "always"]`, `@typescript-eslint/no-unused-vars: ["warn", { argsIgnorePattern: "^_", varsIgnorePattern: "^_", caughtErrorsIgnorePattern: "^_" }]`, `prefer-const: "warn"`, `no-var: "error"` (`npm run lint` covers `src/lib` and `src/routes`; `src/scripts/`, `tests/`, and `tests-core/` are ignored, and there is no CSS linter).
- **Event Shop typing**: `#core/domain/event-shop-types.ts` holds the shop snapshot/plan/farm shapes plus the farm solver's internal structures (`FarmTable`, `ExactKernel`, `CeLpContext`, `TradeEdge`); `event-shop-helpers.ts` and `event-shop-solver.ts` carry no `@ts-nocheck`, so `npm run check` type-checks the whole numeric solver.
- **Naming**: `UPPER_SNAKE_CASE` constants (`SERVANT_MAX_SLOTS`), `PascalCase` objects/classes/components (`Schema`, `TraitMatcher`, `ServantInfoTab.svelte`), `camelCase` functions/methods, `kebab-case` filenames and CSS classes with BEM `--` modifiers (`servant-slot--frontline`), and 44-character section banners (`/* ===...=== Name ===...=== */`).

## Python CLI Conventions

- **Shared CLI helpers (`scripts/cli_utils.py`)**: Minimal stdlib-only module (`CliArgumentParser`, `EX_OK = 0`, `EX_ERROR = 1`, `EX_USAGE = 64`, `should_use_color`, `log_info` / `log_warn` / `log_error`). Python entrypoints import it via dual-import fallback (`from cli_utils import ...` / `from scripts.cli_utils import ...`) because CI runs `python3 scripts/<file>.py` (only `scripts/` on `sys.path`) while tests import `scripts.<file>`.
- **Exit codes and streams**: `CliArgumentParser.error()` prints usage + message to `sys.stderr` and exits `64` with empty stdout. Machine output (`CHECK=`, `DATA_VERSION=`, `--data-hash` hex) stays on stdout; progress, warnings and errors go to `sys.stderr`. `check_data_version.py` still always exits `0` (UNKNOWN continues the workflow), and `fetch_bordered_ces.main()` now returns `1` when `sync_ces()` reports failure instead of silently exiting `0`.
- **`sync_atlas_data.py` wrapper**: `main(argv=None) -> int` parses via `CliArgumentParser`, delegates to `run_sync(args)`, returns `EX_OK`/`EX_ERROR`, and runs as `raise SystemExit(main())`. All `print()` calls target `sys.stderr`, so stdout stays empty (nothing parses it). An unhandled sync error prints its traceback to stderr and returns `1`; the ~40 `except Exception` blocks remain intentional best-effort fallbacks (cache reads, `rmdir`, per-item scans).
- **Test import isolation**: `scripts/test_sync_atlas_data_cli.py` stubs `PIL`/`PIL.Image` only when `import PIL.Image` raises `ImportError`, so combining several Python test files in one process never shadows a real Pillow install.

## Node CLI Conventions

- **Shared CLI helpers (`scripts/cli_utils.js`)**: stdlib-only ES module over `node:util` `parseArgs` (`EX_OK = 0`, `EX_ERROR = 1`, `EX_USAGE = 64`, `wantsHelp()`, `parseCliArgs()`). `parseCliArgs()` writes the `parseArgs` error (+ optional usage) to `stderr` and exits `64`, so a malformed or unknown flag never reaches stdout.
- **Exit codes, streams, and guards**: every Node entrypoint wraps its CLI body in `process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)`, so importing the module runs nothing. `--help` prints usage to stdout and exits `0`; progress/notes/errors go to `stderr`, keeping stdout empty (nothing parses it). Decoupled cores are exported for in-process tests: `inspectData`/`ensureData`, `splitDataChunks({ outDir })`, `validateData({ rootDir }) -> { errors, warnings }`, and `measure`/`checkBuildOutput({ distDir, baselinePath, write }) -> report`.
- **Isolation caveat**: `tests/event-shop-validator.test.js` copies `validate_data.js` into a temp tree and must copy `scripts/cli_utils.js` alongside it, or the sibling import fails at module load and every validator assertion reads the wrong error text.

## State, Persistence, and UI Patterns

- **Immutable state & bounds**: Runes-class stores (`#stores/*.svelte.ts`) persist to `localStorage` on meaningful changes, sanitize via allowlists (`Validator.validateStorageData` or `Validator.validatePicks`), and clamp with `Validator.clamp()` (`#core/domain/schema.ts`).
- **Debouncing & guards**: `DEBOUNCE_MS = 100` for numeric/text inputs, `50ms` for filter renders, `MAX_ITERATIONS = 10000` loop guard.
- **Pending slot pattern**: Adding a servant or CE pushes `null` into the state array before opening the picker modal; canceling splices out the `null` entry.
- **Single slot shape (`#stores/bond.svelte.ts`)**: `defaultSlot(overrides)` is the sole definition of a Bond slot's fields (used by init, removal, the build fallback, and `loadState` sanitization). `Next Lv. Required` stays data-owned until manually typed, re-pricing only on `Current Lv.` or servant change.
- **Store isolation**:
  - `ceFilterState.write(patch)` (`#stores/ce-filter.svelte.ts`) performs read-modify-write on `CEFILTER_STORAGE_KEY` (`fgo_ce_filter_data`) so the `ce` and `servant` sub-tabs never overwrite each other's picks.
  - `eventPlannerState.applyRequires(partial)` (`#stores/event-planner.svelte.ts`) is the sole mutation path for `EVENT_SHOP_STORAGE_KEY` (`fgo_event_shop_data`), isolating per-event plans (`plans[eventId]`) and delegating modal edits to `EventShopModal` drafts.
- **Filtering & sorting**:
  - `FilterSettingsModal.svelte` rebuilds every filter chip row from state (never patches individual chips), reading the chip rows from `#core/constants`.
  - `ServantFilters.match(traits, filters)` evaluates union inside a row and AND across rows (`effectiveClassIds` for class locks). Filtering reads `getTraitsForAscension(id, ascension)` when a card/slot names an ascension, and `ServantData.getAllTraits(id)` (cached union) when no stage is specified—never `servant.traits` directly, which holds only the stage intersection.
  - `ServantSort.sorted(rows, sortBy, order, idOf, traitsOf)` (`#core/servant-filters.ts`) is the single comparator for both the Servant Picker and the CE Filter result cards (ID tie-break inherits sort direction).
- **Computation & lazy init**: the CE matcher runs in the `combo-worker`/`event-shop-worker` ES-module workers through `#core/workers/worker-client.ts`; `routes/+page.svelte` keeps only `ServantInfoTab` eager and lazy-`import()`s `CeFilterTab`, `BondTab`, and `EventShopTab` on first visit.
- **Modal stacking**: `#stores/modal-stack.svelte.ts` tracks the open modal stack for focus trap, Escape routing, and body scroll lock; `#ui/Modal.svelte` renders zero nodes while closed.

## Single-Home CSS, Tokens, and Breakpoints

All visual CSS lives under `src/styles/`, code-split by Vite so each tab chunk carries its own stylesheet — `00-core.css` (shell, tokens, above-the-fold layout) and `05-modals.css` load from `routes/+page.svelte`, and each tab component imports its own (`01-bond.css`, `02-ce-filter.css`, `03-event-shop.css`, `04-servant-info.css`):

- **Core sizing tokens**: `--servant-portrait-h: 96px` (`aspect-ratio: 142 / 155`, ~88px wide), `--ce-badge-h: 48px` (`--ce-badge-w: calc(var(--ce-badge-h) * 142 / 155)`), `--slot-ce-h: 64px`, `--portrait-lg: 96px`, `.class-btn` (`48×48px`, img `40×40px`), `.rarity-btn` / `.ce-count-btn` (`48×36px`), `.servant-slot-badge-item` (`24×24px`), `.f-skill-icon` (`32×32px`), `.f-sg-img` (`max-height: 512px`), `.material-icon` (`96px` height, `aspect-ratio: 112 / 120`), `.farm-card-icon` / `.mini-icon` (`64px` height, overridden to `32px` inside `.farm-card .drop-line .mini-icon`).
- **CLS & off-screen rendering**: `.cefilter-servant-card` uses `content-visibility: auto; contain-intrinsic-size: auto 208px` (without `min-height: 208px`); `.drop-value` uses `min-width: 4ch; font-variant-numeric: tabular-nums`; `.farm-card--pre` skeletons and `<html data-*>` attributes prevent first-paint shifts.
- **Responsive breakpoints**: `580 / 760 / 940 / 1120` px:
  - `.container` max-width: `400 / 580 / 760 / 940 / 1120` px (above 1400px, `html` scales via CSS `zoom`).
  - `.card-inner` margin: `6.4 / 12.4 / 18.4 / 24.4 / 30.4` px.
  - `.servant-modal-content` max-width: `360 / 480 / 540 / 720 / 900` px (filter and 4-item sub-modals capped at `540px` at `>=940px`).
  - `.grid-sm`: `repeat(2, minmax(0, 140px))` under `580px`, `repeat(auto-fit, minmax(130px, 140px))` centered at `>=580px`.
  - Pagination (`CEFilterApp._getPageSize()`): `2 / 3 / 4 / 5 / 6` columns `× 5` rows across the same breakpoints.
- **Interaction states**: `:hover` must sit inside `@media (hover: hover)`, with `:active` placed after for touch devices; small tap targets extend hit areas via `::before`.

## SvelteKit Conventions and Git Shipping Rules

- **SvelteKit conventions**: the deploy base comes from `$app/paths` — `resolve("/")` in `routes/+page.svelte` — and is injected once through `setBaseUrl()` (`#core/asset-url.ts`); resolve public assets with `assetUrl()`/`dataUrl()` and tag images with `IMAGE_VERSION` from `#core/constants`. `src/app.html` holds only synchronous pre-paint scripts (Trusted Types, build-refresh, theme/lang/tab boot); `npm run dev` / `npm run preview` bind port 3000.
- **Code-only merge to `main`**: `develop` is local-only. Never run plain `git merge develop` or `git pull origin develop` into `main`. Always ship via `tools/merge_code_only.sh [--no-wiki] [source] "<commit_message>"` (which verifies `.wiki/wiki/` was synced after recent `src/`/`scripts/`/`.github/` edits unless `--no-wiki` is passed, runs `git merge --no-ff --no-commit`, removes `.claude`, `.wiki`, `AGENTS.md`, `GEMINI.md`, `tools`, `tests`, `tests-core`, and `vitest.config.ts` from the merge index, preserves `main`'s `.gitignore`, and commits with an explicit message) or by cherry-picking code commits. Keep `.gitignore` partial negations (`.claude/*` + `!.claude/CLAUDE.md`) intact on `develop`. Before any checkout/merge the script requires HEAD to be the source branch and runs `npm run verify` on it (skip with `--skip-tests` or `MERGE_CODE_ONLY_SKIP_TESTS=1`).

## Key Config & Gate Files

- `.prettierrc`, `eslint.config.js`, `tsconfig.json`, `vite.config.ts` — formatting (`npm run format:check`), linting (`npm run lint`), and Svelte 5 type checking (`npm run check` = `svelte-kit sync && svelte-check`)
- `package.json` `npm run verify` — single-command pre-commit/merge gate running `lint`, `format:check`, `check`, `test` (guarded on `tests/` so it also runs on `main`), `node --test scripts/test_node_cli.js`, `npm run test:py` (each `scripts/test_*.py` standalone to avoid PIL mock leakage), `build`, `check:build`, and `data:validate`
- `tools/merge_code_only.sh` & `tests/merge-code-only.test.js` — code-only `main` shipping script and regression test

## See Also

- [[architecture-and-bundling|Architecture and Bundling]] ([Architecture and Bundling](../concepts/architecture-and-bundling.md)) — 3-layer architecture, Rolldown chunking, and CSS zoom scaling
- [[security-and-dom-safety|Security and DOM Safety]] ([Security and DOM Safety](../concepts/security-and-dom-safety.md)) — DOM safety sinks, Trusted Types, and input sanitization
- [[servant-info-system|Servant Info System]] ([Servant Info System](../topics/servant-info-system.md)) — `#servantInfoModal` DOM and option-parser contracts

## Sources

- [Code Style and DOM Conventions](../../raw/notes/2026-11-24-legacy-code-style.md) — JS formatting, state patterns, CSS tokens, and breakpoints
- [Project Architecture and Module Structure](../../raw/notes/2026-11-24-legacy-structure.md) — layer boundaries, file layout, and responsive CSS metrics
- [CLAUDE.md Project Guide](../../raw/notes/2026-11-24-legacy-claude-md.md) — ESLint/Prettier config, daemon controls, and `merge_code_only.sh` rules
