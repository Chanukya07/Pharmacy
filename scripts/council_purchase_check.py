"""Browser acceptance for purchase validation, using only a temporary database."""

import json
import os
import shutil
import socket
import sqlite3
import subprocess
import sys
import tempfile
import time
import urllib.request
from pathlib import Path

from playwright.sync_api import sync_playwright, expect

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
import app  # noqa: E402


def free_port():
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        return sock.getsockname()[1]


def main():
    with tempfile.TemporaryDirectory() as folder:
        db = Path(folder) / "council.sqlite"
        app.DB_PATH = db
        app.initialize()
        with app.connect() as con:
            product_id = con.execute("SELECT id FROM products WHERE name='DISPRIN PARACETAMOL'").fetchone()[0]
            con.execute("""INSERT INTO batches(product_id,batch_no,expiry,qty,cost_paise,sale_paise,mrp_paise)
                VALUES (?,?,?,?,?,?,?)""", (product_id, "LEGACY-BAD", "2099-12", 2, 500, 2000, 1000))
        port = free_port()
        base = f"http://127.0.0.1:{port}"
        environment = dict(os.environ, PORT=str(port), PHARMACY_HOST="127.0.0.1", PHARMACY_DB=str(db))
        with (Path(folder) / "server.log").open("w") as log:
            server = subprocess.Popen([sys.executable, "app.py"], cwd=ROOT, env=environment,
                                      stdout=log, stderr=log)
            try:
                for _ in range(100):
                    try:
                        with urllib.request.urlopen(base + "/health", timeout=2) as response:
                            if json.load(response)["status"] == "ok":
                                break
                    except Exception:
                        if server.poll() is not None:
                            raise RuntimeError((Path(folder) / "server.log").read_text())
                        time.sleep(0.05)
                else:
                    raise RuntimeError("Temporary server did not start")

                with sync_playwright() as playwright:
                    browser = playwright.chromium.launch(headless=True,
                        executable_path=os.environ.get("CHROMIUM_PATH") or shutil.which("chromium"),
                        args=["--no-sandbox"])
                    page = browser.new_page(viewport={"width": 1366, "height": 800})
                    page_errors = []
                    page.on("pageerror", lambda error: page_errors.append(str(error)))
                    page.goto(base + "/#purchase", wait_until="networkidle")

                    def fill_purchase(day, invoice, batch, selling):
                        form = page.locator("#purchase-form")
                        form.locator('[name="date"]').fill(day)
                        form.locator('[name="supplier"]').fill("Council Browser Supplier")
                        form.locator('[name="invoice_no"]').fill(invoice)
                        search = form.locator(".product-search")
                        search.fill("DISPRIN PARACETAMOL")
                        form.locator(".matches button").first.click()
                        form.locator(".batch").fill(batch)
                        form.locator(".expiry").fill("2099-12")
                        form.locator(".qty").fill("3")
                        form.locator(".cost").fill("5")
                        form.locator(".price").fill(selling)
                        form.locator(".mrp").fill("10")
                        return form

                    form = fill_purchase("2025-04-02", "AB01", "D-01", "12")
                    form.locator('button[type="submit"]').click()
                    expect(page.locator("#message")).to_contain_text("Selling price cannot exceed the MRP")
                    with sqlite3.connect(db) as con:
                        assert con.execute("SELECT COUNT(*) FROM purchases").fetchone()[0] == 0
                    form.locator(".price").fill("9")
                    form.locator('button[type="submit"]').click()
                    expect(page.locator("#message")).to_contain_text("Purchase #1 saved")

                    form = fill_purchase("2025-04-03", "a b 0 1", "D-02", "9")
                    form.locator('button[type="submit"]').click()
                    dialog = page.locator("#invoice-reuse-dialog")
                    expect(dialog).to_be_visible()
                    expect(dialog).to_contain_text("Purchase #1")
                    expect(dialog).to_contain_text("2025-04-02")
                    dialog.locator("#cancel-invoice-reuse").click()
                    with sqlite3.connect(db) as con:
                        assert con.execute("SELECT COUNT(*) FROM purchases").fetchone()[0] == 1
                    form.locator('button[type="submit"]').click()
                    expect(dialog).to_be_visible()

                    def lose_confirmed_response(route):
                        if route.request.method == "POST" and route.request.post_data_json.get("confirmed_invoice_reuse_id"):
                            response = route.fetch()
                            assert response.status == 201, response.text()
                            route.abort("failed")
                        else:
                            route.continue_()

                    page.route(base + "/api/purchases", lose_confirmed_response)
                    dialog.locator("#confirm-invoice-reuse").click()
                    expect(page.locator("#purchase-retry-pending")).to_be_visible()
                    page.unroute(base + "/api/purchases", lose_confirmed_response)
                    with sqlite3.connect(db) as con:
                        assert con.execute("SELECT COUNT(*) FROM purchases").fetchone()[0] == 2
                        assert con.execute("SELECT SUM(qty) FROM batches WHERE batch_no IN ('D-01','D-02')").fetchone()[0] == 6
                    page.reload(wait_until="networkidle")
                    page.locator("#purchase-retry-pending").click()
                    expect(page.locator("#message")).to_contain_text("Purchase #2 saved")
                    with sqlite3.connect(db) as con:
                        assert con.execute("SELECT COUNT(*) FROM purchases").fetchone()[0] == 2
                        assert con.execute("SELECT SUM(qty) FROM batches WHERE batch_no IN ('D-01','D-02')").fetchone()[0] == 6

                    page.locator('nav [data-page="sale"]').click()
                    page.locator("#sale-lines .product-search").fill("DISPRIN PARACETAMOL")
                    page.locator("#sale-lines .matches button").first.click()
                    select = page.locator("#sale-lines .batch-select")
                    expect(select.locator("option")).to_have_count(4)
                    legacy = next(option.get_attribute("value") for option in select.locator("option").all()
                                  if "LEGACY-BAD" in option.inner_text())
                    select.select_option(legacy)
                    expect(page.locator("#sale-lines .price")).to_have_value("")
                    expect(page.locator("#sale-lines .price-warning")).to_contain_text("exceeds MRP")
                    assert not page_errors, page_errors
                    browser.close()
                print("Purchase validation browser checks passed; temporary data removed.")
            finally:
                server.terminate()
                server.wait(timeout=5)


if __name__ == "__main__":
    main()
