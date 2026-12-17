"""Publish the daily backup set and its SHA-256 manifest for read-only SFTP."""

import grp
import os
import re
import shutil
import stat
import sys
from datetime import date
from pathlib import Path
from zipfile import BadZipFile

from backup_archive import check_backup, sha256


DAILY_NAME = re.compile(r"daily-([0-9]{4}-[0-9]{2}-[0-9]{2})\.zip")


def is_daily(path):
    match = DAILY_NAME.fullmatch(path.name)
    if match is None:
        return False
    try:
        date.fromisoformat(match[1])
        return True
    except ValueError:
        return False


def require_directory(path, owner, mode, group=None):
    info = path.lstat()
    if (
        not stat.S_ISDIR(info.st_mode)
        or info.st_uid != owner
        or stat.S_IMODE(info.st_mode) != mode
        or (group is not None and info.st_gid != group)
    ):
        raise ValueError(f"Unexpected ownership or permissions: {path}")


def publish_file(staged, destination, owner, group):
    with staged.open("rb") as stream:
        os.fchown(stream.fileno(), owner, group)
        os.fchmod(stream.fileno(), 0o640)
        os.fsync(stream.fileno())
    staged.replace(destination)


def publish_daily(source, destination, owner, group):
    if source.resolve() == destination.resolve():
        raise ValueError("Backup source and SFTP destination must be separate")
    require_directory(destination, owner, 0o750, group)
    archives = sorted(path for path in source.iterdir() if is_daily(path))
    if not 1 <= len(archives) <= 7:
        raise ValueError("Expected between one and seven daily archives")
    for archive in archives:
        info = archive.lstat()
        if not stat.S_ISREG(info.st_mode) or info.st_size == 0:
            raise ValueError(f"Daily archive is not a nonempty regular file: {archive.name}")

    # The production lock serializes publishers. The private staging files
    # can be cleared after an interruption without touching published ZIPs.
    staging = destination / ".publish"
    staging.mkdir(mode=0o700, exist_ok=True)
    require_directory(staging, owner, 0o700)
    staged_zip = staging / "archive.tmp"
    staged_manifest = staging / "manifest.tmp"
    for path in (staged_zip, staged_manifest):
        path.unlink(missing_ok=True)

    try:
        records = []
        for archive in archives:
            digest = sha256(archive)
            records.append(f"{digest}  {archive.name}\n")
            visible = destination / archive.name
            if visible.is_symlink() or (visible.exists() and not visible.is_file()):
                raise ValueError(f"Unexpected SFTP archive type: {visible.name}")
            if visible.is_file():
                info = visible.stat()
                if (
                    info.st_uid == owner
                    and info.st_gid == group
                    and stat.S_IMODE(info.st_mode) == 0o640
                    and info.st_size == archive.stat().st_size
                    and sha256(visible) == digest
                ):
                    continue
            shutil.copyfile(archive, staged_zip)
            if sha256(staged_zip) != digest:
                raise OSError(f"SHA-256 mismatch while staging {archive.name}")
            check_backup(staged_zip)
            publish_file(staged_zip, visible, owner, group)
            print(f"Published {archive.name}", flush=True)

        staged_manifest.write_text("".join(records), encoding="ascii")
        publish_file(staged_manifest, destination / "SHA256SUMS", owner, group)
        current = {archive.name for archive in archives}
        for path in destination.iterdir():
            if path.name not in current and is_daily(path) and not path.is_symlink() and path.is_file():
                path.unlink()
                print(f"Rotated {path.name}", flush=True)
        print(f"Published SHA256SUMS for {len(archives)} daily archive(s)", flush=True)
    finally:
        for path in (staged_zip, staged_manifest):
            path.unlink(missing_ok=True)


if __name__ == "__main__":
    os.umask(0o077)
    try:
        if os.geteuid() != 0:
            raise ValueError("Publishing SFTP backups requires root")
        source, destination = map(Path, sys.argv[1:])
        publish_daily(source, destination, 0, grp.getgrnam("ld-backup").gr_gid)
    except (BadZipFile, OSError, TypeError, ValueError, KeyError) as error:
        sys.exit(f"External backup publication failed: {error}")
