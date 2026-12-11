---
title: "Zero-Commit Data Pipeline"
category: concept
sources:
  - raw/notes/2026-11-24-legacy-data-rules.md
  - raw/notes/2026-11-24-legacy-fetch-data-guideline.md
  - raw/notes/2026-11-24-legacy-claude-md.md
  - raw/notes/archive/2026-10-20-atlas-version-gate.md
  - raw/notes/archive/2026-10-20-ci-drift-path-and-comments.md
  - raw/notes/archive/2026-10-20-jp-na-version-gate.md
  - raw/notes/archive/2026-10-21-atlas-baseline-cache-fix.md
  - raw/notes/plans/2026-11-11-atlas-cron-slots.md
created: 2026-11-24
updated: 2026-12-10
tags: [zero-commit, atlas-academy, github-actions, etag-caching, ci-pipeline, webp]
aliases: [Atlas Sync Pipeline, CI Version Gate, Zero-Commit Architecture]
confidence: high
volatility: warm
summary: "Explains FGO Calculator's zero-commit data and image architecture, where generated JS modules and WebP assets stay gitignored and are rebuilt or restored from actions/cache at build time. Covers JP+NA /info version gating, ETag revalidation, run-scoped .ci-baselines/ persistence, fixed UTC cron slots, and build/data validation gates."
---

# Zero-Commit Data Pipeline

> FGO Calculator keeps its Git repository pure source code by excluding all generated datasets and game artwork from commits, relying on `ensure_data.js` locally and a multi-stage gated Atlas Academy sync in GitHub Actions CI.

## Zero-Commit Architecture and Local Bootstrap

Seven generated paths are gitignored (with directory structure preserved via `.gitkeep`) and never committed to Git:

- **JS datasets**: `src/scripts/data/*.js` (`traits.js`, `servants.js`, `craft_essences.js`, `bond_growth.js`, `event_shop.js`)
- **Static JSON & WebP assets**: `public/servant_info/`, `public/servants/`, `public/saint_graphs/`, `public/skill_icons/`, `public/craft_essences/`, `public/event_shop/`

Locally, `npm run dev` and `npm run build` invoke `scripts/ensure_data.js` via `predev`/`prebuild` hooks, automatically running `npm run data:sync` (`scripts/sync_atlas_data.py`) if required files are absent on a fresh clone.

## Multi-Stage CI Gate (`deploy.yml`)

The workflow triggers on `push` to `main` or `workflow_dispatch` (with optional `force_sync` boolean, `force_deploy` boolean, and `run_label` display name for external watchers). `concurrency.group: pages` uses `cancel-in-progress: false`: cancelling an in-flight run mid `actions/deploy-pages` (`syncing_files`) can orphan an `in_progress` Pages deployment that blocks the environment, so a manual redeploy uses the `force_deploy` input instead of a cancelled run. `force_deploy: true` forces `DO_WORK` and `DEPLOY` (rebuild + redeploy from cached Atlas data) without passing `--force` to `sync_atlas_data.py` — that flag stays gated on `force_sync` alone:

1. **JP + NA `/info` & `--check-shop` gate (`scripts/check_data_version.py`)**: Before Python/Node setup or asset cache restoration, a ~230-byte `GET https://api.atlasacademy.io/info` compares both `JP.hash` and `NA.hash` against `.ci-baselines/data_version.txt` (`JP <hash>\nNA <hash>`). Checking both regions is mandatory because the app uses JP entity data alongside NA CE names and traits. On non-forced `CHANGED` runs, `check_data_version.py` also sends `HEAD` requests to the changed region's exports (JP: `nice_servant_lore_lang_en`, `nice_equip_lang_en`, `basic_event`, `basic_servant`, `nice_item`, `nice_item_lang_en`; NA: `nice_trait`, `basic_equip`, `nice_item`, `basic_event`) and keeps the previous region baseline if any export still has `Last-Modified < /info timestamp`, preventing `push` runs during Atlas export rebuild lag from poisoning `.ci-baselines/data_version.txt`. A HEAD probe that fails outright (connection error / non-200) is fail-closed — treated as not ready so a transient error never commits a premature baseline — while a `200` carrying no `Last-Modified` header counts as ready so it cannot deadlock CI. When `/info` hashes match, `--check-shop` inspects `.ci-baselines/shop_probe.json` (`nextTransitionAt` window rollovers and ETag-conditional quest drop checks). Any network or parse failure fails open (`CHECK=UNKNOWN`). `workflow_dispatch` runs add `--wait-exports 180` (`deploy.yml:64-69`) so a dispatched run waits up to 180s for the changed region's exports to settle rather than failing the gate on export rebuild lag.
2. **`DO_WORK` and `DEPLOY` gates**: Non-forced `workflow_dispatch` runs reporting `CHECK=UNCHANGED` stop green immediately. `push`, `force_sync: true` (`--force`), and `force_deploy: true` (cached-data redeploy, no `--force`) always proceed.
3. **ETag revalidation & settled cache (`sync_atlas_data.py`)**: Invoked with `python3 -u` for live per-phase logging, the sync script uses `PoliteRateLimiter` (0.1s delay, ~8 req/s) and ETag conditional GETs (`304 Not Modified` = ~0 bytes) over `.cache/atlas/`. Static `nice_equip_*.json` and settled JP events (`finishedAt + 7 days < now`) read from on-disk cache via `_read_settled_cache()` without HTTP requests unless `--force` is passed.
   - **Shop-stage efficiency (`2026-12-10`)**: `fetch_url()` keeps HTTP/1.1 connections alive through a stdlib pool in `scripts/atlas_http.py` (`_ConnectionPool` keyed by `(scheme, host, port)`, `close_all_connections()`), and `_use_keepalive_pool()` bypasses that pool whenever `urllib.request.urlopen` is monkeypatched or a proxy env var is set; a connection returns to the pool only after its response body was fully drained (or read to the `max_bytes` cap, which closes it), and an idle socket the CDN closed during the TLS handshake (`ssl.SSLEOFError`) reconnects once on the first attempt instead of burning a retry sleep.
   - **No redundant shop reads**: the event-shop stage prefetches all five regions' `basic_event.json`, answers `_equip_detail` / `_costume_detail_id` / `_servant_lore_map` from the already-parsed bulk exports in `_json_mem_cache` (no per-id `/nice/JP/equip/{id}` or `/nice/JP/servant/{id}` request, no 195 MB re-read), dedupes concurrent `_event_detail` / `_collect_farm_quests` reads through inflight `threading.Event` waiters (a 404 caches an empty detail under the same lock that wakes them; any other failure leaves the memo empty so the waiters retry), and tests the open events' farm eligibility in parallel. `_latest_past_farm_event()` stays sequential, so its newest-first short-circuit and `FARM_FALLBACK_SCAN_CAP` scan counts are unchanged.
   - **Stage overlap**: `sync_event_shop()` runs in a daemon thread alongside the servant/CE stages, so a fatal Stage 1–2 error aborts the run instead of waiting for the shop sync to finish. That failure also sets an `abort_event` that stops the shop stage before any icon download or `event_shop.js` / `shop_probe.json` write, so an aborted run publishes nothing; `--dry-run`, `--ids`, `--skip-event-shop` and all-stages-skipped runs stay sequential so log order and dry-run output are unchanged.
   - **Servant-info incremental fingerprints**: `compute_servant_input_fingerprint()` hashes the servant, its transform partner, its bond equips and every inner skill its payload resolves — recorded through the same lookup the payload build uses, so an inner-skill edit on the API re-exports the servant instead of being skipped as "unchanged".
4. **Full regeneration over incremental drift (`2026-10-20` decision)**: CI wipes `src/scripts/data/*.js` before syncing rather than caching it to run `revalidate_servant_traits()` incrementally. Full regeneration takes only seconds on warm JSON/image caches and eliminates the risk of stale servant traits persisting across missed drift checks.
5. **Post-sync data-hash gate**: CI runs `python3 scripts/check_data_version.py --data-hash` (`compute_data_hash()`) over the five generated `.js` files plus `public/servant_info/*.json` against `.ci-baselines/data_hash.txt`. `_normalize_event_shop_js()` strips volatile `sampleRuns` and `dropExpected`, and `_drops_digest()` hashes `(objectId, num)` pairs only so community drop-rate/run-count jitter never triggers spurious builds or shop-probe false positives. Non-forced scheduled/dispatched runs skip Astro build and Pages deploy when `DATA_DIRTY != 'true'`.
6. **Least-privilege CI permissions**: The workflow's top-level `permissions:` is `contents: read` only; `pages: write` and `id-token: write` are granted solely on the `deploy` job, so the build, sync, and self-test jobs cannot publish pages or mint OIDC tokens.

## `.ci-baselines/` and Split `actions/cache@v6` Design

In October 2026 (CI runs #58–#61), storing `data_version.txt` inside the `.cache/atlas/` asset cache caused an infinite `CHECK=CHANGED` loop because `actions/cache` **never re-saves an exact-key hit**, freezing the old baseline hash. The fix moved `data_version.txt`, `data_hash.txt`, and `shop_probe.json` into `.ci-baselines/`:

- **Run-scoped baseline round-trip**: `actions/cache/restore@v6` and `actions/cache/save@v6` use `key: fgo-version-baseline-${{ github.run_id }}-${{ github.run_attempt }}` with `restore-keys: fgo-version-baseline-`. Every run misses the primary key (allowing `save` after `Upload Pages artifact` when `push`, `CHECK == 'CHANGED'`, or `DATA_DIRTY == 'true'`), preventing failed builds from swallowing upstream updates.
- **Separated asset caches**: Because `actions/cache` hashes its `path:` list into its internal version, caches are isolated so script edits do not invalidate large image blobs:
  - `fgo-atlas-cache-*` (`public/servant_info/`, `src/scripts/data/`, keyed on sync/converter scripts + `data_version.txt`; also carries `public/servant_info_th/`)
  - `fgo-atlas-raw-v1-*` (`.cache/atlas/`)
  - `fgo-static-images-base-v3-*` (`public/servants/`, `public/craft_essences/`, `public/skill_icons/`, `public/event_shop/`)
  - `fgo-saint-graphs-base-v1-*` (`public/saint_graphs/`, fixed key on `runner.os` alone so Python edits never re-download portraits)
  - `fgo-buff-icons-base-v2-*` (`public/buff_icons/`)
- **Base + delta image caches**: each of the three image caches above is a fixed-key BASE blob (the bulk, saved once) plus a `data_version.txt`-hashed DELTA blob (`fgo-static-images-delta-v3-*`, `fgo-saint-graphs-delta-v1-*`, `fgo-buff-icons-delta-v2-*`, stored under `.cache/delta/`) holding only the files a sync added since its base was saved. `scripts/ci_cache_delta.py prepare` records the restored base file set and then hardlinks the restored delta over the working tree; `collect` stages the files added since the base (or, under `--force`, files newer than the manifest) back into the delta dir so the delta cache steps save just those, and the base blob is not re-saved on an exact-key hit at the Post step.
- **Version-suffix bump for code-added images**: an exact-key cache hit is never re-saved, so when a *code* change adds image files that the data version alone does not signal (the bond CE feature added 475 `public/craft_essences/*.webp` faces and 2 `public/buff_icons/*.webp` stems without an Atlas version bump), the `-vN-` suffix must be incremented. That makes the primary key miss once so the sync runs and re-saves the topped-up blob; the previous version stays in `restore-keys` so only the new files download. Without the bump the stale blob still reports `cache-hit: true`, the next run's `CHECK == 'UNCHANGED'` skip fires, and the new images 404 on the deployed site.

When `CHECK=UNCHANGED` and the sync-skip guard's seven cache hits all report a hit — the atlas data cache plus the static-images, saint-graphs, and buff-icons base **and** delta caches (`deploy.yml:228-235`) — `sync_atlas_data.py` is skipped entirely.

## Cron History & Schedule Removal

Originally configured as `*/10 * * * *`, GitHub throttled the 10-minute cron to 3–5 random fires/day (avg gap 5.8h), leading to four fixed UTC slots (`10 9,11,15,19 * * *` on `2026-11-11`). GitHub Actions `schedule` triggers were later removed from `.github/workflows/deploy.yml` in favor of external `workflow_dispatch` triggers carrying `run_label` and `force_sync`. A deploy that timed out after `build` saved its baselines is recovered with `force_deploy: true` (rebuild + redeploy from cached data) instead of an empty commit or a full `force_sync` re-sync.

## Lossless WebP Asset Fetching and Verification

- **Bordered-first rule**: Asset fetchers request `{base}_bordered.png` first and fall back to plain `.png` only when the error contains the exact phrase `"HTTP Error 404"` (preventing collisions with numeric IDs containing `404` such as `f_9404xxx`). Non-404 errors abort without writing partial files.
- **Incremental repair**: `_nonempty_file()` skips valid existing images while repairing missing or 0-byte files. Saint Graphs (`512×724`), skill icons, bordered faces/CEs (`142×155`), and event shop icons (`≤160px`) encode as WebP with `method=6` (`lossless=True` for lossless assets).
- **CI & local verification**:
  - `npm run data:validate` (`scripts/validate_data.js`) checks trait sorting, 16-int `bond_growth.js` tables, `servant_info` schema/no-external-URL invariants, and image existence.
  - `npm run check:build` (`scripts/check_build_output.js` against `scripts/build_baseline.json`) asserts chunk names, 25% byte floors, 3× byte ceilings, `<head>` marker order, raw vs normalised visible-text SHAs, and `.cefilter-subpanel` CSS rules. Its visible-text extractor strips comments and script/style bodies in a `do { … } while (text changed)` loop using `</script\b[^>]*>` / `</style\b[^>]*>` closing tags, so stripped input cannot reassemble the sequence it just removed (CodeQL `js/incomplete-multi-character-sanitization`, `js/bad-tag-filter`); the SHAs on well-formed Astro HTML are unchanged.
  - `self-test` job runs the 14 public `scripts/test_*.py` suites (`test_check_data_version.py`, `test_deploy_workflow.py`, `test_ci_cache_delta.py`, `test_drift.py`, `test_sync_event_shop.py`, `test_sync_event_shop_adversarial.py`, `test_image_webp_lossless.py`, `test_repro_action_versions.py`, `test_path_containment.py`, `test_cli_utils.py`, `test_sync_atlas_data_cli.py`, `test_atlas_http.py`, `test_servant_info_converter.py`, `test_converter_locale.py`) plus `node --test scripts/test_node_cli.js`, `npm run lint`, and `npm run format:check`. Those Node steps (and `npm ci`) set `PUPPETEER_SKIP_DOWNLOAD=true` so the Chromium download is skipped. `deploy` lists `needs: [build, self-test]` and requires `needs.self-test.result == 'success'`, so a red suite blocks the ship.

- **Atomic generated writes**: `scripts/sync_atlas_data.py` and `scripts/servant_info_converter/export_servant_info.py` write datasets through `atomic_write_text` (`<path>.tmp.<pid>` + flush + `os.replace`, cleaned up on error), and `scripts/split_data_chunks.js` writes each `public/data/` chunk with `atomicWriteFileSync` and writes `manifest.json` last, so an interrupted sync or build never publishes a half-written dataset. The split also unlinks stray `*.tmp.*` files in `public/data/` and `public/data/events/` so crashed temp files are never copied into `dist/`.
- **Deep validation & CI split skip**: `scripts/validate_data.js` now `JSON.parse`s the manifest and every split chunk (servants index/traits/bond-growth/event-index shapes, each `public/data/events/*.json`, plus CE `traits`/`traitGroups`/`bonus` type checks and registration of every CE trait ID in `TRAIT_DATA`) instead of trusting file presence, and recomputes `manifest.version` with `computeManifestVersion(...)` from the written chunks plus `public/servant_info/*.json`. `scripts/ensure_data.js` honours `FGO_SKIP_SPLIT=1`, which `deploy.yml` sets on the `Build` step so CI consumes the already-split `public/data/` chunks rather than re-splitting; it refuses to skip when `public/data/manifest.json` is missing or unreadable.
- **Versioned data fetches & storage backups**: `manifest.version` (served as `<html data-data-version>` and appended by `dataUrl()`) hashes `IMAGE_VERSION`, the four index chunks, every `public/data/events/*.json` and every `public/servant_info/*.json`, so a servant-info-only regeneration also busts the `?v=` cache key. All runtime JSON loaders — including `event-planner.js` and `servant-info-grid.js` — go through `fetchJsonWithRetry` (`data.js`), and each `localStorage` save removes its stale `<key>_corrupt_backup` after a successful write.

## Key Files & Gates

| Role                  | Target                                                                                                                                                                                                               |
| --------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| CI workflow & caches  | `.github/workflows/deploy.yml` (`DO_WORK`, `DEPLOY`, `run_label`, `force_sync`, `force_deploy`, `.ci-baselines/`)                                                                                                    |
| Version & hash gate   | `scripts/check_data_version.py` (`fetch_latest`, `decide`, `compute_data_hash`, `check_shop_probe`)                                                                                                                  |
| Data sync & bootstrap | `scripts/sync_atlas_data.py`, `scripts/ensure_data.js`, `scripts/validate_data.js`                                                                                                                                   |
| Build baseline gate   | `scripts/check_build_output.js`, `scripts/build_baseline.json`                                                                                                                                                       |
| Public CI tests       | `scripts/test_check_data_version.py`, `scripts/test_deploy_workflow.py`, `scripts/test_drift.py`, `scripts/test_sync_event_shop*.py`, `scripts/test_image_webp_lossless.py`, `scripts/test_repro_action_versions.py` |

## See Also

- [[atlas-academy-fetch-reference|Atlas Academy Fetch Reference]] ([Atlas Academy Fetch Reference](../references/atlas-academy-fetch-reference.md)) — endpoints, `sync_atlas_data.py` CLI flags, and asset naming rules
- [[data-schemas-and-traits|Data Schemas and Traits]] ([Data Schemas and Traits](../references/data-schemas-and-traits.md)) — generated JS/JSON shapes validated by `validate_data.js`
- [[architecture-and-bundling|Architecture and Bundling]] ([Architecture and Bundling](../concepts/architecture-and-bundling.md)) — Astro build chunks and `check_build_output.js` context

## Sources

- [Data Schemas and Trait Rules](../../raw/notes/2026-11-24-legacy-data-rules.md) — zero-commit directories, settled cache, and image encoding rules
- [Atlas Academy Data Fetch and Sync Guideline](../../raw/notes/2026-11-24-legacy-fetch-data-guideline.md) — rate limiter, ETag sync, and event shop sync pipeline
- [CLAUDE.md Project Guide](../../raw/notes/2026-11-24-legacy-claude-md.md) — CI workflow gates, cache IDs, and Python self-test suite list
- [Archive Plan: Atlas Data Version Gate](../../raw/notes/archive/2026-10-20-atlas-version-gate.md) — original `/info` gate design and fail-open contract
- [Archive Plan: CI Comments Fix and Data-File Drift Path](../../raw/notes/archive/2026-10-20-ci-drift-path-and-comments.md) — decision to keep full regeneration over incremental CI drift caching
- [Archive Plan: JP+NA Version Gate](../../raw/notes/archive/2026-10-20-jp-na-version-gate.md) — extension of `/info` check to both JP and NA hashes
- [Archive Plan: Atlas Baseline Cache Fix](../../raw/notes/archive/2026-10-21-atlas-baseline-cache-fix.md) — root cause of exact-key cache freeze and `.ci-baselines/` fix
- [Plan: Fixed-Slot Atlas Data-Poll Schedule](../../raw/notes/plans/2026-11-11-atlas-cron-slots.md) — rationale and UTC/ICT/JST mapping for `10 9,11,15,19 * * *`
