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


def should_use_color(stream=None):
    """True only when NO_COLOR is unset and the stream is an interactive TTY."""
    stream = sys.stderr if stream is None else stream
    if os.environ.get("NO_COLOR", "") != "":
        return False
    return hasattr(stream, "isatty") and stream.isatty()


def log_info(message, *, verbose=True):
    if verbose:
        print(message, file=sys.stderr)


def log_warn(message):
    print(f"warning: {message}", file=sys.stderr)


def log_error(message):
    print(f"error: {message}", file=sys.stderr)


def assert_contained(path: str, base_dir: str) -> None:
    """Reject a write whose resolved path escapes base_dir (remote-ID traversal guard)."""
    base = os.path.realpath(base_dir)
    resolved = os.path.realpath(path)
    if resolved != base and not resolved.startswith(base + os.sep):
        raise ValueError(f"refusing to write outside {base_dir}: {path}")
