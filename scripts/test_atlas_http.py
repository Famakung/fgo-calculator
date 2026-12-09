"""Self-checks for atlas_http.py. Run: python3 scripts/test_atlas_http.py"""

import os
import sys
import unittest
import urllib.error
from unittest import mock

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import atlas_http as m  # noqa: E402


class FetchUrlRetryTests(unittest.TestCase):
    def test_http_404_fails_fast_without_retry(self):
        err = urllib.error.HTTPError("https://x/skill/1", 404, "Not Found", {}, None)
        with mock.patch.object(m.urllib.request, "urlopen", side_effect=err) as urlopen:
            with self.assertRaises(urllib.error.HTTPError):
                m.fetch_url("https://x/skill/1", retries=4)
        self.assertEqual(urlopen.call_count, 1)


if __name__ == "__main__":
    unittest.main()
