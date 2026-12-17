import os
import subprocess
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch
from zipfile import BadZipFile

from backup_archive import check_backup, write_backup
from publish_backups import publish_daily


class PublishBackupsTest(unittest.TestCase):
    def setUp(self):
        work = tempfile.TemporaryDirectory()
        self.addCleanup(work.cleanup)
        base = Path(work.name)
        self.source = base / "source"
        self.destination = base / "destination"
        self.contents = base / "contents"
        self.source.mkdir()
        self.destination.mkdir(mode=0o750)
        (self.contents / "book-covers").mkdir(parents=True)

    def archive(self, day, value):
        path = self.source / f"daily-2026-02-{day:02d}.zip"
        path.unlink(missing_ok=True)
        (self.contents / "database.dump").write_bytes(value)
        write_backup(self.contents, path)
        return path

    def publish(self):
        publish_daily(self.source, self.destination, os.geteuid(), os.getegid())

    def verify_manifest(self):
        subprocess.run(["sha256sum", "-c", "SHA256SUMS"], cwd=self.destination, check=True, capture_output=True)

    def test_publish_replace_and_rotate(self):
        for day in range(1, 8):
            self.archive(day, f"backup {day}".encode())
        (self.source / "pre-release.zip").write_bytes(b"private")
        (self.destination / "manual-note.txt").touch()
        self.publish()
        self.verify_manifest()
        self.assertEqual(len(list(self.destination.glob("daily-*.zip"))), 7)
        self.assertFalse((self.destination / "pre-release.zip").exists())
        changed = self.archive(7, b"new contents")
        unchanged = self.destination / "daily-2026-02-06.zip"
        original_inode = unchanged.stat().st_ino
        (self.source / "daily-2026-02-01.zip").unlink()
        self.archive(8, b"another day")
        with (self.destination / changed.name).open("rb") as old_handle:
            self.publish()
            self.assertNotEqual(old_handle.read(), changed.read_bytes())
        self.verify_manifest()
        self.assertEqual(unchanged.stat().st_ino, original_inode)
        self.assertEqual((self.destination / changed.name).read_bytes(), changed.read_bytes())
        self.assertFalse((self.destination / "daily-2026-02-01.zip").exists())
        self.assertTrue((self.destination / "manual-note.txt").exists())
        self.assertEqual((self.destination / "SHA256SUMS").stat().st_mode & 0o777, 0o640)
        self.assertEqual((self.destination / changed.name).stat().st_mode & 0o777, 0o640)
        restored = self.source.parent / "restored"
        restored.mkdir()
        check_backup(self.destination / changed.name, restored)
        self.assertEqual((restored / "database.dump").read_bytes(), b"new contents")

    def test_corruption_and_empty_source_preserve_known_good_publication(self):
        archive = self.archive(1, b"original")
        self.publish()
        published = self.destination / archive.name
        original = published.read_bytes()
        archive.write_bytes(b"corrupt")
        with self.assertRaises(BadZipFile):
            self.publish()
        self.assertEqual(published.read_bytes(), original)
        archive.unlink()
        with self.assertRaises(ValueError):
            self.publish()
        self.verify_manifest()
        self.assertEqual(list((self.destination / ".publish").iterdir()), [])

    def test_copy_hash_mismatch_does_not_replace_published_archive(self):
        archive = self.archive(1, b"original")
        self.publish()
        original = (self.destination / archive.name).read_bytes()
        self.archive(1, b"updated")

        def partial_copy(_source, destination):
            destination.write_bytes(b"interrupted")

        with patch("publish_backups.shutil.copyfile", side_effect=partial_copy):
            with self.assertRaisesRegex(OSError, "SHA-256 mismatch"):
                self.publish()
        self.assertEqual((self.destination / archive.name).read_bytes(), original)
        self.verify_manifest()


if __name__ == "__main__":
    unittest.main()
