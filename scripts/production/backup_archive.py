"""Read and write the full Life Dashboard v1 backup format."""

import hashlib
import json
import re
import shutil
import sys
from datetime import datetime, timezone
from pathlib import Path
from stat import S_ISLNK
from zipfile import ZIP_DEFLATED, BadZipFile, ZipFile


COVER_NAME = re.compile(r"[A-Za-z0-9][A-Za-z0-9_.-]*")


def sha256(path):
    with path.open("rb") as source:
        return hashlib.file_digest(source, "sha256").hexdigest()


def write_backup(directory, destination):
    dump = directory / "database.dump"
    files = sorted((directory / "book-covers").iterdir())
    if not dump.is_file() or dump.stat().st_size == 0:
        raise ValueError("Database dump is missing or empty")
    for path in files:
        if not path.is_file() or path.is_symlink() or not COVER_NAME.fullmatch(path.name):
            raise ValueError(f"Invalid cover file: {path.name}")
    entries = [(dump, "database.dump")] + [(path, f"book-covers/{path.name}") for path in files]
    records = [{"file": name, "sha256": sha256(path)} for path, name in entries]
    manifest = {
        "formatVersion": 1,
        "createdAt": datetime.now(timezone.utc).isoformat(),
        "database": records[0],
        "bookCovers": records[1:],
    }
    with ZipFile(destination, "x", compression=ZIP_DEFLATED) as archive:
        for path, name in entries:
            archive.write(path, name)
        archive.writestr("manifest.json", json.dumps(manifest))


def extract_backup(source, directory):
    with ZipFile(source) as archive:
        entries = archive.infolist()
        names = {entry.filename for entry in entries}
        if len(entries) != len(names) or any(entry.is_dir() or S_ISLNK(entry.external_attr >> 16) for entry in entries):
            raise ValueError("Duplicate, directory or symbolic link entry")
        manifest_entry = archive.getinfo("manifest.json")
        if manifest_entry.file_size > 1024 * 1024:
            raise ValueError("Backup manifest is too large")
        manifest = json.loads(archive.read(manifest_entry).decode("utf-8-sig"))
        if manifest["formatVersion"] != 1 or manifest["database"]["file"] != "database.dump":
            raise ValueError("Unsupported backup format")
        covers = manifest["bookCovers"]
        for record in covers:
            prefix, _, name = record["file"].partition("/")
            if prefix != "book-covers" or not COVER_NAME.fullmatch(name):
                raise ValueError("Invalid cover path")
        records = [manifest["database"], *covers]
        if names != {"manifest.json", *(record["file"] for record in records)} or len(records) + 1 != len(names):
            raise ValueError("Backup manifest does not match the archive")
        (directory / "book-covers").mkdir()
        for record in records:
            path = directory / record["file"]
            with archive.open(record["file"]) as data, path.open("xb") as output:
                shutil.copyfileobj(data, output)
            if path.stat().st_size == 0 or sha256(path) != record["sha256"].lower():
                raise ValueError(f"Invalid size or SHA-256: {record['file']}")


if __name__ == "__main__":
    try:
        action, source, destination = sys.argv[1:]
        {"write": write_backup, "extract": extract_backup}[action](Path(source), Path(destination))
    except (BadZipFile, OSError, TypeError, ValueError, KeyError) as error:
        sys.exit(f"Backup archive error: {error}")
