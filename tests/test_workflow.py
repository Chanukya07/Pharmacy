import tempfile
import json
import os
import subprocess
import threading
import unittest
from datetime import date
from http.server import ThreadingHTTPServer
from pathlib import Path
from urllib.error import HTTPError
from urllib.request import Request, urlopen

import app


class WorkflowTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.original_db = app.DB_PATH
        app.DB_PATH = Path(self.tmp.name) / "test.sqlite"
        app.initialize()
        with app.connect() as con:
            self.product_id = con.execute("SELECT id FROM products LIMIT 1").fetchone()[0]

    def tearDown(self):
        app.DB_PATH = self.original_db
        self.tmp.cleanup()

    def test_purchase_sale_stock_and_invoice(self):
        day = date.today().isoformat()
        with app.connect() as con:
            purchase = app.create_purchase(con, {
                "date": day, "supplier": "Supplier", "invoice_no": "A-1",
                "items": [{"product_id": self.product_id, "batch_no": "B-1", "expiry": "2099-12",
                           "qty": 10, "cost": "12.30", "sale_price": "15.00"}],
            })
            self.assertEqual(purchase["total_paise"], 12300)
            self.assertIn("Supplier bill: A-1", app.purchase_html(con, purchase["id"]))
            with self.assertRaisesRegex(app.BadRequest, "already recorded"):
                app.create_purchase(con, {
                    "date": day, "supplier": "supplier", "invoice_no": "a-1",
                    "items": [{"product_id": self.product_id, "batch_no": "B-1", "expiry": "2099-12",
                               "qty": 10, "cost": "12.30", "sale_price": "15.00"}],
                })
            batch = con.execute("SELECT id,qty FROM batches").fetchone()
            self.assertEqual(batch["qty"], 10)
            sale = app.create_sale(con, {
                "date": day, "customer": "Alice & Bob",
                "items": [{"batch_id": batch["id"], "qty": 3, "sale_price": "15.00"}],
            })
            self.assertEqual(sale["total_paise"], 4500)
            self.assertEqual(con.execute("SELECT qty FROM batches").fetchone()[0], 7)
            invoice = app.invoice_html(con, sale["id"])
            self.assertIn("Alice &amp; Bob", invoice)
            self.assertIn("₹45.00", invoice)
            with self.assertRaisesRegex(app.BadRequest, "Insufficient stock"):
                app.create_sale(con, {"date": day, "customer": "Someone",
                                      "items": [{"batch_id": batch["id"], "qty": 8,
                                                 "sale_price": "15.00"}]})
            self.assertEqual(con.execute("SELECT COUNT(*) FROM sales").fetchone()[0], 1)
            self.assertEqual(con.execute("SELECT qty FROM batches").fetchone()[0], 7)

    def test_expired_batch_cannot_be_sold(self):
        day = date.today().isoformat()
        with app.connect() as con:
            app.create_purchase(con, {
                "date": day, "supplier": "Supplier", "invoice_no": "A-2",
                "items": [{"product_id": self.product_id, "batch_no": "OLD", "expiry": "2000-01",
                           "qty": 1, "cost": "1.00", "sale_price": "2.00"}],
            })
            batch_id = con.execute("SELECT id FROM batches").fetchone()[0]
            with self.assertRaisesRegex(app.BadRequest, "expired"):
                app.create_sale(con, {"date": day, "customer": "Customer",
                                      "items": [{"batch_id": batch_id, "qty": 1,
                                                 "sale_price": "2.00"}]})

    def test_tax_returns_and_adjustment(self):
        day = date.today().isoformat()
        with app.connect() as con:
            app.save_product(con, self.product_id, {
                "name": "Test Medicine", "unit": "Piece", "hsn": "3004",
                "gst_rate": "12", "reorder_level": "5",
            })
            app.save_settings(con, {"business_name": "My Pharmacy", "gstin": "37ABCDE1234F1Z5"})
            con.commit()
            purchase = app.create_purchase(con, {
                "date": day, "supplier": "ABC Supplier", "invoice_no": "P-1",
                "items": [{"product_id": self.product_id, "batch_no": "LOT-1", "expiry": "2099-12",
                           "qty": 10, "cost": "10.00", "sale_price": "15.00", "mrp": "20.00"}],
            })
            batch_id = con.execute("SELECT id FROM batches").fetchone()[0]
            with self.assertRaisesRegex(app.BadRequest, "MRP"):
                app.create_sale(con, {"date": day, "customer": "Customer",
                                      "items": [{"batch_id": batch_id, "qty": 1,
                                                 "sale_price": "21.00"}]})
            con.rollback()
            sale = app.create_sale(con, {"date": day, "customer": "Customer", "supply_type": "interstate",
                                         "items": [{"batch_id": batch_id, "qty": 3,
                                                    "sale_price": "15.00", "discount": "1.00"}]})
            self.assertEqual(sale["total_paise"], 4400)
            self.assertEqual(sale["tax_paise"], 471)
            self.assertIn("My Pharmacy", app.invoice_html(con, sale["id"]))
            self.assertIn("3004", app.invoice_html(con, sale["id"]))
            self.assertIn("IGST included", app.invoice_html(con, sale["id"]))
            line_id = con.execute("SELECT id FROM sale_lines").fetchone()[0]
            first = app.create_sale_return(con, {"sale_id": sale["id"], "date": day,
                                                   "reason": "Customer changed mind",
                                                   "items": [{"sale_line_id": line_id, "qty": 2,
                                                              "disposition": "restock"}]})
            second = app.create_sale_return(con, {"sale_id": sale["id"], "date": day,
                                                    "reason": "Damaged",
                                                    "items": [{"sale_line_id": line_id, "qty": 1,
                                                               "disposition": "quarantine"}]})
            self.assertEqual(first["total_paise"] + second["total_paise"], 4400)
            self.assertEqual(con.execute("SELECT SUM(tax_paise) FROM sale_return_lines").fetchone()[0], 471)
            with self.assertRaisesRegex(app.BadRequest, "exceeds"):
                app.create_sale_return(con, {"sale_id": sale["id"], "date": day,
                                            "reason": "Again", "items": [{"sale_line_id": line_id,
                                            "qty": 1, "disposition": "restock"}]})
            con.rollback()
            self.assertEqual(con.execute("SELECT qty,quarantine_qty FROM batches").fetchone()[:], (9, 1))
            purchase_line_id = con.execute("SELECT id FROM purchase_lines").fetchone()[0]
            app.create_purchase_return(con, {"purchase_id": purchase["id"], "date": day,
                                             "reason": "Supplier recall",
                                             "items": [{"purchase_line_id": purchase_line_id, "qty": 4}]})
            app.create_adjustment(con, {"batch_id": batch_id, "date": day,
                                        "delta": -1, "reason": "Physical count"})
            app.create_adjustment(con, {"batch_id": batch_id, "date": day,
                                        "delta": -1, "bucket": "quarantine",
                                        "reason": "Disposed damaged return"})
            self.assertEqual(con.execute("SELECT qty FROM batches").fetchone()[0], 4)
            ledger = app.batch_ledger(con, batch_id)
            self.assertEqual(sum(row["delta"] for row in ledger["movements"]), 4)
            self.assertEqual(sum(row["quarantine_delta"] for row in ledger["movements"]), 0)
            report = app.report_data(con, day, day)
            self.assertEqual(report["net_sales_paise"], 0)
            self.assertEqual(report["net_purchases_paise"], 6000)

    def test_existing_database_is_migrated_without_losing_stock(self):
        with app.connect() as con:
            product_id = self.product_id
            con.execute("INSERT INTO batches(product_id,batch_no,expiry,qty) VALUES (?,?,?,?)",
                        (product_id, "KEEP", "2099-01", 7))
        app.initialize()
        with app.connect() as con:
            self.assertEqual(con.execute("SELECT qty FROM batches WHERE batch_no='KEEP'").fetchone()[0], 7)
            self.assertEqual(con.execute("SELECT COUNT(*) FROM products").fetchone()[0], 7953)
            self.assertEqual(con.execute("SELECT manufacturer FROM products WHERE id=?",
                                         (product_id,)).fetchone()[0], "Torrent")

    def test_failed_write_rolls_back_and_next_sale_works(self):
        day = date.today().isoformat()
        with app.connect() as con:
            app.create_purchase(con, {
                "date": day, "supplier": "Supplier", "invoice_no": "ROLLBACK-1",
                "items": [{"product_id": self.product_id, "batch_no": "RB-1", "expiry": "2099-12",
                           "qty": 4, "cost": "5.00", "sale_price": "8.00"}],
            })
            batch_id = con.execute("SELECT id FROM batches WHERE batch_no='RB-1'").fetchone()[0]
            con.execute("CREATE TRIGGER fail_sale_line BEFORE INSERT ON sale_lines "
                        "BEGIN SELECT RAISE(ABORT, 'simulated write failure'); END")
            con.commit()
            with self.assertRaisesRegex(Exception, "simulated write failure"):
                app.create_sale(con, {"date": day, "customer": "Rollback Customer",
                                      "items": [{"batch_id": batch_id, "qty": 2,
                                                 "sale_price": "8.00"}]})
            self.assertFalse(con.in_transaction)
            self.assertEqual(con.execute("SELECT qty FROM batches WHERE id=?", (batch_id,)).fetchone()[0], 4)
            self.assertEqual(con.execute("SELECT COUNT(*) FROM sales").fetchone()[0], 0)
            self.assertEqual(con.execute("SELECT COUNT(*) FROM parties WHERE name='Rollback Customer'").fetchone()[0], 0)
            con.execute("DROP TRIGGER fail_sale_line")
            con.commit()
            sale = app.create_sale(con, {"date": day, "customer": "Rollback Customer",
                                         "items": [{"batch_id": batch_id, "qty": 2,
                                                    "sale_price": "8.00"}]})
            self.assertEqual(sale["total_paise"], 1600)
            self.assertEqual(con.execute("SELECT qty FROM batches WHERE id=?", (batch_id,)).fetchone()[0], 2)

    def test_workflow_preserves_outer_transaction_and_party_error(self):
        day = date.today().isoformat()
        with app.connect() as con:
            app.save_settings(con, {"business_name": "Pending settings"})
            self.assertTrue(con.in_transaction)
            app.create_purchase(con, {
                "date": day, "supplier": "Pending supplier", "invoice_no": "PENDING-1",
                "items": [{"product_id": self.product_id, "batch_no": "PENDING-B", "expiry": "2099-12",
                           "qty": 1, "cost": "1.00", "sale_price": "2.00"}],
            })
            self.assertTrue(con.in_transaction)
            con.rollback()
            self.assertEqual(con.execute("SELECT COUNT(*) FROM purchases").fetchone()[0], 0)
            self.assertEqual(con.execute("SELECT COUNT(*) FROM batches").fetchone()[0], 0)
            self.assertEqual(con.execute("SELECT COUNT(*) FROM settings WHERE value='Pending settings'").fetchone()[0], 0)
            app.save_party(con, {"kind": "supplier", "name": "Existing supplier"})
            with self.assertRaisesRegex(app.BadRequest, "supplier with this name already exists"):
                app.save_party(con, {"kind": "supplier", "name": "existing supplier"})

    def test_alert_counts_include_rows_beyond_preview_limit(self):
        with app.connect() as con:
            con.execute("UPDATE products SET reorder_level=1 WHERE id IN "
                        "(SELECT id FROM products ORDER BY id LIMIT 105)")
            con.execute("UPDATE products SET reorder_level=1000 WHERE id=?", (self.product_id,))
            con.executemany("INSERT INTO batches(product_id,batch_no,expiry,qty) "
                            "VALUES (?,?,?,?)",
                            ((self.product_id, f"ALERT-{n}", "2000-01", 1) for n in range(105)))
            alerts = app.alerts_data(con)
            self.assertEqual(alerts["low_stock_count"], 105)
            self.assertEqual(alerts["expiring_count"], 105)
            self.assertEqual(len(alerts["low_stock"]), 100)
            self.assertEqual(len(alerts["expiring"]), 100)

    def test_quarantine_only_stock_visible_and_product_names_rank_first(self):
        with app.connect() as con:
            con.execute("INSERT INTO batches(product_id,batch_no,expiry,qty,quarantine_qty) "
                        "VALUES (?,?,?,?,?)", (self.product_id, "QUARANTINE-ONLY", "2099-12", 0, 2))
            for name, manufacturer in (("Alpha Search Medicine", "ZTEST"),
                                       ("ZTEST Tablets", "Other"), ("ZTEST", "Other")):
                con.execute("INSERT INTO products(name,manufacturer) VALUES (?,?)", (name, manufacturer))
        server = ThreadingHTTPServer(("127.0.0.1", 0), app.Handler)
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        try:
            base = f"http://127.0.0.1:{server.server_port}"
            with urlopen(base + "/api/stock", timeout=5) as response:
                stock = json.load(response)
            quarantined = next(row for row in stock if row["id"] == self.product_id)
            self.assertEqual((quarantined["stock"], quarantined["quarantine"]), (0, 2))
            with urlopen(base + "/api/products?q=ZTEST", timeout=5) as response:
                matches = json.load(response)
            self.assertEqual([row["name"] for row in matches[:3]],
                             ["ZTEST", "ZTEST Tablets", "Alpha Search Medicine"])
        finally:
            server.shutdown()
            server.server_close()
            thread.join(timeout=5)

    def test_http_purchase_sale_and_health(self):
        server = ThreadingHTTPServer(("127.0.0.1", 0), app.Handler)
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        base = f"http://127.0.0.1:{server.server_port}"

        def request(path, payload=None, method=None):
            body = None if payload is None else json.dumps(payload).encode("utf-8")
            req = Request(base + path, data=body, method=method,
                          headers={"Content-Type": "application/json"})
            with urlopen(req, timeout=5) as response:
                data = response.read()
                return response.status, json.loads(data) if data and response.headers.get_content_type() == "application/json" else data

        try:
            status, health = request("/health")
            self.assertEqual(status, 200)
            self.assertEqual(health["products"], 7953)
            self.assertEqual(request("/health", method="HEAD")[0], 200)
            day = date.today().isoformat()
            status, purchase = request("/api/purchases", {
                "date": day, "supplier": "HTTP Supplier", "invoice_no": "HTTP-1",
                "items": [{"product_id": self.product_id, "batch_no": "HTTP-B", "expiry": "2099-12",
                           "qty": 3, "cost": "10.00", "sale_price": "15.00"}],
            })
            self.assertEqual(status, 201)
            self.assertEqual(purchase["total_paise"], 3000)
            status, batches = request(f"/api/batches?product_id={self.product_id}")
            self.assertEqual(status, 200)
            self.assertEqual(batches[0]["qty"], 3)
            status, sale = request("/api/sales", {
                "date": day, "customer": "HTTP Customer",
                "items": [{"batch_id": batches[0]["id"], "qty": 1, "sale_price": "15.00"}],
            })
            self.assertEqual(status, 201)
            self.assertEqual(sale["total_paise"], 1500)
            status, invoice = request(f"/invoice/{sale['id']}")
            self.assertEqual(status, 200)
            self.assertIn(b"HTTP Customer", invoice)
            with self.assertRaises(HTTPError) as error:
                request("/api/sales", {"date": day, "customer": "Too Many",
                       "items": [{"batch_id": batches[0]["id"], "qty": 3, "sale_price": "15.00"}]})
            self.assertEqual(error.exception.code, 400)
            self.assertIn("Insufficient stock", json.load(error.exception)["error"])
            self.assertEqual(request(f"/api/batches?product_id={self.product_id}")[1][0]["qty"], 2)
        finally:
            server.shutdown()
            server.server_close()
            thread.join(timeout=5)

    def test_cloud_startup_with_temporary_database(self):
        temporary_database = Path(self.tmp.name) / "cloud-start.sqlite"
        env = os.environ.copy()
        env.update({"PHARMACY_DB": str(temporary_database), "PHARMACY_HOST": "0.0.0.0", "PORT": "0"})
        process = subprocess.Popen(["python3", str(app.ROOT / "app.py")], cwd=app.ROOT,
                                   env=env, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)
        try:
            line = process.stdout.readline()
            self.assertTrue(line.startswith("Pharmacy listening on 0.0.0.0:"), line)
            port = int(line.strip().rsplit(":", 1)[1])
            with urlopen(f"http://127.0.0.1:{port}/health", timeout=5) as response:
                self.assertEqual(response.status, 200)
                self.assertEqual(json.load(response)["products"], 7953)
            self.assertTrue(temporary_database.exists())
        finally:
            process.terminate()
            process.communicate(timeout=5)

    def test_local_api_rejects_cross_origin_and_non_json_writes(self):
        server = ThreadingHTTPServer(("127.0.0.1", 0), app.Handler)
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        base = f"http://127.0.0.1:{server.server_port}"
        payload = json.dumps({"name": "Unwanted web product", "unit": "Piece"}).encode()
        try:
            for headers in ({"Content-Type": "text/plain"},
                            {"Content-Type": "application/json", "Origin": "https://unrelated.example"}):
                req = Request(base + "/api/products", data=payload, headers=headers)
                with self.assertRaises(HTTPError) as error:
                    urlopen(req, timeout=3)
                self.assertIn(error.exception.code, (400, 403, 415))
                error.exception.close()
            with app.connect() as con:
                self.assertEqual(con.execute("SELECT COUNT(*) FROM products WHERE name=?",
                                             ("Unwanted web product",)).fetchone()[0], 0)
            req = Request(base + "/api/products", data=payload,
                          headers={"Content-Type": "application/json", "Origin": base})
            with urlopen(req, timeout=3) as response:
                self.assertEqual(response.status, 201)
        finally:
            server.shutdown()
            server.server_close()
            thread.join(timeout=5)

    def test_oversized_quantity_does_not_partially_create_purchase(self):
        with app.connect() as con:
            with self.assertRaises(app.BadRequest):
                app.create_purchase(con, {
                    "date": date.today().isoformat(), "supplier": "Oversized supplier", "invoice_no": "OVERFLOW",
                    "items": [{"product_id": self.product_id, "batch_no": "HUGE", "expiry": "2099-12",
                               "qty": 10 ** 30, "cost": "1.00", "sale_price": "2.00"}],
                })
            self.assertEqual(con.execute("SELECT COUNT(*) FROM purchases").fetchone()[0], 0)
            self.assertEqual(con.execute("SELECT COUNT(*) FROM batches").fetchone()[0], 0)
            self.assertEqual(con.execute("SELECT COUNT(*) FROM parties WHERE name='Oversized supplier'").fetchone()[0], 0)


if __name__ == "__main__":
    unittest.main()
