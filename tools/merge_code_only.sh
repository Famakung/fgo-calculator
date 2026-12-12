#!/usr/bin/env bash
# Merge a source branch into main carrying code only.
#
# The agent-doc tree (.claude/, .gemini/, .wiki/, AGENTS.md, GEMINI.md), tools/ (including
# this script, query_effect.py, verify_render.js, and test_*.js QA scripts), and
# the unit tests (tests/ plus tests-core/ and vitest.config.ts, which CI never runs
# either — deploy.yml's self-test job runs the Python self-checks plus lint, format
# and svelte-check, not the JS unit suites) are tracked on develop alone: a plain
# `git merge develop` would drag them onto the
# public branch. scripts/ is 100% public. This script runs the merge and drops
# those paths from the merge result before the commit, and keeps main's own
# .gitignore — its `.claude` and `tools/` lines are what hide the leftover files
# on disk, so the work tree stays clean.
#
# Usage: tools/merge_code_only.sh [--no-wiki] [--skip-tests] <commit_message>   # default source: develop
#        tools/merge_code_only.sh [--no-wiki] [--skip-tests] [source] <commit_message>
# Nothing is pushed — the script prints the push command when it is done.
# Before touching '$TARGET' the script runs `npm test` + `npm run lint` on the source
# branch (HEAD must be $SRC), unless --skip-tests or MERGE_CODE_ONLY_SKIP_TESTS=1.
set -euo pipefail

TARGET="main"
# develop-only paths; HIDDEN must stay a subset of '$TARGET's .gitignore entries.
# scripts/ stays 100% public (CI and npm run build depend on it).
HIDDEN_PATHS=(.claude .gemini .wiki AGENTS.md GEMINI.md tools tests tests-core vitest.config.ts)
SKIP_WIKI=0
SKIP_TESTS=0

while [ "$#" -gt 0 ]; do
  case "$1" in
    --no-wiki)
      SKIP_WIKI=1
      shift
      ;;
    --skip-tests)
      SKIP_TESTS=1
      shift
      ;;
    *)
      break
      ;;
  esac
done

cd "$(git rev-parse --show-toplevel)"

if [ "$#" -gt 2 ]; then
  echo "merge_code_only: too many arguments (got $#) — quote commit message if it contains spaces" >&2
  exit 1
fi

if [ "$#" -eq 1 ]; then
  if git rev-parse --verify --quiet "refs/heads/$1" >/dev/null; then
    SRC="$1"
    MSG=""
  else
    SRC="develop"
    MSG="$1"
  fi
elif [ "$#" -eq 2 ]; then
  SRC="$1"
  MSG="$2"
else
  SRC="develop"
  MSG=""
fi

if [ -z "${MSG//[[:space:]]/}" ]; then
  echo "merge_code_only: commit message required — describe what updated (e.g. 'feat(scope): ...'), do not use generic 'Merge branch develop'" >&2
  exit 1
fi

if [[ "$MSG" =~ ^[[:space:]]*[Mm]erge[[:space:]]+branch ]]; then
  echo "merge_code_only: commit message must describe what updated, not 'Merge branch ...'" >&2
  exit 1
fi

git rev-parse --verify --quiet "refs/heads/$SRC" >/dev/null || {
  echo "merge_code_only: no local branch '$SRC' — $0 must run in the clone that has it" >&2
  exit 1
}
[ -z "$(git status --porcelain --untracked-files=no)" ] || {
  echo "merge_code_only: working tree not clean — commit or stash first" >&2
  exit 1
}

if [ "$SKIP_WIKI" = 0 ]; then
  last_wiki="$(git log -n 1 --format=%H "$TARGET..$SRC" -- .wiki/wiki/)"
  check_base="${last_wiki:-$TARGET}"
  stale_code="$(git diff --name-only "$check_base..$SRC" -- src/ scripts/ .github/)"
  if [ -n "$stale_code" ]; then
    echo "merge_code_only: code changed in src/, scripts/, or .github/ after last .wiki/wiki/ sync — update the matching .wiki/wiki/ article and run 'llm-wiki lint --local', or pass --no-wiki" >&2
    exit 1
  fi
fi

if [ "$SKIP_TESTS" = 0 ] && [ "${MERGE_CODE_ONLY_SKIP_TESTS:-0}" != "1" ]; then
  current_branch="$(git rev-parse --abbrev-ref HEAD)"
  [ "$current_branch" = "$SRC" ] || {
    echo "merge_code_only: HEAD is '$current_branch', not '$SRC' — checkout '$SRC' before merging, or pass --skip-tests" >&2
    exit 1
  }
  echo "merge_code_only: running npm test + npm run lint on '$SRC' before merge…" >&2
  npm test
  npm run lint
fi

git checkout --quiet "$TARGET"

behind=0
git rev-parse --verify --quiet "origin/$TARGET" >/dev/null &&
  behind="$(git rev-list --count "HEAD..origin/$TARGET")"
[ "$behind" = 0 ] || {
  echo "merge_code_only: local '$TARGET' is $behind commit(s) behind origin/$TARGET — pull it first" >&2
  exit 1
}

ahead="$(git rev-list --count "$TARGET..$SRC")"
if [ "$ahead" = 0 ]; then
  echo "merge_code_only: nothing in '$SRC' that '$TARGET' does not already have"
  exit 0
fi

# Conflicts leave the merge in progress, so set -e must not trip here.
git merge --no-ff --no-commit "$SRC" || true
[ -e "$(git rev-parse --git-path MERGE_HEAD)" ] || {
  echo "merge_code_only: merge of '$SRC' did not start — see the message above" >&2
  exit 1
}

if [ "$(git rev-parse "$SRC:.gitignore")" != "$(git rev-parse "HEAD:.gitignore")" ]; then
  echo "merge_code_only: note — '$SRC' and '$TARGET' disagree on .gitignore; '$TARGET' keeps its own. Port any code-relevant line by hand."
fi
git checkout --quiet HEAD -- .gitignore

# --cached keeps the files on disk: '$TARGET' ignores them, so the tree stays clean.
# -f resolves them even if the merge marked them unmerged (a modify/delete conflict).
git rm --quiet -r -f --cached --ignore-unmatch -- "${HIDDEN_PATHS[@]}"

# An ignore rule missing from '$TARGET' would leave a dropped path untracked-dirty.
# --no-index cannot tell a bare directory subject from a file one, so a `/dir/` rule only
# matches '$path/': try both spellings, or a directory entry reads as un-ignored (tests/).
for path in "${HIDDEN_PATHS[@]}"; do
  git check-ignore --no-index -q "$path" || git check-ignore --no-index -q "$path/" || {
    echo "merge_code_only: '$TARGET' does not ignore '$path' — add that line to its .gitignore" >&2
    exit 1
  }
done

conflicts="$(git diff --name-only --diff-filter=U)"
if [ -n "$conflicts" ]; then
  echo "merge_code_only: code conflicts left to resolve — fix them, then 'git commit' (or 'git merge --abort'):" >&2
  echo "$conflicts" >&2
  exit 1
fi

git commit -m "$MSG" --quiet

leftover="$(git ls-tree -r --name-only HEAD -- "${HIDDEN_PATHS[@]}")"
if [ -n "$leftover" ]; then
  echo "merge_code_only: FAILED, develop-only paths reached '$TARGET' — undo with 'git reset --hard HEAD~1'" >&2
  echo "$leftover" >&2
  exit 1
fi

echo "merge_code_only: '$TARGET' took $ahead commit(s) from '$SRC', code only. Push with: git push origin $TARGET"
