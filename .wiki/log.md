# Wiki Activity Log

## [2026-11-24] init | Local project wiki initialized
## [2026-11-24] ingest | Losslessly ingested 22 legacy docs from .claude/ into raw/notes/ (8 core docs, 2 plans, 12 archive docs)
## [2026-11-24] compile | 22 raw sources -> 11 articles (3 concepts, 5 topics, 3 references) + rebuilt all indexes
## [2026-11-24] lint | 0 critical, 21 warnings (unresolvable deleted .claude/docs raw source refs), 0 suggestions, 11 info
## [2026-11-24] lint | 0 critical, 0 warnings, 0 suggestions, 11 info (PASS after migrating 22 raw/notes source labels)
## [2026-11-24] ingest | Losslessly ingested leftover .plans/event-shop-planner.plan.md into raw/notes/plans/2026-11-11-event-shop-planner.md and linked from event-shop-calculator.md
## [2026-11-24] lint | 0 critical, 0 warnings, 0 suggestions, 11 info (PASS after ingesting event-shop-planner plan)
## [2026-11-24] update | Optimized AGENTS.md/GEMINI.md direct wiki routing, synced recent Servant Info & CI commits, added Atlas JSON field map and key symbol tables
## [2026-11-24] update | Added Key Files/Symbols/Tests tables to Bond Calculator, Bond Gain CE, Event Shop, Zero-Commit Pipeline, and Architecture articles; updated deploy.yml schedule removal and .claude/CLAUDE.md routing
## [2026-11-24] update | Finished Key Files tables in security-and-dom-safety and code-style-and-conventions; synced Nov 24 era into project-history-and-decisions
## [2026-11-24] update | Added mandatory Finish Gate to AGENTS.md/.claude/CLAUDE.md and enforced .wiki/wiki/ sync check in tools/merge_code_only.sh (--no-wiki escape)
## [2026-12-11] update | deploy.yml: cancel-in-progress false (mid-deploy cancel orphaned Pages deployments), new force_deploy dispatch input forcing DO_WORK+DEPLOY from cached data without --force; pinned in test_deploy_workflow.py and zero-commit-data-pipeline.md
## [2026-12-11] update | Game Updates changelog ships as a 90-day multi-server modal: scripts/changelog_builder.py diffs a 90-day snapshot with cold-start backfill (Atlas NDJSON changes/JP.log first-appearance for new_servant/skill_upgrade/np_upgrade/new_ce, rank-up dedupe + base-entry gate, exact mstSvtCostume.openedAt Spiritron Dress dating, Bond Gain CE) and syncs all 5 servers' events via EVENT_SHOP_LOOKBACK_SECONDS (90d) with Gold-tier currency icons; .ci-baselines/changelog*.json + split_data_chunks.js restore baselines for code-only CI pushes; <html data-changelog-ts> zero-boot-fetch unread badge and a lazy filter-free changelog-modal.js (4 unified badges, server badges, 48px unrounded/uncropped thumbnails, costume face icons, cross-server selectEventByServer); Thai "Spiritron Dress(es)" standardised to ชุดวิญญาณ and "th" added to REQUIRED_CHUNKS in check_build_output.js; test_changelog_builder.py 62 pass, tests/changelog-modal.test.js 6 pass
