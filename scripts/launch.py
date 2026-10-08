"""Start Pharmacy Desk and open its local browser window (standard library only)."""

import hashlib
import json
import os
from pathlib import Path
import signal
import subprocess
import sys
import time
from datetime import datetime
from urllib.error import URLError
from urllib.request import urlopen
import webbrowser


ROOT = Path(__file__).resolve().parents[1]
REQUIRED_FILES = (ROOT / "app.py", ROOT / "static" / "index.html")
APP_VERSION = ((ROOT / "VERSION").read_text(encoding="utf-8").strip()
               if (ROOT / "VERSION").is_file() else "development")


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


def show_log_tail(log_path, lines=30):
    try:
        content = log_path.read_text(encoding="utf-8", errors="replace").splitlines()
    except OSError:
        return
    if content:
        print("\nLast startup messages:")
        print("\n".join(content[-lines:]))


def main():
    missing = [path.relative_to(ROOT) for path in REQUIRED_FILES if not path.is_file()]
    if missing:
        print("Pharmacy Desk files are incomplete: " + ", ".join(map(str, missing)))
        print("Extract the entire Pharmacy-Desk-Offline.zip first, then run the launcher from the extracted folder.")
        return 1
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
    running = read_health(address)
    if running:
        if os.environ.get("PHARMACY_DB"):
            print("Pharmacy is already running on this port. Stop it before starting a different database.")
            return 1
        expected_db = (ROOT / "data" / "pharmacy.sqlite").resolve()
        expected_installation = hashlib.sha256(str(expected_db).encode("utf-8")).hexdigest()[:12]
        if (running.get("version") != APP_VERSION or
                running.get("installation") != expected_installation):
            print("A different Pharmacy Desk copy is already using this port.")
            print(f"Running version: {running.get('version', 'older/unknown')}; this folder: {APP_VERSION}.")
            print("Close the terminal window for the older copy, then run this launcher again.")
            print("Your records remain in that copy's data folder; follow README update instructions before switching folders.")
            return 1
        print(f"Pharmacy Desk is already running. Open {address} on this computer.")
        open_browser(address)
        return 0
    def stop_on_signal(_signum, _frame):
        raise KeyboardInterrupt

    signal.signal(signal.SIGTERM, stop_on_signal)
    try:
        data_dir = ROOT / "data"
        data_dir.mkdir(exist_ok=True)
        log_path = data_dir / "startup.log"
        log = log_path.open("a", encoding="utf-8")
    except OSError as error:
        print(f"Pharmacy Desk cannot write to this folder: {error}")
        print("Move the extracted Pharmacy-Desk folder to Documents or another writable folder, then try again.")
        return 1
    with log:
        log.write(f"\n[{datetime.now().astimezone().isoformat(timespec='seconds')}] Starting Pharmacy Desk\n")
        log.flush()
        environment = dict(os.environ, PYTHONUNBUFFERED="1")
        try:
            server = subprocess.Popen([sys.executable, "app.py"], cwd=ROOT, env=environment,
                                      stdout=log, stderr=subprocess.STDOUT)
        except OSError as error:
            print(f"Pharmacy Desk could not start: {error}")
            print(f"Startup log: {log_path}")
            return 1
        try:
            print(f"Starting Pharmacy Desk {APP_VERSION}…", flush=True)
            for _ in range(100):
                if server.poll() is not None:
                    log.flush()
                    print("Pharmacy could not start. Another program may be using its port, or the database may need attention.")
                    print(f"Startup log: {log_path}")
                    show_log_tail(log_path)
                    return server.returncode or 1
                if read_health(address):
                    print(f"Ready. Open {address} on this computer.")
                    print("Keep this window open while using Pharmacy Desk; press Ctrl+C to stop.", flush=True)
                    print(f"If startup ever fails, diagnostics are saved in {log_path}", flush=True)
                    open_browser(address)
                    return server.wait()
                time.sleep(0.1)
            print("Pharmacy did not become ready within 10 seconds.")
            print(f"Startup log: {log_path}")
            show_log_tail(log_path)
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
