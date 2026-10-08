import json
import tempfile
import threading
import unittest
from datetime import date, timedelta
from http.server import ThreadingHTTPServer
from pathlib import Path
from urllib.error import HTTPError
from urllib.parse import quote
from urllib.request import urlopen

import app


class RegisterSearchTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.previous_db = app.DB_PATH
        app.DB_PATH = Path(self.tmp.name) / "search.sqlite"
        app.initialize()
        self.today = date.today().isoformat()
        self.yesterday = (date.today() - timedelta(days=1)).isoformat()

    def tearDown(self):
        app.DB_PATH = self.previous_db
        self.tmp.cleanup()

    def test_sale_search_ranks_eligible_beyond_first_30_catalog_matches(self):
        with app.connect() as con:
            ids = []
            for number in range(1, 36):
                ids.append(con.execute("INSERT INTO products(name) VALUES (?)",
                    (f"Task4Find {number:03d}",)).lastrowid)
            expired_id = con.execute("INSERT INTO products(name) VALUES ('Task4Expired')").lastrowid
            dated_id = con.execute("INSERT INTO products(name) VALUES ('Task4Dated')").lastrowid
            con.commit()
            app.create_purchase(con, {"date": self.today, "supplier": "Supplier",
                "invoice_no": "SEARCH-1", "items": [
                    {"product_id": ids[-1], "batch_no": "GOOD", "expiry": "2099-12",
                     "qty": 5, "cost": "1.00", "sale_price": "2.00"},
                    {"product_id": expired_id, "batch_no": "EXPIRED", "expiry": "2000-01",
                     "qty": 3, "cost": "1.00", "sale_price": "2.00"},
                    {"product_id": dated_id, "batch_no": "NEW", "expiry": "2099-12",
                     "qty": 4, "cost": "1.00", "sale_price": "2.00"},
                ]})
            sale_rows = app.sale_product_search(con, "Task4Find", self.today)
            self.assertEqual(sale_rows[0]["id"], ids[-1])
            self.assertEqual(sale_rows[0]["available_stock"], 5)
            self.assertEqual(sale_rows[0]["unavailable_reason"], "")
            self.assertEqual(len(sale_rows), 30)
            self.assertEqual(sale_rows[1]["unavailable_reason"], "No stock on shelf")
            self.assertEqual(app.sale_product_search(con, "Task4Expired", self.today)[0]
                             ["unavailable_reason"], "All stocked batches are expired")
            self.assertEqual(app.sale_product_search(con, "Task4Dated", self.yesterday)[0]
                             ["unavailable_reason"], "No stock available on bill date")

        server = ThreadingHTTPServer(("127.0.0.1", 0), app.Handler)
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        base = f"http://127.0.0.1:{server.server_port}"
        try:
            with urlopen(base + "/api/products?q=Task4Find", timeout=5) as response:
                catalog = json.load(response)
            self.assertEqual(len(catalog), 30)
            self.assertEqual(catalog[0]["id"], ids[0])
            self.assertNotIn("available_stock", catalog[0])
            with urlopen(base + f"/api/products?q=Task4Find&purpose=sale&date={self.today}",
                         timeout=5) as response:
                sale_results = json.load(response)
            self.assertEqual(sale_results[0]["id"], ids[-1])
            with urlopen(base + f"/api/batches?product_id={ids[-1]}&date={self.yesterday}",
                         timeout=5) as response:
                before_receipt = json.load(response)
            self.assertEqual((before_receipt[0]["qty"], before_receipt[0]["available_qty"]),
                             (5, 0))
            with urlopen(base + f"/api/batches?product_id={ids[-1]}&date={self.today}",
                         timeout=5) as response:
                on_receipt = json.load(response)
            self.assertEqual(on_receipt[0]["available_qty"], 5)
            with urlopen(base + f"/api/batches?product_id={expired_id}&date={self.today}",
                         timeout=5) as response:
                expired = json.load(response)
            self.assertEqual((expired[0]["qty"], expired[0]["available_qty"]), (3, 0))
            with urlopen(base + f"/api/batches?product_id={ids[-1]}", timeout=5) as response:
                inspect = json.load(response)
            self.assertNotIn("available_qty", inspect[0])
        finally:
            server.shutdown()
            server.server_close()
            thread.join(timeout=5)

    def test_register_literal_search_all_dates_stable_pages_and_validation(self):
        with app.connect() as con:
            for number in range(1, 32):
                day = self.yesterday if number <= 15 else self.today
                con.execute("INSERT INTO sales(bill_date,customer,total_paise) VALUES (?,?,?)",
                            (day, f"Customer {number}", number * 100))
                invoice = "PX%_ONLY" if number == 31 else f"PX-{number}"
                con.execute("INSERT INTO purchases(bill_date,supplier,invoice_no,total_paise) "
                            "VALUES (?,?,?,?)",
                            (day, f"Supplier {number}", invoice, number * 200))
            con.commit()
            first = app.register_data(con)
            second = app.register_data(con, offset=25)
            third = app.register_data(con, offset=50)
            self.assertEqual(first["total"], 62)
            self.assertEqual((len(first["items"]), len(second["items"]),
                              len(third["items"])), (25, 25, 12))
            keys = [(row["kind"], row["id"]) for page in (first, second, third)
                    for row in page["items"]]
            self.assertEqual(len(keys), len(set(keys)))
            self.assertEqual(keys[:4], [("purchase", 31), ("sale", 31),
                                        ("purchase", 30), ("sale", 30)])
            self.assertEqual(app.register_data(con, "%_")["items"][0]["reference"],
                             "PX%_ONLY")
            self.assertEqual(app.register_data(con, "%_")["total"], 1)
            self.assertEqual(app.register_data(con, "INV-000030")["items"][0]["kind"],
                             "sale")
            self.assertEqual(app.register_data(con, "P-31")["items"][0]["kind"],
                             "purchase")
            self.assertEqual(app.register_data(con, day=self.today)["total"], 32)
            self.assertEqual(app.register_data(con, kind="sale")["total"], 31)
            self.assertEqual(app.register_data(con, day=self.today, kind="purchase")["total"],
                             16)
            self.assertEqual(app.register_data(con, offset=100)["items"], [])

        server = ThreadingHTTPServer(("127.0.0.1", 0), app.Handler)
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        base = f"http://127.0.0.1:{server.server_port}"
        try:
            with urlopen(base + "/api/register?q=" + quote("%_"), timeout=5) as response:
                match = json.load(response)
            self.assertEqual((match["total"], match["items"][0]["reference"]),
                             (1, "PX%_ONLY"))
            for query in ("kind=invalid", "date=bad", "limit=0", "limit=501",
                          "offset=-1", "purpose=invalid"):
                path = ("/api/products?q=Task4Find&" + query if query.startswith("purpose=")
                        else "/api/register?" + query)
                with self.subTest(query=query), self.assertRaises(HTTPError) as error:
                    urlopen(base + path, timeout=5)
                self.assertEqual(error.exception.code, 400)
        finally:
            server.shutdown()
            server.server_close()
            thread.join(timeout=5)

    def test_sale_search_uses_minimum_later_day_stock(self):
        d1 = (date.today() - timedelta(days=3)).isoformat()
        d2 = (date.today() - timedelta(days=2)).isoformat()
        d3 = (date.today() - timedelta(days=1)).isoformat()
        with app.connect() as con:
            product_id = con.execute("INSERT INTO products(name) VALUES ('Task4Gap')").lastrowid
            con.commit()
            def purchase(day, invoice):
                return app.create_purchase(con, {"date": day, "supplier": "Gap Supplier",
                    "invoice_no": invoice, "items": [{"product_id": product_id,
                    "batch_no": "GAP", "expiry": "2099-12", "qty": 10,
                    "cost": "1.00", "sale_price": "2.00"}]})
            purchase(d1, "GAP-1")
            batch_id = con.execute("SELECT id FROM batches WHERE batch_no='GAP'").fetchone()[0]
            app.create_sale(con, {"date": d2, "customer": "Gap Patient",
                "items": [{"batch_id": batch_id, "qty": 10, "sale_price": "2.00"}]})
            purchase(d3, "GAP-2")
            before = app.sale_product_search(con, "Task4Gap", d1)[0]
            after = app.sale_product_search(con, "Task4Gap", d3)[0]
            self.assertEqual((before["stock"], before["available_stock"],
                              before["unavailable_reason"]),
                             (10, 0, "No stock available on bill date"))
            self.assertEqual(after["available_stock"], 10)


if __name__ == "__main__":
    unittest.main()
