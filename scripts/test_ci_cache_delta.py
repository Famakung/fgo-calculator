#!/usr/bin/env python3
"""Unit tests for scripts/ci_cache_delta.py.

Run: python3 scripts/test_ci_cache_delta.py

Covers the base/delta split contract: prepare records the restored base file set
and overlays the delta, collect stages only files added since the base (or, under
--force, newer than the manifest), a base miss clears the delta, and delta paths
that escape the allowed dirs are rejected.
"""

import io
import os
import shutil
import sys
import tempfile
import unittest
from contextlib import redirect_stderr
from pathlib import Path

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import ci_cache_delta as m  # noqa: E402


class CiCacheDeltaTests(unittest.TestCase):
    def setUp(self):
        self._orig_cwd = os.getcwd()
        self._tmp = tempfile.TemporaryDirectory()
        os.chdir(self._tmp.name)

    def tearDown(self):
        os.chdir(self._orig_cwd)
        self._tmp.cleanup()

    def _write(self, rel, content=b"payload"):
        p = Path(self._tmp.name, rel)
        p.parent.mkdir(parents=True, exist_ok=True)
        p.write_bytes(content)
        return p

    def _run(self, argv):
        err = io.StringIO()
        with redirect_stderr(err):
            code = m.main(argv)
        return code, err.getvalue()

    def test_prepare_records_manifest_and_overlays_delta_ignoring_keep(self):
        self._write("public/servants/a.webp")
        self._write("public/skill_icons/b.webp")
        self._write(".cache/delta/static_images/public/servants/c.webp", b"delta")
        self._write(".cache/delta/static_images/.keep", b"")
        manifest = os.path.join(self._tmp.name, "manifest.txt")

        code, _ = self._run(
            [
                "prepare",
                "--manifest",
                manifest,
                "--delta-dir",
                ".cache/delta/static_images",
                "--dirs",
                "public/servants",
                "public/skill_icons",
            ]
        )
        self.assertEqual(code, 0)
        self.assertEqual(
            Path(manifest).read_text(encoding="utf-8"),
            "public/servants/a.webp\npublic/skill_icons/b.webp\n",
        )
        self.assertEqual(Path(self._tmp.name, "public/servants/c.webp").read_bytes(), b"delta")
        self.assertFalse(Path(self._tmp.name, "public/servants/.keep").exists())

    def test_collect_base_hit_stages_only_new_files(self):
        self._write("public/servants/a.webp")
        manifest = os.path.join(self._tmp.name, "manifest.txt")
        self._run(
            ["prepare", "--manifest", manifest, "--delta-dir", ".cache/delta/static_images", "--dirs", "public/servants"]
        )

        self._write("public/servants/new.webp", b"fresh")  # arrived after prepare
        code, err = self._run(
            [
                "collect",
                "--manifest",
                manifest,
                "--delta-dir",
                ".cache/delta/static_images",
                "--base-hit",
                "true",
                "--dirs",
                "public/servants",
            ]
        )
        self.assertEqual(code, 0)
        self.assertIn("1 file(s) staged", err)
        delta = Path(self._tmp.name, ".cache/delta/static_images")
        self.assertTrue((delta / ".keep").exists())
        self.assertEqual((delta / "public/servants/new.webp").read_bytes(), b"fresh")
        self.assertFalse((delta / "public/servants/a.webp").exists())

    def test_collect_base_miss_clears_stale_delta(self):
        self._write(".cache/delta/static_images/public/servants/stale.webp", b"old")
        self._write(".cache/delta/static_images/.keep", b"")
        manifest = os.path.join(self._tmp.name, "manifest.txt")

        code, _ = self._run(
            [
                "collect",
                "--manifest",
                manifest,
                "--delta-dir",
                ".cache/delta/static_images",
                "--base-hit",
                "false",
                "--dirs",
                "public/servants",
            ]
        )
        self.assertEqual(code, 0)
        delta = Path(self._tmp.name, ".cache/delta/static_images")
        self.assertEqual(sorted(p.name for p in delta.iterdir()), [".keep"])

    def test_collect_force_stages_overwritten_newer_files(self):
        target = self._write("public/servants/a.webp", b"v1")
        manifest = os.path.join(self._tmp.name, "manifest.txt")
        self._run(
            ["prepare", "--manifest", manifest, "--delta-dir", ".cache/delta/static_images", "--dirs", "public/servants"]
        )

        target.write_bytes(b"v2")
        newer = os.path.getmtime(manifest) + 10
        os.utime(target, (newer, newer))
        code, _ = self._run(
            [
                "collect",
                "--manifest",
                manifest,
                "--delta-dir",
                ".cache/delta/static_images",
                "--base-hit",
                "true",
                "--force",
                "true",
                "--dirs",
                "public/servants",
            ]
        )
        self.assertEqual(code, 0)
        self.assertEqual(
            Path(self._tmp.name, ".cache/delta/static_images/public/servants/a.webp").read_bytes(), b"v2"
        )

    def test_collect_stages_auto_healed_base_file_without_force(self):
        target = self._write("public/servants/a.webp", b"unbordered")
        manifest = os.path.join(self._tmp.name, "manifest.txt")
        self._run(
            ["prepare", "--manifest", manifest, "--delta-dir", ".cache/delta/static_images", "--dirs", "public/servants"]
        )

        # Auto-heal overwrites a base-cache file during a normal (--force false) sync.
        target.write_bytes(b"bordered")
        newer = os.path.getmtime(manifest) + 10
        os.utime(target, (newer, newer))
        code, err = self._run(
            [
                "collect",
                "--manifest",
                manifest,
                "--delta-dir",
                ".cache/delta/static_images",
                "--base-hit",
                "true",
                "--force",
                "false",
                "--dirs",
                "public/servants",
            ]
        )
        self.assertEqual(code, 0)
        self.assertIn("1 file(s) staged", err)
        self.assertEqual(
            Path(self._tmp.name, ".cache/delta/static_images/public/servants/a.webp").read_bytes(), b"bordered"
        )

    def test_two_run_cycle_keeps_staged_delta_files(self):
        manifest = os.path.join(self._tmp.name, "manifest.txt")
        delta = Path(self._tmp.name, ".cache/delta/static_images/public/servants")
        public = Path(self._tmp.name, "public/servants")

        # Run 2: the base blob is restored, then a new file arrives and is staged into the delta.
        self._write("public/servants/base.webp", b"base")
        self._run(
            ["prepare", "--manifest", manifest, "--delta-dir", ".cache/delta/static_images", "--dirs", "public/servants"]
        )
        self._write("public/servants/new_a.webp", b"AAA")
        code, _ = self._run(
            [
                "collect",
                "--manifest",
                manifest,
                "--delta-dir",
                ".cache/delta/static_images",
                "--base-hit",
                "true",
                "--force",
                "false",
                "--dirs",
                "public/servants",
            ]
        )
        self.assertEqual(code, 0)
        self.assertEqual((delta / "new_a.webp").read_bytes(), b"AAA")
        self.assertFalse((delta / "base.webp").exists())

        # Run 3: public/ is restored from the base blob again (no new_a.webp), while the delta
        # still holds new_a.webp. prepare hardlinks it back in, so collect re-stages the very same
        # inode -- the case that used to raise shutil.SameFileError.
        shutil.rmtree(public)
        self._write("public/servants/base.webp", b"base")
        self._run(
            ["prepare", "--manifest", manifest, "--delta-dir", ".cache/delta/static_images", "--dirs", "public/servants"]
        )
        self.assertTrue(os.path.samefile(public / "new_a.webp", delta / "new_a.webp"))
        self._write("public/servants/new_b.webp", b"BBB")
        code, _ = self._run(
            [
                "collect",
                "--manifest",
                manifest,
                "--delta-dir",
                ".cache/delta/static_images",
                "--base-hit",
                "true",
                "--force",
                "false",
                "--dirs",
                "public/servants",
            ]
        )
        self.assertEqual(code, 0)
        self.assertEqual((delta / "new_a.webp").read_bytes(), b"AAA")
        self.assertEqual((delta / "new_b.webp").read_bytes(), b"BBB")
        self.assertFalse((delta / "base.webp").exists())

    def test_collect_force_replaces_existing_delta_file(self):
        manifest = os.path.join(self._tmp.name, "manifest.txt")
        delta = Path(self._tmp.name, ".cache/delta/static_images/public/servants")

        self._write("public/servants/base.webp", b"base")
        self._run(
            ["prepare", "--manifest", manifest, "--delta-dir", ".cache/delta/static_images", "--dirs", "public/servants"]
        )

        # A previous run already staged new_a.webp; this run overwrites it with fresh bytes.
        self._write(".cache/delta/static_images/public/servants/new_a.webp", b"old")
        target = self._write("public/servants/new_a.webp", b"new")
        newer = os.path.getmtime(manifest) + 10
        os.utime(target, (newer, newer))

        code, _ = self._run(
            [
                "collect",
                "--manifest",
                manifest,
                "--delta-dir",
                ".cache/delta/static_images",
                "--base-hit",
                "true",
                "--force",
                "true",
                "--dirs",
                "public/servants",
            ]
        )
        self.assertEqual(code, 0)
        self.assertEqual((delta / "new_a.webp").read_bytes(), b"new")

    def test_prepare_rejects_delta_path_outside_allowed_dirs(self):
        self._write(".cache/delta/static_images/public/other/evil.webp", b"x")
        manifest = os.path.join(self._tmp.name, "manifest.txt")
        err = io.StringIO()
        with redirect_stderr(err), self.assertRaises(SystemExit) as ctx:
            m.main(
                [
                    "prepare",
                    "--manifest",
                    manifest,
                    "--delta-dir",
                    ".cache/delta/static_images",
                    "--dirs",
                    "public/servants",
                ]
            )
        self.assertEqual(ctx.exception.code, 1)
        self.assertIn("escapes allowed --dirs", err.getvalue())
        self.assertFalse(Path(self._tmp.name, "public/other/evil.webp").exists())

    def test_prepare_skip_manifest_overlays_delta_without_writing_manifest(self):
        self._write("public/servants/a.webp", b"base")
        self._write(".cache/delta/static_images/public/servants/c.webp", b"delta")
        self._write(".cache/delta/static_images/.keep", b"")
        manifest = os.path.join(self._tmp.name, "manifest.txt")

        code, err = self._run(
            [
                "prepare",
                "--skip-manifest",
                "--manifest",
                manifest,
                "--delta-dir",
                ".cache/delta/static_images",
                "--dirs",
                "public/servants",
            ]
        )
        self.assertEqual(code, 0)
        self.assertIn("manifest skipped", err)
        self.assertFalse(Path(manifest).exists())
        self.assertEqual(Path(self._tmp.name, "public/servants/c.webp").read_bytes(), b"delta")
        self.assertFalse(Path(self._tmp.name, "public/servants/.keep").exists())


if __name__ == "__main__":
    unittest.main()
