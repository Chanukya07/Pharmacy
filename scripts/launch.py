"""Start Pharmacy Desk and open its local browser window (standard library only)."""

import json
import os
from pathlib import Path
import signal
import subprocess
import sys
import time
from urllib.error import URLError
from urllib.request import urlopen
import webbrowser


ROOT = Path(__file__).resolve().parents[1]


def read_health(address):
    try:
        with urlopen(address + "/health", timeout=1) as response:
            result = json.load(response)
        return result if result.get("application") == "pharmacy-desk" else None
    except (URLError, TimeoutError, ValueError, OSError):
        return None


def open_browser(address):
    if os.environ.get("PHARMACY_NO_BROWSER") != "1":
        webbrowser.open(address)


def main():
    if sys.version_info < (3, 10):
        print("Pharmacy Desk needs Python 3.10 or newer. Install Python and try again.")
        return 1
    try:
        port = int(os.environ.get("PORT", "8765"))
        if not 1 <= port <= 65535:
            raise ValueError
    except ValueError:
        print("PORT must be a number between 1 and 65535.")
        return 1
    host = os.environ.get("PHARMACY_HOST", "127.0.0.1")
    browser_host = "127.0.0.1" if host in ("0.0.0.0", "127.0.0.1", "localhost") else host
    address = f"http://{browser_host}:{port}"
    if read_health(address):
        if os.environ.get("PHARMACY_DB"):
            print("Pharmacy is already running on this port. Stop it before starting a different database.")
            return 1
        print(f"Pharmacy Desk is already running. Open {address} on this computer.")
        open_browser(address)
        return 0
    def stop_on_signal(_signum, _frame):
        raise KeyboardInterrupt

    signal.signal(signal.SIGTERM, stop_on_signal)
    server = subprocess.Popen([sys.executable, "app.py"], cwd=ROOT)
    try:
        for _ in range(100):
            if server.poll() is not None:
                print("Pharmacy could not start. Check the error above. Another program may be using its port.")
                return server.returncode or 1
            if read_health(address):
                print(f"Open {address} on this computer. Keep this window open; press Ctrl+C to stop.", flush=True)
                open_browser(address)
                return server.wait()
            time.sleep(0.1)
        print("Pharmacy did not become ready. Check the error messages above and try again.")
        return 1
    except KeyboardInterrupt:
        print("\nPharmacy Desk stopped. Your saved records are on this computer.")
        return 0
    finally:
        if server.poll() is None:
            server.terminate()
            try:
                server.wait(timeout=5)
            except subprocess.TimeoutExpired:
                server.kill()
                server.wait()


if __name__ == "__main__":
    raise SystemExit(main())
