import os
import sqlite3
import stat
import tempfile
import unittest
from contextlib import closing
from pathlib import Path
from unittest.mock import patch

import app


class UpgradeBackupTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.previous_db = app.DB_PATH
        app.DB_PATH = Path(self.tmp.name) / "pharmacy.sqlite"
        self.backup_dir = app.DB_PATH.parent / "pre-upgrade-backups"

    def tearDown(self):
        app.DB_PATH = self.previous_db
        self.tmp.cleanup()

    def version(self, path=None):
        with closing(sqlite3.connect(path or app.DB_PATH)) as con:
            return con.execute("PRAGMA user_version").fetchone()[0]

    def backups(self):
        return sorted(self.backup_dir.glob("*.sqlite")) if self.backup_dir.exists() else []

    def make_old_database(self):
        with closing(sqlite3.connect(app.DB_PATH)) as con:
            con.executescript("""CREATE TABLE products (
                id INTEGER PRIMARY KEY,legacy_id INTEGER UNIQUE,name TEXT NOT NULL,
                unit TEXT NOT NULL DEFAULT 'Unit');
                CREATE TABLE batches (
                id INTEGER PRIMARY KEY,product_id INTEGER NOT NULL REFERENCES products(id),
                batch_no TEXT NOT NULL,expiry TEXT NOT NULL,qty INTEGER NOT NULL DEFAULT 0,
                cost_paise INTEGER NOT NULL DEFAULT 0,sale_paise INTEGER NOT NULL DEFAULT 0,
                UNIQUE(product_id,batch_no,expiry));""")
            con.execute("INSERT INTO products(id,legacy_id,name,unit) VALUES (1,999999,'Old Drug','Piece')")
            con.execute("INSERT INTO batches(product_id,batch_no,expiry,qty) "
                        "VALUES (1,'KEEP','2099-12',7)")
            con.commit()

    def test_fresh_install_and_unchanged_restart_make_no_snapshots(self):
        self.assertFalse(app.DB_PATH.exists())
        self.assertIsNone(app.initialize())
        self.assertEqual(self.version(), app.SCHEMA_VERSION)
        self.assertEqual(self.backups(), [])
        with app.connect() as con:
            con.execute("UPDATE products SET name='User edit' WHERE id=1")
        self.assertIsNone(app.initialize())
        self.assertEqual(self.backups(), [])
        with app.connect() as con:
            self.assertEqual(con.execute("SELECT name FROM products WHERE id=1").fetchone()[0],
                             "User edit")

    def test_old_schema_is_snapshotted_before_upgrade_and_all_backups_retained(self):
        self.make_old_database()
        snapshot = app.initialize()
        self.assertTrue(snapshot.is_file())
        self.assertIn("before-v0-to-v1", snapshot.name)
        self.assertEqual(self.backups(), [snapshot])
        self.assertEqual(self.version(snapshot), 0)
        self.assertEqual(self.version(), app.SCHEMA_VERSION)
        with closing(sqlite3.connect(snapshot)) as old:
            self.assertEqual(old.execute("PRAGMA integrity_check").fetchone()[0], "ok")
            self.assertEqual(old.execute("SELECT qty FROM batches WHERE batch_no='KEEP'").fetchone()[0], 7)
            self.assertNotIn("manufacturer", [row[1] for row in old.execute("PRAGMA table_info(products)")])
        with app.connect() as upgraded:
            self.assertEqual(upgraded.execute("SELECT qty FROM batches WHERE batch_no='KEEP'").fetchone()[0], 7)
            self.assertIn("manufacturer", [row[1] for row in upgraded.execute("PRAGMA table_info(products)")])
        if os.name != "nt":
            self.assertEqual(stat.S_IMODE(snapshot.stat().st_mode), 0o600)
        self.assertIsNone(app.initialize())
        self.assertEqual(self.backups(), [snapshot])
        with app.connect() as con:
            con.execute("PRAGMA user_version=0")
        second = app.initialize()
        self.assertNotEqual(second, snapshot)
        self.assertEqual(set(self.backups()), {snapshot, second})
        self.assertEqual(self.version(second), 0)

    def test_failed_upgrade_rolls_back_original_and_keeps_readable_snapshot(self):
        self.make_old_database()
        broken_schema = app.SCHEMA + "\nCREATE TABLE upgrade_probe(id INTEGER);\nTHIS IS NOT SQL;\n"
        with patch.object(app, "SCHEMA", broken_schema):
            with self.assertRaisesRegex(RuntimeError, "verified backup") as error:
                app.initialize()
        snapshots = self.backups()
        self.assertEqual(len(snapshots), 1)
        self.assertIn(str(snapshots[0]), str(error.exception))
        self.assertEqual(self.version(), 0)
        self.assertEqual(self.version(snapshots[0]), 0)
        with closing(sqlite3.connect(app.DB_PATH)) as original:
            self.assertEqual(original.execute("PRAGMA integrity_check").fetchone()[0], "ok")
            self.assertEqual(original.execute("SELECT qty FROM batches WHERE batch_no='KEEP'").fetchone()[0], 7)
            self.assertNotIn("manufacturer", [row[1] for row in original.execute("PRAGMA table_info(products)")])
            self.assertIsNone(original.execute("SELECT name FROM sqlite_master "
                                               "WHERE name='upgrade_probe'").fetchone())
        with closing(sqlite3.connect(snapshots[0])) as backup:
            self.assertEqual(backup.execute("PRAGMA integrity_check").fetchone()[0], "ok")
            self.assertEqual(backup.execute("SELECT qty FROM batches WHERE batch_no='KEEP'").fetchone()[0], 7)

    def test_backup_failure_prevents_any_upgrade_mutation(self):
        self.make_old_database()
        with patch.object(app, "create_upgrade_snapshot", side_effect=OSError("disk full")):
            with self.assertRaisesRegex(RuntimeError, "backup could not be saved"):
                app.initialize()
        self.assertEqual(self.version(), 0)
        self.assertEqual(self.backups(), [])
        with closing(sqlite3.connect(app.DB_PATH)) as con:
            self.assertEqual(con.execute("SELECT qty FROM batches WHERE batch_no='KEEP'").fetchone()[0], 7)
            self.assertNotIn("manufacturer", [row[1] for row in con.execute("PRAGMA table_info(products)")])

    def test_corrupt_empty_and_newer_existing_files_are_refused_unchanged(self):
        app.DB_PATH.write_bytes(b"this is not sqlite")
        with self.assertRaisesRegex(RuntimeError, "could not be read"):
            app.initialize()
        self.assertEqual(app.DB_PATH.read_bytes(), b"this is not sqlite")
        self.assertEqual(self.backups(), [])
        app.DB_PATH.write_bytes(b"")
        with self.assertRaisesRegex(RuntimeError, "empty"):
            app.initialize()
        self.assertEqual(app.DB_PATH.stat().st_size, 0)
        app.DB_PATH.unlink()
        app.initialize()
        with app.connect() as con:
            con.execute("PRAGMA user_version=99")
        with self.assertRaisesRegex(RuntimeError, "newer"):
            app.initialize()
        self.assertEqual(self.version(), 99)
        self.assertEqual(self.backups(), [])


if __name__ == "__main__":
    unittest.main()
