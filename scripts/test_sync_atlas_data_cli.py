#!/usr/bin/env python3
"""CLI contract tests for scripts/sync_atlas_data.py.

Run: python3 scripts/test_sync_atlas_data_cli.py

Pins the thin-wrapper boundary only: argument parsing exit codes, stdout/stderr
separation, and the success/failure return codes of main(). The sync pipeline
itself is covered by test_sync_event_shop*.py, test_drift.py and
test_image_webp_lossless.py.
"""

import io
import os
import sys
import types
import unittest
from contextlib import redirect_stderr, redirect_stdout
from unittest.mock import patch

# sync_atlas_data imports PIL at module top; this probe never touches images, so stub it
# out only when Pillow is genuinely absent (never shadow a real install in a shared process).
try:
    import PIL.Image  # noqa: F401
except ImportError:
    _pil = types.ModuleType("PIL")
    _pil.Image = types.ModuleType("PIL.Image")
    sys.modules["PIL"] = _pil
    sys.modules["PIL.Image"] = _pil.Image

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import sync_atlas_data as m  # noqa: E402

SKIP_ALL = ["--skip-servants", "--skip-ces", "--skip-traits", "--skip-event-shop"]


class SyncAtlasCliTests(unittest.TestCase):
    def _run(self, argv):
        out, err = io.StringIO(), io.StringIO()
        code = None
        with redirect_stdout(out), redirect_stderr(err):
            try:
                code = m.main(argv)
            except SystemExit as e:
                code = e.code
        return code, out.getvalue(), err.getvalue()

    def test_help_exits_zero_with_usage_on_stdout(self):
        code, out, _ = self._run(["--help"])
        self.assertEqual(code, 0)
        self.assertIn("usage", out.lower())

    def test_unknown_flag_exits_64_with_empty_stdout(self):
        code, out, err = self._run(["--unknown-flag-xyz"])
        self.assertEqual(code, 64)
        self.assertEqual(out, "")
        self.assertIn("error", err.lower())

    def test_success_returns_0_and_keeps_stdout_clean(self):
        code, out, err = self._run(SKIP_ALL)
        self.assertEqual(code, 0)
        self.assertEqual(out, "")
        self.assertIn("Sync process completed.", err)

    def test_fatal_sync_failure_returns_1(self):
        # Stub every stage the run would reach: the contract under test is main()'s return code, so
        # it must never touch the network or rewrite the gitignored event_shop.js.
        with patch.object(m, "_prefetch_bulk_exports"), patch.object(
            m, "sync_event_shop"
        ), patch.object(m, "sync_servants", side_effect=RuntimeError("boom")):
            code, out, err = self._run([])
        self.assertEqual(code, 1)
        self.assertEqual(out, "")
        self.assertIn("boom", err)


if __name__ == "__main__":
    unittest.main(verbosity=2)
