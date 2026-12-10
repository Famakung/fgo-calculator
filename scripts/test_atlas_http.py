"""Self-checks for atlas_http.py. Run: python3 scripts/test_atlas_http.py"""

import os
import sys
import threading
import unittest
import urllib.error
import urllib.parse
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from unittest import mock

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import atlas_http as m  # noqa: E402

_PROXY_ENV_VARS = ("HTTP_PROXY", "HTTPS_PROXY", "ALL_PROXY", "http_proxy", "https_proxy", "all_proxy")


class _Handler(BaseHTTPRequestHandler):
    """Tiny HTTP/1.1 origin: keep-alive by default, /one closes after answering."""

    protocol_version = "HTTP/1.1"

    def log_message(self, *args):
        pass

    def do_GET(self):
        self.server.request_count += 1
        path = urllib.parse.urlsplit(self.path).path
        if path == "/ok":
            self._send(200, b"hello", {"ETag": "v1"})
        elif path == "/etag":
            if self.headers.get("If-None-Match") == "v1":
                self.send_response(304)
                self.send_header("ETag", "v1")
                self.end_headers()
            else:
                self._send(200, b"hello", {"ETag": "v1"})
        elif path == "/big":
            self._send(200, b"x" * 4096)
        elif path == "/one":
            self._send(200, b"one")
            self.close_connection = True
        else:
            self._send(404, b"nope")

    def _send(self, status, body, extra=None):
        self.send_response(status)
        for key, value in (extra or {}).items():
            self.send_header(key, value)
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)


class _Server(ThreadingHTTPServer):
    daemon_threads = True

    def __init__(self, *args, **kwargs):
        super().__init__(*args, **kwargs)
        self.connection_count = 0
        self.request_count = 0

    def get_request(self):
        sock, addr = super().get_request()
        self.connection_count += 1
        return sock, addr

    def handle_error(self, request, client_address):
        pass


class FetchUrlRetryTests(unittest.TestCase):
    def test_http_404_fails_fast_without_retry(self):
        err = urllib.error.HTTPError("https://x/skill/1", 404, "Not Found", {}, None)
        with mock.patch.object(m.urllib.request, "urlopen", side_effect=err) as urlopen:
            with self.assertRaises(urllib.error.HTTPError):
                m.fetch_url("https://x/skill/1", retries=4)
        self.assertEqual(urlopen.call_count, 1)


class KeepAlivePoolGates(unittest.TestCase):
    def test_disabled_when_urlopen_is_patched(self):
        with mock.patch.object(m.urllib.request, "urlopen", mock.MagicMock()):
            self.assertFalse(m._use_keepalive_pool("http://example.com/x"))

    def test_disabled_with_proxy_env(self):
        with mock.patch.dict(os.environ, {"HTTPS_PROXY": "http://proxy:8080"}):
            self.assertFalse(m._use_keepalive_pool("https://example.com/x"))

    def test_disabled_for_non_http_scheme(self):
        with mock.patch.dict(os.environ, {name: "" for name in _PROXY_ENV_VARS}):
            self.assertFalse(m._use_keepalive_pool("ftp://example.com/x"))

    def test_enabled_for_plain_http(self):
        with mock.patch.dict(os.environ, {name: "" for name in _PROXY_ENV_VARS}):
            self.assertTrue(m._use_keepalive_pool("http://example.com/x"))


class KeepAliveFetchTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls._saved_env = {name: os.environ.pop(name, None) for name in _PROXY_ENV_VARS}
        cls.server = _Server(("127.0.0.1", 0), _Handler)
        cls.thread = threading.Thread(target=cls.server.serve_forever, daemon=True)
        cls.thread.start()
        cls.base = f"http://127.0.0.1:{cls.server.server_address[1]}"

    @classmethod
    def tearDownClass(cls):
        cls.server.shutdown()
        cls.server.server_close()
        cls.thread.join(timeout=5)
        for name, value in cls._saved_env.items():
            if value is not None:
                os.environ[name] = value

    def setUp(self):
        m.close_all_connections()
        self.server.connection_count = 0
        self.server.request_count = 0

    def tearDown(self):
        m.close_all_connections()

    def test_sequential_fetches_reuse_one_connection(self):
        self.assertEqual(m.fetch_url(f"{self.base}/ok"), (b"hello", "v1"))
        self.assertEqual(m.fetch_url(f"{self.base}/ok"), (b"hello", "v1"))
        self.assertEqual(self.server.request_count, 2)
        self.assertEqual(self.server.connection_count, 1, "the second fetch must reuse the pooled socket")

    def test_304_returns_none_and_reuses_connection(self):
        self.assertEqual(m.fetch_url(f"{self.base}/etag", if_none_match="v1"), (None, None))
        self.assertEqual(m.fetch_url(f"{self.base}/etag", if_none_match="v1"), (None, None))
        self.assertEqual(self.server.connection_count, 1, "a 304 keeps the socket alive for reuse")

    def test_404_raises_http_error_with_urlopen_string(self):
        with self.assertRaises(urllib.error.HTTPError) as ctx:
            m.fetch_url(f"{self.base}/missing", retries=4)
        self.assertEqual(ctx.exception.code, 404)
        self.assertIn("HTTP Error 404", str(ctx.exception))
        self.assertEqual(self.server.request_count, 1, "a 4xx must fail fast, not retry")

    def test_max_bytes_cap_raises_value_error_and_drops_socket(self):
        with self.assertRaises(ValueError):
            m.fetch_url(f"{self.base}/big", max_bytes=16)
        self.assertEqual(m.fetch_url(f"{self.base}/ok"), (b"hello", "v1"))
        self.assertEqual(self.server.connection_count, 2, "a capped response must not return its socket to the pool")

    def test_stale_keepalive_socket_reconnects_transparently(self):
        self.assertEqual(m.fetch_url(f"{self.base}/one"), (b"one", None))
        self.assertEqual(m.fetch_url(f"{self.base}/ok"), (b"hello", "v1"))
        self.assertEqual(self.server.connection_count, 2, "the server-closed socket is replaced, not reused")

    def test_monkeypatched_urlopen_bypasses_pool(self):
        fake = mock.MagicMock()
        fake.__enter__.return_value = fake
        fake.read.return_value = b"mock"
        fake.headers = {"ETag": "mock"}
        with mock.patch.object(m.urllib.request, "urlopen", return_value=fake) as urlopen:
            self.assertEqual(m.fetch_url(f"{self.base}/ok"), (b"mock", "mock"))
        self.assertEqual(urlopen.call_count, 1)
        self.assertEqual(self.server.request_count, 0, "the pool must never run behind a patched urlopen")


if __name__ == "__main__":
    unittest.main()
