"""Reproduction test verifying GitHub Actions references in .github/workflows/deploy.yml.

Every `uses:` must be pinned to a full 40-char commit SHA with the original
tag kept as a trailing `# v...` comment (supply-chain hardening). Fails
deterministically when a reference is unpinned, malformed, or points at a
non-existent major version.
"""

import os
import re
import sys

WF_PATH = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", ".github", "workflows", "deploy.yml")

# Map of GitHub Actions to their maximum known official major release versions
# Official action repositories under github.com/actions/*
KNOWN_MAX_ACTION_VERSIONS = {
    "actions/checkout": 7,
    "actions/cache": 6,
    "actions/cache/restore": 6,
    "actions/cache/save": 6,
    "actions/setup-python": 7,
    "actions/setup-node": 7,
    "actions/upload-pages-artifact": 5,
    "actions/deploy-pages": 5,
}

# A pinned `uses:` line: owner/repo[/subpath]@<40-hex-sha> # v<major>[.minor...]
PINNED_USES_RE = re.compile(
    r"^\s*(?:-\s+)?uses:\s*(?P<action>[^\s@]+)@(?P<sha>[0-9a-f]{40})\s+#\s*(?P<tag>v\d+(?:\.\d+)*)\s*$"
)


def iter_uses_lines(file_path: str):
    """Yield (lineno, raw_line) for every `uses:` step, pinned or not."""
    with open(os.path.normpath(file_path), "r", encoding="utf-8") as f:
        for lineno, line in enumerate(f, 1):
            if re.match(r"^\s*(?:-\s+)?uses:", line):
                yield lineno, line.rstrip("\n")


def parse_major_version(tag: str):
    try:
        return int(tag[1:].split(".")[0])
    except (ValueError, IndexError):
        return None


def check_uses_line(lineno: int, line: str):
    """Return a failure string for one `uses:` line, or None when it is valid."""
    match = PINNED_USES_RE.match(line)
    if not match:
        return f"line {lineno}: uses is not pinned as '<owner>/<repo>@<40-hex-sha> # v<tag>': {line.strip()!r}"
    action = match.group("action")
    tag = match.group("tag")
    max_version = KNOWN_MAX_ACTION_VERSIONS.get(action)
    if max_version is None:
        return None
    version_number = parse_major_version(tag)
    if version_number is None or version_number <= max_version:
        return None
    return (
        f"line {lineno}: {action}@{tag}, but max available major version is v{max_version} "
        f"(v{version_number} does not exist)"
    )


def find_action_version_failures(file_path: str) -> list:
    failures = []
    for lineno, line in iter_uses_lines(file_path):
        error_message = check_uses_line(lineno, line)
        if error_message:
            failures.append(error_message)
    return failures


def report_results(failures: list, refs_count: int) -> None:
    if not failures:
        print(f"PASS: All {refs_count} action references are SHA-pinned and valid.")
        return
    print("FAIL: Invalid / unpinned action references detected:")
    for failure in failures:
        print(f"  - {failure}")
    sys.exit(1)


def test_action_versions() -> None:
    refs_count = sum(1 for _ in iter_uses_lines(WF_PATH))
    failures = find_action_version_failures(WF_PATH)
    report_results(failures, refs_count)


if __name__ == "__main__":
    test_action_versions()
