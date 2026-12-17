#!/usr/bin/env python3
"""
Fetch and convert Atlas Academy bordered Craft Essence (CE) face icons to WebP.
Source URL: https://static.atlasacademy.io/JP/Faces/f_{long_id}_bordered.png
Outputs:
  - public/craft_essences/{ce_id}.webp (142x155 WebP, lossless)

Dynamic: Resolves 8-digit face IDs directly from Atlas Academy data (extraAssets.faces.equip),
eliminating hardcoded ID mappings.
"""

import io
import json
import os
import re
import shutil
import sys
import time
from concurrent.futures import ThreadPoolExecutor, as_completed
from PIL import Image

# Bound decoded image size (decompression-bomb guard) for downloaded PNGs.
Image.MAX_IMAGE_PIXELS = 25_000_000

try:
    from atlas_http import DEFAULT_WORKERS, IMAGE_MAX_BYTES, fetch_url
except ImportError:
    from scripts.atlas_http import DEFAULT_WORKERS, IMAGE_MAX_BYTES, fetch_url

try:
    from cli_utils import CliArgumentParser, EX_ERROR, EX_OK, assert_contained as _assert_contained
except ImportError:
    from scripts.cli_utils import CliArgumentParser, EX_ERROR, EX_OK, assert_contained as _assert_contained

BASE_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
CE_DIR = os.path.join(BASE_DIR, "public", "craft_essences")
CE_DATA_JS = os.path.join(BASE_DIR, "src", "scripts", "data", "craft_essences.js")
DEFAULT_CACHE_DIR = os.path.join(BASE_DIR, ".cache", "atlas")
EXPORT_URL = "https://api.atlasacademy.io/export/JP/nice_equip_lang_en.json"

_NUMERIC_ID_RE = re.compile(r"^\d+$")
FACE_ICON_SIZE = (142, 155)
BORDERED_RETRY_ATTEMPTS = 12
BORDERED_RETRY_INTERVAL = 30


def _is_valid_bordered_face(path: str) -> bool:
    """True when path is non-empty and not an unbordered CE WebP (wrong size or opaque corners)."""
    if not (os.path.exists(path) and os.path.getsize(path) > 0):
        return False
    try:
        with Image.open(path) as img:
            if img.size != FACE_ICON_SIZE or "A" not in img.getbands():
                return False
            rgba = img if img.mode == "RGBA" else img.convert("RGBA")
            w, h = rgba.size
            return (
                min(
                    rgba.getpixel((0, 0))[3],
                    rgba.getpixel((w - 1, 0))[3],
                    rgba.getpixel((0, h - 1))[3],
                    rgba.getpixel((w - 1, h - 1))[3],
                )
                < 128
            )
    except Exception:
        return True


class CEFaceMap(dict):
    """Dict of Atlas equip ID -> face_id, carrying cno_to_id mapping for CLI compatibility."""

    def __init__(self, *args, cno_to_id=None, **kwargs):
        super().__init__(*args, **kwargs)
        self.cno_to_id = cno_to_id or {}


def extract_face_id(equip: dict) -> str:
    """Extract 8-digit face icon ID from equip extraAssets."""
    faces = equip.get("extraAssets", {}).get("faces", {}).get("equip", {})
    if not faces:
        return ""
    face_url = list(faces.values())[0] if isinstance(faces, dict) else str(faces)
    match = re.search(r"f_(\d+)\.png", face_url)
    return match.group(1) if match else ""


def _male_alt_faces(equip: dict) -> dict:
    """Map male-master alternate equip id -> 8-digit face id from script.maleImage.faces.equip."""
    script = equip.get("script")
    male = script.get("maleImage") if isinstance(script, dict) else None
    faces = male.get("faces") if isinstance(male, dict) else None
    equip_faces = faces.get("equip") if isinstance(faces, dict) else None
    if not isinstance(equip_faces, dict):
        return {}
    out = {}
    for key, url in equip_faces.items():
        if not str(key).isdigit() or not isinstance(url, str):
            continue
        match = re.search(r"f_(\d+)\.png", url)
        if match:
            out[str(key)] = match.group(1)
    return out


def _migrate_single_ce(cid: int, ce_id: str, dry_run: bool) -> bool:
    target_file = os.path.join(CE_DIR, f"{ce_id}.webp")
    candidates = [f"{cid:04d}.webp", f"{cid}.webp"]
    migrated = False
    for cand in candidates:
        if cand == f"{ce_id}.webp":
            continue
        old_file = os.path.join(CE_DIR, cand)
        if os.path.isfile(old_file):
            if not dry_run:
                if not os.path.exists(target_file):
                    shutil.move(old_file, target_file)
                else:
                    os.remove(old_file)
            migrated = True
    return migrated


def _cleanup_legacy_ce_files(dry_run: bool):
    if dry_run or not os.path.isdir(CE_DIR):
        return
    for entry in os.listdir(CE_DIR):
        if entry.endswith(".webp") and entry[:-5].isdigit() and int(entry[:-5]) < 10000:
            try:
                os.remove(os.path.join(CE_DIR, entry))
            except OSError:
                pass


def migrate_ce_images(data: list, dry_run: bool = False):
    """One-time migration renaming existing public/craft_essences/{cno}.webp to {ce_id}.webp."""
    if not os.path.isdir(CE_DIR):
        return
    legacy_entries = {
        entry
        for entry in os.listdir(CE_DIR)
        if entry.endswith(".webp") and entry[:-5].isdigit() and int(entry[:-5]) < 10000
    }
    if not legacy_entries:
        return
    migrated = sum(
        1
        for ce in data
        if ce.get("collectionNo", 0) > 0
        and ce.get("id")
        and (
            f"{ce['collectionNo']:04d}.webp" in legacy_entries
            or f"{ce['collectionNo']}.webp" in legacy_entries
        )
        and _migrate_single_ce(ce["collectionNo"], ce["id"], dry_run)
    )
    _cleanup_legacy_ce_files(dry_run)
    if migrated > 0:
        print(f"Migrated {migrated} CE image(s) to Atlas IDs.", file=sys.stderr)


def load_ce_face_map(
    cache_dir: str = DEFAULT_CACHE_DIR, force: bool = False, dry_run: bool = False, equip_data: list = None
) -> CEFaceMap:
    """Load or download nice_equip_lang_en.json and build an Atlas equip ID -> face_id map."""
    if equip_data is not None:
        data = equip_data
    else:
        os.makedirs(cache_dir, exist_ok=True)
        cache_file = os.path.join(cache_dir, "nice_equip_lang_en.json")

        if not force and os.path.exists(cache_file):
            try:
                with open(cache_file, "r", encoding="utf-8") as f:
                    data = json.load(f)
            except Exception:
                data = None
        else:
            data = None

        if data is None:
            print("Fetching latest Craft Essence catalog from Atlas Academy...", file=sys.stderr)
            raw_bytes, _ = fetch_url(EXPORT_URL, timeout=30, retries=3)
            data = json.loads(raw_bytes.decode("utf-8"))

            with open(cache_file, "w", encoding="utf-8") as f:
                json.dump(data, f, ensure_ascii=False)

    migrate_ce_images(data, dry_run=dry_run)

    face_map = {}
    cno_to_id = {}
    for ce in data:
        cid = ce.get("collectionNo", 0)
        ce_id = ce.get("id")
        if cid > 0 and ce_id:
            s_id = str(ce_id)
            cno_to_id[f"{cid:04d}"] = s_id
            cno_to_id[str(cid)] = s_id
            face_id = extract_face_id(ce)
            if face_id:
                face_map[s_id] = face_id
        # Male-master alternate faces live in script.maleImage (not extraAssets, not top-level equips).
        for alt_key, alt_face_id in _male_alt_faces(ce).items():
            face_map[alt_key] = alt_face_id

    return CEFaceMap(face_map, cno_to_id=cno_to_id)


def load_active_ce_ids() -> list:
    """Parse active CE IDs from src/scripts/data/craft_essences.js (including grouped options)."""
    if not os.path.exists(CE_DATA_JS):
        return []

    with open(CE_DATA_JS, "r", encoding="utf-8") as f:
        content = f.read()

    found_keys = re.findall(r'^\s*["\']?(\d{5,8})["\']?\s*:\s*\{', content, re.MULTILINE)
    opt_keys = re.findall(r'["\']?(\d{5,8})["\']?\s*:\s*\{\s*name:', content)
    return sorted(list(set(found_keys + opt_keys)))


def download_and_convert(item):
    ce_id, long_id, force, dry_run = item
    bordered_url = f"https://static.atlasacademy.io/JP/Faces/f_{long_id}_bordered.png"

    if not _NUMERIC_ID_RE.fullmatch(str(ce_id)):
        return (ce_id, False, f"unsafe ce id: {ce_id!r}", bordered_url)
    dest_file = os.path.join(CE_DIR, f"{ce_id}.webp")
    try:
        _assert_contained(dest_file, CE_DIR)
    except ValueError as exc:
        return (ce_id, False, str(exc), bordered_url)

    if not force and _is_valid_bordered_face(dest_file):
        return (ce_id, True, "EXISTS", bordered_url)

    if dry_run:
        return (ce_id, True, "DRY_RUN", bordered_url)

    # Never fall back to plain 128x128 PNG: Atlas generates *_bordered.png a few minutes
    # after JSON exports finish, so 404s retry in sync_ces instead of caching unbordered art.
    try:
        img_data, _ = fetch_url(bordered_url, timeout=15, retries=3, max_bytes=IMAGE_MAX_BYTES)
    except Exception as e:
        return (ce_id, False, str(e), bordered_url)

    tmp_file = dest_file + ".tmp"
    try:
        img = Image.open(io.BytesIO(img_data)).convert("RGBA")
        os.makedirs(CE_DIR, exist_ok=True)
        img.save(tmp_file, "WEBP", lossless=True, method=6)
        os.replace(tmp_file, dest_file)
        return (ce_id, True, f"{img.size[0]}x{img.size[1]}", bordered_url)
    except Exception as e:
        if os.path.exists(tmp_file):
            try:
                os.remove(tmp_file)
            except OSError:
                pass
        return (ce_id, False, str(e), bordered_url)


def sync_ces(
    items_map=None, ids=None, extra_ids=None, workers=DEFAULT_WORKERS, force=False, dry_run=False, cache_dir=DEFAULT_CACHE_DIR, equip_data=None
):
    """Sync CE icons from Atlas Academy, skipping existing files if force=False.

    `extra_ids` are Atlas equip IDs (e.g. servant bond CEs) added to the default active-CE set so
    their bordered faces live in the same public/craft_essences/ directory.
    """
    target_ids = None
    if items_map is None:
        face_map = load_ce_face_map(cache_dir=cache_dir, force=force, dry_run=dry_run, equip_data=equip_data)
        cno_to_id = getattr(face_map, "cno_to_id", {})
        target_ids = [cno_to_id.get(cid, cid) for cid in ids] if ids else load_active_ce_ids()
        if extra_ids:
            target_ids = list(dict.fromkeys([*target_ids, *(cno_to_id.get(cid, cid) for cid in extra_ids)]))
        items_map = {cid: face_map[cid] for cid in target_ids if cid in face_map}

    if target_ids is not None:
        items = [(cid, items_map[cid], force, dry_run) for cid in target_ids if cid in items_map]
    elif ids:
        items = [(cid, items_map[cid], force, dry_run) for cid in ids if cid in items_map]
    else:
        items = [(cid, lid, force, dry_run) for cid, lid in sorted(items_map.items())]

    missing_or_target = [it for it in items if force or not _is_valid_bordered_face(os.path.join(CE_DIR, f"{it[0]}.webp"))]
    if not missing_or_target and not force:
        print(f"All {len(items)} Craft Essence images exist on disk. No download needed.", file=sys.stderr)
        return True

    print(f"Processing {len(missing_or_target)} Craft Essences ({len(missing_or_target)} WebP files)...", file=sys.stderr)
    start_time = time.time()
    success_count = 0
    failed_items = []

    with ThreadPoolExecutor(max_workers=workers) as executor:
        futures = {executor.submit(download_and_convert, item): item for item in missing_or_target}
        for i, future in enumerate(as_completed(futures), 1):
            item = futures[future]
            ce_id, success, detail, url = future.result()
            if success:
                success_count += 1
                if i % 10 == 0 or i == len(missing_or_target):
                    print(f"[{i}/{len(missing_or_target)}] Done: {ce_id} ({detail})", file=sys.stderr)
            else:
                failed_items.append(item)
                print(f"[{i}/{len(missing_or_target)}] FAILED: {ce_id} from {url} - {detail}", file=sys.stderr)

    attempt = 0
    while failed_items and not dry_run and attempt < BORDERED_RETRY_ATTEMPTS:
        attempt += 1
        print(
            f"Retrying {len(failed_items)} failed bordered CE icon(s) in {BORDERED_RETRY_INTERVAL}s (attempt {attempt}/{BORDERED_RETRY_ATTEMPTS})...",
            file=sys.stderr,
        )
        time.sleep(BORDERED_RETRY_INTERVAL)
        next_failed = []
        with ThreadPoolExecutor(max_workers=workers) as executor:
            retry_futures = {executor.submit(download_and_convert, item): item for item in failed_items}
            for future in as_completed(retry_futures):
                item = retry_futures[future]
                ce_id, success, detail, url = future.result()
                if success:
                    success_count += 1
                    print(f"[retry {attempt}] Done: {ce_id} ({detail})", file=sys.stderr)
                else:
                    next_failed.append(item)
                    print(f"[retry {attempt}] FAILED: {ce_id} from {url} - {detail}", file=sys.stderr)
        failed_items = next_failed

    fail_count = len(failed_items)
    elapsed = time.time() - start_time
    print(f"CE Sync finished in {elapsed:.1f}s: {success_count} succeeded, {fail_count} failed.", file=sys.stderr)
    return fail_count == 0


def main(argv=None):
    parser = CliArgumentParser(description="Fetch and convert CE icons to bordered WebP dynamically")
    parser.add_argument("--ids", nargs="+", help="Specific CE IDs to process (e.g. 0330 0910)")
    parser.add_argument("--workers", type=int, default=DEFAULT_WORKERS, help="Parallel worker threads")
    parser.add_argument("--force", action="store_true", help="Force re-download and overwrite existing files")
    parser.add_argument("--dry-run", action="store_true", help="Print actions without modifying files")
    parser.add_argument("--cache-dir", default=DEFAULT_CACHE_DIR, help="Atlas API cache directory")
    args = parser.parse_args(argv)

    ok = sync_ces(ids=args.ids, workers=args.workers, force=args.force, dry_run=args.dry_run, cache_dir=args.cache_dir)
    return EX_OK if ok else EX_ERROR


if __name__ == "__main__":
    sys.exit(main())
