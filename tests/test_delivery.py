"""Verify that the downloadable app runs independently of the working checkout."""

import json
import os
from pathlib import Path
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
                    self.assertEqual(health["products"], 7953)
                    for route in ("/", "/app.js", "/erp.js", "/accounts.js", "/erp.css"):
                        with urlopen(base + route, timeout=2) as response:
                            self.assertEqual(response.status, 200)
                            self.assertGreater(len(response.read()), 50)
                    with urlopen(base + "/api/accounts", timeout=2) as response:
                        self.assertEqual(json.load(response)["totals"]["customer_due_paise"], 0)
                    self.assertTrue((extracted / "data" / "pharmacy.sqlite").exists())
                finally:
                    process.terminate()
                    process.wait(timeout=5)


if __name__ == "__main__":
    unittest.main()
