#!/usr/bin/env python3
"""Path-containment guard tests for the Atlas ingestion scripts.

Run: python3 scripts/test_path_containment.py

Covers the remote-ID traversal guard on download_face_icon
(sync_atlas_data.py) and download_and_convert (fetch_bordered_ces.py): a
numeric id is accepted, a `../`-style id is rejected before any write.
"""

import os
import sys
import types
import unittest

# Both modules import PIL at top; stub it only when Pillow is genuinely absent.
try:
    import PIL.Image  # noqa: F401
except ImportError:
    _pil = types.ModuleType("PIL")
    _pil.Image = types.ModuleType("PIL.Image")
    sys.modules["PIL"] = _pil
    sys.modules["PIL.Image"] = _pil.Image

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import fetch_bordered_ces as ce  # noqa: E402
import sync_atlas_data as svt  # noqa: E402


class PathContainmentTests(unittest.TestCase):
    def test_download_face_icon_rejects_traversal_folder_id(self):
        for bad in ("../evil", "..", "100100/../evil", "/abs", "1;rm"):
            self.assertFalse(svt.download_face_icon(bad, 100100, stage=1), f"folder_id {bad!r} must be rejected")
        self.assertFalse(os.path.exists(os.path.join(svt.BASE_DIR, "evil", "001.webp")))

    def test_download_face_icon_accepts_numeric_folder_id(self):
        # dry_run validates the id and short-circuits before any network/write.
        self.assertTrue(svt.download_face_icon("100100", 100100, stage=1, dry_run=True))

    def test_sync_assert_contained_rejects_escape(self):
        with self.assertRaises(ValueError):
            svt._assert_contained(os.path.join(svt.PUBLIC_SERVANTS_DIR, "..", "evil.webp"), svt.PUBLIC_SERVANTS_DIR)
        svt._assert_contained(os.path.join(svt.PUBLIC_SERVANTS_DIR, "100100", "001.webp"), svt.PUBLIC_SERVANTS_DIR)

    def test_download_and_convert_rejects_traversal_ce_id(self):
        for bad in ("../evil", "..", "999999/../evil"):
            res = ce.download_and_convert((bad, "1", False, False))
            self.assertFalse(res[1], f"ce_id {bad!r} must be rejected")
        self.assertFalse(os.path.exists(os.path.join(ce.BASE_DIR, "evil.webp")))

    def test_ce_assert_contained_rejects_escape(self):
        with self.assertRaises(ValueError):
            ce._assert_contained(os.path.join(ce.CE_DIR, "..", "evil.webp"), ce.CE_DIR)


if __name__ == "__main__":
    unittest.main()
