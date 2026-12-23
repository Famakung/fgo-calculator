# FGO Calculator — rules for AI coding agents

Read this first, then open only the matched [.wiki/wiki/](.wiki/wiki/_index.md) article directly (no `d:/` path exists). Open [.wiki/_index.md](.wiki/_index.md) only if unsure which article applies.

FGO Calculator: SvelteKit 3 + Svelte 5 (runes-only) + Vite 8/Rolldown static site (`@sveltejs/adapter-static`), deployed to GitHub Pages. Four tools (tab order left to right): Servant Info (default), Bond Gain CE, Bond Calculator, Event Shop Calculator. Live at https://famakung.github.io/fgo-calculator/, repo `Famakung/fgo-calculator`.

## Before you write code

Read only the matched `.wiki/wiki/` article for your task instead of loading whole docs or traversing `_index.md` hops:

- **Concepts** (`.wiki/wiki/concepts/`): `architecture-and-bundling.md`, `security-and-dom-safety.md`, `zero-commit-data-pipeline.md`
- **References** (`.wiki/wiki/references/`): `code-style-and-conventions.md`, `data-schemas-and-traits.md`, `atlas-academy-fetch-reference.md`, `thai-translation-guide.md`
- **Topics** (`.wiki/wiki/topics/`): `bond-gain-ce-and-filters.md`, `bond-calculator.md`, `servant-info-system.md`, `event-shop-calculator.md`, `project-history-and-decisions.md`

## The rules that break the site if ignored

- **Svelte owns the DOM: never `innerHTML`, never `insertAdjacentHTML`, never `{@html}`.** Build UI with components, or `createElement()` + `textContent` + `setAttribute()` where plain DOM is unavoidable. `src/app.html` carries the Trusted Types `default` passthrough policy; the auto-hashed CSP `<meta>` is injected into `dist/index.html` by `scripts/postbuild_svelte.js` via `scripts/csp_meta.js`.
- **CSS**: `src/routes/+page.svelte` imports `00-core.css` + `05-modals.css`; each tab component imports its own `01-bond.css`–`04-servant-info.css`. Vite merges them into `dist/_app/immutable/assets/*.css` (no `BaseLayout.astro`, no `tab-styles.js`, no inline `<style>`).
- **JS style**: ES modules, 2-space indent, semicolons, **double quotes** (Prettier `printWidth: 120`, `trailingComma: "all"`). Files kebab-case.
- **Trait IDs are 4-digit zero-padded strings** (`"0100"`, `"0002"`), sorted ascending in arrays.
- **Generated data is gitignored**: `src/scripts/data/*.js`, `public/servants/`, `public/servant_info/`, `public/saint_graphs/`, `public/skill_icons/`, `public/craft_essences/`, `public/event_shop/`. Fresh clone → `npm run data:sync` before anything builds (`predev`/`prebuild` call `scripts/ensure_data.js`).
- **Servant effect translation (`scripts/servant_info_converter/`): zero regex, zero hardcoded prose.** Never import `re` or post-process EN strings into TH; assemble EN/TH natively via `ConverterLocale.assemble_effect()`, `effect_map.py` target roles, and `locales/{en,th}/*.json` (open only the matched file; each top-level section must live in exactly 1 file): `buffs.json` (`buff_templates`, `buff_trait_templates`, `buff_special_cases`, `jp_buff_names`), `functions.json` (`func_no_buff`, `np_types`, `hp_reduce`, `battle_points`, `trigger_info`), `traits.json` (`traits`, `negative_traits`, `trait_condition_markers`, `target_trait_patterns`), `targets.json` (`targets*`, `enemy_caster_targets*`, `from_targets`, `target_order`), `phrases.json` (`phrases`, `oxford_comma`, `scaling_note_*`), `labels.json` (options, cards, attrs, asc, classes). Never hardcode buff/skill/func effect strings or ID-keyed prose overrides—parse Atlas API fields directly (`originalScript`, `script`, `vals`) and cache missing inner skills / `"np:<CounterId>"` in `.cache/atlas/inner_skills.json`. After converter/locale edits, run `python3 -m unittest scripts/test_converter_locale.py scripts/test_servant_info_converter.py`, `python3 scripts/i18n_tool.py status --lang th`, re-export EN+TH, `node scripts/split_data_chunks.js`, and `npm run data:validate`.

## Build & verify

```bash
npm run dev          # Vite dev server (vite dev --port 3000)
npm run build        # vite build + scripts/postbuild_svelte.js → dist/
npm run preview      # vite preview --port 3000
npm run check        # svelte-kit sync && svelte-check (0 errors, 0 warnings)
npm run lint         # ESLint (src/lib src/routes) — no CSS linter
npm run format       # Prettier
npm run format:check # Prettier check
npm run test         # node --test tests/ + Vitest tests-core/
npm run test:py      # run all public scripts/test_*.py suites standalone
npm run verify       # full gate: lint, format:check, check, tests (when tests/ exists), test_node_cli, test:py, build, check:build, data:validate
npm run check:build  # assert dist/ against scripts/build_baseline.json
npm run data:validate
node --version       # must be >= 22.23.4 (.nvmrc); npm only WARNS on EBADENGINE
```

Browser gate (local only, needs Chromium): `npm run preview`, then `node tools/verify_render.js`.

**Finish gate (mandatory before commit/final reply):** if `src/`, `scripts/`, or `.github/` changed, update the matching `.wiki/wiki/` article (1–3 bullets, schema in [.wiki/schema.md](.wiki/schema.md)) and run `llm-wiki lint --local` (`tools/merge_code_only.sh` blocks unsynced code unless `--no-wiki` is passed).

- **Skill/NP effect lookup (token-saving, offline)**: Never fetch Atlas Academy API or read `.cache/atlas/nice_servant_lore_lang_en.json` (100 MB) directly, and never run plain `rg` content mode on `public/servant_info/` (minified single-line JSON). Search displayed text via `python3 tools/query_effect.py --text "<query>"` (or `rg -l`); inspect raw Atlas effects locally via `python3 tools/query_effect.py` (`--svt`, `--name`, `--skill`, `--func`, `--buff`, `--kind`, `--fmt`).

Unit tests (`npm run test`) run only in the `develop` clone: `tests/` (node --test) and `tests-core/` (Vitest, `vitest.config.ts`) are tracked there and not on `main`, and CI never runs them — `deploy.yml`'s only test steps are `npm run check:build` and the Python self-checks `scripts/test_*.py`, which stay public. A fresh `main` clone has neither directory.

**`vite build` must run on the native btrfs clone** — the `/mnt/storage` (ntfs3) copy has a separate git dir, is behind on commits, and fails the SvelteKit build. See "Which folder to work in".

## Layout map

| Path | Role |
|------|------|
| `vite.config.ts` | the single SvelteKit config (adapter-static, base, runes, `worker.format: "es"`, port 3000) |
| `src/app.html` | pre-hydration `<head>`: Trusted Types, build-refresh checker, pre-paint theme/lang/tab boot |
| `src/hooks.server.ts` | server hook (`@sveltejs/kit/hooks`) |
| `src/routes/+layout.ts` | `prerender = true`, `trailingSlash = "always"` |
| `src/routes/+page.server.ts` | reads build metadata into the page load |
| `src/routes/+page.svelte` | single-page shell: navbar + four tab components, service-worker registration, stale-chunk recovery |
| `src/lib/core/` | domain layer: pure logic, no DOM |
| `src/lib/stores/` | runes-class state singletons (`*.svelte.ts`) |
| `src/lib/ui/` | shared components (`Modal.svelte`, `VirtualGrid.svelte`, …) |
| `src/lib/features/` | per-tab feature components |
| `scripts/postbuild_svelte.js` | stamps `dist/sw.js`, injects the hashed CSP `<meta>` |
| `scripts/` | data sync (`sync_atlas_data.py`), build/render gates, tests |
| `scripts/servant_info_converter/` | static Servant Info converter (`public/servant_info/*.json`) |
| `tests-core/` | Vitest unit tests (`vitest.config.ts`), `develop`-only |
| `.github/workflows/` | Pages deploy, manual/external-dispatch ETag-gated data sync |

`develop` is a local-only branch; `origin` carries `main`, and `main` is what GitHub Pages deploys. Commit to a `feat/*` branch or `develop`. **Never plain-merge `develop` into `main`** (`git pull origin develop` is the same merge) — these docs (`.claude/**`, `.wiki/**`, `AGENTS.md`, `GEMINI.md`), `tools/` (including `tools/query_effect.py`, `tools/merge_code_only.sh`, `tools/verify_render.js`, and `tools/test_*.js`), and the unit tests (`tests/` + `tests-core/`, plus `vitest.config.ts`; CI never runs them) are deliberately `develop`-only and must not become public; `scripts/` is now 100% public (CI or `npm run build` needs it); ship code to `main` with `tools/merge_code_only.sh [source] "<commit_message>"` (or `tools/merge_code_only.sh "<commit_message>"` defaulting source to `develop`) where `<commit_message>` is mandatory and must describe what was updated (e.g. `feat(scope): ...`, `fix(scope): ...`), forbidding generic "Merge branch 'develop'" (merges the code, drops those paths — `tools/` included — from the merge commit, keeps `main`'s `.gitignore`, pushes nothing) or by cherry-picking the code commits. The script now blocks until `npm run verify` passes on the source branch (HEAD must equal the source), and aborts before any checkout/merge; bypass with `--skip-tests` or `MERGE_CODE_ONLY_SKIP_TESTS=1`.

## Which folder to work in

**`/home/famakung/dev/fgo-calculator` is the main checkout.** Work, build, test and commit here — never anywhere under `/mnt/storage`.

A stale second copy exists at `/mnt/storage/Dev/Projects/fgo-calculator`: separate git dir, behind on commits, old docs, and its `vite build` fails on the ntfs3 mount. Treat it as read-never. An agent that runs a command without `cd` into this folder lands there and starts reporting bugs that do not exist in this code — recorded in [.wiki/wiki/topics/project-history-and-decisions.md](.wiki/wiki/topics/project-history-and-decisions.md).
