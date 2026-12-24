"""Minimal shared CLI helpers: exit codes, argparse usage errors, stderr logging.

Standard library only. Kept small and side-effect free so it stays outside the
Atlas asset-cache hash and never influences generated data.
"""

import argparse
import os
import sys

EX_OK = 0
EX_ERROR = 1
EX_USAGE = 64


class CliArgumentParser(argparse.ArgumentParser):
    """ArgumentParser that reports usage errors on stderr and exits EX_USAGE."""

    def error(self, message):
        self.print_usage(sys.stderr)
        self.exit(EX_USAGE, f"{self.prog}: error: {message}\n")


def assert_contained(path: str, base_dir: str) -> None:
    """Reject a write whose resolved path escapes base_dir (remote-ID traversal guard)."""
    base = os.path.realpath(base_dir)
    resolved = os.path.realpath(path)
    if resolved != base and not resolved.startswith(base + os.sep):
        raise ValueError(f"refusing to write outside {base_dir}: {path}")
