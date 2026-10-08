"""Real Chromium workflow checks, with an isolated database and optional screenshots.

Requires Playwright and Chromium on a development machine. No live data is used.
"""

import argparse
import json
import os
import re
import shutil
import socket
import sqlite3
import subprocess
import sys
import tempfile
import time
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]


def free_port():
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        return sock.getsockname()[1]


def get_json(url):
    with urllib.request.urlopen(url, timeout=5) as response:
        return json.load(response)


def main():
    from playwright.sync_api import sync_playwright, expect

    parser = argparse.ArgumentParser()
    parser.add_argument("--screenshots", type=Path)
    options = parser.parse_args()
    if options.screenshots:
        options.screenshots.mkdir(parents=True, exist_ok=True)
    port = free_port()
    base = f"http://127.0.0.1:{port}"
    with tempfile.TemporaryDirectory() as folder:
        env = dict(os.environ, PORT=str(port), PHARMACY_HOST="127.0.0.1",
                   PHARMACY_DB=str(Path(folder) / "smoke.sqlite"))
        with (Path(folder) / "server.log").open("w") as log:
            server = subprocess.Popen([sys.executable, "app.py"], cwd=ROOT, env=env,
                                      stdout=log, stderr=log)
            try:
                for _ in range(100):
                    try:
                        if get_json(base + "/health")["status"] == "ok":
                            break
                    except Exception:
                        if server.poll() is not None:
                            raise RuntimeError((Path(folder) / "server.log").read_text())
                        time.sleep(0.05)
                else:
                    raise RuntimeError("Server did not become ready")

                with sync_playwright() as playwright:
                    chromium = os.environ.get("CHROMIUM_PATH") or shutil.which("chromium")
                    browser = playwright.chromium.launch(headless=True, executable_path=chromium,
                                                         args=["--no-sandbox"])
                    context = browser.new_context(viewport={"width": 1366, "height": 768})
                    page = context.new_page()
                    errors, external = [], []
                    page.on("pageerror", lambda error: errors.append(str(error)))

                    def local_only(route):
                        if route.request.url.startswith(base + "/"):
                            route.continue_()
                        else:
                            external.append(route.request.url)
                            route.abort()

                    context.route("**/*", local_only)
                    page.goto(base, wait_until="networkidle")
                    expect(page.locator("#summary")).to_contain_text("7953")

                    def navigate(name):
                        page.locator(f'nav [data-page="{name}"]').click()
                        expect(page.locator(f"#{name}")).to_be_visible()

                    def notice(text):
                        expect(page.locator("#message")).to_contain_text(text)

                    def lose_response(path):
                        consumed = False
                        def handler(route):
                            nonlocal consumed
                            if route.request.method == "POST" and not consumed:
                                consumed = True
                                response = route.fetch()
                                assert response.status == 201, response.text()
                                route.abort("failed")
                            else:
                                route.continue_()
                        page.route(base + path, handler)

                    def make_return(kind, qty, number):
                        navigate("returns")
                        page.locator("#return-lookup [name=kind]").select_option(kind)
                        page.locator("#return-lookup [name=bill_id]").fill("1")
                        page.locator("#return-lookup button[type=submit]").click()
                        expect(page.locator("#return-form")).to_be_visible()
                        page.locator("#return-form [name=reason]").fill("Browser verification return")
                        page.locator("#return-lines .return-qty").fill(str(qty))
                        page.locator("#return-form button[type=submit]").click()
                        notice(f"{'Customer' if kind == 'sale' else 'Supplier'} return #{number} saved")

                    def settle(party, action, amount, refund=False):
                        navigate("accounts")
                        page.locator("#account-search").fill(party)
                        choice = page.locator("#account-list button").filter(has_text=party)
                        expect(choice).to_have_count(1)
                        choice.click()
                        page.locator("#account-documents").get_by_role("button", name=action, exact=True).click()
                        expect(page.locator("#account-payment-form [name=amount]")).to_have_value(amount)
                        page.locator("#account-payment-form button[type=submit]").click()
                        notice("Refund recorded." if refund else "Payment recorded.")
                        expect(page.locator("#account-documents")).to_contain_text("Settled")

                    navigate("masters")
                    page.locator("#master-new-product").click()
                    page.locator("#product-form [name=name]").fill("SMOKE TEST MEDICINE")
                    page.locator("#product-form [name=unit]").fill("Piece")
                    page.locator("#product-form [name=gst_rate]").fill("12")
                    page.locator("#product-form button[type=submit]").click()
                    expect(page.locator("#product-dialog")).not_to_be_visible()
                    notice("added")

                    page.keyboard.press("F4")
                    expect(page.locator("#purchase")).to_be_visible()
                    page.locator("#purchase-form [name=supplier]").fill("Smoke Supplier")
                    page.locator("#purchase-form [name=invoice_no]").fill("SMOKE-1")
                    page.locator("#purchase-lines .product-search").fill("SMOKE TEST MEDICINE")
                    page.locator("#purchase-lines .matches button").first.click()
                    page.locator("#purchase-lines .batch").fill("SMOKE-BATCH")
                    page.locator("#purchase-lines .expiry").fill("2099-12")
                    page.locator("#purchase-lines .qty").fill("10")
                    page.locator("#purchase-lines .cost").fill("8.50")
                    page.locator("#purchase-lines .price").fill("12.00")
                    page.locator("#purchase-lines .mrp").fill("15.00")
                    page.locator("#purchase-form [name=payment_terms]").select_option("partial")
                    page.locator("#purchase-form [name=paid_amount]").fill("25.00")
                    # A refresh must restore, but must never submit, an unsaved draft.
                    page.wait_for_function("localStorage.getItem('pharmacy:draft:purchase:v1')?.includes('25.00')")
                    page.reload(wait_until="networkidle")
                    expect(page.locator("#purchase-form .draft-notice")).to_be_visible()
                    expect(page.locator("#purchase-lines .qty")).to_have_value("10")
                    expect(page.locator("#purchase-form [name=paid_amount]")).to_have_value("25.00")
                    assert get_json(base + "/api/purchases") == []
                    page.keyboard.press("F8")
                    notice("Purchase #1 saved")

                    page.keyboard.press("F2")
                    expect(page.locator("#sale")).to_be_visible()
                    page.locator("#sale-form [name=customer]").fill("Smoke Customer")
                    page.locator("#sale-lines .product-search").fill("SMOKE TEST MEDICINE")
                    page.locator("#sale-lines .matches button").first.click()
                    expect(page.locator("#sale-lines .batch-select")).not_to_have_value("")
                    page.locator("#sale-lines .qty").fill("10")
                    page.locator("#sale-form [name=payment_terms]").select_option("partial")
                    page.locator("#sale-form [name=paid_amount]").fill("20.00")
                    # The server saves all remaining stock, but the browser loses the response.
                    lose_response("/api/sales")
                    page.locator("#sale-form button[type=submit]").click()
                    expect(page.locator("#sale-retry-pending")).to_be_visible()
                    page.reload(wait_until="networkidle")
                    page.locator("#sale-retry-pending").click()
                    notice("Bill INV-000001 saved")
                    assert page.locator("#message a").get_attribute("href") == "/invoice/1"
                    assert len(get_json(base + "/api/sales")) == 1
                    totals = get_json(base + "/api/accounts")["totals"]
                    assert totals["customer_due_paise"] == 10000, totals
                    assert totals["supplier_due_paise"] == 6000, totals

                    navigate("history")
                    expect(page.locator("#sales-history")).to_contain_text("INV-000001")
                    expect(page.locator("#purchases-history")).to_contain_text("SMOKE-1")
                    make_return("sale", 2, 1)
                    settle("Smoke Customer", "Collect", "76.00")
                    make_return("sale", 1, 2)
                    settle("Smoke Customer", "Refund", "12.00", refund=True)
                    make_return("purchase", 1, 1)
                    settle("Smoke Supplier", "Pay", "51.50")
                    make_return("purchase", 1, 2)
                    settle("Smoke Supplier", "Receive refund", "8.50", refund=True)

                    navigate("accounts")
                    page.locator("#expense-form [name=category]").fill("Electricity")
                    page.locator("#expense-form [name=description]").fill("Browser verification expense")
                    page.locator("#expense-form [name=amount]").fill("125.00")
                    lose_response("/api/expenses")
                    page.locator("#expense-form button[type=submit]").click()
                    expect(page.locator("#expense-recovery")).to_be_visible()
                    page.reload(wait_until="networkidle")
                    page.locator("#retry-pending-expense").click()
                    expect(page.locator("#expense-items")).to_contain_text("Browser verification expense")
                    expect(page.locator("#expense-recovery")).not_to_be_visible()
                    assert len(get_json(base + "/api/expenses")["items"]) == 1
                    # A separate, intentionally identical expense remains possible after success.
                    page.locator("#expense-form [name=category]").fill("Electricity")
                    page.locator("#expense-form [name=description]").fill("Browser verification expense")
                    page.locator("#expense-form [name=amount]").fill("125.00")
                    page.locator("#expense-form button[type=submit]").click()
                    expect(page.locator("#expense-items tr")).to_have_count(2)
                    assert get_json(base + "/api/expenses")["total_paise"] == 25000
                    assert all(value == 0 for value in get_json(base + "/api/accounts")["totals"].values())

                    navigate("stock")
                    page.locator("#stock-search").fill("SMOKE TEST MEDICINE")
                    expect(page.locator("#stock-body tr[data-id]")).to_have_count(1)
                    expect(page.locator("#stock-body tr[data-id] td").nth(2)).to_have_text("1")
                    navigate("reports")
                    expect(page.locator("#report-summary")).to_contain_text("Net sales")
                    expect(page.locator("#report-summary")).to_contain_text("₹84.00")
                    expect(page.locator("#report-summary")).to_contain_text("₹68.00")
                    expect(page.locator("#report-summary")).to_contain_text("₹250.00")
                    assert "/export/transactions.csv?" in page.locator("#report-export").get_attribute("href")

                    # Every primary screen loads without overflowing the viewport or using the internet.
                    pages = ("dashboard", "sale", "purchase", "stock", "history", "returns", "masters", "accounts", "reports", "settings")
                    for width, height in ((1366, 768), (390, 844)):
                        page.set_viewport_size({"width": width, "height": height})
                        for name in pages:
                            page.evaluate("name => showPage(name)", name)
                            page.wait_for_timeout(150)
                            assert page.evaluate("document.documentElement.scrollWidth <= innerWidth + 1"), (name, width)
                            if options.screenshots and name in ("dashboard", "sale", "accounts", "stock"):
                                page.screenshot(path=str(options.screenshots / f"{name}-{width}.png"), full_page=True)
                    page.evaluate("showPage('dashboard')")
                    page.locator("#menu-toggle").click()
                    expect(page.locator("#sidebar")).to_have_class(re.compile(r"\bopen\b"))
                    expect(page.locator("#nav-backdrop")).to_be_visible()
                    page.locator("#nav-backdrop").click(position={"x": 380, "y": 400})
                    expect(page.locator("#nav-backdrop")).to_be_hidden()
                    expect(page.locator("#sidebar")).not_to_have_class(re.compile(r"\bopen\b"))
                    assert not errors, errors
                    assert not external, external
                    browser.close()

                with urllib.request.urlopen(base + "/backup", timeout=5) as response:
                    backup = Path(folder) / "download.sqlite"
                    backup.write_bytes(response.read())
                with sqlite3.connect(backup) as con:
                    assert con.execute("PRAGMA integrity_check").fetchone()[0] == "ok"
                    assert con.execute("SELECT qty FROM batches").fetchone()[0] == 1
                    assert con.execute("SELECT COUNT(*) FROM sales").fetchone()[0] == 1
                    assert con.execute("SELECT COUNT(*) FROM expenses").fetchone()[0] == 2
                print("Browser workflow passed: draft restore; interrupted all-stock sale and retry; customer/supplier payments and refunds; expense recovery; reports; backup; all screens at desktop/mobile widths; no external requests")
            finally:
                server.terminate()
                server.wait(timeout=5)


if __name__ == "__main__":
    main()
