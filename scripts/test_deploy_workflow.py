"""Self-check for the /info gate wiring in .github/workflows/deploy.yml.

Run: python3 scripts/test_deploy_workflow.py
Pins scenarios of the build job (DO_WORK/DEPLOY gates):
  1. idle dispatch, no force (CHECK=UNCHANGED)      -> only the decide step may run after the version check
  2. dispatch, no force, CHECK=CHANGED, data dirty  -> sync through upload all run
  3. dispatch, no force, CHECK=CHANGED, data clean  -> sync + hash check run, build/upload skip
  4. push (CHECK=UNCHANGED, all caches hit)         -> sync-only steps skip; build/upload run
  4b. push (CHECK=UNCHANGED, cache miss)            -> no step after the check may be blocked
  5. workflow_dispatch, force_sync (CHECK=CHANGED)  -> every step after the check runs
  5b. workflow_dispatch, force_deploy (CHECK=UNCHANGED, cached data) -> build/upload still run, sync-only steps skip
  6. generated data dir is cached and not wiped; asset-cache key hashes sync_atlas_data.py (structural)
  7. self-test job runs all suites on push only (skips idle/data-only dispatch runs) (structural)
  8. baselines persist across asset-cache hits via a run-scoped
     cache/restore + cache/save pair (structural)
  9. trigger pin (structural): triggers are push [main] and workflow_dispatch
     (no schedule), with force_sync boolean-default-false intact
  10. deploy job needs both build and self-test, never uses always(), and allows skipped self-test only off push (structural)
  11. force_deploy boolean-default-false input and cancel-in-progress: false (structural)
  12. every *_delta_cache primary key hashes scripts/sync_atlas_data.py (plus its sibling
      scripts) alongside data_version.txt, with a versionless restore-keys prefix, so a
      sync-script edit that adds images without a version bump still rotates the delta key
      instead of desyncing from atlas_cache (structural)
  13. Build step stages heavy static image dirs out of public/ before npm run build, restores
      them via EXIT trap, and hardlinks them into dist/ (structural)
"""

import os
import unittest

import yaml

WF = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", ".github", "workflows", "deploy.yml")

VARS = {
    "steps.do_work.outputs.DO_WORK": "W",
    "steps.need_sync.outputs.NEED_SYNC": "S",
    "steps.data_change.outputs.DEPLOY": "P",
    "steps.data_change.outputs.DATA_DIRTY": "D",
    "steps.data_version.outputs.CHECK": "C",
    "github.event_name": "G",
}

MARKER = "Decide whether to do work"

SYNC_ONLY_STEPS = (
    "Restore Atlas Raw API Cache",
    "Set up Python",
    "Install Python dependencies",
    "Sync latest game data from Atlas Academy",
    "Collect image deltas",
)


def would_run(cond, G, C, D, W, P, S="false"):
    """Evaluate a step's `if` (or 'true' when absent) for a scenario. Conditions only use ==/!=, &&, ||, literals."""
    if not cond:
        return True
    expr = cond
    for key, var in sorted(VARS.items(), key=len, reverse=True):
        expr = expr.replace(key, var)
    expr = expr.replace("&&", " and ").replace("||", " or ")
    return bool(eval(expr, {"__builtins__": {}}, {"G": G, "C": C, "D": D, "W": W, "P": P, "S": S}))


def steps_after_check():
    spec = yaml.safe_load(open(os.path.normpath(WF), encoding="utf-8"))
    steps = spec["jobs"]["build"]["steps"]
    idx = next(i for i, s in enumerate(steps) if s.get("name") == "Check Atlas data version")
    return [(s.get("name") or s.get("uses", "?"), s.get("if")) for s in steps[idx + 1 :]]


def scenario_values(G, C, F, D, FD="false", all_caches_hit=True):
    """Derive W (DO_WORK), P (DEPLOY), and S (NEED_SYNC) exactly as the workflow's bash computes them."""
    W = "true" if (G == "push" or C != "UNCHANGED" or FD == "true") else "false"
    P = "true" if (G == "push" or F == "true" or FD == "true" or D == "true") else "false"
    S = "true" if (W == "true" and (C != "UNCHANGED" or not all_caches_hit)) else "false"
    return W, P, S


def trigger_pin(spec):
    """Pin the trigger set on a parsed workflow spec (push + workflow_dispatch, no schedule).

    Takes the spec as an argument so a mutation harness can feed a doctored copy.
    """
    # PyYAML gotcha: bare `on:` parses as boolean key True, not the string "on".
    on = spec.get("on", spec.get(True))
    assert on is not None and "schedule" not in on and set(on) == {"push", "workflow_dispatch"}, (
        f"trigger set drifted: {sorted(map(str, on or {}))}"
    )
    assert on["push"]["branches"] == ["main"], f"push branches drifted: {on['push']['branches']!r}"
    inputs = on["workflow_dispatch"].get("inputs", {})
    force = inputs.get("force_sync")
    assert force is not None, "force_sync input removed"
    assert force.get("type") == "boolean", f"force_sync type drifted: {force!r}"
    assert force.get("default") is False, f"force_sync default drifted: {force!r}"
    force_deploy = inputs.get("force_deploy")
    assert force_deploy is not None, "force_deploy input removed"
    assert force_deploy.get("type") == "boolean", f"force_deploy type drifted: {force_deploy!r}"
    assert force_deploy.get("default") is False, f"force_deploy default drifted: {force_deploy!r}"
    run_label = inputs.get("run_label")
    assert run_label is not None, "run_label input removed"
    assert run_label.get("type") == "string", f"run_label type drifted: {run_label!r}"
    assert run_label.get("default") == "", f"run_label default drifted: {run_label!r}"
    run_name = spec.get("run-name") or ""
    assert "inputs.run_label" in run_name, f"run-name must reference inputs.run_label: {run_name!r}"


def main():
    n = 0

    # 1. idle dispatch, no force: nothing after the check runs except the marker
    W, P, S = scenario_values("workflow_dispatch", "UNCHANGED", "false", "")
    for name, cond in steps_after_check():
        if name == MARKER:
            continue
        assert not would_run(cond, "workflow_dispatch", "UNCHANGED", "", W, P, S), f"step {name!r} would run on an idle dispatch run: if={cond!r}"
    n += 1

    # 2. dispatch, no force, data changed, data dirty: sync through upload must all run
    W, P, S = scenario_values("workflow_dispatch", "CHANGED", "false", "true")
    for name in (
        "Restore Atlas Raw API Cache",
        "Set up Python",
        "Install Python dependencies",
        "Prepare image delta overlay",
        "Sync latest game data from Atlas Academy",
        "Collect image deltas",
        "Check if generated data changed",
        "Split static data chunks",
        "Validate data integrity",
        "Build",
        "Check build output",
        "Verify build outputs",
        "Upload Pages artifact",
    ):
        cond = next(c for nm, c in steps_after_check() if nm == name)
        assert would_run(cond, "workflow_dispatch", "CHANGED", "true", W, P, S), f"step {name!r} is blocked when data changed and dirty"
    n += 1

    # 3. dispatch, no force, data changed, data clean: sync + hash check run, node setup/install/build/upload skip
    W, P, S = scenario_values("workflow_dispatch", "CHANGED", "false", "false")
    for name, cond in steps_after_check():
        if name in (
            "Set up Node.js",
            "Install Node dependencies",
            "Split static data chunks",
            "Validate data integrity",
            "Build",
            "Check build output",
            "Verify build outputs",
            "Upload Pages artifact",
        ):
            assert not would_run(cond, "workflow_dispatch", "CHANGED", "false", W, P, S), f"step {name!r} should skip when generated data is clean: if={cond!r}"
        else:
            assert would_run(cond, "workflow_dispatch", "CHANGED", "false", W, P, S), f"step {name!r} should run when data changed (clean): if={cond!r}"
    n += 1

    # 4. push with CHECK=UNCHANGED and all 7 data/image caches hit: sync-only steps skip,
    #    while delta overlay, hash check, build, upload, and baseline save all run
    W, P, S = scenario_values("push", "UNCHANGED", "false", "false", all_caches_hit=True)
    for name, cond in steps_after_check():
        if name == MARKER:
            continue
        if name in SYNC_ONLY_STEPS:
            assert not would_run(cond, "push", "UNCHANGED", "false", W, P, S), f"sync-only step {name!r} should skip on cache-hit push: if={cond!r}"
        else:
            assert would_run(cond, "push", "UNCHANGED", "false", W, P, S), f"step {name!r} is blocked on a cache-hit push: if={cond!r}"
    n += 1

    # 4b. push with a cache miss (e.g. sync script edited): nothing after the check is blocked
    W, P, S = scenario_values("push", "UNCHANGED", "false", "false", all_caches_hit=False)
    for name, cond in steps_after_check():
        if name == MARKER:
            continue
        assert would_run(cond, "push", "UNCHANGED", "false", W, P, S), f"step {name!r} is blocked on a cache-miss push: if={cond!r}"
    n += 1

    # 5. manual dispatch with force_sync: the check step passes --force, so real
    #    CI yields CHECK=CHANGED even when both hashes match — model that; every
    #    step after the check must run
    W, P, S = scenario_values("workflow_dispatch", "CHANGED", "true", "false")
    for name, cond in steps_after_check():
        if name == MARKER:
            continue
        assert would_run(cond, "workflow_dispatch", "CHANGED", "false", W, P, S), f"step {name!r} is blocked on a forced dispatch: if={cond!r}"
    n += 1

    # 5b. manual dispatch with force_deploy: cached Atlas data is reused (sync-only
    #     steps skip when all 7 caches hit), yet overlay -> build -> upload must run.
    W, P, S = scenario_values("workflow_dispatch", "UNCHANGED", "false", "false", FD="true", all_caches_hit=True)
    for name in SYNC_ONLY_STEPS:
        cond = next(c for nm, c in steps_after_check() if nm == name)
        assert not would_run(cond, "workflow_dispatch", "UNCHANGED", "false", W, P, S), f"sync-only step {name!r} should skip on cache-hit force_deploy"
    for name in (
        "Prepare image delta overlay",
        "Check if generated data changed",
        "Split static data chunks",
        "Validate data integrity",
        "Build",
        "Check build output",
        "Verify build outputs",
        "Upload Pages artifact",
    ):
        cond = next(c for nm, c in steps_after_check() if nm == name)
        assert would_run(cond, "workflow_dispatch", "UNCHANGED", "false", W, P, S), f"step {name!r} is blocked on a force_deploy dispatch: if={cond!r}"
    n += 1

    # 7. generated data dir is cached and NOT wiped, so the targeted drift path
    #    (revalidate_servant_traits) runs in CI instead of a full regen; asset cache
    #    runs only when DO_WORK is true, hashes both sync scripts + version baseline,
    #    data_version checks active shop state (--check-shop), and data-hash covers all 5 data files
    spec = yaml.safe_load(open(os.path.normpath(WF), encoding="utf-8"))
    steps = spec["jobs"]["build"]["steps"]
    cache_step = next(s for s in steps if s.get("name") == "Restore Atlas Data & Asset Cache")
    cache_path = cache_step["with"]["path"]
    cache_key = cache_step["with"]["key"]
    sync_step = next(s for s in steps if s.get("name") == "Sync latest game data from Atlas Academy")
    sync_run = sync_step["run"]
    sync_env = " ".join(str(v) for v in (sync_step.get("env") or {}).values())
    assert "src/scripts/data/" in cache_path, "data dir not in cache path"
    assert "public/servant_info/" in cache_path, "EN servant_info dir not in cache path"
    assert "public/servant_info_th/" in cache_path, "TH servant_info dir not in cache path"
    assert ".cache/atlas/" not in cache_path, ".cache/atlas/ must not share the script-hashed cache"
    for static_img_dir in ("public/servants/", "public/craft_essences/", "public/skill_icons/", "public/event_shop/"):
        assert static_img_dir not in cache_path, f"{static_img_dir} must not share the script-hashed cache"
    raw_cache_step = next(s for s in steps if s.get("name") == "Restore Atlas Raw API Cache")
    raw_cache_path = raw_cache_step["with"]["path"]
    raw_cache_key = raw_cache_step["with"]["key"]
    assert ".cache/atlas/" in raw_cache_path, ".cache/atlas/ missing from raw API cache"
    assert raw_cache_step.get("if") == "steps.need_sync.outputs.NEED_SYNC == 'true'", "raw API cache restore must gate on NEED_SYNC"
    assert "data_version.txt" in raw_cache_key, "raw API cache key must hash .ci-baselines/data_version.txt"
    assert "sync_atlas_data.py" not in raw_cache_key, "raw API cache key must not hash sync_atlas_data.py"
    assert "fetch_bordered_ces.py" not in raw_cache_key, "raw API cache key must not hash fetch_bordered_ces.py"
    img_cache_step = next(s for s in steps if s.get("name") == "Restore Static Image Cache")
    img_cache_path = img_cache_step["with"]["path"]
    img_cache_key = img_cache_step["with"]["key"]
    img_restore_keys = img_cache_step["with"].get("restore-keys") or ""
    for static_img_dir in ("public/servants/", "public/craft_essences/", "public/skill_icons/", "public/event_shop/"):
        assert static_img_dir in img_cache_path, f"{static_img_dir} missing from static image cache"
    assert img_cache_step.get("if") == "steps.do_work.outputs.DO_WORK == 'true'", "static image cache restore must skip on idle runs"
    assert img_cache_key.startswith("fgo-static-images-base-v3-"), "static image BASE cache key must use the fixed base-v3 prefix"
    assert "data_version.txt" not in img_cache_key, "static image BASE cache key must be fixed (no data_version.txt)"
    assert "sync_atlas_data.py" not in img_cache_key, "static image BASE cache key must not hash sync_atlas_data.py"
    assert "fetch_bordered_ces.py" not in img_cache_key, "static image BASE cache key must not hash fetch_bordered_ces.py"
    assert "fgo-static-images-v3-${{ runner.os }}-" in img_restore_keys, "static image restore-keys must include the v3 legacy prefix"
    assert "fgo-static-images-v2-${{ runner.os }}-" in img_restore_keys, "static image restore-keys must fall back to v2"
    assert "fgo-static-images-v1-" not in img_restore_keys, "v1 restore-key cannot match v2 path-version hash"
    sg_cache_step = next(s for s in steps if s.get("name") == "Restore Saint Graph Cache")
    sg_cache_key = sg_cache_step["with"]["key"]
    sg_restore_keys = sg_cache_step["with"].get("restore-keys") or ""
    assert sg_cache_step.get("if") == "steps.do_work.outputs.DO_WORK == 'true'", "saint graph cache restore must skip on idle runs"
    assert sg_cache_key.startswith("fgo-saint-graphs-base-v1-"), "saint graph BASE cache key must use the fixed base-v1 prefix"
    assert "data_version.txt" not in sg_cache_key, "saint graph BASE cache key must be fixed (no data_version.txt)"
    assert "fgo-saint-graphs-v1-${{ runner.os }}-" in sg_restore_keys, "saint graph restore-keys must include the legacy v1 prefix"
    buff_cache_step = next(s for s in steps if s.get("name") == "Restore Buff Icon Cache")
    assert cache_step.get("id") == "atlas_cache", "Restore Atlas Data & Asset Cache must set id: atlas_cache"
    assert img_cache_step.get("id") == "static_img_cache", "Restore Static Image Cache must set id: static_img_cache"
    assert sg_cache_step.get("id") == "saint_graph_cache", "Restore Saint Graph Cache must set id: saint_graph_cache"
    assert buff_cache_step.get("id") == "buff_icon_cache", "Restore Buff Icon Cache must set id: buff_icon_cache"
    assert "public/buff_icons/" in buff_cache_step["with"]["path"], "public/buff_icons/ missing from buff icon cache"
    buff_key = buff_cache_step["with"]["key"]
    buff_restore_keys = buff_cache_step["with"].get("restore-keys") or ""
    assert buff_key.startswith("fgo-buff-icons-base-v2-"), "buff icon BASE cache key must use the fixed base-v2 prefix"
    assert "data_version.txt" not in buff_key, "buff icon BASE cache key must be fixed (no data_version.txt)"
    assert "fgo-buff-icons-v2-${{ runner.os }}-" in buff_restore_keys, "buff icon restore-keys must include the v2 legacy prefix"
    assert "fgo-buff-icons-v1-${{ runner.os }}-" in buff_restore_keys, "buff icon restore-keys must fall back to v1"

    # Delta caches: hold only the files added since the base was saved. Keyed on the sync
    # scripts AND the data version -- a script edit that adds images without a version bump
    # must miss the exact key, or actions/cache drops the freshly collected delta while the
    # script-keyed atlas_cache saves the matching JS, so the next code-only push (sync
    # skipped) fails validate_data.js on the missing images. restore-keys stay a bare
    # versionless prefix so every prior delta file keeps carrying forward.
    for delta_name, delta_prefix, delta_path, delta_scripts in (
        (
            "Restore Static Image Delta Cache",
            "fgo-static-images-delta-v3-",
            ".cache/delta/static_images/",
            ("scripts/sync_atlas_data.py", "scripts/fetch_bordered_ces.py"),
        ),
        (
            "Restore Saint Graph Delta Cache",
            "fgo-saint-graphs-delta-v1-",
            ".cache/delta/saint_graphs/",
            ("scripts/sync_atlas_data.py",),
        ),
        (
            "Restore Buff Icon Delta Cache",
            "fgo-buff-icons-delta-v2-",
            ".cache/delta/buff_icons/",
            ("scripts/sync_atlas_data.py", "scripts/servant_info_converter/*.py"),
        ),
    ):
        delta_step = next(s for s in steps if s.get("name") == delta_name)
        assert delta_step.get("if") == "steps.do_work.outputs.DO_WORK == 'true'", f"{delta_name} must skip on idle runs"
        assert delta_step["with"]["path"] == delta_path, f"{delta_name} path drifted: {delta_step['with']['path']!r}"
        delta_key = delta_step["with"]["key"]
        assert delta_key.startswith(delta_prefix), f"{delta_name} key must use the {delta_prefix} prefix"
        assert "data_version.txt" in delta_key, f"{delta_name} key must hash .ci-baselines/data_version.txt"
        assert "scripts/sync_atlas_data.py" in delta_key, f"{delta_name} key must hash scripts/sync_atlas_data.py"
        for script in delta_scripts:
            assert script in delta_key, f"{delta_name} key must hash {script}"
        # Script hashes precede the version hash, so a script edit rotates the primary key
        # even when data_version.txt is byte-identical.
        assert delta_key.index("scripts/") < delta_key.index("data_version.txt"), (
            f"{delta_name} key must hash the sync scripts before the data version"
        )
        assert "data_version.txt" not in (delta_step["with"].get("restore-keys") or ""), (
            f"{delta_name} restore-keys must stay a versionless prefix (always carries forward)"
        )
        assert (delta_step["with"].get("restore-keys") or "") == f"{delta_prefix}${{{{ runner.os }}}}-", (
            f"{delta_name} restore-keys drifted: {delta_step['with'].get('restore-keys')!r}"
        )

    need_sync_step = next(s for s in steps if s.get("name") == "Decide whether to sync")
    need_sync_run = need_sync_step["run"]
    need_sync_env = " ".join(str(v) for v in (need_sync_step.get("env") or {}).values())
    assert need_sync_step.get("id") == "need_sync", "Decide whether to sync must set id: need_sync"
    assert need_sync_step.get("if") == "steps.do_work.outputs.DO_WORK == 'true'", "Decide whether to sync must gate on DO_WORK"
    for guard in (
        "steps.data_version.outputs.CHECK",
        "steps.atlas_cache.outputs.cache-hit",
        "steps.static_img_cache.outputs.cache-hit",
        "steps.static_img_delta_cache.outputs.cache-hit",
        "steps.saint_graph_cache.outputs.cache-hit",
        "steps.saint_graph_delta_cache.outputs.cache-hit",
        "steps.buff_icon_cache.outputs.cache-hit",
        "steps.buff_icon_delta_cache.outputs.cache-hit",
    ):
        assert guard in need_sync_run or guard in need_sync_env, f"need_sync guard missing {guard}"
    for sync_only_name in SYNC_ONLY_STEPS:
        step_obj = next(s for s in steps if s.get("name") == sync_only_name)
        assert step_obj.get("if") == "steps.need_sync.outputs.NEED_SYNC == 'true'", (
            f"{sync_only_name} must gate on NEED_SYNC: if={step_obj.get('if')!r}"
        )
    assert "rm -f" not in sync_run, "sync still wipes generated data"
    assert cache_step.get("if") == "steps.do_work.outputs.DO_WORK == 'true'", "asset cache restore must skip on idle runs"
    assert "sync_atlas_data.py" in cache_key, "cache key must hash sync_atlas_data.py"
    assert "fetch_bordered_ces.py" in cache_key, "cache key must hash fetch_bordered_ces.py"
    assert "locales/**/*.json" in cache_key, "cache key must hash converter locale JSONs"
    assert "data_version.txt" in cache_key, "cache key must hash .ci-baselines/data_version.txt"
    step_names = [s.get("name") for s in steps]
    assert step_names.index("Restore Buff Icon Delta Cache") < step_names.index(
        "Decide whether to sync"
    ), "need_sync must run after all 7 data/image cache restores"
    assert step_names.index("Decide whether to sync") < step_names.index(
        "Restore Atlas Raw API Cache"
    ), "raw API cache restore must run after need_sync"
    assert step_names.index("Prepare image delta overlay") < step_names.index(
        "Sync latest game data from Atlas Academy"
    ), "delta overlay must run before the sync"
    assert step_names.index("Sync latest game data from Atlas Academy") < step_names.index(
        "Collect image deltas"
    ), "delta collect must run after the sync"
    assert step_names.index("Collect image deltas") < step_names.index(
        "Check if generated data changed"
    ), "delta collect must run before the data-change check"
    check_step = next(s for s in steps if s.get("name") == "Check Atlas data version")
    check_run = check_step["run"]
    check_env = " ".join(str(v) for v in (check_step.get("env") or {}).values())
    assert "--check-shop" in check_run, "Check Atlas data version must pass --check-shop"
    assert "--wait-exports 1800" in check_run, "Check Atlas data version must pass --wait-exports 1800"
    assert "--wait-interval 15" in check_run, "Check Atlas data version must pass --wait-interval 15"
    assert "--fail-on-wait-timeout" in check_run, "Check Atlas data version must pass --fail-on-wait-timeout"
    assert "force_deploy" in check_env and "FORCE_DEPLOY" in check_run, (
        "Check Atlas data version must skip export wait on force_deploy"
    )
    cat_run = next(s for s in steps if s.get("name") == "Check if generated data changed")["run"]
    assert "check_data_version.py --data-hash" in cat_run, "data-hash step must invoke check_data_version.py --data-hash"
    # force_deploy must not force a re-sync: the sync step's `--force` flag stays
    # gated on force_sync only (FORCE_SYNC), never on force_deploy.
    assert "force_sync" in sync_env, "sync step must still read force_sync for --force"
    assert "force_deploy" not in sync_env, "sync step must not read force_deploy (it would force a full re-sync)"
    n += 1

    # 7. self-test job runs all suites on push only (skips idle/data-only dispatch runs)
    assert "self-test" in spec["jobs"], "self-test job missing from deploy.yml"
    st = spec["jobs"]["self-test"]
    assert st.get("if") == "github.event_name == 'push'", f"self-test should be push-only: {st.get('if')!r}"
    st_runs = " ".join(s["run"] for s in st["steps"] if s.get("run"))
    assert "Pillow" in st_runs, "self-test job must install Pillow"
    assert "npm run lint" in st_runs, "self-test job must run npm run lint"
    assert "npm run format:check" in st_runs, "self-test job must run npm run format:check"
    assert "npm run check" in st_runs, "self-test job must run npm run check"
    # The job stays offline: it stubs the missing generated dataset instead of syncing
    # it, and leaves the Svelte 5 unit suite (tests-core, develop-only) out of CI.
    assert "src/scripts/data/" in st_runs, "self-test job must stub the generated dataset path"
    assert "ensure_data" not in st_runs, "self-test job must not sync generated data"
    assert "test:core" not in st_runs, "self-test job must not run the develop-only vitest suite"
    for script in (
        "test_check_data_version.py",
        "test_deploy_workflow.py",
        "test_ci_cache_delta.py",
        "test_drift.py",
        "test_sync_event_shop.py",
        "test_sync_event_shop_adversarial.py",
        "test_image_webp_lossless.py",
        "test_repro_action_versions.py",
        "test_path_containment.py",
        "test_cli_utils.py",
        "test_sync_atlas_data_cli.py",
        "test_atlas_http.py",
        "test_servant_info_converter.py",
        "test_converter_locale.py",
    ):
        assert script in st_runs, f"self-test job does not run {script}"
    assert "test_node_cli.js" in st_runs, "self-test job does not run scripts/test_node_cli.js"
    n += 1

    # 8. deploy is gated on both build and self-test; never an always() escape;
    #    allows skipped self-test only when event is not push
    deploy = spec["jobs"]["deploy"]
    needs = deploy["needs"]
    needs = [needs] if isinstance(needs, str) else needs
    assert "build" in needs and "self-test" in needs, f"deploy.needs must include build and self-test: {needs!r}"
    deploy_if = deploy.get("if") or ""
    assert "always()" not in deploy_if, f"deploy.if must not use always(): {deploy_if!r}"
    assert "!failure() && !cancelled()" in deploy_if, f"deploy.if must guard against failure/cancel when self-test skips: {deploy_if!r}"
    assert "github.event_name != 'push' && needs.self-test.result == 'skipped'" in deploy_if, (
        f"deploy.if must allow skipped self-test only off push: {deploy_if!r}"
    )
    n += 1

    # 9. the two baseline files live in .ci-baselines/ under their own
    #    run-scoped cache: the github.run_id key makes every run a primary-key
    #    miss (so cache/save always writes the newest state — a hit on the
    #    script-keyed asset blob freezes anything inside it) and restore-keys
    #    fetches it. The asset blob must no longer carry or key off them.
    restores = [s for s in steps if str(s.get("uses", "")).startswith("actions/cache/restore")]
    saves = [s for s in steps if str(s.get("uses", "")).startswith("actions/cache/save")]
    assert len(restores) == 1, "expected exactly one actions/cache/restore step"
    assert len(saves) == 1, "expected exactly one actions/cache/save step"
    rb, sv = restores[0], saves[0]
    assert "github.run_id" in rb["with"]["key"], "baseline cache key must be run-scoped"
    assert rb["with"]["restore-keys"] == "fgo-version-baseline-", "restore-keys must point at the newest baseline"
    assert sv["with"]["key"] == rb["with"]["key"], "save must reuse the run's primary key"
    assert rb["with"]["path"] == sv["with"]["path"] == ".ci-baselines/", "baselines must live in .ci-baselines/"
    assert ".ci-baselines" not in cache_path, "asset blob must not carry the baselines"
    assert "check_data_version.py" not in cache_key, "asset cache key must not hash the gate script"
    data_change_run = next(s for s in steps if s.get("name") == "Check if generated data changed")["run"]
    assert 'HASH_FILE=".ci-baselines/data_hash.txt"' in data_change_run, "data-hash baseline moved to .ci-baselines"
    names = [s.get("name") for s in steps]
    assert names.index("Restore version baselines") < names.index("Check Atlas data version"), "baselines must restore before the gate reads them"
    assert names.index("Check if generated data changed") < names.index("Save version baselines"), "save must run after both baseline writers"
    assert names.index("Split static data chunks") < names.index("Validate data integrity"), "split_data_chunks must run before validate_data.js"
    assert names.index("Validate data integrity") < names.index("Build"), "validate_data.js must run before Build"
    split_run = next(s for s in steps if s.get("name") == "Split static data chunks")["run"]
    assert "scripts/split_data_chunks.js" in split_run, "Split static data chunks must invoke scripts/split_data_chunks.js"
    n += 1

    # 9. trigger pin: push [main] and workflow_dispatch (no schedule), force_sync intact
    trigger_pin(spec)
    n += 1

    # 11. concurrency pin: cancelling an in-flight run mid actions/deploy-pages can
    #     orphan an in_progress Pages deployment, so cancel-in-progress stays false
    #     (manual redeploys are the force_deploy input instead).
    concurrency = spec.get("concurrency") or {}
    assert concurrency.get("group") == "pages", f"concurrency group drifted: {concurrency!r}"
    assert concurrency.get("cancel-in-progress") is False, (
        "cancel-in-progress must be false (a mid-deploy cancel orphans Pages deployments)"
    )
    n += 1

    # 13. Build step stages heavy static image dirs out of public/ before npm run build
    #     (avoiding a 1.6 GB double-copy), restores them on EXIT, and hardlinks into dist/.
    build_run = next(s for s in steps if s.get("name") == "Build")["run"]
    assert "trap restore_media EXIT" in build_run, "Build step must restore staged media dirs on EXIT"
    assert "cp -al" in build_run, "Build step must hardlink staged media dirs into dist/"
    for staged_dir in ("saint_graphs", "servants", "craft_essences", "event_shop"):
        assert staged_dir in build_run, f"Build step missing staged media dir {staged_dir}"
    for kept_dir in ("skill_icons", "buff_icons"):
        assert kept_dir not in build_run, f"Build step must not stage {kept_dir} (ensure_data.js checks it)"
    n += 1

    print(f"{n} tests passed")


class DeployWorkflowTests(unittest.TestCase):
    def test_deploy_workflow(self):
        main()


if __name__ == "__main__":
    main()
