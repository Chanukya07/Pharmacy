"""Isolated browser checks for daily money rows and independently paged alerts."""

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
from datetime import date, timedelta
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
        db = Path(folder) / "reports.sqlite"
        app.DB_PATH = db
        app.initialize()
        bill_day = (date.today() - timedelta(days=3)).isoformat()
        sale_day = (date.today() - timedelta(days=2)).isoformat()
        payment_day = (date.today() - timedelta(days=1)).isoformat()
        expense_day = date.today().isoformat()
        with app.connect() as con:
            con.executemany(
                "INSERT INTO products(name,unit,reorder_level) VALUES (?, 'Piece', 1)",
                ((f"Council Low {number:03d}",) for number in range(117)),
            )
            expiry_product = con.execute(
                "INSERT INTO products(name,unit) VALUES ('Council Expiry','Piece')"
            ).lastrowid
            con.executemany("""INSERT INTO batches(
                product_id,batch_no,expiry,qty,cost_paise,sale_paise,mrp_paise)
                VALUES (?,?,?,1,100,200,300)""",
                ((expiry_product, f"EXP-{number:03d}", date.today().isoformat()[:7])
                 for number in range(113)),
            )
            sales_product = con.execute(
                "INSERT INTO products(name,unit) VALUES ('Council Money Product','Piece')"
            ).lastrowid
            app.create_purchase(con, {
                "date": bill_day, "supplier": "Council Supplier", "invoice_no": "REPORT-BASE",
                "paid_amount": "0", "items": [{"product_id": sales_product, "batch_no": "MONEY",
                    "expiry": "2099-12", "qty": 2, "cost": "5", "sale_price": "10", "mrp": "12"}],
            })
            batch_id = con.execute(
                "SELECT id FROM batches WHERE product_id=?", (sales_product,)
            ).fetchone()[0]
            sale = app.create_sale(con, {
                "date": sale_day, "customer": "Council Customer", "paid_amount": "0",
                "items": [{"batch_id": batch_id, "qty": 1, "sale_price": "10", "discount": "0"}],
            })
            app.create_payment(con, {
                "kind": "customer", "bill_id": sale["id"], "date": payment_day,
                "amount": "10", "method": "upi", "direction": "payment",
            })
            app.create_expense(con, {
                "date": expense_day, "category": "Council expense", "description": "Only expense today",
                "amount": "3", "method": "cash",
            })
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
                    page.goto(base + "/#reports", wait_until="networkidle")
                    expect(page.locator("#reports")).to_be_visible()
                    page.reload(wait_until="networkidle")
                    expect(page.locator("#reports")).to_be_visible()
                    form = page.locator("#report-form")
                    form.locator('[name="from"]').fill(payment_day)
                    form.locator('[name="to"]').fill(expense_day)
                    form.locator('[type="submit"]').click()
                    expect(page.locator("#report-days tr")).to_have_count(2)
                    rows = {row.locator("td").first.inner_text(): row.locator("td").all_inner_texts()
                            for row in page.locator("#report-days tr").all()}
                    assert rows[payment_day][6:] == ["₹10.00", "₹0.00", "₹10.00"], rows
                    assert rows[expense_day][5:] == ["₹3.00", "₹0.00", "₹3.00", "₹-3.00"], rows
                    assert all(len(values) == 9 for values in rows.values()), rows
                    report = page.request.get(
                        base + f"/api/reports?from={payment_day}&to={expense_day}"
                    ).json()
                    for field in ("expenses_paise", "received_paise", "paid_out_paise",
                                  "net_money_flow_paise"):
                        assert sum(day[field] for day in report["daily"]) == report[field], field
                    assert report["received_paise"] == 1000
                    assert report["paid_out_paise"] == 300
                    assert report["net_money_flow_paise"] == 700
                    expect(page.locator("#report-summary")).to_contain_text("Net money flow")
                    expect(page.locator("#report-summary")).to_contain_text(
                        "Money paid out (incl. expenses)")

                    expect(page.locator("#low-stock-range")).to_have_text("1–50 of 117")
                    expect(page.locator("#expiry-range")).to_have_text("1–50 of 113")
                    screenshot = ROOT / "dist" / "screenshots" / "council-reports.png"
                    screenshot.parent.mkdir(parents=True, exist_ok=True)
                    page.screenshot(path=str(screenshot), full_page=True)
                    assert page.locator("#low-stock-prev").is_disabled()
                    assert page.locator("#expiry-prev").is_disabled()
                    low_seen = set()
                    expiry_seen = set()
                    for page_number in range(3):
                        low_seen.update(page.locator("#low-stock-alerts .alert-item").all_inner_texts())
                        expiry_seen.update(page.locator("#expiry-alerts .alert-item").all_inner_texts())
                        if page_number < 2:
                            page.locator("#low-stock-next").click()
                            page.locator("#expiry-next").click()
                            expect(page.locator("#low-stock-range")).to_have_text(
                                f"{page_number * 50 + 51}–{min((page_number + 2) * 50, 117)} of 117")
                            expect(page.locator("#expiry-range")).to_have_text(
                                f"{page_number * 50 + 51}–{min((page_number + 2) * 50, 113)} of 113")
                    assert len(low_seen) == 117, len(low_seen)
                    assert len(expiry_seen) == 113, len(expiry_seen)
                    assert page.locator("#low-stock-next").is_disabled()
                    assert page.locator("#expiry-next").is_disabled()
                    page.locator("#expiry-prev").click()
                    expect(page.locator("#expiry-range")).to_have_text("51–100 of 113")
                    expect(page.locator("#low-stock-range")).to_have_text("101–117 of 117")

                    # A delayed older response must not replace the newer page.
                    page.locator("#low-stock-prev").click()
                    page.locator("#low-stock-prev").click()
                    expect(page.locator("#low-stock-range")).to_have_text("1–50 of 117")
                    page.evaluate("""() => {
                      window.__originalAlertFetch = window.fetch.bind(window);
                      window.fetch = (input, options) => {
                        const url = typeof input === 'string' ? input : input.url;
                        if (url.startsWith('/api/alerts?') && url.includes('low_offset=50')) {
                          return new Promise((resolve, reject) => {
                            setTimeout(() => window.__originalAlertFetch(input, options)
                              .then(resolve, reject), 350);
                          });
                        }
                        return window.__originalAlertFetch(input, options);
                      };
                    }""")
                    page.locator("#low-stock-next").click()
                    page.locator("#low-stock-next").click()
                    expect(page.locator("#low-stock-range")).to_have_text("101–117 of 117")
                    page.wait_for_timeout(450)
                    expect(page.locator("#low-stock-range")).to_have_text("101–117 of 117")
                    page.evaluate("window.fetch = window.__originalAlertFetch")

                    # Shrinking counts clamp each list to its new final page.
                    with sqlite3.connect(db) as con:
                        con.execute("UPDATE products SET reorder_level=0 WHERE name LIKE 'Council Low %' AND name NOT IN (SELECT name FROM products WHERE name LIKE 'Council Low %' ORDER BY name LIMIT 5)")
                        con.execute("DELETE FROM batches WHERE product_id=? AND id NOT IN (SELECT id FROM batches WHERE product_id=? ORDER BY id LIMIT 3)",
                                    (expiry_product, expiry_product))
                    page.evaluate("loadReportAlerts()")
                    expect(page.locator("#low-stock-range")).to_have_text("1–5 of 5")
                    expect(page.locator("#expiry-range")).to_have_text("1–3 of 3")
                    assert page.locator("#low-stock-prev").is_disabled()
                    assert page.locator("#low-stock-next").is_disabled()
                    assert page.locator("#expiry-prev").is_disabled()
                    assert page.locator("#expiry-next").is_disabled()
                    assert page.locator("#low-stock-alerts .alert-item").count() == 5
                    assert page.locator("#expiry-alerts .alert-item").count() == 3

                    for width in (1366, 390):
                        page.set_viewport_size({"width": width, "height": 800})
                        overflow = page.evaluate(
                            "document.documentElement.scrollWidth > window.innerWidth + 1")
                        assert not overflow, f"Horizontal page overflow at {width}px"
                    assert not page_errors, page_errors
                    browser.close()
                print("Reporting and alert paging browser checks passed; temporary data removed.")
            finally:
                server.terminate()
                server.wait(timeout=5)


if __name__ == "__main__":
    main()
