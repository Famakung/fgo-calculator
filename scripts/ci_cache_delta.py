#!/usr/bin/env python3
"""Base + delta image cache helper for the deploy workflow.

The three image caches (static images, saint graphs, buff icons) are split into a
fixed-key BASE blob holding the bulk of the files and a data_version-keyed DELTA
blob holding only what a sync added since the base was saved. `prepare` records the
base file set and overlays the restored delta onto the working tree before the sync;
`collect` stages the newly added (or, under --force, newer) files back into the delta
staging dir after the sync so the delta cache step saves just those.

Standard library only. Every destination is resolved with os.path.realpath and
asserted to stay inside the repo root and inside one of the allowed --dirs.
"""

import os
import shutil
import sys
from pathlib import Path

try:
    from cli_utils import CliArgumentParser, EX_OK, EX_ERROR
except ImportError:
    from scripts.cli_utils import CliArgumentParser, EX_OK, EX_ERROR


def _fail(message: str) -> None:
    print(f"error: {message}", file=sys.stderr)
    sys.exit(EX_ERROR)


def _within(path: Path, root: Path) -> bool:
    """True when `path` (already realpath-resolved) lives at or under `root`."""
    path_r = os.path.realpath(str(path))
    root_r = os.path.realpath(str(root))
    return path_r == root_r or path_r.startswith(root_r + os.sep)


def _link_or_copy(src: Path, dest: Path) -> None:
    """Hardlink src -> dest through a sibling temp file, falling back to a copy.

    Staging into `dest.tmp.<pid>` and `os.replace`ing it lets an older destination
    be overwritten whatever its inode. When src and dest are already the same inode
    (a hardlink made by an earlier `prepare`), neither os.link nor shutil.copy2 can
    proceed, so that case returns early instead of raising.
    """
    dest.parent.mkdir(parents=True, exist_ok=True)
    if dest.exists() and os.path.samefile(src, dest):
        return
    tmp = dest.with_name(f"{dest.name}.tmp.{os.getpid()}")
    try:
        try:
            os.link(src, tmp)
        except OSError:
            shutil.copy2(src, tmp)
        os.replace(tmp, dest)
    except OSError:
        tmp.unlink(missing_ok=True)
        raise


def _iter_files(root: Path):
    for dirpath, _dirnames, filenames in os.walk(root):
        for name in filenames:
            yield Path(dirpath) / name


def _resolve_dest(repo_root: Path, allowed_dirs, rel_posix: str) -> Path:
    dest = repo_root / rel_posix
    dest_r = Path(os.path.realpath(str(dest)))
    if not _within(dest, repo_root):
        _fail(f"delta path escapes repo root: {rel_posix}")
    if not any(_within(dest, d) for d in allowed_dirs):
        _fail(f"delta path escapes allowed --dirs: {rel_posix}")
    return dest_r


def cmd_prepare(args) -> int:
    repo_root = Path.cwd().resolve()
    allowed_dirs = [(repo_root / d).resolve() for d in args.dirs]

    base_paths = []
    if not args.skip_manifest:
        if not args.manifest:
            _fail("--manifest is required unless --skip-manifest is set")
        manifest_path = Path(args.manifest)
        manifest_path.parent.mkdir(parents=True, exist_ok=True)
        for d in args.dirs:
            root = repo_root / d
            if not root.is_dir():
                continue
            for path in _iter_files(root):
                base_paths.append(path.relative_to(repo_root).as_posix())
        base_paths.sort()
        manifest_path.write_text("\n".join(base_paths) + ("\n" if base_paths else ""), encoding="utf-8")

    delta_dir = Path(args.delta_dir)
    if delta_dir.is_dir():
        for path in _iter_files(delta_dir):
            if path.name == ".keep":
                continue
            rel_posix = path.relative_to(delta_dir).as_posix()
            dest = _resolve_dest(repo_root, allowed_dirs, rel_posix)
            _link_or_copy(path, dest)

    if args.skip_manifest:
        print(f"Delta prepare ({args.delta_dir}): manifest skipped (overlay only).", file=sys.stderr)
    else:
        print(f"Delta prepare ({args.delta_dir}): {len(base_paths)} base file(s) recorded.", file=sys.stderr)
    return EX_OK


def cmd_collect(args) -> int:
    repo_root = Path.cwd().resolve()
    allowed_dirs = [(repo_root / d).resolve() for d in args.dirs]
    delta_dir = Path(args.delta_dir)
    delta_dir.mkdir(parents=True, exist_ok=True)
    (delta_dir / ".keep").touch()

    if args.base_hit != "true":
        # No base blob was restored: nothing to diff against. Drop any stale delta
        # (a fresh base will be saved at Post-step, carrying the full working tree).
        for child in delta_dir.iterdir():
            if child.name == ".keep":
                continue
            if child.is_dir():
                shutil.rmtree(child)
            else:
                child.unlink()
        print(f"Delta collect ({args.delta_dir}): base miss, delta cleared.", file=sys.stderr)
        return EX_OK

    manifest_path = Path(args.manifest)
    base_set = set()
    manifest_mtime = 0.0
    if manifest_path.is_file():
        base_set = set(manifest_path.read_text(encoding="utf-8").splitlines())
        manifest_mtime = os.path.getmtime(manifest_path)

    staged = 0
    for d in args.dirs:
        root = repo_root / d
        if not root.is_dir():
            continue
        for path in _iter_files(root):
            rel_posix = path.relative_to(repo_root).as_posix()
            newer = args.force == "true" and os.path.getmtime(path) > manifest_mtime
            if rel_posix in base_set and not newer:
                continue
            dest = _resolve_dest(repo_root, allowed_dirs, rel_posix)
            dest_delta = delta_dir / rel_posix
            _link_or_copy(path, dest_delta)
            staged += 1

    print(f"Delta collect ({args.delta_dir}): {staged} file(s) staged.", file=sys.stderr)
    return EX_OK


def main(argv=None) -> int:
    parser = CliArgumentParser(description="Stage newly generated image files into the delta cache dir.")
    sub = parser.add_subparsers(dest="command", required=True)

    prepare = sub.add_parser("prepare", help="Record the base file set and overlay the restored delta.")
    prepare.add_argument("--manifest", default=None)
    prepare.add_argument("--skip-manifest", action="store_true", help="Overlay delta files without walking base dirs or writing manifest.")
    prepare.add_argument("--delta-dir", required=True)
    prepare.add_argument("--dirs", nargs="+", required=True)

    collect = sub.add_parser("collect", help="Stage files added since the base was recorded into the delta dir.")
    collect.add_argument("--manifest", required=True)
    collect.add_argument("--delta-dir", required=True)
    collect.add_argument("--base-hit", required=True, choices=["true", "false"])
    collect.add_argument("--force", default="false", choices=["true", "false"])
    collect.add_argument("--dirs", nargs="+", required=True)

    args = parser.parse_args(argv)
    if args.command == "prepare":
        return cmd_prepare(args)
    return cmd_collect(args)


if __name__ == "__main__":
    sys.exit(main())
