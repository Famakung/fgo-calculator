---
title: "Code Style and Conventions"
category: reference
sources:
  - raw/notes/2026-11-24-legacy-code-style.md
  - raw/notes/2026-11-24-legacy-structure.md
  - raw/notes/2026-11-24-legacy-claude-md.md
created: 2026-11-24
updated: 2026-12-04
tags: [code-style, eslint, prettier, css-conventions, state-patterns, git-workflow]
aliases: [Coding Conventions, CSS Tokens and Breakpoints, Merge Code Only]
confidence: high
volatility: warm
summary: "Reference for FGO Calculator's JavaScript formatting, ESLint/Prettier configuration, naming conventions, immutable state and UI patterns, single-home CSS tokens and responsive breakpoints, Astro directives, and code-only git merge rules."
---

# Code Style and Conventions

> FGO Calculator uses vanilla ES modules with 2-space indentation, double quotes, and strict DOM safety, paired with a single inline stylesheet in `BaseLayout.astro` and a denylist-based merge script keeping `develop`-only docs and tests out of `main`.

## JavaScript, Linting, and Formatting

- **Runtime**: Vanilla JS ES modules (`src/scripts/*.js`), zero frameworks, zero runtime transpilation; `tsconfig.json` extends `astro/tsconfigs/strict` for Astro/editor tooling only — no `checkJs`, no TypeScript devDependency, and no `npm run typecheck` (JSDoc is not maintained).
- **Prettier (`.prettierrc`)**: `singleQuote: false` (double quotes), `trailingComma: "all"`, `printWidth: 120`, `endOfLine: "lf"`, 2-space indent (`npm run format` / `npm run format:check` cover `src/scripts`, `tests`, and `*.mjs`; `scripts/` is formatted manually).
- **ESLint (`eslint.config.js`)**: `semi: ["error", "always"]`, `no-unused-vars: ["warn", { argsIgnorePattern: "^_", caughtErrorsIgnorePattern: "^_" }]`, `prefer-const: "warn"`, `no-var: "error"` (`npm run lint` covers `src/scripts/`; there is no CSS linter).
- **Naming**: `UPPER_SNAKE_CASE` constants (`SERVANT_MAX_SLOTS`), `PascalCase` objects/modules (`Schema`, `DOMFactory`, `TraitMatcher`), `camelCase` functions/methods, `kebab-case` filenames and CSS classes with BEM `--` modifiers (`servant-slot--frontline`), and 44-character section banners (`/* ===...=== Name ===...=== */`).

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

- **Immutable state & bounds**: Plain objects updated with immutable spreads, persisted to `localStorage` on meaningful changes, sanitized via allowlists (`Validator.validateStorageData` or `Validator.validatePicks`), and clamped with `Validator.clamp()`.
- **Debouncing & guards**: `DEBOUNCE_MS = 100` for numeric/text inputs, `50ms` for filter renders, `MAX_ITERATIONS = 10000` loop guard.
- **Pending slot pattern**: Adding a servant or CE pushes `null` into the state array before opening the picker modal; canceling splices out the `null` entry.
- **Single slot shape (`bond-app.js`)**: `defaultSlot(overrides)` is the sole definition of a Bond slot's fields (used by init, `removeSlot`, `onPendingRemove`, build fallback, and `loadState` sanitization). `Next Lv. Required` stays data-owned until manually typed, re-pricing only on `Current Lv.` or servant change.
- **Store isolation**:
  - `CEFilterStore.write(patch)` (`ce-servant-select.js`) performs read-modify-write on `CEFILTER_STORAGE_KEY` (`fgo_ce_filter_data`) so the `ce` and `servant` sub-tabs never overwrite each other's picks.
  - `EventPlanner.applyRequires(partial)` (`event-planner.js`) is the sole mutation path for `EVENT_SHOP_STORAGE_KEY` (`fgo_event_shop_data`), isolating per-event plans (`plans[eventId]`) and delegating modal edits to `EventShopModal` drafts.
- **Filtering & sorting**:
  - `FilterSections.renderRow(container, chips, selected, onToggle, opts)` (`filter-sections.js`) rebuilds every filter chip row from state (never patches individual chips), orchestrated by `FilterModalController`.
  - `ServantFilters.match(traits, filters)` evaluates union inside a row and AND across rows (`effectiveClassIds` for class locks). Filtering reads `getTraitsForAscension(id, ascension)` when a card/slot names an ascension, and `ServantData.getAllTraits(id)` (cached union) when no stage is specified—never `servant.traits` directly, which holds only the stage intersection.
  - `ServantSort.sorted(rows, sortBy, order, idOf, traitsOf)` (`domain.js`) is the single comparator for both the Servant Picker and `CEFilterApp` result cards (ID tie-break inherits sort direction).
- **Computation & lazy init**: `CEFilterApp` populates `_allCEMatchesCache` in `ce-match-worker.js` after a double-`rAF` yield; `DOMContentLoaded` in `main.js` wraps initial boot in `requestAnimationFrame`; Servant Info, Bond, and Event tabs initialize lazily via `import()`.
- **Modal stacking**: Base `.servant-modal` uses `z-index: 1000`; nested filter sub-modals (`#servantFilterModal`, `#ceOverlapFilterModal`) use `z-index: 1050` and appear after their parent modal in `src/pages/index.astro`.

## Single-Home CSS, Tokens, and Breakpoints

All visual CSS lives in the single `<style is:inline>` block in `src/layouts/BaseLayout.astro` (`src/styles/` was deleted on 2026-11-04; Astro emits zero `.css` files):

- **Core sizing tokens**: `--servant-portrait-h: 96px` (`aspect-ratio: 142 / 155`, ~88px wide), `--ce-badge-h: 48px` (`--ce-badge-w: calc(var(--ce-badge-h) * 142 / 155)`), `--slot-ce-h: 64px`, `--portrait-lg: 96px`, `.class-btn` (`48×48px`, img `40×40px`), `.rarity-btn` / `.ce-count-btn` (`48×36px`), `.servant-slot-badge-item` (`24×24px`), `.f-skill-icon` (`32×32px`), `.f-sg-img` (`max-height: 512px`), `.material-icon` (`96px` height, `aspect-ratio: 112 / 120`), `.farm-card-icon` / `.mini-icon` (`64px` height, overridden to `32px` inside `.farm-card .drop-line .mini-icon`).
- **CLS & off-screen rendering**: `.cefilter-servant-card` uses `content-visibility: auto; contain-intrinsic-size: auto 208px` (without `min-height: 208px`); `.drop-value` uses `min-width: 4ch; font-variant-numeric: tabular-nums`; `.farm-card--pre` skeletons and `<html data-*>` attributes prevent first-paint shifts.
- **Responsive breakpoints**: `580 / 760 / 940 / 1120` px:
  - `.container` max-width: `400 / 580 / 760 / 940 / 1120` px (above 1400px, `html` scales via CSS `zoom`).
  - `.card-inner` margin: `6.4 / 12.4 / 18.4 / 24.4 / 30.4` px.
  - `.servant-modal-content` max-width: `360 / 480 / 540 / 720 / 900` px (filter and 4-item sub-modals capped at `540px` at `>=940px`).
  - `.grid-sm`: `repeat(2, minmax(0, 140px))` under `580px`, `repeat(auto-fit, minmax(130px, 140px))` centered at `>=580px`.
  - Pagination (`CEFilterApp._getPageSize()`): `2 / 3 / 4 / 5 / 6` columns `× 5` rows across the same breakpoints.
- **Interaction states**: `:hover` must sit inside `@media (hover: hover)`, with `:active` placed after for touch devices; small tap targets extend hit areas via `::before`.

## Astro Directives and Git Shipping Rules

- **Astro conventions**: Use `import.meta.env.BASE_URL` for root-relative `<link>`/`manifest` paths; pass `IMAGE_VERSION` from `constants.js` into head preload scripts via `define:vars={{ v: IMAGE_VERSION }}` (never shadow `var v` locally); use `<script is:inline>` only for synchronous pre-paint tasks. Astro 7 runs `astro dev` and `astro preview` as detached daemons (`stop|status|logs`).
- **Code-only merge to `main`**: `develop` is local-only. Never run plain `git merge develop` or `git pull origin develop` into `main`. Always ship via `tools/merge_code_only.sh [--no-wiki] [source] "<commit_message>"` (which verifies `.wiki/wiki/` was synced after recent `src/`/`scripts/`/`.github/` edits unless `--no-wiki` is passed, runs `git merge --no-ff --no-commit`, removes `.claude`, `.wiki`, `AGENTS.md`, `GEMINI.md`, `tools`, and `tests` from the merge index, preserves `main`'s `.gitignore`, and commits with an explicit message) or by cherry-picking code commits. Keep `.gitignore` partial negations (`.claude/*` + `!.claude/CLAUDE.md`) intact on `develop`. Before any checkout/merge the script requires HEAD to be the source branch and runs `npm test` + `npm run lint` on it (skip with `--skip-tests` or `MERGE_CODE_ONLY_SKIP_TESTS=1`).

## Key Config & Gate Files

- `.prettierrc`, `eslint.config.js`, `tsconfig.json` — formatting (`npm run format:check`), linting (`npm run lint`), and Astro editor tooling (`tsconfig.json` no longer carries `checkJs`; there is no `typecheck` script)
- `tools/merge_code_only.sh` & `tests/merge-code-only.test.js` — code-only `main` shipping script and regression test

## See Also

- [[architecture-and-bundling|Architecture and Bundling]] ([Architecture and Bundling](../concepts/architecture-and-bundling.md)) — 3-layer architecture, Rolldown chunking, and CSS zoom scaling
- [[security-and-dom-safety|Security and DOM Safety]] ([Security and DOM Safety](../concepts/security-and-dom-safety.md)) — DOM safety sinks, Trusted Types, and input sanitization
- [[servant-info-system|Servant Info System]] ([Servant Info System](../topics/servant-info-system.md)) — `#servantInfoModal` DOM and option-parser contracts

## Sources

- [Code Style and DOM Conventions](../../raw/notes/2026-11-24-legacy-code-style.md) — JS formatting, state patterns, CSS tokens, and breakpoints
- [Project Architecture and Module Structure](../../raw/notes/2026-11-24-legacy-structure.md) — layer boundaries, file layout, and responsive CSS metrics
- [CLAUDE.md Project Guide](../../raw/notes/2026-11-24-legacy-claude-md.md) — ESLint/Prettier config, daemon controls, and `merge_code_only.sh` rules
