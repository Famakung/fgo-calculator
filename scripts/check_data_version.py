"""Check the Atlas Academy JP and NA data versions via GET /info; prints CHECK=UNCHANGED|CHANGED|UNKNOWN.

Run in CI before the sync so idle schedule runs can stop after one ~230-byte fetch.
Never fails the workflow: any network/parse problem yields CHECK=UNKNOWN (continue).
"""

import concurrent.futures
from email.utils import parsedate_to_datetime
import gzip
import hashlib
import json
import os
import sys
import time
import urllib.error
import urllib.request

try:
    from cli_utils import CliArgumentParser
except ImportError:
    from scripts.cli_utils import CliArgumentParser

DEFAULT_URL = "https://api.atlasacademy.io/info"
DEFAULT_API_BASE = "https://api.atlasacademy.io"
DEFAULT_VERSION_FILE = os.path.join(".ci-baselines", "data_version.txt")
DEFAULT_SHOP_PROBE_FILE = os.path.join(".ci-baselines", "shop_probe.json")
TIMEOUT_SECONDS = 10
ATTEMPTS = 2
RETRY_DELAY_SECONDS = 3

EXPORT_PATHS = {
    "JP": (
        "/export/JP/nice_servant_lore_lang_en.json",
        "/export/JP/nice_equip_lang_en.json",
        "/export/JP/basic_event.json",
        "/export/JP/basic_servant.json",
        "/export/JP/nice_item.json",
        "/export/JP/nice_item_lang_en.json",
    ),
    "NA": (
        "/export/NA/nice_trait.json",
        "/export/NA/basic_equip.json",
        "/export/NA/nice_item.json",
        "/export/NA/basic_event.json",
    ),
}


def fetch_info(url):
    """GET url, return (jp_hash, na_hash, jp_ts, na_ts); (None, None, None, None) on failure."""
    for attempt in range(ATTEMPTS):
        try:
            req = urllib.request.Request(url, headers={"User-Agent": "fgo-calculator-ci"})
            with urllib.request.urlopen(req, timeout=TIMEOUT_SECONDS) as resp:
                data = json.loads(resp.read().decode("utf-8"))
            jp_obj = data.get("JP") or {}
            na_obj = data.get("NA") or {}
            jp_ts = jp_obj.get("timestamp")
            na_ts = na_obj.get("timestamp")
            return (
                jp_obj.get("hash"),
                na_obj.get("hash"),
                int(jp_ts) if isinstance(jp_ts, (int, float)) else None,
                int(na_ts) if isinstance(na_ts, (int, float)) else None,
            )
        except Exception:
            if attempt < ATTEMPTS - 1:
                time.sleep(RETRY_DELAY_SECONDS)
    return (None, None, None, None)


def fetch_latest(url):
    """GET url, return (jp_hash, na_hash) — either may be None if absent from the body;
    (None, None) on any network/parse failure. Two attempts, 3s between."""
    return fetch_info(url)[:2]


def _fetch_last_modified(url):
    """HEAD url. Return Last-Modified epoch seconds, None when a 200 response carries no
    Last-Modified header, or False when the request itself fails (after ATTEMPTS tries)."""
    for attempt in range(ATTEMPTS):
        try:
            req = urllib.request.Request(url, method="HEAD", headers={"User-Agent": "fgo-calculator-ci"})
            with urllib.request.urlopen(req, timeout=TIMEOUT_SECONDS) as resp:
                lm = resp.headers.get("Last-Modified")
                if not lm:
                    return None
                return int(parsedate_to_datetime(lm).timestamp())
        except Exception:
            if attempt < ATTEMPTS - 1:
                time.sleep(RETRY_DELAY_SECONDS)
    return False


def exports_ready(region, region_ts, api_base=DEFAULT_API_BASE):
    """Return False if any export for region has Last-Modified < region_ts, or its HEAD probe
    failed — fail-closed so a transient error during an Atlas rebuild never writes a premature
    baseline. A 200 with no Last-Modified is ready: it must not deadlock CI. Missing
    timestamp/paths fail open (True)."""
    if region_ts is None:
        return True
    paths = EXPORT_PATHS.get(region) or ()
    if not paths:
        return True
    base = api_base.rstrip("/")
    with concurrent.futures.ThreadPoolExecutor(max_workers=len(paths)) as pool:
        lms = list(pool.map(lambda p: _fetch_last_modified(base + p), paths))
    if any(lm is False for lm in lms):
        return False
    return not any(lm is not None and lm < region_ts for lm in lms)


def _wait_until_exports_ready(region, region_ts, api_base, wait_seconds, interval):
    """Poll exports_ready until ready or wait_seconds elapse; zero sleeps when wait_seconds <= 0."""
    ready = exports_ready(region, region_ts, api_base=api_base)
    if ready or wait_seconds <= 0:
        return ready
    start = time.monotonic()
    deadline = start + wait_seconds
    print(
        f"Waiting up to {int(round(wait_seconds))}s for {region} exports (polling every {interval}s)...",
        file=sys.stderr,
        flush=True,
    )
    while time.monotonic() < deadline:
        time.sleep(min(interval, max(0.0, deadline - time.monotonic())))
        if exports_ready(region, region_ts, api_base=api_base):
            print(
                f"{region} exports ready after {int(round(time.monotonic() - start))}s.",
                file=sys.stderr,
                flush=True,
            )
            return True
    return False


def decide(latest, stored, force):
    """Pure decision on (jp, na) pairs. UNKNOWN when either latest is None (force cannot invent
    a hash); CHANGED when forced, either stored is missing, or either differs; else UNCHANGED."""
    if latest[0] is None or latest[1] is None:
        return "UNKNOWN"
    if force or stored[0] is None or stored[1] is None or latest[0] != stored[0] or latest[1] != stored[1]:
        return "CHANGED"
    return "UNCHANGED"


def _read_stored(path):
    """Return {"JP": hash, "NA": hash} from a two-line file; a key is absent if its line is missing."""
    stored = {}
    try:
        with open(path, "r", encoding="utf-8") as f:
            for line in f:
                parts = line.split()
                if len(parts) == 2 and parts[0] in ("JP", "NA"):
                    stored[parts[0]] = parts[1]
    except OSError:
        pass
    return stored


def _write_version(path, jp, na):
    parent = os.path.dirname(path)
    if parent:
        os.makedirs(parent, exist_ok=True)
    with open(path, "w", encoding="utf-8") as f:
        f.write(f"JP {jp}\nNA {na}\n")


DEFAULT_DATA_DIR = os.path.join("src", "scripts", "data")
DEFAULT_SERVANT_INFO_DIR = os.path.join("public", "servant_info")
DEFAULT_SERVANT_INFO_TH_DIR = os.path.join("public", "servant_info_th")


def _drops_digest(drops):
    """16-hex-char SHA-256 of canonical (objectId, num) pairs with positive drops."""
    canonical = sorted({
        (
            int(d.get("objectId") or 0),
            int(d.get("num") or 0),
        )
        for d in (drops or [])
        if isinstance(d, dict) and (d.get("dropExpected") or 0) > 0 and (d.get("num") or 0) > 0
    })
    return hashlib.sha256(json.dumps(canonical, separators=(",", ":")).encode("utf-8")).hexdigest()[:16]


def _strip_volatile_quest_drops(quest):
    if not isinstance(quest, dict):
        return
    quest.pop("sampleRuns", None)
    drops = quest.get("drops")
    if isinstance(drops, dict):
        for drop in drops.values():
            if isinstance(drop, dict):
                drop.pop("dropExpected", None)


def _normalize_event_shop_js(raw_bytes):
    """Strip volatile sampleRuns and dropExpected from event_shop.js for deterministic hashing."""
    try:
        text = raw_bytes.decode("utf-8").strip()
        prefix = "export const EVENT_SHOP_DATA ="
        if not text.startswith(prefix) or not text.endswith(";"):
            return raw_bytes
        data = json.loads(text[len(prefix) : -1].strip())
        if not isinstance(data, dict):
            return raw_bytes
        for event in data.get("events") or []:
            if not isinstance(event, dict):
                continue
            farm = event.get("farm")
            if not isinstance(farm, dict):
                continue
            for quest in farm.get("quests") or []:
                _strip_volatile_quest_drops(quest)
            for raid in farm.get("raids") or []:
                if isinstance(raid, dict):
                    for quest in raid.get("quests") or []:
                        _strip_volatile_quest_drops(quest)
        return json.dumps(data, sort_keys=True, separators=(",", ":"), ensure_ascii=False).encode("utf-8")
    except Exception:
        return raw_bytes


def _hash_json_dir(dir_path, combined):
    dir_hasher = hashlib.sha256()
    if dir_path and os.path.isdir(dir_path):
        for name in sorted(n for n in os.listdir(dir_path) if n.endswith(".json")):
            fpath = os.path.join(dir_path, name)
            if not os.path.isfile(fpath):
                continue
            with open(fpath, "rb") as f:
                content = f.read()
            entry = name.encode("utf-8") + b"\0" + content + b"\0"
            dir_hasher.update(entry)
            combined.update(entry)
    return dir_hasher.hexdigest()[:12]


def compute_data_hash(data_dir=DEFAULT_DATA_DIR, servant_info_dir=DEFAULT_SERVANT_INFO_DIR, servant_info_th_dir=None):
    """Return (64-char combined SHA-256 hex, dict of 12-char component prefixes)."""
    combined = hashlib.sha256()
    parts = {}
    for filename in ("servants.js", "craft_essences.js", "traits.js", "bond_growth.js", "event_shop.js"):
        path = os.path.join(data_dir, filename)
        try:
            with open(path, "rb") as f:
                raw = f.read()
        except OSError:
            raw = b""
        payload = _normalize_event_shop_js(raw) if filename == "event_shop.js" else raw
        parts[filename] = hashlib.sha256(payload).hexdigest()[:12]
        combined.update(filename.encode("utf-8") + b"\0" + payload + b"\0")

    if servant_info_th_dir is None:
        servant_info_th_dir = (
            DEFAULT_SERVANT_INFO_TH_DIR
            if servant_info_dir == DEFAULT_SERVANT_INFO_DIR
            else os.path.join(os.path.dirname(servant_info_dir), "servant_info_th")
        )
    parts["servant_info"] = _hash_json_dir(servant_info_dir, combined)
    parts["servant_info_th"] = _hash_json_dir(servant_info_th_dir, combined)
    return combined.hexdigest(), parts


def _fetch_quest_drops(url, etag=None):
    """GET quest detail URL; return ('NOT_MODIFIED', None), ('OK', drops), or ('ERROR', None)."""
    headers = {"User-Agent": "fgo-calculator-ci", "Accept-Encoding": "gzip"}
    if etag:
        headers["If-None-Match"] = etag
    for attempt in range(ATTEMPTS):
        try:
            req = urllib.request.Request(url, headers=headers)
            with urllib.request.urlopen(req, timeout=TIMEOUT_SECONDS) as resp:
                raw = resp.read()
                if resp.headers.get("Content-Encoding") == "gzip":
                    raw = gzip.decompress(raw)
                data = json.loads(raw.decode("utf-8"))
                if not isinstance(data, dict):
                    return ("ERROR", None)
                return ("OK", data.get("drops") or [])
        except urllib.error.HTTPError as e:
            if e.code == 304:
                return ("NOT_MODIFIED", None)
            if attempt < ATTEMPTS - 1:
                time.sleep(RETRY_DELAY_SECONDS)
        except Exception:
            if attempt < ATTEMPTS - 1:
                time.sleep(RETRY_DELAY_SECONDS)
    return ("ERROR", None)


def check_shop_probe(probe_path, api_base=DEFAULT_API_BASE, now=None):
    """Check whether active event window transitions or quest drop submissions changed."""
    try:
        with open(probe_path, "r", encoding="utf-8") as f:
            probe = json.load(f)
        if not isinstance(probe, dict):
            return "CHANGED"
    except Exception:
        return "CHANGED"

    moment = int(time.time()) if now is None else now
    next_ts = probe.get("nextTransitionAt")
    if isinstance(next_ts, int) and moment >= next_ts:
        return "CHANGED"

    base = api_base.rstrip("/")
    quests = probe.get("activeQuests") or []
    if not quests:
        return "UNCHANGED"

    def _check_one(q):
        qid = q.get("id")
        phase = q.get("phase")
        url = f"{base}/nice/JP/quest/{qid}/{phase}?lang=en"
        state, drops = _fetch_quest_drops(url, etag=q.get("etag"))
        if state == "ERROR":
            return "UNKNOWN"
        if state == "NOT_MODIFIED":
            return "UNCHANGED"
        if _drops_digest(drops) != q.get("dropsHash"):
            return "CHANGED"
        return "UNCHANGED"

    with concurrent.futures.ThreadPoolExecutor(max_workers=min(8, len(quests))) as pool:
        results = list(pool.map(_check_one, quests))

    if "CHANGED" in results:
        return "CHANGED"
    if "UNKNOWN" in results:
        return "UNKNOWN"
    return "UNCHANGED"


def main(argv=None):
    parser = CliArgumentParser(description="Check Atlas Academy data version (JP + NA) via /info")
    parser.add_argument("--version-file", default=DEFAULT_VERSION_FILE)
    parser.add_argument("--force", action="store_true")
    parser.add_argument("--check-shop", action="store_true")
    parser.add_argument("--shop-probe-file", default=DEFAULT_SHOP_PROBE_FILE)
    parser.add_argument("--wait-exports", type=int, default=0)
    parser.add_argument("--wait-interval", type=int, default=15)
    parser.add_argument("--fail-on-wait-timeout", action="store_true")
    parser.add_argument("--data-hash", action="store_true")
    parser.add_argument("--data-dir", default=DEFAULT_DATA_DIR)
    parser.add_argument("--servant-info-dir", default=DEFAULT_SERVANT_INFO_DIR)
    parser.add_argument("--servant-info-th-dir", default=None)
    args = parser.parse_args(argv)

    if args.data_hash:
        combined_hex, parts = compute_data_hash(args.data_dir, args.servant_info_dir, args.servant_info_th_dir)
        summary = " ".join(f"{k}={v}" for k, v in parts.items())
        print(f"data-hash parts: {summary}", file=sys.stderr)
        print(combined_hex)
        return 0

    url = os.environ.get("ATLAS_INFO_URL", DEFAULT_URL)
    jp_hash, na_hash, jp_ts, na_ts = fetch_info(url)
    latest = (jp_hash, na_hash)
    stored = _read_stored(args.version_file)
    stored = (stored.get("JP"), stored.get("NA"))
    status = decide(latest, stored, force=args.force)

    api_base = os.environ.get("ATLAS_API_BASE", DEFAULT_API_BASE)
    if status == "CHANGED":
        write_jp, write_na = latest[0], latest[1]
        if not args.force:
            wait_deadline = time.monotonic() + args.wait_exports if args.wait_exports > 0 else None
            interval = max(1, args.wait_interval)
            timed_out = []
            if latest[0] != stored[0] and jp_ts is not None:
                remaining = max(0.0, wait_deadline - time.monotonic()) if wait_deadline is not None else 0
                if not _wait_until_exports_ready("JP", jp_ts, api_base, remaining, interval):
                    write_jp = stored[0]
                    timed_out.append("JP")
                    print("JP exports still rebuilding (Last-Modified < /info timestamp); keeping previous JP baseline.", file=sys.stderr)
            if latest[1] != stored[1] and na_ts is not None:
                remaining = max(0.0, wait_deadline - time.monotonic()) if wait_deadline is not None else 0
                if not _wait_until_exports_ready("NA", na_ts, api_base, remaining, interval):
                    write_na = stored[1]
                    timed_out.append("NA")
                    print("NA exports still rebuilding (Last-Modified < /info timestamp); keeping previous NA baseline.", file=sys.stderr)
            if args.fail_on_wait_timeout and timed_out:
                print(
                    f"Timed out waiting {args.wait_exports}s for {', '.join(timed_out)} exports to finish rebuilding.",
                    file=sys.stderr,
                    flush=True,
                )
                return 1
            if stored[0] is not None and stored[1] is not None and write_jp == stored[0] and write_na == stored[1]:
                # Every changed region is still rebuilding: keep the old baseline and skip the wasteful sync.
                status = check_shop_probe(args.shop_probe_file, api_base=api_base) if args.check_shop else "UNCHANGED"
                write_jp = write_na = None
        if status == "CHANGED" and write_jp is not None and write_na is not None:
            _write_version(args.version_file, write_jp, write_na)
    elif status == "UNCHANGED" and args.check_shop:
        status = check_shop_probe(args.shop_probe_file, api_base=api_base)

    print(f"DATA_VERSION=JP:{latest[0] or '-'}|NA:{latest[1] or '-'}")
    print(f"CHECK={status}")

    output_file = os.environ.get("GITHUB_OUTPUT")
    if output_file:
        with open(output_file, "a", encoding="utf-8") as f:
            f.write(f"CHECK={status}\n")

    return 0


if __name__ == "__main__":
    sys.exit(main())
