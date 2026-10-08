import json
import tempfile
import threading
import unittest
from datetime import date, timedelta
from http.server import ThreadingHTTPServer
from pathlib import Path
from urllib.error import HTTPError
from urllib.request import urlopen

import app


class ReportingTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.previous_db = app.DB_PATH
        app.DB_PATH = Path(self.tmp.name) / "reporting.sqlite"
        app.initialize()
        today = date.today()
        self.days = [(today - timedelta(days=offset)).isoformat()
                     for offset in (5, 4, 3, 2, 1)]
        with app.connect() as con:
            self.product_id = con.execute("SELECT id FROM products LIMIT 1").fetchone()[0]

    def tearDown(self):
        app.DB_PATH = self.previous_db
        self.tmp.cleanup()

    def test_daily_report_includes_payment_expense_and_refund_only_days(self):
        d1, d2, d3, d4, d5 = self.days
        with app.connect() as con:
            purchase = app.create_purchase(con, {"date": d1, "supplier": "Supplier",
                "invoice_no": "REPORT-P", "paid_amount": "0",
                "items": [{"product_id": self.product_id, "batch_no": "REPORT-B",
                "expiry": "2099-12", "qty": 10, "cost": "10.00",
                "sale_price": "20.00"}]})
            batch_id = con.execute("SELECT id FROM batches WHERE batch_no='REPORT-B'").fetchone()[0]
            sale = app.create_sale(con, {"date": d1, "customer": "Patient",
                "paid_amount": "0", "items": [{"batch_id": batch_id, "qty": 2,
                "sale_price": "20.00"}]})
            historical_sale = app.create_sale(con, {"date": d1, "customer": "Historical",
                "paid_amount": "0", "items": [{"batch_id": batch_id, "qty": 1,
                "sale_price": "20.00"}]})
            historical_party = con.execute("SELECT customer_id FROM sales WHERE id=?",
                                           (historical_sale["id"],)).fetchone()[0]
            con.execute("""INSERT INTO payments(kind,sale_id,party_id,payment_date,
                amount_paise,method,direction,reference,source)
                VALUES ('customer',?,?,?,2000,'cash','payment','Old settlement','assumed')""",
                (historical_sale["id"], historical_party, d3))
            con.commit()
            app.create_payment(con, {"kind": "customer", "bill_id": sale["id"],
                "date": d2, "amount": "20.00", "direction": "payment"})
            app.create_payment(con, {"kind": "supplier", "bill_id": purchase["id"],
                "date": d2, "amount": "100.00", "direction": "payment"})
            app.create_expense(con, {"date": d3, "category": "Rent",
                "amount": "5.00", "method": "cash"})
            sale_line = con.execute("SELECT id FROM sale_lines WHERE sale_id=?",
                                    (sale["id"],)).fetchone()[0]
            purchase_line = con.execute("SELECT id FROM purchase_lines WHERE purchase_id=?",
                                        (purchase["id"],)).fetchone()[0]
            app.create_sale_return(con, {"sale_id": sale["id"], "date": d4,
                "reason": "Returned", "items": [{"sale_line_id": sale_line,
                "qty": 2, "disposition": "restock"}]})
            app.create_purchase_return(con, {"purchase_id": purchase["id"],
                "date": d4, "reason": "Supplier return",
                "items": [{"purchase_line_id": purchase_line, "qty": 5}]})
            app.create_payment(con, {"kind": "customer", "bill_id": sale["id"],
                "date": d5, "amount": "20.00", "direction": "refund"})
            app.create_payment(con, {"kind": "supplier", "bill_id": purchase["id"],
                "date": d5, "amount": "50.00", "direction": "refund"})
            report = app.report_data(con, d1, d5)

        by_day = {row["day"]: row for row in report["daily"]}
        self.assertEqual(set(by_day), set(self.days))
        self.assertEqual((by_day[d2]["sales_paise"], by_day[d2]["purchase_paise"],
                          by_day[d2]["received_paise"], by_day[d2]["paid_out_paise"]),
                         (0, 0, 2000, 10000))
        self.assertEqual((by_day[d3]["expenses_paise"], by_day[d3]["received_paise"],
                          by_day[d3]["paid_out_paise"]), (500, 0, 500))
        self.assertEqual((by_day[d5]["sales_paise"], by_day[d5]["sale_return_paise"],
                          by_day[d5]["received_paise"], by_day[d5]["paid_out_paise"]),
                         (0, 0, 5000, 2000))
        for daily_key, summary in (("sales_paise", report["sales"]["amount"]),
                                   ("purchase_paise", report["purchases"]["amount"]),
                                   ("sale_return_paise", report["sale_returns"]["amount"]),
                                   ("purchase_return_paise", report["purchase_returns"]["amount"]),
                                   ("expenses_paise", report["expenses_paise"]),
                                   ("received_paise", report["received_paise"]),
                                   ("paid_out_paise", report["paid_out_paise"]),
                                   ("net_money_flow_paise", report["net_money_flow_paise"])):
            self.assertEqual(sum(row[daily_key] for row in report["daily"]), summary,
                             daily_key)

    def test_alert_lists_page_independently_without_duplicates(self):
        with app.connect() as con:
            con.executemany("INSERT INTO products(name,reorder_level) VALUES ('Alert Product',1)",
                            [()] * 125)
            low_ids = [row[0] for row in con.execute("SELECT id FROM products "
                       "WHERE name='Alert Product' ORDER BY id")]
            con.executemany("INSERT INTO batches(product_id,batch_no,expiry,qty) "
                            "VALUES (?,?,?,1)",
                            ((self.product_id, f"ALERT-{i}", "2000-01") for i in range(117)))
            expiry_ids = [row[0] for row in con.execute("SELECT id FROM batches "
                          "ORDER BY id")]
            default = app.alerts_data(con)
            self.assertEqual((default["limit"], default["low_offset"],
                              default["expiry_offset"]), (100, 0, 0))
            self.assertEqual((default["low_stock_count"], default["expiring_count"]),
                             (125, 117))
            self.assertEqual((len(default["low_stock"]), len(default["expiring"])),
                             (100, 100))
            pages = [app.alerts_data(con, 50, offset, offset) for offset in (0, 50, 100)]
            self.assertEqual([row["id"] for page in pages for row in page["low_stock"]], low_ids)
            self.assertEqual([row["id"] for page in pages for row in page["expiring"]], expiry_ids)
            independent = app.alerts_data(con, 10, 50, 100)
            self.assertEqual([row["id"] for row in independent["low_stock"]], low_ids[50:60])
            self.assertEqual([row["id"] for row in independent["expiring"]], expiry_ids[100:110])
            self.assertEqual((independent["low_offset"], independent["expiry_offset"],
                              independent["limit"]), (50, 100, 10))
            beyond = app.alerts_data(con, 50, 200, 200)
            self.assertEqual((beyond["low_stock"], beyond["expiring"]), ([], []))
            self.assertEqual((beyond["low_stock_count"], beyond["expiring_count"]), (125, 117))

    def test_alert_http_parameters_are_validated(self):
        server = ThreadingHTTPServer(("127.0.0.1", 0), app.Handler)
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        base = f"http://127.0.0.1:{server.server_port}"
        try:
            with urlopen(base + "/api/alerts?limit=50&low_offset=2&expiry_offset=3",
                         timeout=5) as response:
                alerts = json.load(response)
            self.assertEqual((alerts["limit"], alerts["low_offset"],
                              alerts["expiry_offset"]), (50, 2, 3))
            for query in ("limit=0", "limit=501", "limit=nope", "low_offset=-1",
                          "expiry_offset=-1", "expiry_offset=nope"):
                with self.subTest(query=query), self.assertRaises(HTTPError) as error:
                    urlopen(base + "/api/alerts?" + query, timeout=5)
                self.assertEqual(error.exception.code, 400)
        finally:
            server.shutdown()
            server.server_close()
            thread.join(timeout=5)


if __name__ == "__main__":
    unittest.main()
