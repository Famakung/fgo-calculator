"""Shared HTTP fetch helper for Atlas Academy data and asset sync scripts."""

import gzip
import http.client
import os
import queue
import ssl
import sys
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
from typing import Dict, Optional, Tuple

DEFAULT_WORKERS = 8

# Captured before any test monkeypatches it: pooling only applies while urlopen is untouched.
_ORIG_URLOPEN = urllib.request.urlopen

# Response size caps: generous for bulk Atlas JSON exports, tight for one image.
DEFAULT_MAX_BYTES = 256 * 1024 * 1024
IMAGE_MAX_BYTES = 32 * 1024 * 1024


class PoliteRateLimiter:
    """Enforces minimum interval between consecutive network requests to prevent rate-limiting."""

    def __init__(self, delay_seconds: float = 0.0):
        self.delay = delay_seconds
        self.last_request_time = 0.0
        self._lock = threading.Lock()

    def wait(self):
        if self.delay <= 0:
            return
        with self._lock:
            now = time.time()
            target = max(now, self.last_request_time + self.delay)
            self.last_request_time = target
        sleep_for = target - time.time()
        if sleep_for > 0:
            time.sleep(sleep_for)


rate_limiter = PoliteRateLimiter(delay_seconds=0.0)
request_semaphore = threading.Semaphore(DEFAULT_WORKERS)

_SSL_CONTEXT = ssl.create_default_context()
_POOL_MAX_PER_HOST = DEFAULT_WORKERS * 2
_REDIRECT_STATUSES = (301, 302, 303, 307, 308)
_MAX_REDIRECTS = 5
_PROXY_ENV_VARS = ("HTTP_PROXY", "HTTPS_PROXY", "ALL_PROXY", "http_proxy", "https_proxy", "all_proxy")
# A pooled keep-alive socket the server already closed fails on send or on first read; Cloudflare and
# Atlas also close an idle socket during the TLS handshake, which surfaces as an SSLEOFError.
_STALE_SOCKET_ERRORS = (
    http.client.RemoteDisconnected,
    http.client.BadStatusLine,
    ssl.SSLEOFError,
    BrokenPipeError,
    ConnectionResetError,
)


class _ConnectionPool:
    """HTTP/1.1 keep-alive sockets, keyed by (scheme, host, port)."""

    def __init__(self):
        self._queues: Dict[tuple, queue.LifoQueue] = {}
        self._lock = threading.Lock()

    def _queue(self, key):
        found = self._queues.get(key)
        if found is None:
            found = queue.LifoQueue(maxsize=_POOL_MAX_PER_HOST)
            self._queues[key] = found
        return found

    def get(self, key, scheme: str, host: str, port: int, timeout: int):
        """Return (connection, reused); a pooled socket wins, else a fresh connection."""
        with self._lock:
            available = self._queue(key)
        try:
            conn = available.get_nowait()
        except queue.Empty:
            return _new_connection(scheme, host, port, timeout), False
        conn.timeout = timeout
        if conn.sock is not None:
            try:
                conn.sock.settimeout(timeout)
            except OSError:
                conn.close()
                return _new_connection(scheme, host, port, timeout), False
        return conn, True

    def put(self, key, conn) -> None:
        if conn.sock is None:
            return
        with self._lock:
            available = self._queue(key)
        try:
            available.put_nowait(conn)
        except queue.Full:
            conn.close()

    def close_all(self) -> None:
        with self._lock:
            queues = list(self._queues.values())
            self._queues.clear()
        for available in queues:
            while True:
                try:
                    available.get_nowait().close()
                except queue.Empty:
                    break


_connection_pool = _ConnectionPool()


def close_all_connections() -> None:
    """Close every pooled keep-alive socket (test teardown / clean shutdown)."""
    _connection_pool.close_all()


def _new_connection(scheme: str, host: str, port: int, timeout: int):
    if scheme == "https":
        return http.client.HTTPSConnection(host, port, timeout=timeout, context=_SSL_CONTEXT)
    return http.client.HTTPConnection(host, port, timeout=timeout)


def _use_keepalive_pool(url: str) -> bool:
    """Keep-alive pooling stays off whenever something else owns the socket.

    A monkeypatched urllib.request.urlopen (every offline test, and any caller that wraps the
    request) must remain the call that is made; a proxy or a non-HTTP scheme changes the
    connection semantics. Both fall back to the plain urlopen path unchanged."""
    if urllib.request.urlopen is not _ORIG_URLOPEN:
        return False
    if any(os.environ.get(name) for name in _PROXY_ENV_VARS):
        return False
    return urllib.parse.urlsplit(url).scheme.lower() in ("http", "https")


def _conn_wants_close(resp_headers) -> bool:
    return (resp_headers.get("Connection") or "").lower() == "close"


def _open_keepalive_request(key, scheme, host, port, timeout, path, headers):
    """Send one request, reconnecting once when a pooled socket turns out to be stale."""
    conn, reused = _connection_pool.get(key, scheme, host, port, timeout)
    while True:
        try:
            conn.request("GET", path, headers=headers)
            return conn, conn.getresponse()
        except _STALE_SOCKET_ERRORS:
            conn.close()
            if not reused:
                raise
            reused = False
            conn = _new_connection(scheme, host, port, timeout)
        except Exception:
            conn.close()
            raise


def _fetch_once_keepalive(url: str, headers: dict, timeout: int, max_bytes: int) -> Tuple[bytes, Optional[str]]:
    """One pooled HTTP/1.1 request: keep-alive sockets, up to 5 redirects, urlopen's error contract.

    Non-2xx statuses (304 included) drain a bounded body, release the socket when it is reusable,
    and raise urllib.error.HTTPError — the same exception urllib raises, so fetch_url's 304, 429
    and 4xx paths stay identical. The byte cap closes the socket and raises ValueError."""
    current_url = url
    request_headers = dict(headers)
    request_headers["Connection"] = "keep-alive"
    for _redirect in range(_MAX_REDIRECTS + 1):
        parts = urllib.parse.urlsplit(current_url)
        scheme = parts.scheme.lower()
        host = parts.hostname
        port = parts.port or (443 if scheme == "https" else 80)
        key = (scheme, host, port)
        path = urllib.parse.urlunsplit(("", "", parts.path or "/", parts.query, ""))

        conn, resp = _open_keepalive_request(key, scheme, host, port, timeout, path, request_headers)
        try:
            status = resp.status
            reason = resp.reason
            resp_headers = resp.headers
            location = resp_headers.get("Location")

            if not (200 <= status < 300):
                if status in _REDIRECT_STATUSES and location:
                    # Redirects are rare; closing avoids draining an unknown-length body.
                    conn.close()
                    next_url = urllib.parse.urljoin(current_url, location)
                    if urllib.parse.urlsplit(next_url).hostname != host:
                        request_headers.pop("If-None-Match", None)
                    current_url = next_url
                    continue
                try:
                    drained = resp.read(65537)
                except Exception:
                    drained = None
                if drained is not None and len(drained) <= 65536 and not _conn_wants_close(resp_headers):
                    _connection_pool.put(key, conn)
                else:
                    conn.close()
                raise urllib.error.HTTPError(current_url, status, reason, resp_headers, None)

            data = resp.read(max_bytes + 1)
            if len(data) > max_bytes:
                conn.close()
                raise ValueError(f"response for {url} exceeds {max_bytes}-byte cap")
            if _conn_wants_close(resp_headers):
                conn.close()
            else:
                _connection_pool.put(key, conn)
            if (resp_headers.get("Content-Encoding") or "").lower() == "gzip":
                data = gzip.decompress(data)
            return data, resp_headers.get("ETag")
        except (urllib.error.HTTPError, ValueError):
            raise
        except Exception:
            conn.close()
            raise
    raise RuntimeError(f"Too many redirects while fetching {url}")


def fetch_url(
    url: str,
    timeout: int = 15,
    retries: int = 4,
    if_none_match: Optional[str] = None,
    max_bytes: int = DEFAULT_MAX_BYTES,
) -> Tuple[Optional[bytes], Optional[str]]:
    """Fetch URL with bounded concurrency, optional delay, retries, gzip, and HTTP 429 backoff.

    Returns (data, etag). On 304 (resource unchanged since if_none_match) returns (None, None).
    """
    headers = {
        "User-Agent": "Mozilla/5.0 (compatible; FGOCalculatorDataSync/1.0)",
        "Accept-Encoding": "gzip",
    }
    if if_none_match:
        headers["If-None-Match"] = if_none_match
    req = urllib.request.Request(url, headers=headers)
    last_err = None
    use_pool = _use_keepalive_pool(url)

    for attempt in range(retries):
        rate_limiter.wait()
        try:
            with request_semaphore:
                if use_pool:
                    return _fetch_once_keepalive(url, headers, timeout, max_bytes)
                with urllib.request.urlopen(req, timeout=timeout) as resp:
                    data = resp.read(max_bytes + 1)
                    if len(data) > max_bytes:
                        raise ValueError(f"response for {url} exceeds {max_bytes}-byte cap")
                    if resp.headers.get("Content-Encoding") == "gzip":
                        data = gzip.decompress(data)
                    return data, resp.headers.get("ETag")
        except urllib.error.HTTPError as e:
            if e.code == 304:
                return None, None
            last_err = e
            if e.code == 429:
                retry_after = e.headers.get("Retry-After")
                backoff = float(retry_after) + 1.0 if retry_after and retry_after.isdigit() else (5.0 * (attempt + 1))
                backoff = min(backoff, 60)
                print(
                    f"  [RATE-LIMIT] HTTP 429 encountered for {url}. Waiting {backoff:.1f}s before retry...",
                    file=sys.stderr,
                )
                time.sleep(backoff)
                continue
            if 400 <= e.code < 500:
                raise
            time.sleep(1.0 * (attempt + 1))
        except ValueError:
            raise
        except Exception as e:
            last_err = e
            time.sleep(1.0 * (attempt + 1))

    raise RuntimeError(f"Failed to fetch {url} after {retries} retries: {last_err}")
