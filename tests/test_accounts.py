import json
import tempfile
import threading
import unittest
from datetime import date, timedelta
from http.server import ThreadingHTTPServer
from pathlib import Path
from urllib.error import HTTPError
from urllib.request import Request, urlopen

import app


class AccountTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.previous_db = app.DB_PATH
        app.DB_PATH = Path(self.tmp.name) / "accounts.sqlite"
        app.initialize()
        self.day = date.today().isoformat()
        with app.connect() as con:
            self.product_id = con.execute("SELECT id FROM products LIMIT 1").fetchone()[0]

    def tearDown(self):
        app.DB_PATH = self.previous_db
        self.tmp.cleanup()

    def purchase(self, con, *, invoice="B-1", paid="0", qty=10, key=None, day=None):
        payload = {"date": day or self.day, "supplier": "Example Supplier", "invoice_no": invoice,
                   "paid_amount": paid, "items": [{"product_id": self.product_id,
                   "batch_no": invoice, "expiry": "2099-12", "qty": qty,
                   "cost": "10.00", "sale_price": "20.00"}]}
        if key:
            payload["request_key"] = key
        return app.create_purchase(con, payload), payload

    def test_payments_and_refunds_follow_each_bill_balance(self):
        with app.connect() as con:
            purchase, _ = self.purchase(con, paid="0")
            batch_id = con.execute("SELECT id FROM batches WHERE batch_no='B-1'").fetchone()[0]
            sale = app.create_sale(con, {"date": self.day, "customer": "Patient",
                "paid_amount": "30.00", "payment_method": "upi",
                "items": [{"batch_id": batch_id, "qty": 4, "sale_price": "20.00"}]})
            self.assertEqual((sale["total_paise"], sale["paid_paise"], sale["balance_paise"]),
                             (8000, 3000, 5000))
            with self.assertRaisesRegex(app.BadRequest, "exceeds the amount due"):
                app.create_payment(con, {"kind": "customer", "bill_id": sale["id"],
                    "date": self.day, "amount": "50.01", "direction": "payment"})
            line_id = con.execute("SELECT id FROM sale_lines WHERE sale_id=?", (sale["id"],)).fetchone()[0]
            app.create_sale_return(con, {"sale_id": sale["id"], "date": self.day,
                "reason": "Returned", "items": [{"sale_line_id": line_id, "qty": 2,
                "disposition": "restock"}]})
            patient_id = con.execute("SELECT customer_id FROM sales WHERE id=?", (sale["id"],)).fetchone()[0]
            document = app.account_data(con, patient_id)["documents"][0]
            self.assertEqual((document["returned_paise"], document["paid_paise"],
                              document["balance_paise"]), (4000, 3000, 1000))
            app.create_payment(con, {"kind": "customer", "bill_id": sale["id"],
                "date": self.day, "amount": "10.00", "method": "cash",
                "direction": "payment", "reference": "Settled"})
            self.assertEqual(app.account_data(con, patient_id)["balance_paise"], 0)

            supplier_payment = app.create_payment(con, {"kind": "supplier",
                "bill_id": purchase["id"], "date": self.day,
                "amount": "100.00", "method": "bank", "direction": "payment"})
            self.assertEqual(supplier_payment["balance_paise"], 0)
            purchase_line = con.execute("SELECT id FROM purchase_lines WHERE purchase_id=?",
                                        (purchase["id"],)).fetchone()[0]
            app.create_purchase_return(con, {"purchase_id": purchase["id"],
                "date": self.day, "reason": "Damaged", "items": [{"purchase_line_id": purchase_line,
                "qty": 4}]})
            supplier_id = con.execute("SELECT supplier_id FROM purchases WHERE id=?",
                                      (purchase["id"],)).fetchone()[0]
            self.assertEqual(app.account_data(con, supplier_id)["balance_paise"], -4000)
            with self.assertRaisesRegex(app.BadRequest, "exceeds the credit due"):
                app.create_payment(con, {"kind": "supplier", "bill_id": purchase["id"],
                    "date": self.day, "amount": "40.01", "direction": "refund"})
            refund = app.create_payment(con, {"kind": "supplier", "bill_id": purchase["id"],
                "date": self.day, "amount": "40.00", "method": "bank", "direction": "refund"})
            self.assertEqual(refund["balance_paise"], 0)
            totals = app.accounts_data(con)["totals"]
            self.assertEqual(totals["customer_due_paise"], 0)
            self.assertEqual(totals["supplier_refund_paise"], 0)
            report = app.report_data(con, self.day, self.day)
            self.assertEqual(report["received_paise"], 8000)
            self.assertEqual(report["paid_out_paise"], 10000)

    def test_idempotency_rejects_changed_payload_and_expenses_report(self):
        with app.connect() as con:
            purchase, payload = self.purchase(con, key="purchase-1")
            self.assertEqual(app.create_purchase(con, payload), purchase)
            self.assertEqual(con.execute("SELECT COUNT(*) FROM purchases").fetchone()[0], 1)
            changed = {**payload, "invoice_no": "DIFFERENT"}
            with self.assertRaisesRegex(app.BadRequest, "different data"):
                app.create_purchase(con, changed)
            expense = {"date": self.day, "category": "Rent", "description": "Monthly",
                       "amount": "250.00", "method": "bank", "request_key": "expense-1"}
            first = app.create_expense(con, expense)
            self.assertEqual(app.create_expense(con, expense), first)
            self.assertEqual(app.expenses_data(con, self.day, self.day)["total_paise"], 25000)
            self.assertEqual(app.report_data(con, self.day, self.day)["expenses_paise"], 25000)
            with self.assertRaisesRegex(app.BadRequest, "different data"):
                app.create_expense(con, {**expense, "amount": "251.00"})
            tomorrow = (date.today() + timedelta(days=1)).isoformat()
            with self.assertRaisesRegex(app.BadRequest, "future"):
                app.create_payment(con, {"kind": "supplier", "bill_id": purchase["id"],
                    "date": tomorrow, "amount": "1", "direction": "refund"})
            with self.assertRaisesRegex(app.BadRequest, "too large|exceed"):
                self.purchase(con, invoice="HUGE", qty=1_000_000_000)

    def test_old_bills_migrate_once_and_product_names_are_snapshotted(self):
        with app.connect() as con:
            supplier = con.execute("INSERT INTO parties(kind,name) VALUES ('supplier','Old Supplier')").lastrowid
            customer = con.execute("INSERT INTO parties(kind,name) VALUES ('customer','Old Customer')").lastrowid
            original_name = con.execute("SELECT name FROM products WHERE id=?",
                                        (self.product_id,)).fetchone()[0]
            batch = con.execute("INSERT INTO batches(product_id,batch_no,expiry,qty) "
                                "VALUES (?,?,?,?)", (self.product_id, "OLD", "2099-12", 3)).lastrowid
            purchase = con.execute("INSERT INTO purchases(bill_date,supplier,invoice_no,total_paise,supplier_id) "
                "VALUES (?,?,?,?,?)", (self.day, "Old Supplier", "OLD-P", 3000, supplier)).lastrowid
            con.execute("INSERT INTO purchase_lines(purchase_id,batch_id,qty,cost_paise,sale_paise) "
                        "VALUES (?,?,?,?,?)", (purchase, batch, 3, 1000, 2000))
            sale = con.execute("INSERT INTO sales(bill_date,customer,total_paise,customer_id) "
                "VALUES (?,?,?,?)", (self.day, "Old Customer", 2000, customer)).lastrowid
            con.execute("INSERT INTO sale_lines(sale_id,batch_id,qty,sale_paise) VALUES (?,?,?,?)",
                        (sale, batch, 1, 2000))
            con.execute("INSERT INTO sale_returns(sale_id,return_date,reason,total_paise) "
                        "VALUES (?,?,?,?)", (sale, self.day, "Old return", 1000))
            con.execute("DELETE FROM settings WHERE key='payments_migrated'")
            con.execute("PRAGMA user_version=0")
        app.initialize()
        app.initialize()
        with app.connect() as con:
            self.assertEqual(con.execute("SELECT COUNT(*) FROM payments WHERE source='assumed'").fetchone()[0], 2)
            self.assertEqual(app.account_data(con, customer)["balance_paise"], -1000)
            self.assertEqual(app.report_data(con, self.day, self.day)["received_paise"], 0)
            con.execute("UPDATE products SET name='Renamed product',unit='Box' WHERE id=?",
                        (self.product_id,))
            self.assertIn(original_name, app.invoice_html(con, sale))
            self.assertIn(original_name, app.purchase_html(con, purchase))
            self.assertNotIn("Renamed product", app.invoice_html(con, sale))

    def test_expired_stock_does_not_hide_low_stock_alert(self):
        with app.connect() as con:
            con.execute("UPDATE products SET reorder_level=2 WHERE id=?", (self.product_id,))
            con.execute("INSERT INTO batches(product_id,batch_no,expiry,qty) "
                        "VALUES (?,?,?,?)", (self.product_id, "EXPIRED", "2000-01", 100))
            alerts = app.alerts_data(con)
            row = next(row for row in alerts["low_stock"] if row["id"] == self.product_id)
            self.assertEqual(row["stock"], 0)
            self.assertGreaterEqual(alerts["low_stock_count"], 1)

    def test_renamed_parties_do_not_reappear_after_restart(self):
        with app.connect() as con:
            purchase, _ = self.purchase(con, paid="10.00", qty=1)
            batch_id = con.execute("SELECT id FROM batches WHERE batch_no='B-1'").fetchone()[0]
            sale = app.create_sale(con, {"date": self.day, "customer": "Original Customer",
                "items": [{"batch_id": batch_id, "qty": 1, "sale_price": "20.00"}]})
            supplier_id = con.execute("SELECT supplier_id FROM purchases WHERE id=?",
                                      (purchase["id"],)).fetchone()[0]
            customer_id = con.execute("SELECT customer_id FROM sales WHERE id=?",
                                      (sale["id"],)).fetchone()[0]
            app.save_party(con, {"id": supplier_id, "kind": "supplier", "name": "Renamed Supplier"})
            app.save_party(con, {"id": customer_id, "kind": "customer", "name": "Renamed Customer"})
        app.initialize()
        with app.connect() as con:
            self.assertEqual(con.execute("SELECT COUNT(*) FROM parties WHERE name IN "
                "('Example Supplier','Original Customer')").fetchone()[0], 0)
            self.assertEqual(con.execute("SELECT name FROM parties WHERE id=?",
                                         (supplier_id,)).fetchone()[0], "Renamed Supplier")
            self.assertEqual(con.execute("SELECT name FROM parties WHERE id=?",
                                         (customer_id,)).fetchone()[0], "Renamed Customer")
            self.assertEqual(con.execute("SELECT supplier_id FROM purchases WHERE id=?",
                                         (purchase["id"],)).fetchone()[0], supplier_id)

    def test_refund_requires_credit_available_on_its_date(self):
        yesterday = (date.today() - timedelta(days=1)).isoformat()
        tomorrow = (date.today() + timedelta(days=1)).isoformat()
        with app.connect() as con:
            purchase, _ = self.purchase(con, invoice="DATED", paid="30.00", qty=3,
                                        day=yesterday)
            batch_id = con.execute("SELECT id FROM batches WHERE batch_no='DATED'").fetchone()[0]
            sale = app.create_sale(con, {"date": yesterday, "customer": "Dated Customer",
                "items": [{"batch_id": batch_id, "qty": 1, "sale_price": "20.00"}]})
            purchase_line = con.execute("SELECT id FROM purchase_lines WHERE purchase_id=?",
                                        (purchase["id"],)).fetchone()[0]
            sale_line = con.execute("SELECT id FROM sale_lines WHERE sale_id=?",
                                    (sale["id"],)).fetchone()[0]
            with self.assertRaisesRegex(app.BadRequest, "future"):
                app.create_sale_return(con, {"sale_id": sale["id"], "date": tomorrow,
                    "reason": "Future", "items": [{"sale_line_id": sale_line, "qty": 1,
                    "disposition": "restock"}]})
            with self.assertRaisesRegex(app.BadRequest, "future"):
                app.create_purchase_return(con, {"purchase_id": purchase["id"],
                    "date": tomorrow, "reason": "Future",
                    "items": [{"purchase_line_id": purchase_line, "qty": 1}]})
            with self.assertRaisesRegex(app.BadRequest, "future"):
                app.create_adjustment(con, {"batch_id": batch_id, "date": tomorrow,
                    "delta": 1, "reason": "Future"})
            app.create_sale_return(con, {"sale_id": sale["id"], "date": self.day,
                "reason": "Today", "items": [{"sale_line_id": sale_line, "qty": 1,
                "disposition": "restock"}]})
            app.create_purchase_return(con, {"purchase_id": purchase["id"],
                "date": self.day, "reason": "Today",
                "items": [{"purchase_line_id": purchase_line, "qty": 1}]})
            for kind, bill_id, amount in (("customer", sale["id"], "20.00"),
                                          ("supplier", purchase["id"], "10.00")):
                with self.assertRaisesRegex(app.BadRequest, "before enough return credit"):
                    app.create_payment(con, {"kind": kind, "bill_id": bill_id,
                        "date": yesterday, "amount": amount, "direction": "refund"})
                result = app.create_payment(con, {"kind": kind, "bill_id": bill_id,
                    "date": self.day, "amount": amount, "direction": "refund"})
                self.assertEqual(result["balance_paise"], 0)
            indices = {row[0] for row in con.execute("SELECT name FROM sqlite_master WHERE type='index'")}
            self.assertIn("idx_sale_returns_sale", indices)
            self.assertIn("idx_purchase_return_lines_purchase_line", indices)

    def test_http_accounts_expenses_exports_and_origin_validation(self):
        server = ThreadingHTTPServer(("127.0.0.1", 0), app.Handler)
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        base = f"http://127.0.0.1:{server.server_port}"
        try:
            with app.connect() as con:
                con.execute("INSERT INTO products(name) VALUES ('=FORMULA')")
                formula_id = con.execute("SELECT last_insert_rowid()").fetchone()[0]
                con.execute("INSERT INTO batches(product_id,batch_no,expiry,qty) "
                            "VALUES (?,?,?,?)", (formula_id, "=BATCH", "2099-12", 1))
            payload = {"date": self.day, "category": "=FORMULA", "description": "=HYPERLINK(1)",
                       "amount": "5.00", "method": "cash", "request_key": "http-expense"}
            request = Request(base + "/api/expenses", data=json.dumps(payload).encode(),
                              headers={"Content-Type": "application/json"})
            with urlopen(request, timeout=5) as response:
                self.assertEqual(json.load(response)["amount_paise"], 500)
            with urlopen(base + f"/api/expenses?from={self.day}&to={self.day}", timeout=5) as response:
                self.assertEqual(json.load(response)["total_paise"], 500)
            with urlopen(base + "/api/accounts", timeout=5) as response:
                self.assertIn("totals", json.load(response))
            with app.connect() as con:
                purchase, _ = self.purchase(con, invoice="HTTP-ACCOUNT", paid="0", qty=1)
                supplier_id = con.execute("SELECT supplier_id FROM purchases WHERE id=?",
                                          (purchase["id"],)).fetchone()[0]
            with urlopen(base + f"/api/account?party_id={supplier_id}", timeout=5) as response:
                self.assertEqual(json.load(response)["documents"][0]["balance_paise"], 1000)
            payment_payload = {"kind": "supplier", "bill_id": purchase["id"],
                "date": self.day, "amount": "10.00", "method": "cash",
                "direction": "payment", "reference": "HTTP test", "request_key": "http-pay-1"}
            payment_request = Request(base + "/api/payments",
                data=json.dumps(payment_payload).encode(),
                headers={"Content-Type": "application/json"})
            with urlopen(payment_request, timeout=5) as response:
                self.assertEqual(json.load(response)["balance_paise"], 0)
            with urlopen(base + f"/api/account?party_id={supplier_id}", timeout=5) as response:
                self.assertEqual(json.load(response)["balance_paise"], 0)
            with urlopen(base + "/api/stock-count", timeout=5) as response:
                self.assertEqual(json.load(response)["total"], 2)
            with urlopen(base + "/api/stock?limit=1&offset=1", timeout=5) as response:
                self.assertEqual(len(json.load(response)), 1)
            with urlopen(base + "/export/stock.csv", timeout=5) as response:
                self.assertIn("'=FORMULA", response.read().decode("utf-8-sig"))
            with urlopen(base + f"/export/transactions.csv?from={self.day}&to={self.day}",
                         timeout=5) as response:
                self.assertIn("'=HYPERLINK(1)", response.read().decode("utf-8-sig"))
            wrong_origin = Request(base + "/api/expenses", data=json.dumps(payload).encode(),
                headers={"Content-Type": "application/json", "Origin": "http://evil.example"})
            with self.assertRaises(HTTPError) as error:
                urlopen(wrong_origin, timeout=5)
            self.assertEqual(error.exception.code, 400)
        finally:
            server.shutdown()
            server.server_close()
            thread.join(timeout=5)


if __name__ == "__main__":
    unittest.main()
