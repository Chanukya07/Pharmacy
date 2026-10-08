import tempfile
import unittest
from datetime import date, timedelta
from pathlib import Path

import app


class DatedStockTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.previous_db = app.DB_PATH
        app.DB_PATH = Path(self.tmp.name) / "dated-stock.sqlite"
        app.initialize()
        today = date.today()
        self.d1 = (today - timedelta(days=3)).isoformat()
        self.d2 = (today - timedelta(days=2)).isoformat()
        self.d3 = (today - timedelta(days=1)).isoformat()
        self.today = today.isoformat()
        with app.connect() as con:
            self.product_id = con.execute("SELECT id FROM products LIMIT 1").fetchone()[0]

    def tearDown(self):
        app.DB_PATH = self.previous_db
        self.tmp.cleanup()

    def purchase(self, con, day, invoice, qty=10, batch="DATED"):
        return app.create_purchase(con, {"date": day, "supplier": "Dated Supplier",
            "invoice_no": invoice, "items": [{"product_id": self.product_id,
            "batch_no": batch, "expiry": "2099-12", "qty": qty,
            "cost": "1.00", "sale_price": "2.00"}]})

    def sale(self, con, day, batch_id, qty):
        return app.create_sale(con, {"date": day, "customer": "Dated Customer",
            "items": [{"batch_id": batch_id, "qty": qty, "sale_price": "2.00"}]})

    def test_intervening_depletion_blocks_backdated_sale_atomically(self):
        with app.connect() as con:
            self.purchase(con, self.d1, "P-1")
            batch_id = con.execute("SELECT id FROM batches WHERE batch_no='DATED'").fetchone()[0]
            self.sale(con, self.d2, batch_id, 10)
            self.purchase(con, self.d3, "P-2")
            self.assertEqual(app.dated_available_stock(con, batch_id, self.d1), 0)
            self.assertEqual(app.dated_available_stock(con, batch_id, self.d3), 10)
            with self.assertRaisesRegex(app.BadRequest, "later date"):
                self.sale(con, self.d1, batch_id, 5)
            self.assertEqual(con.execute("SELECT qty FROM batches WHERE id=?", (batch_id,)).fetchone()[0], 10)
            self.assertEqual(con.execute("SELECT COUNT(*) FROM sales").fetchone()[0], 1)
            self.assertEqual(con.execute("SELECT COUNT(*) FROM payments WHERE kind='customer'").fetchone()[0], 1)
            result = self.sale(con, self.d3, batch_id, 5)
            self.assertEqual(result["total_paise"], 1000)
            self.assertEqual(con.execute("SELECT qty FROM batches WHERE id=?", (batch_id,)).fetchone()[0], 5)

    def test_sale_before_first_receipt_rejected_but_valid_backdate_allowed(self):
        with app.connect() as con:
            self.purchase(con, self.today, "P-TODAY", batch="TODAY")
            today_batch = con.execute("SELECT id FROM batches WHERE batch_no='TODAY'").fetchone()[0]
            with self.assertRaisesRegex(app.BadRequest, "later date"):
                self.sale(con, self.d3, today_batch, 1)
            self.sale(con, self.today, today_batch, 1)
            self.purchase(con, self.d1, "P-OLD", batch="OLD")
            old_batch = con.execute("SELECT id FROM batches WHERE batch_no='OLD'").fetchone()[0]
            self.sale(con, self.d3, old_batch, 3)
            self.assertEqual(app.dated_available_stock(con, old_batch, self.d2), 7)
            self.sale(con, self.d2, old_batch, 2)
            self.assertEqual(con.execute("SELECT qty FROM batches WHERE id=?", (old_batch,)).fetchone()[0], 5)

    def test_supplier_return_and_shelf_adjustment_respect_later_depletion(self):
        with app.connect() as con:
            first = self.purchase(con, self.d1, "P-1")
            batch_id = con.execute("SELECT id FROM batches WHERE batch_no='DATED'").fetchone()[0]
            self.sale(con, self.d2, batch_id, 10)
            self.purchase(con, self.d3, "P-2")
            line_id = con.execute("SELECT id FROM purchase_lines WHERE purchase_id=?",
                                  (first["id"],)).fetchone()[0]
            returned = {"purchase_id": first["id"], "date": self.d1,
                        "reason": "Supplier recall", "items": [{"purchase_line_id": line_id,
                        "qty": 5}]}
            with self.assertRaisesRegex(app.BadRequest, "later date"):
                app.create_purchase_return(con, returned)
            self.assertEqual(con.execute("SELECT COUNT(*) FROM purchase_returns").fetchone()[0], 0)
            with self.assertRaisesRegex(app.BadRequest, "later date"):
                app.create_adjustment(con, {"batch_id": batch_id, "date": self.d1,
                    "delta": -5, "reason": "Count correction"})
            self.assertEqual(con.execute("SELECT COUNT(*) FROM stock_adjustments").fetchone()[0], 0)
            app.create_purchase_return(con, {**returned, "date": self.d3})
            self.assertEqual(con.execute("SELECT qty FROM batches WHERE id=?", (batch_id,)).fetchone()[0], 5)

    def test_quarantine_adjustment_cannot_precede_quarantine_receipt(self):
        with app.connect() as con:
            self.purchase(con, self.d1, "Q-1", qty=2, batch="Q")
            batch_id = con.execute("SELECT id FROM batches WHERE batch_no='Q'").fetchone()[0]
            sale = self.sale(con, self.d1, batch_id, 2)
            line_id = con.execute("SELECT id FROM sale_lines WHERE sale_id=?", (sale["id"],)).fetchone()[0]
            app.create_sale_return(con, {"sale_id": sale["id"], "date": self.d2,
                "reason": "Damaged", "items": [{"sale_line_id": line_id,
                "qty": 2, "disposition": "quarantine"}]})
            self.assertEqual(app.dated_available_stock(con, batch_id, self.d1, "quarantine"), 0)
            with self.assertRaisesRegex(app.BadRequest, "later date"):
                app.create_adjustment(con, {"batch_id": batch_id, "date": self.d1,
                    "bucket": "quarantine", "delta": -1, "reason": "Dispose"})
            app.create_adjustment(con, {"batch_id": batch_id, "date": self.d2,
                "bucket": "quarantine", "delta": -1, "reason": "Dispose"})
            self.assertEqual(con.execute("SELECT quarantine_qty FROM batches WHERE id=?",
                                         (batch_id,)).fetchone()[0], 1)

    def test_undated_legacy_balance_is_opening_stock(self):
        with app.connect() as con:
            batch_id = con.execute("INSERT INTO batches(product_id,batch_no,expiry,qty,sale_paise) "
                "VALUES (?,?,?,?,?)", (self.product_id, "LEGACY", "2099-12", 5, 200)).lastrowid
            self.assertEqual(app.dated_available_stock(con, batch_id, self.d1), 5)
            self.sale(con, self.d1, batch_id, 2)
            self.assertEqual(app.dated_available_stock(con, batch_id, self.d1), 3)
            self.assertEqual(con.execute("SELECT qty FROM batches WHERE id=?", (batch_id,)).fetchone()[0], 3)


if __name__ == "__main__":
    unittest.main()
