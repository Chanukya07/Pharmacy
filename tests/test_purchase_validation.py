"""Purchase checks that protect stock and supplier balances at entry time."""

import json
import tempfile
import threading
import unittest
from http.server import ThreadingHTTPServer
from pathlib import Path
from urllib.error import HTTPError
from urllib.request import Request, urlopen

import app


class PurchaseValidationTest(unittest.TestCase):
    def setUp(self):
        self.folder = tempfile.TemporaryDirectory()
        self.old_db = app.DB_PATH
        app.DB_PATH = Path(self.folder.name) / "purchase.sqlite"
        app.initialize()
        with app.connect() as con:
            self.product_id = con.execute("SELECT id FROM products LIMIT 1").fetchone()[0]

    def tearDown(self):
        app.DB_PATH = self.old_db
        self.folder.cleanup()

    def bill(self, day="2025-04-02", supplier="Council Supplier", invoice="AB-01",
             batch="A", selling="12.00", mrp="15.00", **extras):
        return {"date": day, "supplier": supplier, "invoice_no": invoice,
                "items": [{"product_id": self.product_id, "batch_no": batch,
                           "expiry": "2099-12", "qty": 3, "cost": "8.00",
                           "sale_price": selling, "mrp": mrp}], **extras}

    def test_mrp_rejection_is_atomic_and_valid_purchase_succeeds(self):
        with app.connect() as con:
            bad = self.bill(selling="16.00", mrp="15.00")
            with self.assertRaisesRegex(app.BadRequest, r"Line 1 .*selling price cannot exceed MRP"):
                app.create_purchase(con, bad)
            for table in ("purchases", "purchase_lines", "batches", "payments"):
                self.assertEqual(con.execute(f"SELECT COUNT(*) FROM {table}").fetchone()[0], 0)
            self.assertEqual(con.execute("SELECT COUNT(*) FROM parties WHERE name='Council Supplier'").fetchone()[0], 0)
            good = app.create_purchase(con, self.bill())
            self.assertEqual((good["total_paise"], good["paid_paise"]), (2400, 2400))
            self.assertEqual(con.execute("SELECT qty FROM batches").fetchone()[0], 3)

    def test_duplicate_same_fy_other_day_requires_matching_prior_id(self):
        with app.connect() as con:
            first = app.create_purchase(con, self.bill())
            repeat = self.bill(day="2025-05-03", invoice=" ab - 01 ", batch="B")
            with self.assertRaises(app.DuplicateInvoice) as caught:
                app.create_purchase(con, repeat)
            self.assertEqual(caught.exception.existing["id"], first["id"])
            self.assertEqual(caught.exception.existing["bill_date"], "2025-04-02")
            self.assertEqual(con.execute("SELECT COUNT(*) FROM purchases").fetchone()[0], 1)
            self.assertEqual(con.execute("SELECT COUNT(*) FROM payments").fetchone()[0], 1)
            self.assertEqual(con.execute("SELECT SUM(qty) FROM batches").fetchone()[0], 3)
            with self.assertRaisesRegex(app.DuplicateInvoice, "already recorded"):
                app.create_purchase(con, {**repeat, "confirmed_invoice_reuse_id": first["id"] + 99})
            second_payload = {**repeat, "confirmed_invoice_reuse_id": first["id"],
                              "request_key": "confirmed-different-bill"}
            second = app.create_purchase(con, second_payload)
            self.assertNotEqual(second["id"], first["id"])
            self.assertEqual(app.create_purchase(con, second_payload), second)
            self.assertEqual(con.execute("SELECT COUNT(*) FROM purchases").fetchone()[0], 2)
            self.assertEqual(con.execute("SELECT COUNT(*) FROM payments").fetchone()[0], 2)

    def test_same_day_cannot_be_overridden(self):
        with app.connect() as con:
            first = app.create_purchase(con, self.bill())
            with self.assertRaisesRegex(app.BadRequest, "already recorded for this date"):
                app.create_purchase(con, self.bill(invoice="ab-01", batch="B",
                    confirmed_invoice_reuse_id=first["id"]))
            self.assertEqual(con.execute("SELECT COUNT(*) FROM purchases").fetchone()[0], 1)

    def test_different_supplier_and_other_financial_year_are_allowed(self):
        with app.connect() as con:
            app.create_purchase(con, self.bill(day="2025-03-31"))
            app.create_purchase(con, self.bill(day="2025-04-01", batch="B"))
            app.create_purchase(con, self.bill(day="2025-04-02", supplier="Other Supplier", batch="C"))
            self.assertEqual(con.execute("SELECT COUNT(*) FROM purchases").fetchone()[0], 3)

    def test_supplier_rename_keeps_duplicate_protection(self):
        with app.connect() as con:
            first = app.create_purchase(con, self.bill())
            party_id = con.execute("SELECT supplier_id FROM purchases WHERE id=?", (first["id"],)).fetchone()[0]
            app.save_party(con, {"id": party_id, "kind": "supplier", "name": "Renamed Supplier"})
            with self.assertRaisesRegex(app.BadRequest, "already recorded for this date"):
                app.create_purchase(con, self.bill(supplier="Renamed Supplier", batch="B"))
            with self.assertRaises(app.DuplicateInvoice) as caught:
                app.create_purchase(con, self.bill(day="2025-04-03", supplier="Renamed Supplier", batch="B"))
            self.assertEqual(caught.exception.existing["id"], first["id"])
            self.assertEqual(con.execute("SELECT COUNT(*) FROM purchases").fetchone()[0], 1)

    def test_http_duplicate_response_contains_existing_bill(self):
        with app.connect() as con:
            first = app.create_purchase(con, self.bill())
        server = ThreadingHTTPServer(("127.0.0.1", 0), app.Handler)
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        try:
            request = Request(f"http://127.0.0.1:{server.server_port}/api/purchases",
                              data=json.dumps(self.bill(day="2025-04-03", batch="B")).encode(),
                              headers={"Content-Type": "application/json"}, method="POST")
            with self.assertRaises(HTTPError) as caught:
                urlopen(request, timeout=5)
            self.assertEqual(caught.exception.code, 409)
            body = json.load(caught.exception)
            self.assertEqual(body["code"], "duplicate_invoice")
            self.assertEqual(body["existing_purchase"]["id"], first["id"])
            self.assertEqual(body["existing_purchase"]["date"], "2025-04-02")
        finally:
            server.shutdown()
            server.server_close()
            thread.join(timeout=5)


if __name__ == "__main__":
    unittest.main()
