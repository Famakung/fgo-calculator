"""Self-checks for cli_utils.py. Run: python3 scripts/test_cli_utils.py"""

import io
import os
import sys
import unittest
from contextlib import redirect_stderr, redirect_stdout

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import cli_utils as m  # noqa: E402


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

    def test_exit_code_constants(self):
        self.assertEqual((m.EX_OK, m.EX_ERROR, m.EX_USAGE), (0, 1, 64))


if __name__ == "__main__":
    unittest.main(verbosity=2)
