"""Single-user, offline pharmacy stock and billing application."""

import csv
import hashlib
import html
import io
import json
import os
import re
import sqlite3
import tempfile
import uuid
from contextlib import closing, contextmanager
from functools import wraps
from datetime import date, datetime, timezone
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, urlparse


ROOT = Path(__file__).resolve().parent
DB_PATH = Path(os.environ.get("PHARMACY_DB", ROOT / "data" / "pharmacy.sqlite"))
APP_VERSION = ((ROOT / "VERSION").read_text(encoding="utf-8").strip()
               if (ROOT / "VERSION").is_file() else "development")
MAX_SQLITE_INT = (1 << 63) - 1
MAX_QUANTITY = 1_000_000
SCHEMA_VERSION = 1
SCHEMA = """
CREATE TABLE IF NOT EXISTS products (
  id INTEGER PRIMARY KEY, legacy_id INTEGER UNIQUE, name TEXT NOT NULL,
  unit TEXT NOT NULL DEFAULT 'Unit', manufacturer TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS idx_products_name ON products(name COLLATE NOCASE);
CREATE TABLE IF NOT EXISTS batches (
  id INTEGER PRIMARY KEY, product_id INTEGER NOT NULL REFERENCES products(id),
  batch_no TEXT NOT NULL, expiry TEXT NOT NULL, qty INTEGER NOT NULL DEFAULT 0 CHECK(qty >= 0),
  cost_paise INTEGER NOT NULL DEFAULT 0 CHECK(cost_paise >= 0),
  sale_paise INTEGER NOT NULL DEFAULT 0 CHECK(sale_paise >= 0),
  UNIQUE(product_id, batch_no, expiry)
);
CREATE INDEX IF NOT EXISTS idx_batches_product ON batches(product_id);
CREATE TABLE IF NOT EXISTS purchases (
  id INTEGER PRIMARY KEY, bill_date TEXT NOT NULL, supplier TEXT NOT NULL,
  invoice_no TEXT NOT NULL, total_paise INTEGER NOT NULL,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_purchase_invoice
  ON purchases(supplier COLLATE NOCASE, invoice_no COLLATE NOCASE, bill_date);
CREATE INDEX IF NOT EXISTS idx_purchases_date ON purchases(bill_date);
CREATE TABLE IF NOT EXISTS purchase_lines (
  id INTEGER PRIMARY KEY, purchase_id INTEGER NOT NULL REFERENCES purchases(id),
  batch_id INTEGER NOT NULL REFERENCES batches(id), qty INTEGER NOT NULL,
  cost_paise INTEGER NOT NULL, sale_paise INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_purchase_lines_batch ON purchase_lines(batch_id);
CREATE TABLE IF NOT EXISTS sales (
  id INTEGER PRIMARY KEY, bill_date TEXT NOT NULL, customer TEXT NOT NULL,
  total_paise INTEGER NOT NULL, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_sales_date ON sales(bill_date);
CREATE TABLE IF NOT EXISTS sale_lines (
  id INTEGER PRIMARY KEY, sale_id INTEGER NOT NULL REFERENCES sales(id),
  batch_id INTEGER NOT NULL REFERENCES batches(id), qty INTEGER NOT NULL,
  sale_paise INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_sale_lines_batch ON sale_lines(batch_id);
CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY, value TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS parties (
  id INTEGER PRIMARY KEY, kind TEXT NOT NULL CHECK(kind IN ('supplier','customer')),
  name TEXT NOT NULL COLLATE NOCASE, phone TEXT NOT NULL DEFAULT '',
  address TEXT NOT NULL DEFAULT '', gstin TEXT NOT NULL DEFAULT '',
  source TEXT NOT NULL DEFAULT 'manual',
  UNIQUE(kind,name)
);
CREATE TABLE IF NOT EXISTS sale_returns (
  id INTEGER PRIMARY KEY, sale_id INTEGER NOT NULL REFERENCES sales(id),
  return_date TEXT NOT NULL, reason TEXT NOT NULL,
  total_paise INTEGER NOT NULL, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_sale_returns_sale ON sale_returns(sale_id,return_date);
CREATE TABLE IF NOT EXISTS sale_return_lines (
  id INTEGER PRIMARY KEY, return_id INTEGER NOT NULL REFERENCES sale_returns(id),
  sale_line_id INTEGER NOT NULL REFERENCES sale_lines(id),
  qty INTEGER NOT NULL CHECK(qty>0), disposition TEXT NOT NULL
    CHECK(disposition IN ('restock','quarantine')),
  refund_paise INTEGER NOT NULL, tax_paise INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_sale_return_lines_sale_line ON sale_return_lines(sale_line_id);
CREATE INDEX IF NOT EXISTS idx_sale_return_lines_return ON sale_return_lines(return_id);
CREATE TABLE IF NOT EXISTS purchase_returns (
  id INTEGER PRIMARY KEY, purchase_id INTEGER NOT NULL REFERENCES purchases(id),
  return_date TEXT NOT NULL, reason TEXT NOT NULL,
  total_paise INTEGER NOT NULL, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_purchase_returns_purchase
  ON purchase_returns(purchase_id,return_date);
CREATE TABLE IF NOT EXISTS purchase_return_lines (
  id INTEGER PRIMARY KEY, return_id INTEGER NOT NULL REFERENCES purchase_returns(id),
  purchase_line_id INTEGER NOT NULL REFERENCES purchase_lines(id),
  qty INTEGER NOT NULL CHECK(qty>0), refund_paise INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_purchase_return_lines_purchase_line
  ON purchase_return_lines(purchase_line_id);
CREATE INDEX IF NOT EXISTS idx_purchase_return_lines_return
  ON purchase_return_lines(return_id);
CREATE TABLE IF NOT EXISTS stock_adjustments (
  id INTEGER PRIMARY KEY, batch_id INTEGER NOT NULL REFERENCES batches(id),
  adjustment_date TEXT NOT NULL, delta INTEGER NOT NULL CHECK(delta<>0),
  reason TEXT NOT NULL, bucket TEXT NOT NULL DEFAULT 'saleable',
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_stock_adjustments_batch ON stock_adjustments(batch_id);
CREATE TABLE IF NOT EXISTS payments (
  id INTEGER PRIMARY KEY,
  kind TEXT NOT NULL CHECK(kind IN ('customer','supplier')),
  sale_id INTEGER REFERENCES sales(id),
  purchase_id INTEGER REFERENCES purchases(id),
  party_id INTEGER NOT NULL REFERENCES parties(id),
  payment_date TEXT NOT NULL,
  amount_paise INTEGER NOT NULL CHECK(amount_paise>0),
  method TEXT NOT NULL CHECK(method IN ('cash','upi','card','bank')),
  direction TEXT NOT NULL CHECK(direction IN ('payment','refund')),
  reference TEXT NOT NULL DEFAULT '',
  source TEXT NOT NULL DEFAULT 'recorded',
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CHECK ((sale_id IS NOT NULL) <> (purchase_id IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS idx_payments_sale ON payments(sale_id);
CREATE INDEX IF NOT EXISTS idx_payments_purchase ON payments(purchase_id);
CREATE INDEX IF NOT EXISTS idx_payments_party ON payments(party_id);
CREATE TABLE IF NOT EXISTS expenses (
  id INTEGER PRIMARY KEY,
  expense_date TEXT NOT NULL,
  category TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  amount_paise INTEGER NOT NULL CHECK(amount_paise>0),
  method TEXT NOT NULL CHECK(method IN ('cash','upi','card','bank')),
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_expenses_date ON expenses(expense_date);
CREATE TABLE IF NOT EXISTS request_log (
  request_key TEXT PRIMARY KEY,
  operation TEXT NOT NULL,
  payload_hash TEXT NOT NULL,
  result_json TEXT NOT NULL
);
"""

MIGRATIONS = {
    "products": {
        "manufacturer": "TEXT NOT NULL DEFAULT ''",
        "hsn": "TEXT NOT NULL DEFAULT ''",
        "gst_bps": "INTEGER NOT NULL DEFAULT 0",
        "reorder_level": "INTEGER NOT NULL DEFAULT 0",
    },
    "batches": {
        "mrp_paise": "INTEGER NOT NULL DEFAULT 0",
        "quarantine_qty": "INTEGER NOT NULL DEFAULT 0",
    },
    "purchases": {"supplier_id": "INTEGER REFERENCES parties(id)"},
    "sales": {
        "customer_id": "INTEGER REFERENCES parties(id)",
        "tax_paise": "INTEGER NOT NULL DEFAULT 0",
        "taxable_paise": "INTEGER NOT NULL DEFAULT 0",
        "discount_paise": "INTEGER NOT NULL DEFAULT 0",
        "business_snapshot": "TEXT NOT NULL DEFAULT '{}'",
        "customer_snapshot": "TEXT NOT NULL DEFAULT '{}'",
        "supply_type": "TEXT NOT NULL DEFAULT 'local'",
    },
    "sale_lines": {
        "gst_bps": "INTEGER NOT NULL DEFAULT 0",
        "tax_paise": "INTEGER NOT NULL DEFAULT 0",
        "taxable_paise": "INTEGER NOT NULL DEFAULT 0",
        "discount_paise": "INTEGER NOT NULL DEFAULT 0",
        "hsn": "TEXT NOT NULL DEFAULT ''",
        "product_name": "TEXT NOT NULL DEFAULT ''",
        "unit": "TEXT NOT NULL DEFAULT ''",
    },
    "purchase_lines": {
        "product_name": "TEXT NOT NULL DEFAULT ''",
        "unit": "TEXT NOT NULL DEFAULT ''",
    },
    "sale_return_lines": {"tax_paise": "INTEGER NOT NULL DEFAULT 0"},
    "parties": {"source": "TEXT NOT NULL DEFAULT 'manual'"},
    "stock_adjustments": {"bucket": "TEXT NOT NULL DEFAULT 'saleable'"},
    "payments": {"source": "TEXT NOT NULL DEFAULT 'recorded'"},
}


def connect():
    DB_PATH.parent.mkdir(parents=True, exist_ok=True)
    con = sqlite3.connect(DB_PATH, timeout=10)
    con.row_factory = sqlite3.Row
    con.execute("PRAGMA foreign_keys=ON")
    con.execute("PRAGMA busy_timeout=10000")
    return con


def verify_database(con):
    result = [row[0] for row in con.execute("PRAGMA integrity_check")]
    if result != ["ok"]:
        raise RuntimeError("Database integrity check failed: " + "; ".join(result[:3]))
    con.execute("SELECT name FROM sqlite_master LIMIT 1").fetchone()
    return con.execute("PRAGMA user_version").fetchone()[0]


def read_existing_version(path):
    if not path.is_file() or path.stat().st_size == 0:
        raise RuntimeError("Existing database file is empty or not a regular file; it was not changed")
    try:
        with closing(sqlite3.connect(path.resolve().as_uri() + "?mode=ro", uri=True)) as con:
            return verify_database(con)
    except (sqlite3.Error, OSError) as exc:
        raise RuntimeError("Existing database could not be read and was not changed") from exc


def create_upgrade_snapshot(path, from_version):
    backup_dir = path.parent / "pre-upgrade-backups"
    backup_dir.mkdir(mode=0o700, exist_ok=True)
    descriptor, temp_name = tempfile.mkstemp(prefix=".incomplete-", suffix=".sqlite",
                                              dir=backup_dir)
    os.close(descriptor)
    temporary = Path(temp_name)
    try:
        with closing(sqlite3.connect(path.resolve().as_uri() + "?mode=ro", uri=True)) as source:
            if verify_database(source) != from_version:
                raise RuntimeError("Database version changed before backup; upgrade stopped")
            with closing(sqlite3.connect(temporary)) as destination:
                source.backup(destination)
        if read_existing_version(temporary) != from_version:
            raise RuntimeError("Pre-upgrade backup verification failed")
        stamp = datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%SZ")
        snapshot = backup_dir / (f"{path.stem}.before-v{from_version}-to-v{SCHEMA_VERSION}."
                                 f"{stamp}.{uuid.uuid4().hex}.sqlite")
        os.replace(temporary, snapshot)
        if os.name != "nt":
            os.chmod(snapshot, 0o600)
        return snapshot
    finally:
        temporary.unlink(missing_ok=True)


def schema_statements():
    statement = ""
    for line in SCHEMA.splitlines(keepends=True):
        statement += line
        if sqlite3.complete_statement(statement):
            yield statement.strip()
            statement = ""
    if statement.strip():
        raise RuntimeError("Schema contains an incomplete SQL statement")


@contextmanager
def migration_transaction(snapshot):
    with closing(connect()) as con:
        try:
            con.execute("BEGIN IMMEDIATE")
            yield con
            con.commit()
        except BaseException as exc:
            if con.in_transaction:
                con.rollback()
            if snapshot:
                raise RuntimeError(f"Database upgrade failed; verified backup: {snapshot}") from exc
            raise


def initialize():
    snapshot = None
    if DB_PATH.exists():
        previous_version = read_existing_version(DB_PATH)
        if previous_version > SCHEMA_VERSION:
            raise RuntimeError(
                f"Database version {previous_version} is newer than this app supports "
                f"(version {SCHEMA_VERSION}); it was not changed")
        if previous_version == SCHEMA_VERSION:
            return None
        try:
            snapshot = create_upgrade_snapshot(DB_PATH, previous_version)
        except Exception as exc:
            raise RuntimeError("Pre-upgrade backup could not be saved; database was not changed") from exc
    with migration_transaction(snapshot) as con:
        for statement in schema_statements():
            con.execute(statement)
        for table, columns in MIGRATIONS.items():
            existing = {row[1] for row in con.execute(f"PRAGMA table_info({table})")}
            for column, definition in columns.items():
                if column not in existing:
                    con.execute(f"ALTER TABLE {table} ADD COLUMN {column} {definition}")
        con.execute("INSERT OR IGNORE INTO parties(kind,name) SELECT 'supplier',supplier "
                    "FROM purchases WHERE supplier_id IS NULL")
        con.execute("INSERT OR IGNORE INTO parties(kind,name) SELECT 'customer',customer "
                    "FROM sales WHERE customer_id IS NULL")
        con.execute("UPDATE purchases SET supplier_id=(SELECT id FROM parties WHERE kind='supplier' "
                    "AND name=purchases.supplier COLLATE NOCASE) WHERE supplier_id IS NULL")
        con.execute("UPDATE sales SET customer_id=(SELECT id FROM parties WHERE kind='customer' "
                    "AND name=sales.customer COLLATE NOCASE) WHERE customer_id IS NULL")
        con.execute("UPDATE sales SET taxable_paise=total_paise WHERE taxable_paise=0 "
                    "AND tax_paise=0 AND total_paise>0")
        for table in ("sale_lines", "purchase_lines"):
            con.execute(f"""UPDATE {table} SET product_name=(
                SELECT p.name FROM batches b JOIN products p ON p.id=b.product_id
                WHERE b.id={table}.batch_id) WHERE product_name=''""")
            con.execute(f"""UPDATE {table} SET unit=(
                SELECT p.unit FROM batches b JOIN products p ON p.id=b.product_id
                WHERE b.id={table}.batch_id) WHERE unit=''""")
        if con.execute("SELECT COUNT(*) FROM products").fetchone()[0] == 0:
            seed = ROOT / "seed" / "products.csv"
            if seed.exists():
                with seed.open(newline="", encoding="utf-8") as f:
                    con.executemany(
                        "INSERT INTO products(legacy_id,name,unit,manufacturer) VALUES (?,?,?,?)",
                        ((int(r["legacy_id"]), r["name"], r["unit"] or "Unit", r.get("manufacturer", ""))
                         for r in csv.DictReader(f)),
                    )
        elif con.execute("SELECT COUNT(*) FROM products WHERE manufacturer<>''").fetchone()[0] == 0:
            seed = ROOT / "seed" / "products.csv"
            if seed.exists():
                with seed.open(newline="", encoding="utf-8") as f:
                    con.executemany("UPDATE products SET manufacturer=? WHERE legacy_id=?",
                                    ((r.get("manufacturer", ""), int(r["legacy_id"]))
                                     for r in csv.DictReader(f)))
        supplier_seed = ROOT / "seed" / "suppliers.csv"
        if supplier_seed.exists() and not con.execute(
                "SELECT 1 FROM settings WHERE key='legacy_suppliers_imported'").fetchone():
            with supplier_seed.open(newline="", encoding="utf-8") as f:
                con.executemany("INSERT OR IGNORE INTO parties(kind,name,source) VALUES ('supplier',?,'legacy')",
                                ((r["name"],) for r in csv.DictReader(f)))
            con.execute("INSERT INTO settings(key,value) VALUES ('legacy_suppliers_imported','1')")
        if not con.execute("SELECT 1 FROM settings WHERE key='payments_migrated'").fetchone():
            con.execute("""INSERT INTO payments(kind,sale_id,party_id,payment_date,amount_paise,
                method,direction,reference,source)
                SELECT 'customer',id,customer_id,bill_date,total_paise,'cash','payment',
                'Historical bill treated as paid','assumed' FROM sales
                WHERE total_paise>0 AND customer_id IS NOT NULL""")
            con.execute("""INSERT INTO payments(kind,purchase_id,party_id,payment_date,amount_paise,
                method,direction,reference,source)
                SELECT 'supplier',id,supplier_id,bill_date,total_paise,'cash','payment',
                'Historical bill treated as paid','assumed' FROM purchases
                WHERE total_paise>0 AND supplier_id IS NOT NULL""")
            con.execute("INSERT INTO settings(key,value) VALUES ('payments_migrated','1')")
        con.execute(f"PRAGMA user_version={SCHEMA_VERSION}")
    return snapshot


class BadRequest(Exception):
    pass


class DuplicateInvoice(BadRequest):
    """A supplier invoice number was already used this financial year."""

    def __init__(self, existing):
        self.existing = existing
        super().__init__(
            f"Supplier invoice {existing['invoice_no']} is already recorded as "
            f"purchase #{existing['id']} on {existing['bill_date']}"
        )


def required_text(value, label, max_len=120):
    if not isinstance(value, str) or not value.strip():
        raise BadRequest(f"{label} is required")
    value = value.strip()
    if len(value) > max_len:
        raise BadRequest(f"{label} is too long")
    return value


def positive_int(value, label):
    digits = str(value)
    if isinstance(value, bool) or not digits.isdigit() or digits == "0":
        raise BadRequest(f"{label} must be a whole number above zero")
    if len(digits) > 10:
        raise BadRequest(f"{label} is too large")
    number = int(digits)
    if number <= 0:
        raise BadRequest(f"{label} must be a whole number above zero")
    if number > 1_000_000_000:
        raise BadRequest(f"{label} is too large")
    return number


def positive_quantity(value, label="Quantity"):
    number = positive_int(value, label)
    if number > MAX_QUANTITY:
        raise BadRequest(f"{label} cannot exceed {MAX_QUANTITY:,}")
    return number


def money(value, label):
    if isinstance(value, bool) or not re.fullmatch(r"\d+(?:\.\d{1,2})?", str(value)):
        raise BadRequest(f"{label} must be a non-negative amount with up to 2 decimals")
    whole, _, cents = str(value).partition(".")
    whole = whole.lstrip("0") or "0"
    if len(whole) > 9:
        raise BadRequest(f"{label} is too large")
    amount = int(whole) * 100 + int(cents.ljust(2, "0") or "0")
    if amount > 100_000_000_00:
        raise BadRequest(f"{label} is too large")
    return amount


def percent_bps(value, label="GST rate"):
    if isinstance(value, bool) or not re.fullmatch(r"\d+(?:\.\d{1,2})?", str(value)):
        raise BadRequest(f"{label} must be a percentage with up to 2 decimals")
    whole, _, fraction = str(value).partition(".")
    whole = whole.lstrip("0") or "0"
    if len(whole) > 3:
        raise BadRequest(f"{label} cannot exceed 100%")
    result = int(whole) * 100 + int(fraction.ljust(2, "0") or "0")
    if result > 10000:
        raise BadRequest(f"{label} cannot exceed 100%")
    return result


def nonnegative_int(value, label):
    digits = str(value)
    if isinstance(value, bool) or not digits.isdigit():
        raise BadRequest(f"{label} must be a non-negative whole number")
    if len(digits) > 10:
        raise BadRequest(f"{label} is too large")
    number = int(digits)
    if number > 1_000_000_000:
        raise BadRequest(f"{label} is too large")
    return number


def checked_total(value, label="Bill total"):
    if value > MAX_SQLITE_INT:
        raise BadRequest(f"{label} is too large")
    return value


def included_tax(gross_paise, gst_bps):
    taxable = (gross_paise * 10000 + (10000 + gst_bps) // 2) // (10000 + gst_bps)
    return taxable, gross_paise - taxable


def optional_text(value, label, max_len=200):
    if value is None:
        return ""
    if not isinstance(value, str) or len(value.strip()) > max_len:
        raise BadRequest(f"{label} is too long")
    return value.strip()


def get_or_create_party(con, kind, name):
    row = con.execute("SELECT id FROM parties WHERE kind=? AND name=? COLLATE NOCASE",
                      (kind, name)).fetchone()
    if row:
        return row[0]
    return con.execute("INSERT INTO parties(kind,name) VALUES (?,?)", (kind, name)).lastrowid


SETTING_FIELDS = ("business_name", "address", "gstin", "drug_licence", "phone")


def settings_map(con):
    data = {key: "" for key in SETTING_FIELDS}
    data.update({key: value for key, value in con.execute("SELECT key,value FROM settings")
                 if key in data})
    return data


def save_settings(con, data):
    result = {key: optional_text(data.get(key), key, 500 if key == "address" else 120)
              for key in SETTING_FIELDS}
    for key, value in result.items():
        con.execute("INSERT INTO settings(key,value) VALUES (?,?) "
                    "ON CONFLICT(key) DO UPDATE SET value=excluded.value", (key, value))
    return result


def save_party(con, data):
    kind = data.get("kind")
    if kind not in ("supplier", "customer"):
        raise BadRequest("Choose supplier or customer")
    name = required_text(data.get("name"), "Name")
    phone = optional_text(data.get("phone"), "Phone", 40)
    address = optional_text(data.get("address"), "Address", 500)
    gstin = optional_text(data.get("gstin"), "GSTIN", 40).upper()
    party_id = data.get("id")
    existing = con.execute("SELECT id FROM parties WHERE kind=? AND name=? COLLATE NOCASE",
                           (kind, name)).fetchone()
    if party_id:
        party_id = positive_int(party_id, "Party")
        if not con.execute("SELECT 1 FROM parties WHERE id=? AND kind=?", (party_id, kind)).fetchone():
            raise BadRequest("Party does not exist")
        if existing and existing[0] != party_id:
            raise BadRequest(f"A {kind} with this name already exists")
        con.execute("UPDATE parties SET name=?,phone=?,address=?,gstin=? WHERE id=?",
                    (name, phone, address, gstin, party_id))
    else:
        if existing:
            raise BadRequest(f"A {kind} with this name already exists")
        party_id = con.execute("INSERT INTO parties(kind,name,phone,address,gstin) "
                               "VALUES (?,?,?,?,?)", (kind, name, phone, address, gstin)).lastrowid
    return {"id": party_id}


def save_product(con, product_id, data):
    current = con.execute("SELECT name FROM products WHERE id=?", (product_id,)).fetchone()
    if not current:
        raise BadRequest("Product does not exist")
    name = required_text(data.get("name"), "Product name", 200)
    if name.casefold() != current["name"].casefold() and con.execute(
            "SELECT 1 FROM products WHERE name=? COLLATE NOCASE AND id<>?",
            (name, product_id)).fetchone():
        raise BadRequest("Product already exists")
    unit = required_text(data.get("unit"), "Unit", 40)
    manufacturer = optional_text(data.get("manufacturer"), "Manufacturer", 120)
    hsn = optional_text(data.get("hsn"), "HSN", 20)
    gst_bps = percent_bps(data.get("gst_rate", "0"))
    reorder = nonnegative_int(data.get("reorder_level", "0"), "Reorder level")
    con.execute("UPDATE products SET name=?,unit=?,manufacturer=?,hsn=?,gst_bps=?,reorder_level=? WHERE id=?",
                (name, unit, manufacturer, hsn, gst_bps, reorder, product_id))
    return {"id": product_id}


def bill_date(value):
    try:
        parsed = date.fromisoformat(value)
    except (TypeError, ValueError):
        raise BadRequest("Bill date must be YYYY-MM-DD") from None
    return parsed.isoformat()


def current_date(value, label="Date"):
    day = bill_date(value)
    if day > date.today().isoformat():
        raise BadRequest(f"{label} cannot be in the future")
    return day


def payment_method(value):
    if value not in ("cash", "upi", "card", "bank"):
        raise BadRequest("Choose cash, UPI, card, or bank")
    return value


def positive_amount(value, label="Amount"):
    amount = money(value, label)
    if amount <= 0:
        raise BadRequest(f"{label} must be above zero")
    return amount


def initial_payment(data, total):
    value = data.get("paid_amount")
    paid = total if value is None or value == "" else money(value, "Paid amount")
    if paid > total:
        raise BadRequest("Paid amount cannot exceed the bill total")
    return paid, payment_method(data.get("payment_method", "cash"))


def expiry_month(value):
    if not isinstance(value, str) or not re.fullmatch(r"\d{4}-(0[1-9]|1[0-2])", value):
        raise BadRequest("Expiry must be YYYY-MM")
    return value


def invoice_key(value):
    """Ignore case and spacing when comparing a supplier's invoice numbers."""
    return "".join(value.split()).casefold()


def supplier_key(value):
    return " ".join(value.split()).casefold()


def financial_year_bounds(day):
    year = int(day[:4]) - (day[5:7] < "04")
    return f"{year:04d}-04-01", f"{year + 1:04d}-03-31"


def items_list(data):
    items = data.get("items")
    if not isinstance(items, list) or not 1 <= len(items) <= 100:
        raise BadRequest("Add 1 to 100 line items")
    if not all(isinstance(item, dict) for item in items):
        raise BadRequest("Invalid line item")
    return items


def query_rows(con, sql, params=()):
    return [dict(row) for row in con.execute(sql, params)]


def like_contains(term):
    return "%" + term.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_") + "%"


def sale_product_search(con, term, day):
    """Rank truly sellable products before unavailable catalog matches."""
    if not term:
        return []
    escaped = term.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")
    rows = query_rows(con, """SELECT p.id,p.name,p.unit,p.manufacturer,p.hsn,p.gst_bps,
        p.reorder_level,COALESCE(SUM(b.qty),0) AS stock FROM products p
        LEFT JOIN batches b ON b.product_id=p.id
        WHERE p.name LIKE ? ESCAPE '\\' COLLATE NOCASE
           OR p.manufacturer LIKE ? ESCAPE '\\' COLLATE NOCASE
        GROUP BY p.id ORDER BY CASE
          WHEN p.name=? COLLATE NOCASE THEN 0
          WHEN p.name LIKE ? ESCAPE '\\' COLLATE NOCASE THEN 1
          WHEN p.name LIKE ? ESCAPE '\\' COLLATE NOCASE THEN 2
          ELSE 3 END,p.name,p.id""",
        (like_contains(term), like_contains(term), term, escaped + "%", like_contains(term)))
    cutoff = max(day[:7], date.today().isoformat()[:7])
    eligible = []
    unavailable = []
    for row in rows:
        row["available_stock"] = 0
        if row["stock"] <= 0:
            row["unavailable_reason"] = "No stock on shelf"
        else:
            batches = query_rows(con, "SELECT id,qty,expiry FROM batches "
                                 "WHERE product_id=? AND qty>0", (row["id"],))
            valid = [batch for batch in batches if batch["expiry"] >= cutoff]
            if not valid:
                row["unavailable_reason"] = "All stocked batches are expired"
            else:
                row["available_stock"] = sum(max(0, min(batch["qty"],
                    dated_available_stock(con, batch["id"], day))) for batch in valid)
                row["unavailable_reason"] = ("" if row["available_stock"] > 0 else
                                             "No stock available on bill date")
        (eligible if row["available_stock"] > 0 else unavailable).append(row)
        if len(eligible) >= 30:
            break
    return (eligible + unavailable)[:30]


def register_data(con, term="", day=None, kind=None, limit=25, offset=0):
    if kind not in (None, "sale", "purchase"):
        raise BadRequest("Choose sale or purchase")
    limit = positive_int(limit, "Limit")
    if limit > 500:
        raise BadRequest("Limit cannot exceed 500")
    offset = nonnegative_int(offset, "Offset")
    term = term.strip()[:80]
    pattern = like_contains(term)
    base = """WITH entries AS (
        SELECT 'sale' AS kind,id,bill_date,
            'INV-'||printf('%06d',id) AS reference,customer AS party,total_paise,
            '' AS alternate_reference FROM sales
        UNION ALL SELECT 'purchase',id,bill_date,invoice_no,supplier,total_paise,
            'P-'||id FROM purchases)
        SELECT kind,id,bill_date,reference,party,total_paise FROM entries
        WHERE (? IS NULL OR bill_date=?) AND (? IS NULL OR kind=?)
          AND (?='' OR reference LIKE ? ESCAPE '\\' COLLATE NOCASE
               OR party LIKE ? ESCAPE '\\' COLLATE NOCASE
               OR alternate_reference LIKE ? ESCAPE '\\' COLLATE NOCASE
               OR (kind='purchase' AND CAST(id AS TEXT) LIKE ? ESCAPE '\\'))"""
    params = (day, day, kind, kind, term, pattern, pattern, pattern, pattern)
    count = con.execute(f"SELECT COUNT(*) FROM ({base})", params).fetchone()[0]
    items = query_rows(con, base + " ORDER BY bill_date DESC,id DESC,kind LIMIT ? OFFSET ?",
                       params + (limit, offset))
    return {"items": items, "total": count, "limit": limit, "offset": offset}


def atomic_workflow(func):
    """Commit a stock operation, or undo all of its changes on failure."""
    @wraps(func)
    def wrapped(con, data):
        request_key = data.get("request_key")
        payload_hash = None
        if request_key is not None:
            request_key = required_text(request_key, "Request key", 120)
            payload_hash = hashlib.sha256(json.dumps(
                data, sort_keys=True, separators=(",", ":"), ensure_ascii=False).encode("utf-8")).hexdigest()
        nested = con.in_transaction
        if nested:
            con.execute("SAVEPOINT pharmacy_workflow")
        else:
            con.execute("BEGIN IMMEDIATE")
        try:
            if request_key is not None:
                prior = con.execute("SELECT operation,payload_hash,result_json FROM request_log "
                                    "WHERE request_key=?", (request_key,)).fetchone()
                if prior:
                    if prior["operation"] != func.__name__ or prior["payload_hash"] != payload_hash:
                        raise BadRequest("Request key was already used for different data")
                    result = json.loads(prior["result_json"])
                    if nested:
                        con.execute("RELEASE SAVEPOINT pharmacy_workflow")
                    else:
                        con.commit()
                    return result
            result = func(con, data)
            if request_key is not None:
                con.execute("INSERT INTO request_log(request_key,operation,payload_hash,result_json) "
                            "VALUES (?,?,?,?)", (request_key, func.__name__, payload_hash,
                                               json.dumps(result, ensure_ascii=False)))
        except BaseException:
            if nested:
                con.execute("ROLLBACK TO SAVEPOINT pharmacy_workflow")
                con.execute("RELEASE SAVEPOINT pharmacy_workflow")
            else:
                con.rollback()
            raise
        if nested:
            con.execute("RELEASE SAVEPOINT pharmacy_workflow")
        else:
            con.commit()
        return result
    return wrapped


@atomic_workflow
def create_purchase(con, data):
    day = current_date(data.get("date"), "Bill date")
    supplier = required_text(data.get("supplier"), "Supplier")
    invoice = required_text(data.get("invoice_no"), "Supplier invoice number", 80)
    confirmed_id = data.get("confirmed_invoice_reuse_id")
    if confirmed_id is not None:
        confirmed_id = positive_int(confirmed_id, "Previous purchase")
    fy_start, fy_end = financial_year_bounds(day)
    current_party = con.execute("SELECT id FROM parties WHERE kind='supplier' AND name=? COLLATE NOCASE",
                                (supplier,)).fetchone()
    current_party_id = current_party["id"] if current_party else None
    prior_bills = [row for row in con.execute("""SELECT p.id,p.bill_date,p.supplier,p.invoice_no,
        p.supplier_id,party.name AS canonical_supplier FROM purchases p
        LEFT JOIN parties party ON party.id=p.supplier_id
        WHERE p.bill_date BETWEEN ? AND ? ORDER BY p.bill_date DESC,p.id DESC""",
        (fy_start, fy_end)) if (supplier_key(row["supplier"]) == supplier_key(supplier)
        or current_party_id is not None and row["supplier_id"] == current_party_id
        or row["canonical_supplier"] and supplier_key(row["canonical_supplier"]) == supplier_key(supplier))
        and invoice_key(row["invoice_no"]) == invoice_key(invoice)]
    if any(row["bill_date"] == day for row in prior_bills):
        raise BadRequest("This supplier bill is already recorded for this date")
    if prior_bills and confirmed_id != prior_bills[0]["id"]:
        raise DuplicateInvoice(dict(prior_bills[0]))
    if confirmed_id is not None and not prior_bills:
        raise BadRequest("Invoice reuse confirmation no longer applies; review this bill and save again")
    items = items_list(data)
    parsed = []
    seen = set()
    for line_number, item in enumerate(items, 1):
        product_id = positive_int(item.get("product_id"), "Product")
        product = con.execute("SELECT name,unit FROM products WHERE id=?", (product_id,)).fetchone()
        if not product:
            raise BadRequest("Product does not exist")
        batch = required_text(item.get("batch_no"), "Batch number", 80)
        expiry = expiry_month(item.get("expiry"))
        key = (product_id, batch, expiry)
        if key in seen:
            raise BadRequest("The same batch appears twice on this bill")
        seen.add(key)
        qty = positive_quantity(item.get("qty"))
        cost = money(item.get("cost"), "Purchase price")
        sale = money(item.get("sale_price"), "Selling price")
        mrp = money(item.get("mrp", "0"), "MRP")
        if mrp and sale > mrp:
            raise BadRequest(f"Line {line_number} ({product['name']}): selling price cannot exceed MRP")
        parsed.append((product_id, batch, expiry, qty, cost, sale, mrp,
                       product["name"], product["unit"]))
    total = checked_total(sum(item[3] * item[4] for item in parsed))
    paid_paise, method = initial_payment(data, total)
    supplier_id = get_or_create_party(con, "supplier", supplier)
    purchase_id = con.execute(
        "INSERT INTO purchases(bill_date,supplier,invoice_no,total_paise,supplier_id) VALUES (?,?,?,?,?)",
        (day, supplier, invoice, total, supplier_id),
    ).lastrowid
    for product_id, batch, expiry, qty, cost, sale, mrp, product_name, unit in parsed:
        con.execute(
            "INSERT INTO batches(product_id,batch_no,expiry,qty,cost_paise,sale_paise,mrp_paise) "
            "VALUES (?,?,?,?,?,?,?) ON CONFLICT(product_id,batch_no,expiry) "
            "DO UPDATE SET qty=qty+excluded.qty,cost_paise=excluded.cost_paise,"
            "sale_paise=excluded.sale_paise,mrp_paise=excluded.mrp_paise",
            (product_id, batch, expiry, qty, cost, sale, mrp),
        )
        batch_id = con.execute(
            "SELECT id FROM batches WHERE product_id=? AND batch_no=? AND expiry=?",
            (product_id, batch, expiry),
        ).fetchone()[0]
        con.execute(
            "INSERT INTO purchase_lines(purchase_id,batch_id,qty,cost_paise,sale_paise,product_name,unit) "
            "VALUES (?,?,?,?,?,?,?)", (purchase_id, batch_id, qty, cost, sale, product_name, unit),
        )
    if paid_paise:
        con.execute("""INSERT INTO payments(kind,purchase_id,party_id,payment_date,
            amount_paise,method,direction,reference) VALUES ('supplier',?,?,?,?,?,'payment','Initial payment')""",
            (purchase_id, supplier_id, day, paid_paise, method))
    return {"id": purchase_id, "total_paise": total, "paid_paise": paid_paise,
            "balance_paise": total - paid_paise}


@atomic_workflow
def create_sale(con, data):
    day = current_date(data.get("date"), "Bill date")
    customer = required_text(data.get("customer"), "Customer")
    supply_type = data.get("supply_type", "local")
    if supply_type not in ("local", "interstate"):
        raise BadRequest("Choose local or interstate supply")
    items = items_list(data)
    parsed = []
    seen = set()
    for item in items:
        batch_id = positive_int(item.get("batch_id"), "Batch")
        if batch_id in seen:
            raise BadRequest("The same batch appears twice on this bill")
        seen.add(batch_id)
        parsed.append((batch_id, positive_quantity(item.get("qty")),
                       money(item.get("sale_price"), "Selling price"),
                       money(item.get("discount", "0"), "Discount")))
    detailed = []
    for batch_id, qty, price, discount in parsed:
        batch = con.execute("""SELECT b.qty,b.expiry,b.mrp_paise,p.gst_bps,p.hsn,p.name,p.unit
            FROM batches b JOIN products p ON p.id=b.product_id WHERE b.id=?""",
            (batch_id,)).fetchone()
        if batch is None:
            raise BadRequest("Batch does not exist")
        if batch["expiry"] and batch["expiry"] < max(day[:7], date.today().isoformat()[:7]):
            raise BadRequest("An expired batch cannot be sold")
        if batch["qty"] < qty:
            raise BadRequest("Insufficient stock for a selected batch")
        ensure_dated_removal(con, batch_id, day, qty, "saleable")
        if batch["mrp_paise"] and price > batch["mrp_paise"]:
            raise BadRequest("Selling price cannot exceed the batch MRP")
        gross = qty * price
        if discount > gross:
            raise BadRequest("Discount cannot exceed the line amount")
        taxable, tax = included_tax(gross - discount, batch["gst_bps"])
        detailed.append((batch_id, qty, price, discount, batch["gst_bps"], taxable, tax,
                         batch["hsn"], batch["name"], batch["unit"]))
    total = checked_total(sum(item[5] + item[6] for item in detailed))
    tax_total = sum(item[6] for item in detailed)
    discount_total = sum(item[3] for item in detailed)
    paid_paise, method = initial_payment(data, total)
    customer_id = get_or_create_party(con, "customer", customer)
    party = con.execute("SELECT address,gstin FROM parties WHERE id=?", (customer_id,)).fetchone()
    customer_details = {"address": optional_text(data.get("customer_address", party["address"]), "Customer address", 500),
                        "gstin": optional_text(data.get("customer_gstin", party["gstin"]), "Customer GSTIN", 40).upper()}
    business = settings_map(con)
    sale_id = con.execute(
        "INSERT INTO sales(bill_date,customer,total_paise,customer_id,tax_paise,taxable_paise,discount_paise,business_snapshot,customer_snapshot,supply_type) "
        "VALUES (?,?,?,?,?,?,?,?,?,?)",
        (day, customer, total, customer_id, tax_total, total - tax_total, discount_total,
         json.dumps(business), json.dumps(customer_details), supply_type),
    ).lastrowid
    for batch_id, qty, sale, discount, gst_bps, taxable, tax, hsn, product_name, unit in detailed:
        con.execute("UPDATE batches SET qty=qty-? WHERE id=?", (qty, batch_id))
        con.execute(
            "INSERT INTO sale_lines(sale_id,batch_id,qty,sale_paise,discount_paise,gst_bps,taxable_paise,tax_paise,hsn,product_name,unit) "
            "VALUES (?,?,?,?,?,?,?,?,?,?,?)",
            (sale_id, batch_id, qty, sale, discount, gst_bps, taxable, tax, hsn,
             product_name, unit),
        )
    if paid_paise:
        con.execute("""INSERT INTO payments(kind,sale_id,party_id,payment_date,
            amount_paise,method,direction,reference) VALUES ('customer',?,?,?,?,?,'payment','Initial payment')""",
            (sale_id, customer_id, day, paid_paise, method))
    return {"id": sale_id, "total_paise": total, "tax_paise": tax_total,
            "paid_paise": paid_paise, "balance_paise": total - paid_paise}


def prorated_amount(total, part, whole):
    return (total * part + whole // 2) // whole


@atomic_workflow
def create_sale_return(con, data):
    sale_id = positive_int(data.get("sale_id"), "Sale")
    day = current_date(data.get("date"), "Return date")
    reason = required_text(data.get("reason"), "Reason", 300)
    items = items_list(data)
    sale = con.execute("SELECT bill_date FROM sales WHERE id=?", (sale_id,)).fetchone()
    if sale is None:
        raise BadRequest("Sale does not exist")
    if day < sale["bill_date"]:
        raise BadRequest("Return date cannot be before the sale date")
    detailed = []
    seen = set()
    for item in items:
        line_id = positive_int(item.get("sale_line_id"), "Sale line")
        if line_id in seen:
            raise BadRequest("The same sale line appears twice")
        seen.add(line_id)
        qty = positive_quantity(item.get("qty"))
        disposition = item.get("disposition")
        if disposition not in ("restock", "quarantine"):
            raise BadRequest("Choose restock or quarantine")
        line = con.execute("""SELECT l.qty,l.sale_paise,l.discount_paise,l.tax_paise,
            l.batch_id,b.expiry FROM sale_lines l JOIN batches b ON b.id=l.batch_id
            WHERE l.id=? AND l.sale_id=?""", (line_id, sale_id)).fetchone()
        if line is None:
            raise BadRequest("Sale line does not exist")
        already = con.execute("SELECT COALESCE(SUM(qty),0) FROM sale_return_lines WHERE sale_line_id=?",
                              (line_id,)).fetchone()[0]
        if qty > line["qty"] - already:
            raise BadRequest("Return quantity exceeds the unreturned sale quantity")
        if disposition == "restock" and line["expiry"] < date.today().isoformat()[:7]:
            raise BadRequest("Expired items must be quarantined")
        line_total = line["qty"] * line["sale_paise"] - line["discount_paise"]
        refund = prorated_amount(line_total, already + qty, line["qty"]) - prorated_amount(line_total, already, line["qty"])
        tax_refund = prorated_amount(line["tax_paise"], already + qty, line["qty"]) - prorated_amount(line["tax_paise"], already, line["qty"])
        detailed.append((line_id, line["batch_id"], qty, disposition, refund, tax_refund))
    total = checked_total(sum(item[4] for item in detailed))
    return_id = con.execute("INSERT INTO sale_returns(sale_id,return_date,reason,total_paise) VALUES (?,?,?,?)",
                            (sale_id, day, reason, total)).lastrowid
    for line_id, batch_id, qty, disposition, refund, tax_refund in detailed:
        column = "qty" if disposition == "restock" else "quarantine_qty"
        con.execute(f"UPDATE batches SET {column}={column}+? WHERE id=?", (qty, batch_id))
        con.execute("INSERT INTO sale_return_lines(return_id,sale_line_id,qty,disposition,refund_paise,tax_paise) "
                    "VALUES (?,?,?,?,?,?)", (return_id, line_id, qty, disposition, refund, tax_refund))
    return {"id": return_id, "total_paise": total}


@atomic_workflow
def create_purchase_return(con, data):
    purchase_id = positive_int(data.get("purchase_id"), "Purchase")
    day = current_date(data.get("date"), "Return date")
    reason = required_text(data.get("reason"), "Reason", 300)
    items = items_list(data)
    purchase = con.execute("SELECT bill_date FROM purchases WHERE id=?", (purchase_id,)).fetchone()
    if purchase is None:
        raise BadRequest("Purchase does not exist")
    if day < purchase["bill_date"]:
        raise BadRequest("Return date cannot be before the purchase date")
    detailed = []
    seen = set()
    for item in items:
        line_id = positive_int(item.get("purchase_line_id"), "Purchase line")
        if line_id in seen:
            raise BadRequest("The same purchase line appears twice")
        seen.add(line_id)
        qty = positive_quantity(item.get("qty"))
        line = con.execute("""SELECT l.qty,l.cost_paise,l.batch_id,b.qty AS available
            FROM purchase_lines l JOIN batches b ON b.id=l.batch_id
            WHERE l.id=? AND l.purchase_id=?""", (line_id, purchase_id)).fetchone()
        if line is None:
            raise BadRequest("Purchase line does not exist")
        already = con.execute("SELECT COALESCE(SUM(qty),0) FROM purchase_return_lines WHERE purchase_line_id=?",
                              (line_id,)).fetchone()[0]
        if qty > line["qty"] - already:
            raise BadRequest("Return quantity exceeds the unreturned purchase quantity")
        if qty > line["available"]:
            raise BadRequest("Insufficient saleable stock to return to supplier")
        ensure_dated_removal(con, line["batch_id"], day, qty, "saleable")
        detailed.append((line_id, line["batch_id"], qty, qty * line["cost_paise"]))
    total = checked_total(sum(item[3] for item in detailed))
    return_id = con.execute("INSERT INTO purchase_returns(purchase_id,return_date,reason,total_paise) VALUES (?,?,?,?)",
                            (purchase_id, day, reason, total)).lastrowid
    for line_id, batch_id, qty, refund in detailed:
        con.execute("UPDATE batches SET qty=qty-? WHERE id=?", (qty, batch_id))
        con.execute("INSERT INTO purchase_return_lines(return_id,purchase_line_id,qty,refund_paise) "
                    "VALUES (?,?,?,?)", (return_id, line_id, qty, refund))
    return {"id": return_id, "total_paise": total}


@atomic_workflow
def create_adjustment(con, data):
    batch_id = positive_int(data.get("batch_id"), "Batch")
    day = current_date(data.get("date"), "Adjustment date")
    reason = required_text(data.get("reason"), "Reason", 300)
    bucket = data.get("bucket", "saleable")
    if bucket not in ("saleable", "quarantine"):
        raise BadRequest("Choose saleable or quarantine stock")
    delta_raw = data.get("delta")
    if isinstance(delta_raw, bool) or not re.fullmatch(r"-?\d+", str(delta_raw)):
        raise BadRequest("Adjustment must be a nonzero whole number")
    if len(str(delta_raw)) > 20 or len(str(delta_raw).lstrip("-0")) > 7:
        raise BadRequest(f"Adjustment cannot exceed {MAX_QUANTITY:,} units")
    delta = int(delta_raw)
    if delta == 0:
        raise BadRequest("Adjustment must be a nonzero whole number")
    if abs(delta) > MAX_QUANTITY:
        raise BadRequest(f"Adjustment cannot exceed {MAX_QUANTITY:,} units")
    column = "qty" if bucket == "saleable" else "quarantine_qty"
    batch = con.execute(f"SELECT {column} FROM batches WHERE id=?", (batch_id,)).fetchone()
    if batch is None:
        raise BadRequest("Batch does not exist")
    if batch[column] + delta < 0:
        raise BadRequest("Adjustment would make stock negative")
    if delta < 0:
        ensure_dated_removal(con, batch_id, day, -delta, bucket)
    con.execute(f"UPDATE batches SET {column}={column}+? WHERE id=?", (delta, batch_id))
    adjustment_id = con.execute("INSERT INTO stock_adjustments(batch_id,adjustment_date,delta,reason,bucket) "
                                "VALUES (?,?,?,?,?)", (batch_id, day, delta, reason, bucket)).lastrowid
    return {"id": adjustment_id}


def bill_documents(con, kind=None, party_id=None):
    """Return invoice balances without netting one bill against another."""
    documents = []
    if kind in (None, "customer"):
        params = () if party_id is None else (party_id,)
        where = "" if party_id is None else "WHERE s.customer_id=?"
        documents.extend(query_rows(con, f"""SELECT s.id,s.customer_id AS party_id,
            'customer' AS kind,'INV-'||printf('%06d',s.id) AS reference,
            s.bill_date AS date,s.total_paise,
            COALESCE((SELECT SUM(r.total_paise) FROM sale_returns r WHERE r.sale_id=s.id),0)
                AS returned_paise,
            COALESCE((SELECT SUM(CASE WHEN p.direction='payment' THEN p.amount_paise
                ELSE -p.amount_paise END) FROM payments p WHERE p.sale_id=s.id),0)
                AS paid_paise FROM sales s {where} ORDER BY s.id DESC""", params))
    if kind in (None, "supplier"):
        params = () if party_id is None else (party_id,)
        where = "" if party_id is None else "WHERE p.supplier_id=?"
        documents.extend(query_rows(con, f"""SELECT p.id,p.supplier_id AS party_id,
            'supplier' AS kind,p.invoice_no AS reference,p.bill_date AS date,p.total_paise,
            COALESCE((SELECT SUM(r.total_paise) FROM purchase_returns r
                WHERE r.purchase_id=p.id),0) AS returned_paise,
            COALESCE((SELECT SUM(x.amount_paise * CASE WHEN x.direction='payment' THEN 1
                ELSE -1 END) FROM payments x WHERE x.purchase_id=p.id),0)
                AS paid_paise FROM purchases p {where} ORDER BY p.id DESC""", params))
    for doc in documents:
        doc["balance_paise"] = doc["total_paise"] - doc["returned_paise"] - doc["paid_paise"]
    documents.sort(key=lambda doc: (doc["date"], doc["id"]), reverse=True)
    return documents


@atomic_workflow
def create_payment(con, data):
    kind = data.get("kind")
    if kind not in ("customer", "supplier"):
        raise BadRequest("Choose customer or supplier")
    bill_id = positive_int(data.get("bill_id"), "Bill")
    day = current_date(data.get("date"), "Payment date")
    amount = positive_amount(data.get("amount"))
    method = payment_method(data.get("method", "cash"))
    direction = data.get("direction", "payment")
    if direction not in ("payment", "refund"):
        raise BadRequest("Choose payment or refund")
    reference = optional_text(data.get("reference"), "Reference", 120)
    table = "sales" if kind == "customer" else "purchases"
    party_column = "customer_id" if kind == "customer" else "supplier_id"
    bill = con.execute(f"SELECT bill_date,total_paise,{party_column} AS party_id FROM {table} WHERE id=?",
                       (bill_id,)).fetchone()
    if not bill:
        raise BadRequest("Bill does not exist")
    if day < bill["bill_date"]:
        raise BadRequest("Payment date cannot be before the bill date")
    document = next((doc for doc in bill_documents(con, kind, bill["party_id"])
                     if doc["id"] == bill_id), None)
    balance = document["balance_paise"]
    if direction == "payment" and (balance <= 0 or amount > balance):
        raise BadRequest("Payment exceeds the amount due on this bill")
    if direction == "refund" and (balance >= 0 or amount > -balance):
        raise BadRequest("Refund exceeds the credit due on this bill")
    if direction == "refund":
        returns_table = "sale_returns" if kind == "customer" else "purchase_returns"
        bill_column = "sale_id" if kind == "customer" else "purchase_id"
        returned_as_of = con.execute(f"""SELECT COALESCE(SUM(total_paise),0)
            FROM {returns_table} WHERE {bill_column}=? AND return_date<=?""",
            (bill_id, day)).fetchone()[0]
        paid_as_of = con.execute(f"""SELECT COALESCE(SUM(CASE
            WHEN direction='payment' THEN amount_paise ELSE -amount_paise END),0)
            FROM payments WHERE {bill_column}=? AND payment_date<=?""",
            (bill_id, day)).fetchone()[0]
        credit_as_of = returned_as_of + paid_as_of - bill["total_paise"]
        if amount > credit_as_of:
            raise BadRequest("Refund date is before enough return credit was available")
    sale_id = bill_id if kind == "customer" else None
    purchase_id = bill_id if kind == "supplier" else None
    payment_id = con.execute("""INSERT INTO payments(kind,sale_id,purchase_id,party_id,
        payment_date,amount_paise,method,direction,reference) VALUES (?,?,?,?,?,?,?,?,?)""",
        (kind, sale_id, purchase_id, bill["party_id"], day, amount, method,
         direction, reference)).lastrowid
    return {"id": payment_id,
            "balance_paise": balance - amount if direction == "payment" else balance + amount}


@atomic_workflow
def create_expense(con, data):
    day = current_date(data.get("date"), "Expense date")
    category = required_text(data.get("category"), "Category", 80)
    description = optional_text(data.get("description"), "Description", 300)
    amount = positive_amount(data.get("amount"))
    method = payment_method(data.get("method", "cash"))
    expense_id = con.execute("""INSERT INTO expenses(expense_date,category,description,
        amount_paise,method) VALUES (?,?,?,?,?)""",
        (day, category, description, amount, method)).lastrowid
    return {"id": expense_id, "amount_paise": amount}


def accounts_data(con, kind=None, term=""):
    if kind not in (None, "customer", "supplier"):
        raise BadRequest("Choose customer or supplier")
    term = term.strip().casefold()
    party_rows = query_rows(con, "SELECT id,name,kind FROM parties ORDER BY name")
    by_id = {party["id"]: {**party, "balance_paise": 0, "receivable_paise": 0,
                           "refundable_paise": 0} for party in party_rows}
    totals = {"customer_due_paise": 0, "supplier_due_paise": 0,
              "customer_refund_paise": 0, "supplier_refund_paise": 0}
    for doc in bill_documents(con):
        party = by_id.get(doc["party_id"])
        if party is None:
            continue
        balance = doc["balance_paise"]
        party["balance_paise"] += balance
        if balance > 0:
            party["receivable_paise"] += balance
            totals[f"{doc['kind']}_due_paise"] += balance
        elif balance < 0:
            party["refundable_paise"] += -balance
            totals[f"{doc['kind']}_refund_paise"] += -balance
    parties = [party for party in by_id.values()
               if (kind is None or party["kind"] == kind)
               and (not term or term in party["name"].casefold())]
    return {"parties": parties, "totals": totals}


def account_data(con, party_id):
    party = con.execute("SELECT id,name,kind,phone,address,gstin FROM parties WHERE id=?",
                        (party_id,)).fetchone()
    if party is None:
        raise BadRequest("Party does not exist")
    party = dict(party)
    kind = party["kind"]
    documents = bill_documents(con, kind, party_id)
    transactions = []
    for doc in documents:
        transactions.append({"date": doc["date"], "type": "sale" if kind == "customer" else "purchase",
                             "reference": doc["reference"], "amount_paise": doc["total_paise"],
                             "method": ""})
    if kind == "customer":
        returns = query_rows(con, """SELECT r.id,r.return_date AS date,r.total_paise,
            'INV-'||printf('%06d',s.id) AS bill_reference FROM sale_returns r
            JOIN sales s ON s.id=r.sale_id WHERE s.customer_id=?""", (party_id,))
    else:
        returns = query_rows(con, """SELECT r.id,r.return_date AS date,r.total_paise,
            p.invoice_no AS bill_reference FROM purchase_returns r
            JOIN purchases p ON p.id=r.purchase_id WHERE p.supplier_id=?""", (party_id,))
    transactions.extend({"date": row["date"], "type": "return",
                         "reference": f"Return #{row['id']} · {row['bill_reference']}",
                         "amount_paise": row["total_paise"], "method": ""} for row in returns)
    payments = query_rows(con, """SELECT p.payment_date AS date,p.direction AS type,
        p.reference,p.amount_paise,p.method,p.sale_id,p.purchase_id,p.source FROM payments p
        WHERE p.party_id=? ORDER BY p.id DESC""", (party_id,))
    for payment in payments:
        bill_reference = (f"INV-{payment['sale_id']:06d}" if kind == "customer"
                          else next((doc["reference"] for doc in documents
                                     if doc["id"] == payment["purchase_id"]),
                                    f"Purchase #{payment['purchase_id']}"))
        transactions.append({"date": payment["date"],
                             "type": "historical_paid_assumption" if payment["source"] == "assumed"
                                     else payment["type"],
                             "reference": bill_reference + (" · " + payment["reference"]
                                                             if payment["reference"] else ""),
                             "amount_paise": payment["amount_paise"],
                             "method": payment["method"]})
    transactions.sort(key=lambda row: row["date"], reverse=True)
    return {"party": party, "documents": documents, "transactions": transactions,
            "balance_paise": sum(doc["balance_paise"] for doc in documents)}


def invoice_html(con, sale_id):
    sale = con.execute("SELECT * FROM sales WHERE id=?", (sale_id,)).fetchone()
    if sale is None:
        return None
    lines = query_rows(con, """SELECT COALESCE(NULLIF(l.product_name,''),p.name) AS name,
        COALESCE(NULLIF(l.unit,''),p.unit) AS unit,b.batch_no,b.expiry,l.qty,l.sale_paise,
        l.discount_paise,l.gst_bps,l.taxable_paise,l.tax_paise,l.hsn
        FROM sale_lines l JOIN batches b ON b.id=l.batch_id
        JOIN products p ON p.id=b.product_id WHERE l.sale_id=? ORDER BY l.id""", (sale_id,))
    esc = html.escape
    business = json.loads(sale["business_snapshot"] or "{}")
    customer = json.loads(sale["customer_snapshot"] or "{}")
    seller_gstin = business.get("gstin", "")
    customer_gstin = customer.get("gstin", "")
    title = "Tax Invoice" if seller_gstin else "Retail Bill"
    business_name = esc(business.get("business_name") or "Pharmacy")
    seller_details = "<br>".join(esc(business.get(key, "")) for key in ("address", "phone", "gstin", "drug_licence") if business.get(key))
    buyer_details = "<br>".join(esc(customer.get(key, "")) for key in ("address", "gstin") if customer.get(key))
    rows = "".join(
        f"<tr><td>{esc(x['name'])}</td><td>{esc(x['batch_no'])}</td>"
        f"<td>{esc(x['expiry'])}</td><td>{esc(x['hsn'])}</td>"
        f"<td>{x['qty']} {esc(x['unit'])}</td>"
        f"<td>₹{x['sale_paise']/100:.2f}</td>"
        f"<td>₹{x['discount_paise']/100:.2f}</td>"
        f"<td>{x['gst_bps']/100:g}%</td>"
        f"<td>₹{(x['taxable_paise']+x['tax_paise'])/100:.2f}</td></tr>" for x in lines
    )
    interstate = sale["supply_type"] == "interstate"
    if interstate:
        tax_rows = f"<p>IGST included: ₹{sale['tax_paise']/100:.2f}</p>"
    else:
        cgst = sale["tax_paise"] // 2
        sgst = sale["tax_paise"] - cgst
        tax_rows = f"<p>CGST included: ₹{cgst/100:.2f}<br>SGST included: ₹{sgst/100:.2f}</p>" if seller_gstin else f"<p>Tax included: ₹{sale['tax_paise']/100:.2f}</p>"
    return f"""<!doctype html><html lang="en"><meta charset="utf-8">
<title>Bill #{sale_id}</title><style>body{{font:16px Arial;max-width:800px;margin:32px auto}}
table{{width:100%;border-collapse:collapse}}td,th{{padding:8px;border-bottom:1px solid #bbb;text-align:left}}
.right{{text-align:right}}.muted{{color:#555}}@media print{{button{{display:none}}body{{margin:0}}}}</style>
<h1>{business_name}</h1><p>{seller_details}</p><h2>{title}</h2>
<p>Bill: INV-{sale_id:06d}<br>Date: {esc(sale['bill_date'])}<br>
Supply: {"Interstate" if interstate else "Within state"}<br>
Customer: {esc(sale['customer'])}<br>{buyer_details}</p><table><thead><tr><th>Product</th><th>Batch</th>
<th>Expiry</th><th>HSN</th><th>Qty</th><th>Rate incl. tax</th><th>Discount</th><th>GST</th><th>Amount</th></tr></thead>
<tbody>{rows}</tbody></table><p class="right">Taxable value: ₹{sale['taxable_paise']/100:.2f}<br>
Discount: ₹{sale['discount_paise']/100:.2f}</p><div class="right">{tax_rows}</div>
<h2 class="right">Total: ₹{sale['total_paise']/100:.2f}</h2>
<button onclick="window.print()">Print bill</button></html>"""


def purchase_html(con, purchase_id):
    purchase = con.execute("SELECT * FROM purchases WHERE id=?", (purchase_id,)).fetchone()
    if purchase is None:
        return None
    lines = query_rows(con, """SELECT COALESCE(NULLIF(l.product_name,''),p.name) AS name,
        COALESCE(NULLIF(l.unit,''),p.unit) AS unit,b.batch_no,b.expiry,l.qty,l.cost_paise
        FROM purchase_lines l JOIN batches b ON b.id=l.batch_id
        JOIN products p ON p.id=b.product_id WHERE l.purchase_id=? ORDER BY l.id""", (purchase_id,))
    esc = html.escape
    rows = "".join(
        f"<tr><td>{esc(x['name'])}</td><td>{esc(x['batch_no'])}</td>"
        f"<td>{esc(x['expiry'])}</td><td>{x['qty']} {esc(x['unit'])}</td>"
        f"<td>₹{x['cost_paise']/100:.2f}</td>"
        f"<td>₹{x['qty']*x['cost_paise']/100:.2f}</td></tr>" for x in lines
    )
    return f"""<!doctype html><html lang="en"><meta charset="utf-8">
<title>Purchase #{purchase_id}</title><style>body{{font:16px Arial;max-width:800px;margin:32px auto}}
table{{width:100%;border-collapse:collapse}}td,th{{padding:8px;border-bottom:1px solid #bbb;text-align:left}}
.right{{text-align:right}}@media print{{button{{display:none}}body{{margin:0}}}}</style>
<h1>Purchase Bill</h1><p>Supplier bill: {esc(purchase['invoice_no'])}<br>
Date: {esc(purchase['bill_date'])}<br>Supplier: {esc(purchase['supplier'])}</p>
<table><thead><tr><th>Product</th><th>Batch</th><th>Expiry</th><th>Qty</th>
<th>Cost</th><th>Amount</th></tr></thead><tbody>{rows}</tbody></table>
<h2 class="right">Total: ₹{purchase['total_paise']/100:.2f}</h2>
<button onclick="window.print()">Print purchase</button></html>"""


def report_data(con, start, end):
    if end < start:
        raise BadRequest("End date must be on or after start date")
    tables = {
        "sales": ("sales", "bill_date"),
        "purchases": ("purchases", "bill_date"),
        "sale_returns": ("sale_returns", "return_date"),
        "purchase_returns": ("purchase_returns", "return_date"),
    }
    result = {}
    for name, (table, column) in tables.items():
        row = con.execute(f"SELECT COUNT(*) AS count,COALESCE(SUM(total_paise),0) AS amount "
                          f"FROM {table} WHERE {column} BETWEEN ? AND ?", (start, end)).fetchone()
        result[name] = dict(row)
    result["net_sales_paise"] = result["sales"]["amount"] - result["sale_returns"]["amount"]
    result["net_purchases_paise"] = result["purchases"]["amount"] - result["purchase_returns"]["amount"]
    result["expenses_paise"] = con.execute("""SELECT COALESCE(SUM(amount_paise),0)
        FROM expenses WHERE expense_date BETWEEN ? AND ?""", (start, end)).fetchone()[0]
    flow = {"customer_payment": 0, "supplier_payment": 0,
            "customer_refund": 0, "supplier_refund": 0}
    for row in con.execute("""SELECT kind,direction,SUM(amount_paise) AS amount
        FROM payments WHERE source='recorded' AND payment_date BETWEEN ? AND ?
        GROUP BY kind,direction""", (start, end)):
        flow[f"{row['kind']}_{row['direction']}"] = row["amount"]
    result["received_paise"] = flow["customer_payment"] + flow["supplier_refund"]
    result["paid_out_paise"] = (flow["supplier_payment"] + flow["customer_refund"]
                                + result["expenses_paise"])
    result["net_money_flow_paise"] = result["received_paise"] - result["paid_out_paise"]
    result["daily"] = query_rows(con, """WITH entries AS (
        SELECT bill_date AS day,total_paise AS sales,0 AS purchases,
            0 AS sale_returns,0 AS purchase_returns,0 AS expenses,
            0 AS received,0 AS paid_out FROM sales
        UNION ALL SELECT bill_date,0,total_paise,0,0,0,0,0 FROM purchases
        UNION ALL SELECT return_date,0,0,total_paise,0,0,0,0 FROM sale_returns
        UNION ALL SELECT return_date,0,0,0,total_paise,0,0,0 FROM purchase_returns
        UNION ALL SELECT expense_date,0,0,0,0,amount_paise,0,amount_paise FROM expenses
        UNION ALL SELECT payment_date,0,0,0,0,0,
            CASE WHEN (kind='customer' AND direction='payment')
                OR (kind='supplier' AND direction='refund') THEN amount_paise ELSE 0 END,
            CASE WHEN (kind='supplier' AND direction='payment')
                OR (kind='customer' AND direction='refund') THEN amount_paise ELSE 0 END
            FROM payments WHERE source='recorded')
        SELECT day,SUM(sales) AS sales_paise,SUM(purchases) AS purchase_paise,
            SUM(sale_returns) AS sale_return_paise,
            SUM(purchase_returns) AS purchase_return_paise,
            SUM(expenses) AS expenses_paise,SUM(received) AS received_paise,
            SUM(paid_out) AS paid_out_paise,
            SUM(received)-SUM(paid_out) AS net_money_flow_paise
        FROM entries WHERE day BETWEEN ? AND ? GROUP BY day ORDER BY day DESC""",
        (start, end))
    return result


def expenses_data(con, start, end):
    if end < start:
        raise BadRequest("End date must be on or after start date")
    items = query_rows(con, """SELECT id,expense_date AS date,category,description,
        amount_paise,method FROM expenses WHERE expense_date BETWEEN ? AND ?
        ORDER BY expense_date DESC,id DESC""", (start, end))
    return {"items": items, "total_paise": sum(item["amount_paise"] for item in items)}


def csv_bytes(rows):
    output = io.StringIO(newline="")
    writer = csv.writer(output)
    for row in rows:
        writer.writerow(("'" + value if isinstance(value, str) and
                         value.lstrip().startswith(("=", "+", "-", "@")) else value)
                        for value in row)
    return ("\ufeff" + output.getvalue()).encode("utf-8")


def stock_csv(con):
    rows = [["Product", "Manufacturer", "Unit", "Batch", "Expiry", "Shelf qty (includes expired)",
             "Quarantine qty", "Latest entered unit cost", "Selling price", "MRP",
             "Estimated shelf value at latest entered unit cost"]]
    for row in con.execute("""SELECT p.name,p.manufacturer,p.unit,b.batch_no,b.expiry,
        b.qty,b.quarantine_qty,b.cost_paise,b.sale_paise,b.mrp_paise FROM batches b
        JOIN products p ON p.id=b.product_id WHERE b.qty>0 OR b.quarantine_qty>0
        ORDER BY p.name,b.expiry,b.batch_no"""):
        rows.append([row[0], row[1], row[2], row[3], row[4], row[5], row[6],
                     f"{row[7]/100:.2f}", f"{row[8]/100:.2f}", f"{row[9]/100:.2f}",
                     f"{row[5]*row[7]/100:.2f}"])
    return csv_bytes(rows)


def transactions_csv(con, start, end):
    if end < start:
        raise BadRequest("End date must be on or after start date")
    rows = [["Date", "Type", "Reference", "Party", "Amount", "Method"]]
    entries = []
    for row in con.execute("""SELECT bill_date,'Sale','INV-'||printf('%06d',id),
        customer,total_paise,'' FROM sales WHERE bill_date BETWEEN ? AND ?""", (start, end)):
        entries.append(list(row))
    for row in con.execute("""SELECT bill_date,'Purchase',invoice_no,supplier,
        total_paise,'' FROM purchases WHERE bill_date BETWEEN ? AND ?""", (start, end)):
        entries.append(list(row))
    for row in con.execute("""SELECT r.return_date,'Customer return','#'||r.id,s.customer,
        r.total_paise,'' FROM sale_returns r JOIN sales s ON s.id=r.sale_id
        WHERE r.return_date BETWEEN ? AND ?""", (start, end)):
        entries.append(list(row))
    for row in con.execute("""SELECT r.return_date,'Supplier return','#'||r.id,p.supplier,
        r.total_paise,'' FROM purchase_returns r JOIN purchases p ON p.id=r.purchase_id
        WHERE r.return_date BETWEEN ? AND ?""", (start, end)):
        entries.append(list(row))
    for row in con.execute("""SELECT p.payment_date,
        CASE WHEN p.source='assumed' THEN 'Historical paid assumption'
        ELSE p.kind||' '||p.direction END,
        p.reference,x.name,p.amount_paise,p.method FROM payments p
        JOIN parties x ON x.id=p.party_id WHERE p.payment_date BETWEEN ? AND ?""",
                           (start, end)):
        entries.append(list(row))
    for row in con.execute("""SELECT expense_date,'Expense',description,category,
        amount_paise,method FROM expenses WHERE expense_date BETWEEN ? AND ?""", (start, end)):
        entries.append(list(row))
    for day, kind, reference, party, amount, method in sorted(entries, key=lambda row: row[0]):
        rows.append([day, kind, reference, party, f"{amount/100:.2f}", method])
    return csv_bytes(rows)


def alerts_data(con, limit=100, low_offset=0, expiry_offset=0):
    limit = positive_int(limit, "Alert limit")
    if limit > 500:
        raise BadRequest("Alert limit cannot exceed 500")
    low_offset = nonnegative_int(low_offset, "Low stock offset")
    expiry_offset = nonnegative_int(expiry_offset, "Expiry offset")
    now = date.today()
    current_month = now.isoformat()[:7]
    month_index = now.year * 12 + now.month - 1 + 3
    expiry_limit = f"{month_index // 12:04d}-{month_index % 12 + 1:02d}"
    low_stock_count = con.execute("""SELECT COUNT(*) FROM (
        SELECT p.id FROM products p LEFT JOIN batches b ON b.product_id=p.id
        WHERE p.reorder_level>0 GROUP BY p.id
        HAVING COALESCE(SUM(CASE WHEN b.expiry>=? THEN b.qty ELSE 0 END),0)
            <=p.reorder_level)""", (current_month,)).fetchone()[0]
    expiring_count = con.execute("""SELECT COUNT(*) FROM batches
        WHERE qty>0 AND expiry<=?""", (expiry_limit,)).fetchone()[0]
    return {
        "limit": limit,
        "low_offset": low_offset,
        "expiry_offset": expiry_offset,
        "low_stock_count": low_stock_count,
        "expiring_count": expiring_count,
        "low_stock": query_rows(con, """SELECT p.id,p.name,p.unit,p.reorder_level,
            COALESCE(SUM(CASE WHEN b.expiry>=? THEN b.qty ELSE 0 END),0) AS stock
            FROM products p
            LEFT JOIN batches b ON b.product_id=p.id
            WHERE p.reorder_level>0 GROUP BY p.id
            HAVING stock<=p.reorder_level ORDER BY stock,p.name,p.id
            LIMIT ? OFFSET ?""", (current_month, limit, low_offset)),
        "expiring": query_rows(con, """SELECT b.id,p.name,p.unit,b.batch_no,b.expiry,b.qty
            FROM batches b JOIN products p ON p.id=b.product_id
            WHERE b.qty>0 AND b.expiry<=? ORDER BY b.expiry,p.name,b.id
            LIMIT ? OFFSET ?""", (expiry_limit, limit, expiry_offset)),
    }


def batch_ledger(con, batch_id):
    batch = con.execute("""SELECT b.*,p.name,p.unit FROM batches b
        JOIN products p ON p.id=b.product_id WHERE b.id=?""", (batch_id,)).fetchone()
    if batch is None:
        raise BadRequest("Batch does not exist")
    movements = query_rows(con, """SELECT day,kind,reference,delta,quarantine_delta FROM (
        SELECT p.bill_date AS day,'Purchase' AS kind,p.invoice_no AS reference,
            l.qty AS delta,0 AS quarantine_delta,l.id AS sort
        FROM purchase_lines l JOIN purchases p ON p.id=l.purchase_id WHERE l.batch_id=?
        UNION ALL SELECT s.bill_date,'Sale','INV-'||printf('%06d',s.id),-l.qty,0,l.id
        FROM sale_lines l JOIN sales s ON s.id=l.sale_id WHERE l.batch_id=?
        UNION ALL SELECT r.return_date,'Customer return','#'||r.id,
            CASE WHEN l.disposition='restock' THEN l.qty ELSE 0 END,
            CASE WHEN l.disposition='quarantine' THEN l.qty ELSE 0 END,l.id
        FROM sale_return_lines l JOIN sale_returns r ON r.id=l.return_id
        JOIN sale_lines sl ON sl.id=l.sale_line_id WHERE sl.batch_id=?
        UNION ALL SELECT r.return_date,'Supplier return','#'||r.id,-l.qty,0,l.id
        FROM purchase_return_lines l JOIN purchase_returns r ON r.id=l.return_id
        JOIN purchase_lines pl ON pl.id=l.purchase_line_id WHERE pl.batch_id=?
        UNION ALL SELECT a.adjustment_date,'Adjustment',a.reason,
            CASE WHEN a.bucket='saleable' THEN a.delta ELSE 0 END,
            CASE WHEN a.bucket='quarantine' THEN a.delta ELSE 0 END,a.id
        FROM stock_adjustments a WHERE a.batch_id=?)
        ORDER BY day DESC,sort DESC""", (batch_id,) * 5)
    return {"batch": dict(batch), "movements": movements}


def dated_available_stock(con, batch_id, day, bucket="saleable"):
    """Maximum removable stock without making a later end-of-day balance negative.

    An unmatched stored balance is treated as undated opening stock. This keeps
    older databases and manually imported batches usable without inventing a date.
    """
    ledger = batch_ledger(con, batch_id)
    column = "qty" if bucket == "saleable" else "quarantine_qty"
    delta_column = "delta" if bucket == "saleable" else "quarantine_delta"
    daily = {}
    for movement in ledger["movements"]:
        movement_day = movement["day"]
        daily[movement_day] = daily.get(movement_day, 0) + movement[delta_column]
    opening = ledger["batch"][column] - sum(daily.values())
    balance_on_day = opening + sum(delta for movement_day, delta in daily.items()
                                   if movement_day <= day)
    minimum = balance_on_day
    running = balance_on_day
    for movement_day in sorted(d for d in daily if d > day):
        running += daily[movement_day]
        minimum = min(minimum, running)
    return minimum


def ensure_dated_removal(con, batch_id, day, qty, bucket="saleable"):
    if dated_available_stock(con, batch_id, day, bucket) < qty:
        raise BadRequest(f"Insufficient {bucket} stock on {day} or a later date for this batch")


class Handler(BaseHTTPRequestHandler):
    def send_data(self, body, status=200, content_type="application/json; charset=utf-8", download_name=None):
        if not isinstance(body, bytes):
            body = json.dumps(body, ensure_ascii=False).encode("utf-8") if content_type.startswith("application/json") else body.encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        if download_name:
            self.send_header("Content-Disposition", f'attachment; filename="{download_name}"')
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        try:
            self.handle_get()
        except BadRequest as exc:
            self.send_data({"error": str(exc)}, 400)

    def handle_get(self):
        url = urlparse(self.path)
        path = url.path
        args = parse_qs(url.query)
        if path == "/health":
            with connect() as con:
                return self.send_data({"status": "ok", "application": "pharmacy-desk",
                                       "version": APP_VERSION,
                                       "installation": hashlib.sha256(
                                           str(DB_PATH.resolve()).encode("utf-8")).hexdigest()[:12],
                                       "products": con.execute(
                    "SELECT COUNT(*) FROM products").fetchone()[0]})
        if path in ("/", "/app.js", "/erp.js", "/accounts.js", "/style.css", "/erp.css"):
            name = "index.html" if path == "/" else path[1:]
            content_type = "text/html" if name.endswith(".html") else "text/javascript" if name.endswith(".js") else "text/css"
            return self.send_data((ROOT / "static" / name).read_bytes(), content_type=content_type)
        if path == "/api/legacy-business":
            seed = ROOT / "seed" / "business.json"
            return self.send_data(json.loads(seed.read_text(encoding="utf-8")) if seed.exists() else {})
        with connect() as con:
            if path == "/export/stock.csv":
                return self.send_data(stock_csv(con), content_type="text/csv; charset=utf-8",
                                      download_name="pharmacy-stock.csv")
            if path == "/export/transactions.csv":
                start = bill_date(args.get("from", [date.today().isoformat()])[0])
                end = bill_date(args.get("to", [date.today().isoformat()])[0])
                return self.send_data(transactions_csv(con, start, end),
                                      content_type="text/csv; charset=utf-8",
                                      download_name=f"pharmacy-transactions-{start}-{end}.csv")
            if path == "/backup":
                with tempfile.TemporaryDirectory() as folder:
                    target = Path(folder) / "backup.sqlite"
                    with sqlite3.connect(target) as backup:
                        con.backup(backup)
                    return self.send_data(target.read_bytes(), content_type="application/vnd.sqlite3",
                                          download_name=f"pharmacy-backup-{date.today().isoformat()}.sqlite")
            if path == "/api/ledger":
                batch_id = args.get("batch_id", [""])[0]
                if not batch_id.isdigit():
                    raise BadRequest("Choose a batch")
                return self.send_data(batch_ledger(con, int(batch_id)))
            if path == "/api/settings":
                return self.send_data(settings_map(con))
            if path == "/api/accounts":
                kind = args.get("kind", [""])[0] or None
                term = args.get("q", [""])[0][:120]
                return self.send_data(accounts_data(con, kind, term))
            if path == "/api/account":
                party_id = positive_int(args.get("party_id", [""])[0], "Party")
                return self.send_data(account_data(con, party_id))
            if path == "/api/expenses":
                start = bill_date(args.get("from", [date.today().isoformat()])[0])
                end = bill_date(args.get("to", [date.today().isoformat()])[0])
                return self.send_data(expenses_data(con, start, end))
            if path == "/api/register":
                day_arg = args.get("date", [""])[0]
                day = bill_date(day_arg) if day_arg else None
                kind = args.get("kind", [""])[0] or None
                return self.send_data(register_data(
                    con, args.get("q", [""])[0], day, kind,
                    args.get("limit", ["25"])[0], args.get("offset", ["0"])[0]))
            if path == "/api/parties":
                kind = args.get("kind", ["customer"])[0]
                if kind not in ("customer", "supplier"):
                    raise BadRequest("Choose supplier or customer")
                term = args.get("q", [""])[0].strip()[:80]
                return self.send_data(query_rows(con, """SELECT * FROM parties WHERE kind=?
                    AND name LIKE ? ESCAPE '\\' COLLATE NOCASE ORDER BY name LIMIT 100""",
                    (kind, "%" + term.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_") + "%")))
            if path.startswith("/api/product/"):
                product_id = path.removeprefix("/api/product/")
                if not product_id.isdigit():
                    raise BadRequest("Choose a product")
                row = con.execute("SELECT * FROM products WHERE id=?", (int(product_id),)).fetchone()
                return self.send_data(dict(row)) if row else self.send_data({"error": "Product not found"}, 404)
            if path == "/api/products":
                term = args.get("q", [""])[0].strip()[:80]
                purpose = args.get("purpose", [""])[0]
                if purpose not in ("", "sale"):
                    raise BadRequest("Choose a valid product search purpose")
                if purpose == "sale":
                    day = current_date(args.get("date", [date.today().isoformat()])[0],
                                       "Bill date")
                    return self.send_data(sale_product_search(con, term, day))
                if not term:
                    return self.send_data([])
                escaped_term = term.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")
                return self.send_data(query_rows(con, """SELECT p.id,p.name,p.unit,p.manufacturer,p.hsn,p.gst_bps,p.reorder_level,
                    COALESCE(SUM(b.qty),0) AS stock FROM products p
                    LEFT JOIN batches b ON b.product_id=p.id
                    WHERE p.name LIKE ? ESCAPE '\\' COLLATE NOCASE
                    OR p.manufacturer LIKE ? ESCAPE '\\' COLLATE NOCASE
                    GROUP BY p.id ORDER BY CASE
                      WHEN p.name=? COLLATE NOCASE THEN 0
                      WHEN p.name LIKE ? ESCAPE '\\' COLLATE NOCASE THEN 1
                      WHEN p.name LIKE ? ESCAPE '\\' COLLATE NOCASE THEN 2
                      ELSE 3 END,p.name LIMIT 30""",
                    ("%" + escaped_term + "%", "%" + escaped_term + "%", term,
                     escaped_term + "%", "%" + escaped_term + "%")))
            if path == "/api/stock":
                term = args.get("q", [""])[0].strip()[:80]
                limit = positive_int(args.get("limit", ["200"])[0], "Limit")
                if limit > 500:
                    raise BadRequest("Limit cannot exceed 500")
                offset = nonnegative_int(args.get("offset", ["0"])[0], "Offset")
                return self.send_data(query_rows(con, """SELECT p.id,p.name,p.unit,p.reorder_level,
                    COALESCE(SUM(b.qty),0) AS stock,COALESCE(SUM(b.quarantine_qty),0) AS quarantine,
                    COALESCE(SUM(b.qty*b.cost_paise),0) AS estimated_cost_paise FROM products p
                    LEFT JOIN batches b ON b.product_id=p.id
                    WHERE (?='' AND (b.qty>0 OR b.quarantine_qty>0))
                    OR (?<>'' AND p.name LIKE ? ESCAPE '\\' COLLATE NOCASE)
                    GROUP BY p.id ORDER BY p.name LIMIT ? OFFSET ?""",
                    (term, term, "%" + term.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_") + "%",
                     limit, offset)))
            if path == "/api/stock-count":
                term = args.get("q", [""])[0].strip()[:80]
                count = con.execute("""SELECT COUNT(DISTINCT p.id) FROM products p
                    LEFT JOIN batches b ON b.product_id=p.id
                    WHERE (?='' AND (b.qty>0 OR b.quarantine_qty>0))
                    OR (?<>'' AND p.name LIKE ? ESCAPE '\\' COLLATE NOCASE)""",
                    (term, term, "%" + term.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_") + "%")).fetchone()[0]
                return self.send_data({"total": count})
            if path == "/api/batches":
                product_id = args.get("product_id", [""])[0]
                if not product_id.isdigit():
                    raise BadRequest("Choose a product")
                all_batches = args.get("all", ["0"])[0] == "1"
                batches = query_rows(con, """SELECT id,batch_no,expiry,qty,
                    quarantine_qty,cost_paise,sale_paise,mrp_paise FROM batches
                    WHERE product_id=? AND (qty>0 OR ?=1)
                    ORDER BY expiry,batch_no""", (int(product_id), int(all_batches)))
                date_arg = args.get("date", [""])[0]
                if date_arg:
                    day = current_date(date_arg, "Bill date")
                    cutoff = max(day[:7], date.today().isoformat()[:7])
                    for batch in batches:
                        batch["available_qty"] = (max(0, min(batch["qty"],
                            dated_available_stock(con, batch["id"], day)))
                            if batch["qty"] > 0 and batch["expiry"] >= cutoff else 0)
                return self.send_data(batches)
            if path == "/api/alerts":
                return self.send_data(alerts_data(
                    con,
                    args.get("limit", ["100"])[0],
                    args.get("low_offset", ["0"])[0],
                    args.get("expiry_offset", ["0"])[0]))
            if path == "/api/reports":
                start = bill_date(args.get("from", [date.today().isoformat()])[0])
                end = bill_date(args.get("to", [date.today().isoformat()])[0])
                return self.send_data(report_data(con, start, end))
            if path.startswith("/api/sale/"):
                sale_id = path.removeprefix("/api/sale/")
                if not sale_id.isdigit():
                    raise BadRequest("Choose a sale")
                sale = con.execute("SELECT * FROM sales WHERE id=?", (int(sale_id),)).fetchone()
                if sale is None:
                    return self.send_data({"error": "Sale not found"}, 404)
                lines = query_rows(con, """SELECT l.id,l.qty,l.sale_paise,l.discount_paise,
                    COALESCE(NULLIF(l.product_name,''),p.name) AS name,
                    COALESCE(NULLIF(l.unit,''),p.unit) AS unit,
                    b.batch_no,b.expiry,COALESCE(SUM(r.qty),0) AS returned_qty
                    FROM sale_lines l JOIN batches b ON b.id=l.batch_id
                    JOIN products p ON p.id=b.product_id
                    LEFT JOIN sale_return_lines r ON r.sale_line_id=l.id
                    WHERE l.sale_id=? GROUP BY l.id ORDER BY l.id""", (int(sale_id),))
                return self.send_data({"sale": dict(sale), "lines": lines})
            if path.startswith("/api/purchase/"):
                purchase_id = path.removeprefix("/api/purchase/")
                if not purchase_id.isdigit():
                    raise BadRequest("Choose a purchase")
                purchase = con.execute("SELECT * FROM purchases WHERE id=?", (int(purchase_id),)).fetchone()
                if purchase is None:
                    return self.send_data({"error": "Purchase not found"}, 404)
                lines = query_rows(con, """SELECT l.id,l.qty,l.cost_paise,
                    COALESCE(NULLIF(l.product_name,''),p.name) AS name,
                    COALESCE(NULLIF(l.unit,''),p.unit) AS unit,b.batch_no,b.expiry,
                    b.qty AS available,COALESCE(SUM(r.qty),0) AS returned_qty
                    FROM purchase_lines l JOIN batches b ON b.id=l.batch_id
                    JOIN products p ON p.id=b.product_id
                    LEFT JOIN purchase_return_lines r ON r.purchase_line_id=l.id
                    WHERE l.purchase_id=? GROUP BY l.id ORDER BY l.id""", (int(purchase_id),))
                return self.send_data({"purchase": dict(purchase), "lines": lines})
            if path == "/api/summary":
                day = bill_date(args.get("date", [date.today().isoformat()])[0])
                row = con.execute("""SELECT
                    (SELECT COALESCE(SUM(qty),0) FROM batches) AS units,
                    (SELECT COUNT(*) FROM products) AS products,
                    (SELECT COUNT(*) FROM purchases WHERE bill_date=?) AS purchases,
                    (SELECT COALESCE(SUM(total_paise),0) FROM purchases WHERE bill_date=?) AS purchase_paise,
                    (SELECT COUNT(*) FROM sales WHERE bill_date=?) AS sales,
                    (SELECT COALESCE(SUM(total_paise),0) FROM sales WHERE bill_date=?) AS sale_paise""",
                    (day, day, day, day)).fetchone()
                return self.send_data(dict(row))
            if path in ("/api/purchases", "/api/sales"):
                day = bill_date(args.get("date", [date.today().isoformat()])[0])
                table = "purchases" if path.endswith("purchases") else "sales"
                return self.send_data(query_rows(con,
                    f"SELECT * FROM {table} WHERE bill_date=? ORDER BY id DESC", (day,)))
            if path == "/api/returns":
                day = bill_date(args.get("date", [date.today().isoformat()])[0])
                return self.send_data({
                    "sales": query_rows(con, """SELECT r.*,s.customer FROM sale_returns r
                        JOIN sales s ON s.id=r.sale_id WHERE r.return_date=? ORDER BY r.id DESC""", (day,)),
                    "purchases": query_rows(con, """SELECT r.*,p.supplier FROM purchase_returns r
                        JOIN purchases p ON p.id=r.purchase_id WHERE r.return_date=? ORDER BY r.id DESC""", (day,)),
                })
            if path.startswith("/invoice/"):
                sale_id = path.removeprefix("/invoice/")
                if not sale_id.isdigit():
                    return self.send_data({"error": "Bill not found"}, 404)
                page = invoice_html(con, int(sale_id))
                return self.send_data(page, content_type="text/html; charset=utf-8") if page else self.send_data({"error": "Bill not found"}, 404)
            if path.startswith("/purchase/"):
                purchase_id = path.removeprefix("/purchase/")
                if not purchase_id.isdigit():
                    return self.send_data({"error": "Purchase not found"}, 404)
                page = purchase_html(con, int(purchase_id))
                return self.send_data(page, content_type="text/html; charset=utf-8") if page else self.send_data({"error": "Purchase not found"}, 404)
        self.send_data({"error": "Not found"}, 404)

    def do_HEAD(self):
        if urlparse(self.path).path in ("/", "/health"):
            self.send_response(200)
            self.send_header("Content-Type", "text/html" if self.path == "/" else "application/json")
            self.send_header("Content-Length", "0")
        else:
            self.send_response(404)
            self.send_header("Content-Length", "0")
        self.end_headers()

    def do_POST(self):
        path = urlparse(self.path).path
        actions = ("/api/purchases", "/api/sales", "/api/products", "/api/settings",
                   "/api/parties", "/api/sale-returns", "/api/purchase-returns",
                   "/api/adjustments", "/api/payments", "/api/expenses")
        if path not in actions and not path.startswith("/api/products/"):
            return self.send_data({"error": "Not found"}, 404)
        try:
            if self.headers.get_content_type() != "application/json":
                raise BadRequest("Content-Type must be application/json")
            origin = self.headers.get("Origin")
            host = self.headers.get("Host", "")
            if origin and origin not in (f"http://{host}", f"https://{host}"):
                raise BadRequest("Request origin does not match this application")
            length = int(self.headers.get("Content-Length", "0"))
            if length <= 0 or length > 200_000:
                raise BadRequest("Request is too large")
            data = json.loads(self.rfile.read(length))
            if not isinstance(data, dict):
                raise BadRequest("Invalid request")
            with connect() as con:
                if path == "/api/products":
                    name = required_text(data.get("name"), "Product name", 200)
                    unit = required_text(data.get("unit"), "Unit", 40)
                    if con.execute("SELECT 1 FROM products WHERE name=? COLLATE NOCASE", (name,)).fetchone():
                        raise BadRequest("Product already exists")
                    product_id = con.execute(
                        "INSERT INTO products(name,unit) VALUES (?,?)", (name, unit)).lastrowid
                    result = save_product(con, product_id, data)
                elif path.startswith("/api/products/"):
                    product_id = path.removeprefix("/api/products/")
                    if not product_id.isdigit():
                        raise BadRequest("Choose a product")
                    result = save_product(con, int(product_id), data)
                elif path == "/api/settings":
                    result = save_settings(con, data)
                elif path == "/api/parties":
                    result = save_party(con, data)
                elif path == "/api/purchases":
                    result = create_purchase(con, data)
                elif path == "/api/sales":
                    result = create_sale(con, data)
                elif path == "/api/sale-returns":
                    result = create_sale_return(con, data)
                elif path == "/api/purchase-returns":
                    result = create_purchase_return(con, data)
                elif path == "/api/payments":
                    result = create_payment(con, data)
                elif path == "/api/expenses":
                    result = create_expense(con, data)
                else:
                    result = create_adjustment(con, data)
            self.send_data(result, 201)
        except DuplicateInvoice as exc:
            self.send_data({"error": str(exc), "code": "duplicate_invoice",
                            "existing_purchase": {"id": exc.existing["id"],
                                                  "date": exc.existing["bill_date"],
                                                  "supplier": exc.existing["supplier"],
                                                  "invoice_no": exc.existing["invoice_no"]}}, 409)
        except (BadRequest, json.JSONDecodeError, ValueError) as exc:
            self.send_data({"error": str(exc)}, 400)
        except sqlite3.IntegrityError:
            self.send_data({"error": "Database constraint failed"}, 400)


if __name__ == "__main__":
    upgrade_snapshot = initialize()
    if upgrade_snapshot:
        print(f"Pre-upgrade database backup saved to {upgrade_snapshot}", flush=True)
    host = os.environ.get("PHARMACY_HOST", "127.0.0.1")
    server = ThreadingHTTPServer((host, int(os.environ.get("PORT", "8765"))), Handler)
    print(f"Pharmacy listening on {host}:{server.server_port}", flush=True)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()
