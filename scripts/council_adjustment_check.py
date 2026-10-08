"""Stock-adjustment browser acceptance using an isolated temporary database."""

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
from datetime import date
from pathlib import Path

from playwright.sync_api import expect, sync_playwright

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
import app  # noqa: E402


def free_port():
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        return sock.getsockname()[1]


def main():
    with tempfile.TemporaryDirectory() as folder:
        db = Path(folder) / "adjustments.sqlite"
        app.DB_PATH = db
        app.initialize()
        with app.connect() as con:
            product_id = con.execute(
                "INSERT INTO products(name,unit) VALUES ('Council Adjustment Product','Piece')"
            ).lastrowid
            app.create_purchase(con, {
                "date": date.today().isoformat(),
                "supplier": "Council Adjustment Supplier",
                "invoice_no": "COUNCIL-ADJUST-1",
                "items": [
                    {"product_id": product_id, "batch_no": "A-COUNT", "expiry": "2099-12",
                     "qty": 10, "cost": "5", "sale_price": "9", "mrp": "10"},
                    {"product_id": product_id, "batch_no": "B-COUNT", "expiry": "2099-12",
                     "qty": 4, "cost": "5", "sale_price": "9", "mrp": "10"},
                ],
            })
            batches = {row["batch_no"]: row["id"] for row in con.execute(
                "SELECT id,batch_no FROM batches WHERE product_id=?", (product_id,))}
        port = free_port()
        base = f"http://127.0.0.1:{port}"
        environment = dict(os.environ, PORT=str(port), PHARMACY_HOST="127.0.0.1",
                           PHARMACY_DB=str(db))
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
                    browser = playwright.chromium.launch(
                        headless=True,
                        executable_path=os.environ.get("CHROMIUM_PATH") or shutil.which("chromium"),
                        args=["--no-sandbox"],
                    )
                    page = browser.new_page(viewport={"width": 1366, "height": 800})
                    page_errors = []
                    page.on("pageerror", lambda error: page_errors.append(str(error)))
                    page.goto(base + "/#stock", wait_until="networkidle")
                    page.locator('nav [data-page="stock"]').click()
                    with page.expect_response(
                        lambda response: "/api/stock?q=Council%20Adjustment%20Product" in response.url
                        and response.status == 200
                    ):
                        page.locator("#stock-search").fill("Council Adjustment Product")

                    def choose_batch(batch_id):
                        row = page.locator("#stock-body tr[data-id]").first
                        expect(row).to_be_visible()
                        row.click()
                        button = page.locator(f'.batch-row button[data-batch="{batch_id}"]')
                        expect(button).to_be_visible()
                        button.click()
                        expect(page.locator("#adjust-form")).to_be_visible()
                        return page.locator("#adjust-form")

                    def batch_button(batch_id):
                        button = page.locator(f'.batch-row button[data-batch="{batch_id}"]')
                        if not button.count():
                            page.locator("#stock-body tr[data-id]").first.click()
                        expect(button).to_be_visible()
                        return button

                    def count(batch_id):
                        with sqlite3.connect(db) as con:
                            return con.execute("SELECT qty,quarantine_qty FROM batches WHERE id=?",
                                               (batch_id,)).fetchone()

                    first = batches["A-COUNT"]
                    second = batches["B-COUNT"]
                    form = choose_batch(first)
                    form.locator('[name="delta"]').fill("5")
                    form.locator('[name="reason"]').fill("Unsaved count")
                    batch_button(second).click()
                    expect(page.locator("#message")).to_contain_text(
                        "Finish or clear the current adjustment")
                    assert form.locator('[name="batch_id"]').input_value() == str(first)
                    assert form.locator('[name="delta"]').input_value() == "5"
                    form.locator("#adjust-cancel-draft").click()
                    expect(form).to_be_hidden()
                    batch_button(second).click()
                    expect(form).to_be_visible()
                    assert form.locator('[name="batch_id"]').input_value() == str(second)
                    assert form.locator('[name="delta"]').input_value() == ""
                    form.locator("#adjust-cancel-draft").click()
                    batch_button(first).click()
                    form.locator('[name="delta"]').fill("4")
                    form.locator('[name="reason"]').fill("Council normal increase")
                    form.locator('[type="submit"]').click()
                    expect(page.locator("#message")).to_contain_text("Batch count adjusted")
                    assert count(first) == (14, 0)

                    form = choose_batch(first)
                    form.locator('[name="bucket"]').select_option("saleable")
                    form.locator('[name="delta"]').fill("2")
                    form.locator('[name="reason"]').fill("Council lost response")
                    lost_response = [False]

                    def commit_then_drop(route):
                        if route.request.method == "POST" and not lost_response[0]:
                            lost_response[0] = True
                            response = route.fetch()
                            assert response.status == 201, response.text()
                            route.abort("failed")
                        else:
                            route.continue_()

                    page.route(base + "/api/adjustments", commit_then_drop)
                    form.locator('[type="submit"]').click()
                    expect(page.locator("#adjust-pending-notice")).to_be_visible()
                    expect(page.locator("#adjust-pending-detail")).to_contain_text("A-COUNT")
                    expect(page.locator("#adjust-pending-detail")).to_contain_text("+2")
                    expect(page.locator("#adjust-pending-detail")).to_contain_text("Council lost response")
                    assert form.locator('[name="delta"]').is_disabled()
                    assert count(first) == (16, 0)
                    page.unroute(base + "/api/adjustments", commit_then_drop)
                    page.locator(f'.batch-row button[data-batch="{second}"]').click()
                    expect(page.locator("#message")).to_contain_text(
                        "Check the previous stock adjustment")
                    assert form.locator('[name="batch_id"]').input_value() == str(first)
                    pending = page.evaluate(
                        "JSON.parse(localStorage.getItem('pharmacy.pending.adjustment'))")
                    assert pending["payload"]["delta"] == "2"

                    page.reload(wait_until="networkidle")
                    page.locator('nav [data-page="stock"]').click()
                    expect(page.locator("#adjust-pending-notice")).to_be_visible()
                    page.locator("#adjust-retry-pending").click()
                    expect(page.locator("#message")).to_contain_text("Batch count adjusted")
                    assert count(first) == (16, 0)
                    with sqlite3.connect(db) as con:
                        assert con.execute(
                            "SELECT COUNT(*) FROM stock_adjustments WHERE reason='Council lost response'"
                        ).fetchone()[0] == 1
                    assert page.evaluate(
                        "localStorage.getItem('pharmacy.pending.adjustment')") is None

                    form = choose_batch(first)
                    form.locator('[name="delta"]').fill("-999")
                    form.locator('[name="reason"]').fill("Council overdraw rejected")
                    form.locator('[type="submit"]').click()
                    expect(page.locator("#message")).to_contain_text(
                        "Adjustment would make stock negative")
                    expect(page.locator("#adjust-pending-notice")).to_be_hidden()
                    assert not form.locator('[name="delta"]').is_disabled()
                    assert form.locator('[name="delta"]').input_value() == "-999"
                    form.locator('[name="delta"]').fill("-1")
                    form.locator('[type="submit"]').click()
                    expect(page.locator("#message")).to_contain_text("Batch count adjusted")
                    assert count(first) == (15, 0)

                    form = choose_batch(first)
                    form.locator('[name="bucket"]').select_option("quarantine")
                    form.locator('[name="delta"]').fill("3")
                    form.locator('[name="reason"]').fill("Council quarantine increase")
                    form.locator('[type="submit"]').click()
                    expect(page.locator("#message")).to_contain_text("Batch count adjusted")
                    assert count(first) == (15, 3)
                    form = choose_batch(first)
                    form.locator('[name="bucket"]').select_option("quarantine")
                    form.locator('[name="delta"]').fill("-1")
                    form.locator('[name="reason"]').fill("Council quarantine decrease")
                    form.locator('[type="submit"]').click()
                    expect(page.locator("#message")).to_contain_text("Batch count adjusted")
                    assert count(first) == (15, 2)

                    row = page.locator("#stock-body tr[data-id]").first
                    row.click()
                    page.locator(f'.batch-row button[data-ledger="{first}"]').click()
                    expect(page.locator("#ledger-body")).to_contain_text("Council lost response")
                    expect(page.locator("#ledger-body")).to_contain_text(
                        "Council quarantine decrease")
                    assert not page_errors, page_errors
                    browser.close()
                print("Stock adjustment recovery browser checks passed; temporary data removed.")
            finally:
                server.terminate()
                server.wait(timeout=5)


if __name__ == "__main__":
    main()
