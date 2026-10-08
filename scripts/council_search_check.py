"""Task 4 browser acceptance against a disposable pharmacy database."""

import json
import os
import shutil
import socket
import subprocess
import sys
import tempfile
import time
import urllib.request
from pathlib import Path

from playwright.sync_api import expect, sync_playwright

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
import app  # noqa: E402


def free_port():
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        return sock.getsockname()[1]


def seed(db):
    app.DB_PATH = db
    app.initialize()
    with app.connect() as con:
        products = {}
        for name in ("COUNCIL MATCH A EXPIRED", "COUNCIL MATCH Z ACTIVE",
                     "COUNCIL MATCH NO STOCK", "COUNCIL PAGER"):
            products[name] = con.execute(
                "INSERT INTO products(name,unit) VALUES (?, 'Strip')", (name,)
            ).lastrowid
        expired = con.execute("""INSERT INTO batches(product_id,batch_no,expiry,qty,
            cost_paise,sale_paise,mrp_paise) VALUES (?, 'EXPIRED', '2025-05', 3, 500, 900, 1000)""",
            (products["COUNCIL MATCH A EXPIRED"],)).lastrowid
        active = con.execute("""INSERT INTO batches(product_id,batch_no,expiry,qty,
            cost_paise,sale_paise,mrp_paise) VALUES (?, 'ACTIVE', '2099-12', 20, 500, 900, 1000)""",
            (products["COUNCIL MATCH Z ACTIVE"],)).lastrowid
        pager = con.execute("""INSERT INTO batches(product_id,batch_no,expiry,qty,
            cost_paise,sale_paise,mrp_paise) VALUES (?, 'PAGER', '2099-12', 110, 500, 900, 1000)""",
            (products["COUNCIL PAGER"],)).lastrowid
        for batch_id, product_name, qty, day, invoice in (
            (expired, "COUNCIL MATCH A EXPIRED", 3, "2025-04-03", "START-EXPIRED"),
            (active, "COUNCIL MATCH Z ACTIVE", 130, "2025-04-03", "START-ACTIVE"),
        ):
            purchase = con.execute("""INSERT INTO purchases(bill_date,supplier,invoice_no,total_paise)
                VALUES (?, 'Council Supplier', ?, ?)""", (day, invoice, qty * 500)).lastrowid
            con.execute("""INSERT INTO purchase_lines(purchase_id,batch_id,qty,cost_paise,
                sale_paise,product_name,unit) VALUES (?,?,?,?,?,?,?)""",
                (purchase, batch_id, qty, 500, 900, product_name, "Strip"))
        for number in range(110):
            sale = con.execute("""INSERT INTO sales(bill_date,customer,total_paise)
                VALUES ('2025-04-04','Council Counter Customer',900)""").lastrowid
            con.execute("""INSERT INTO sale_lines(sale_id,batch_id,qty,sale_paise,
                product_name,unit) VALUES (?,?,?,?,?,?)""",
                (sale, active, 1, 900, "COUNCIL MATCH Z ACTIVE", "Strip"))
            purchase = con.execute("""INSERT INTO purchases(bill_date,supplier,invoice_no,total_paise)
                VALUES ('2025-04-04','Council Paged Supplier',?,500)""",
                (f"PAGED-{number:03d}",)).lastrowid
            con.execute("""INSERT INTO purchase_lines(purchase_id,batch_id,qty,cost_paise,
                sale_paise,product_name,unit) VALUES (?,?,?,?,?,?,?)""",
                (purchase, pager, 1, 500, 900, "COUNCIL PAGER", "Strip"))


def main():
    with tempfile.TemporaryDirectory() as folder:
        folder = Path(folder)
        db = folder / "task4.sqlite"
        seed(db)
        port = free_port()
        base = f"http://127.0.0.1:{port}"
        environment = dict(os.environ, PORT=str(port), PHARMACY_HOST="127.0.0.1",
                           PHARMACY_DB=str(db))
        with (folder / "server.log").open("w") as log:
            server = subprocess.Popen([sys.executable, "app.py"], cwd=ROOT,
                                      env=environment, stdout=log, stderr=log)
            try:
                for _ in range(100):
                    try:
                        with urllib.request.urlopen(base + "/health", timeout=2) as response:
                            if json.load(response)["status"] == "ok":
                                break
                    except Exception:
                        if server.poll() is not None:
                            raise RuntimeError((folder / "server.log").read_text())
                        time.sleep(0.05)
                else:
                    raise RuntimeError("Temporary server did not start")

                with sync_playwright() as playwright:
                    browser = playwright.chromium.launch(
                        headless=True,
                        executable_path=os.environ.get("CHROMIUM_PATH") or shutil.which("chromium"),
                        args=["--no-sandbox"])
                    page = browser.new_page(viewport={"width": 1366, "height": 800})
                    errors = []
                    page.on("pageerror", lambda error: errors.append(str(error)))
                    page.goto(base + "/#sale", wait_until="networkidle")
                    sale = page.locator("#sale-lines tr").first
                    search = sale.locator(".product-search")
                    search.fill("COUNCIL MATCH")
                    expect(sale.locator(".matches .match-product")).to_have_count(1)
                    expect(sale.locator(".matches .match-product")).to_contain_text("20 available")
                    expect(sale.locator(".matches .match-unavailable")).to_have_count(2)
                    expect(sale.locator(".matches .match-unavailable").first).to_contain_text(
                        "All stocked batches are expired")
                    assert "ACTIVE" in sale.locator(".matches").inner_text().splitlines()[0]
                    search.press("ArrowDown")
                    search.press("Enter")
                    expect(search).to_have_value("COUNCIL MATCH Z ACTIVE")
                    expect(sale.locator(".batch-select option:checked")).to_contain_text("20 available")

                    # Changing to a day before acquisition must discard selected batch and rate.
                    page.locator('#sale-form [name="date"]').fill("2025-04-02")
                    expect(sale.locator(".batch-select option:checked")).to_contain_text(
                        "No saleable batches on this date")
                    expect(sale.locator(".price")).to_have_value("")
                    search.fill("COUNCIL MATCH")
                    expect(sale.locator(".matches .match-product")).to_have_count(0)
                    expect(sale.locator(".matches .match-unavailable")).to_have_count(3)
                    expect(sale.locator(".matches")).to_contain_text("No stock available on bill date")
                    search.press("Enter")
                    assert not sale.get_attribute("data-product-id")
                    # This is an actionable jump even when the product cannot be sold.
                    sale.locator(".match-purchase-link").first.click()
                    expect(page.locator("#purchase")).to_be_visible()
                    expect(page.locator("#purchase-lines .product-search").first).to_have_value(
                        "COUNCIL MATCH A EXPIRED")
                    page.locator('nav [data-page="sale"]').click()
                    page.locator('#sale-form [name="date"]').fill("2025-04-04")
                    search.fill("COUNCIL MATCH")
                    expect(sale.locator(".matches .match-product")).to_have_count(1)
                    search.press("Escape")
                    expect(sale.locator(".matches .match-product")).to_have_count(0)
                    search.press("Enter")
                    assert not sale.get_attribute("data-product-id")
                    search.fill("COUNCIL MATCH")
                    expect(sale.locator(".matches .match-product")).to_have_count(1)
                    screenshots = ROOT / "dist" / "screenshots"
                    screenshots.mkdir(parents=True, exist_ok=True)
                    page.screenshot(path=str(screenshots / "council-sale-suggestions.png"), full_page=True)

                    page.locator('nav [data-page="history"]').click()
                    page.locator("#history-date").fill("2025-04-04")
                    expect(page.locator("#sales-history-status")).to_have_text("1–25 of 110 bills")
                    expect(page.locator("#purchases-history-status")).to_have_text("1–25 of 110 bills")
                    for _ in range(4):
                        page.locator("#sales-history-next").click()
                    expect(page.locator("#sales-history-status")).to_have_text("101–110 of 110 bills")
                    expect(page.locator("#sales-history tr")).to_have_count(10)
                    for _ in range(4):
                        page.locator("#purchases-history-next").click()
                    expect(page.locator("#purchases-history-status")).to_have_text("101–110 of 110 bills")
                    expect(page.locator("#purchases-history tr")).to_have_count(10)
                    page.screenshot(path=str(screenshots / "council-register.png"), full_page=True)

                    page.locator("#sales-history .register-return").first.click()
                    expect(page.locator("#returns")).to_be_visible()
                    expect(page.locator('#return-lookup [name="kind"]')).to_have_value("sale")
                    expect(page.locator("#return-form")).to_be_visible()
                    expect(page.locator("#return-heading")).to_contain_text("Customer bill #")
                    page.locator('nav [data-page="history"]').click()
                    page.locator("#history-search").fill("Council Paged Supplier")
                    expect(page.locator("#history-search-status")).to_have_text("1–25 of 110 bills")
                    expect(page.locator("#history-search-body tr")).to_have_count(25)
                    for _ in range(4):
                        page.locator("#history-search-next").click()
                    expect(page.locator("#history-search-status")).to_have_text("101–110 of 110 bills")
                    page.locator("#history-search-body .register-return").first.click()
                    expect(page.locator("#returns")).to_be_visible()
                    expect(page.locator('#return-lookup [name="kind"]')).to_have_value("purchase")
                    expect(page.locator("#return-form")).to_be_visible()
                    expect(page.locator("#return-heading")).to_contain_text("Purchase #")
                    page.locator('nav [data-page="history"]').click()
                    page.locator("#history-search").fill("Council Counter Customer")
                    expect(page.locator("#history-search-status")).to_have_text("1–25 of 110 bills")
                    page.locator("#history-search-kind").select_option("sale")
                    expect(page.locator("#history-search-status")).to_have_text("1–25 of 110 bills")
                    page.locator("#history-date").fill("2025-04-03")
                    expect(page.locator("#history-date-view")).to_be_visible()
                    expect(page.locator("#history-search")).to_have_value("")
                    expect(page.locator("#sales-history-status")).to_have_text("0–0 of 0 bills")

                    page.set_viewport_size({"width": 390, "height": 844})
                    page.locator("#history-search-kind").select_option("")
                    page.locator("#history-search").fill("Council Paged Supplier")
                    expect(page.locator("#history-search-body tr")).to_have_count(25)
                    assert page.evaluate("document.documentElement.scrollWidth <= innerWidth + 2")
                    page.locator("#menu-toggle").click()
                    page.locator('nav [data-page="sale"]').click()
                    page.locator('#sale-form [name="date"]').fill("2025-04-04")
                    search.fill("COUNCIL MATCH")
                    expect(sale.locator(".matches .match-product")).to_have_count(1)
                    assert page.evaluate("document.documentElement.scrollWidth <= innerWidth + 2")
                    assert not errors, errors
                    browser.close()
                print("Task 4 search/register browser checks passed; temporary database removed.")
                print("Screenshots: dist/screenshots/council-sale-suggestions.png, dist/screenshots/council-register.png")
            finally:
                server.terminate()
                server.wait(timeout=5)


if __name__ == "__main__":
    main()
