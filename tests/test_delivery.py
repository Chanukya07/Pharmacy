"""Verify that the downloadable app runs independently of the working checkout."""

import json
import os
from pathlib import Path
import shutil
import socket
import subprocess
import sys
import tempfile
import time
import unittest
from urllib.error import URLError
from urllib.request import urlopen
import zipfile


ROOT = Path(__file__).resolve().parents[1]


class OfflineDeliveryTest(unittest.TestCase):
    def test_extracted_distribution_starts_with_catalog_and_assets(self):
        subprocess.run([sys.executable, "scripts/package_app.py"], cwd=ROOT,
                       check=True, capture_output=True, text=True)
        with tempfile.TemporaryDirectory(prefix="pharmacy delivery ") as folder:
            with zipfile.ZipFile(ROOT / "dist" / "Pharmacy-Desk-Offline.zip") as package:
                self.assertFalse(any("/data/" in name or name.endswith(".sqlite")
                                     for name in package.namelist()))
                package.extractall(folder)
            extracted = Path(folder) / "Pharmacy-Desk"
            with socket.socket() as sock:
                sock.bind(("127.0.0.1", 0))
                port = sock.getsockname()[1]
            environment = dict(os.environ, PORT=str(port), PHARMACY_HOST="127.0.0.1",
                               PHARMACY_NO_BROWSER="1", PYTHONUNBUFFERED="1")
            environment.pop("PHARMACY_DB", None)
            log_path = Path(folder) / "startup.log"
            with log_path.open("w") as log:
                process = subprocess.Popen([sys.executable, "scripts/launch.py"],
                                           cwd=extracted, env=environment, stdout=log, stderr=log)
                try:
                    base = f"http://127.0.0.1:{port}"
                    for _ in range(100):
                        try:
                            with urlopen(base + "/health", timeout=1) as response:
                                health = json.load(response)
                            break
                        except (URLError, TimeoutError, OSError):
                            if process.poll() is not None:
                                self.fail(log_path.read_text())
                            time.sleep(0.05)
                    else:
                        self.fail("Packaged app failed to start: " + log_path.read_text())
                    self.assertEqual(health["application"], "pharmacy-desk")
                    self.assertEqual(health["version"], (ROOT / "VERSION").read_text().strip())
                    self.assertEqual(len(health["installation"]), 12)
                    self.assertEqual(health["products"], 7953)
                    for route in ("/", "/app.js", "/erp.js", "/accounts.js", "/erp.css"):
                        with urlopen(base + route, timeout=2) as response:
                            self.assertEqual(response.status, 200)
                            self.assertGreater(len(response.read()), 50)
                    with urlopen(base + "/api/accounts", timeout=2) as response:
                        self.assertEqual(json.load(response)["totals"]["customer_due_paise"], 0)
                    self.assertTrue((extracted / "data" / "pharmacy.sqlite").exists())
                    startup_log = extracted / "data" / "startup.log"
                    for _ in range(20):
                        if "Pharmacy listening" in startup_log.read_text(errors="replace"):
                            break
                        time.sleep(0.05)
                    else:
                        self.fail("Server diagnostics were not written to data/startup.log")

                    second = Path(folder) / "Another Pharmacy Desk"
                    shutil.copytree(extracted, second, ignore=shutil.ignore_patterns("data"))
                    conflict = subprocess.run(
                        [sys.executable, "scripts/launch.py"], cwd=second, env=environment,
                        capture_output=True, text=True, timeout=5,
                    )
                    self.assertNotEqual(conflict.returncode, 0)
                    self.assertIn("different Pharmacy Desk copy", conflict.stdout)
                    self.assertIn("Close the terminal window", conflict.stdout)
                finally:
                    process.terminate()
                    process.wait(timeout=5)

    def test_windows_launcher_keeps_actionable_errors_visible(self):
        launcher = (ROOT / "start-pharmacy.bat").read_text(encoding="utf-8")
        self.assertIn("Extract the entire Pharmacy-Desk-Offline.zip", launcher)
        self.assertIn("Python 3.10 or newer was not found", launcher)
        self.assertIn("data\\startup.log", launcher)
        self.assertGreaterEqual(launcher.lower().count("pause"), 3)


if __name__ == "__main__":
    unittest.main()
