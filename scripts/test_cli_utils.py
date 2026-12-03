"""Self-checks for cli_utils.py. Run: python3 scripts/test_cli_utils.py"""

import io
import os
import sys
import unittest
from contextlib import redirect_stderr, redirect_stdout
from unittest import mock

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import cli_utils as m  # noqa: E402


class FakeTTY(io.StringIO):
    def isatty(self):
        return True


class CliArgumentParserTests(unittest.TestCase):
    def test_unknown_flag_exits_64_with_empty_stdout(self):
        parser = m.CliArgumentParser(prog="demo")
        parser.add_argument("--known", action="store_true")
        out, err = io.StringIO(), io.StringIO()
        with redirect_stdout(out), redirect_stderr(err):
            with self.assertRaises(SystemExit) as ctx:
                parser.parse_args(["--unknown-flag-xyz"])
        self.assertEqual(ctx.exception.code, m.EX_USAGE)
        self.assertEqual(out.getvalue(), "")
        self.assertIn("error", err.getvalue().lower())


class ShouldUseColorTests(unittest.TestCase):
    def test_false_when_no_color_set_even_on_tty(self):
        with mock.patch.dict(os.environ, {"NO_COLOR": "1"}):
            self.assertFalse(m.should_use_color(FakeTTY()))

    def test_false_when_stream_is_not_a_tty(self):
        os.environ.pop("NO_COLOR", None)
        self.assertFalse(m.should_use_color(io.StringIO()))

    def test_true_on_tty_without_no_color(self):
        os.environ.pop("NO_COLOR", None)
        self.assertTrue(m.should_use_color(FakeTTY()))

    def test_defaults_to_stderr(self):
        os.environ.pop("NO_COLOR", None)
        with mock.patch.object(sys, "stderr", io.StringIO()):
            self.assertFalse(m.should_use_color())


class LoggingTests(unittest.TestCase):
    def test_log_helpers_write_only_to_stderr(self):
        out, err = io.StringIO(), io.StringIO()
        with redirect_stdout(out), redirect_stderr(err):
            m.log_info("info-msg")
            m.log_warn("warn-msg")
            m.log_error("error-msg")
        self.assertEqual(out.getvalue(), "")
        self.assertIn("info-msg", err.getvalue())
        self.assertIn("warn-msg", err.getvalue())
        self.assertIn("error-msg", err.getvalue())

    def test_log_info_silent_when_not_verbose(self):
        out, err = io.StringIO(), io.StringIO()
        with redirect_stdout(out), redirect_stderr(err):
            m.log_info("info-msg", verbose=False)
        self.assertEqual(out.getvalue(), "")
        self.assertEqual(err.getvalue(), "")

    def test_exit_code_constants(self):
        self.assertEqual((m.EX_OK, m.EX_ERROR, m.EX_USAGE), (0, 1, 64))


if __name__ == "__main__":
    unittest.main(verbosity=2)
