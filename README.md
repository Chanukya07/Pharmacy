# Pharmacy Desk

An offline, single-user pharmacy application for stock, purchases, customer billing, returns, dues, payments, expenses, and daily reports. The interface is designed for a desktop billing counter and also adapts to smaller screens. It uses Python's standard library, a local browser, and SQLite. There are no cloud services, subscriptions, external fonts, or runtime package downloads.

The supplied Access database provided **7,953 products** and **77 supplier names**. Its product records show zero current stock, so the new application starts at zero. Historical prices and tax rates were not carried forward. Enter current rates and verify GST settings before billing. Other legacy tables remain in the separately converted database; they are not presented as newly entered transactions.

## Preview

![Pharmacy Desk dashboard](dist/screenshots/dashboard-1366.png)

![Sales billing](dist/screenshots/sale-1366.png)

Download the ready-to-run [offline package](dist/Pharmacy-Desk-Offline.zip). The package includes the imported catalog and suppliers, but excludes live transactions and local backups.

## Start on your computer

1. Install **Python 3.10 or newer** once. On Windows, enable the Python launcher when installing.
2. Extract `Pharmacy-Desk-Offline.zip` to a normal writable folder, such as Documents. Do not run it from inside the ZIP.
3. On Windows, double-click **start-pharmacy.bat**. On macOS or Linux, open the folder in a terminal and run **`sh start-pharmacy.sh`**.
4. The launcher opens the application in your browser. Keep its terminal window open while working. Press **Ctrl+C** there to stop.

If a browser does not open automatically, use the local address printed in the terminal, on the same computer. Opening `static/index.html` directly does not work. You can also start the server with `python3 app.py` (or `py -3 app.py` on Windows).

On Windows, extract the complete ZIP before double-clicking the launcher; do not run the BAT file from inside the ZIP preview. The launcher now keeps its terminal visible and explains missing files, an unsupported Python version, unwritable folders, occupied ports, and database startup errors. Detailed server diagnostics are appended to `data/startup.log`; this log contains operational messages, not a copy of the database. If Windows says Python is missing, install Python 3.10 or newer from python.org, select **Add python.exe to PATH**, and run the launcher again.

### Apply an update without losing records

GitHub changes cannot alter an offline copy that is already running. Check the version at the bottom of the application. To update safely:

1. In the old application, open **Settings & backup** and download a database backup.
2. Close the old Pharmacy Desk terminal window completely. An old process on port 8765 will otherwise continue serving the old files.
3. Download the newest `Pharmacy-Desk-Offline.zip` from GitHub and extract the complete ZIP.
4. Copy the old folder's entire `data` directory into the new extracted `Pharmacy-Desk` folder. The new package never contains or overwrites `data`.
5. Double-click the new `start-pharmacy.bat`. Confirm the new version at the bottom and verify the daily register.

If an older or different extracted copy is still running, the launcher now refuses to silently open it and tells you to close its terminal. Keep the downloaded backup until the updated copy has been checked.

This cloud onboarding interface cannot expose a shareable browser preview of the local server. Download and run the package on your own computer for daily offline use.

## Daily workflows

- **Dashboard:** choose a business date, review that day's bill totals, recent activity, and stock alerts.
- **Purchase entry:** enter supplier, invoice number, batch, expiry, quantity, cost, selling rate, and MRP. Save to increase stock. Selling rates above a recorded nonzero MRP are rejected. Supplier + invoice duplicates are checked across the Indian financial year (April–March); genuine number reuse on another date requires explicit confirmation of the earlier bill. Choose paid in full, partial payment, or credit. Current shelf stock can be entered as a purchase from `Opening stock`; those entries are included in purchase and payment reports, so use an appropriate opening date.
- **Sales billing:** search for products available on the bill date, select batches, set quantities and discounts, choose local or interstate supply, and record the amount received. Save, then open the printable bill. The app prevents overselling, expired-batch sales, and selling above a recorded MRP. Rates include GST.
- **Stock register:** search products, page through inventory, expand batches, inspect the movement ledger, or record a physical-count adjustment with a reason. Export a CSV for external review. Quarantined returns are tracked separately.
- **Daily register:** page through customer and supplier bills by date, or search across all dates by invoice reference or party. Open/print the original document or choose Return beside it. Returns entered on the selected date also appear below.
- **Returns:** choose Return beside the original bill in the register (or enter its internal number), then choose quantities and a reason, and select saleable stock or quarantine for customer returns. Expired customer returns must go to quarantine. A return reduces the bill balance; if payment already exceeds the revised bill value, record the resulting refund in Accounts.
- **Accounts & expenses:** see customer dues, supplier dues, and refunds separately. Open a party statement and collect, pay, or refund against a specific bill. Record expenses such as rent or electricity with a date and payment method. Cash, UPI, card, and bank are bookkeeping labels; the app does not move money or contact payment providers.
- **Masters:** add or edit products, manufacturers, units, HSN, GST rates, reorder levels, and parties. Product names, units, tax values, and business details on saved customer bills are preserved for future printing.
- **Reports:** review date-range sales, purchases, returns, expenses, receipts, and payments; download the transaction CSV. Daily rows include payment-only and expense-only days and reconcile to the range totals. Money paid out includes expenses; money flow includes all payment methods. Independently page through every low-stock and expiry alert. These alerts show current stock regardless of the report dates. Low-stock alerts use unexpired units, while physical stock counts still include expired stock.
- **Settings & backup:** enter your verified store details and download the SQLite database. Old business details from the uploaded file can be loaded for review and then saved explicitly.

Quantities are whole numbers in each product's listed unit. Automatic strip-to-tablet conversions are not supported; use a consistent selling unit. Purchases use the entered final unit cost, without a separate supplier input-tax breakdown. The estimated shelf value uses shelf quantity × the latest entered unit cost for each batch, includes expired shelf units, and excludes quarantine. “Latest entered” means the last saved purchase cost, even if that purchase is backdated. For example, buying 10 units at ₹10 and then 10 at ₹20 in the same batch gives an estimate of ₹400 (20 × ₹20), although the two purchases total ₹300. This is not weighted-average cost, historical acquisition value, profit, or audited valuation. The stock CSV labels the unit cost and estimated shelf value explicitly.

Sales, supplier returns, and negative stock adjustments cannot create a negative end-of-day balance on their date or a later recorded date. This prevents consuming stock before a recorded receipt or across an intervening depletion. Unmatched legacy stock is treated as undated opening stock because its acquisition date is unknown.

## Keyboard and drafts

**F2** opens sales billing, **F4** opens purchase entry, and **F8** saves the active purchase or sale form. Product search supports arrow keys and Enter to choose a result. Escape closes suggestions or navigation.

Purchase and sale drafts are stored in the current browser profile and restored with a notice after a reload. Drafts are not saved bills and are not part of the database backup. Saved operations include retry keys to prevent duplicate bills or payments when a response is interrupted. If a save is uncertain, use the displayed retry action to resolve the original operation before entering another one. Stock adjustments preserve the exact pending request through reload and have an explicit Retry / check action. Cancel adjustment discards an unsaved entry; an uncertain save must be resolved first.

## Protect and restore your records

Your live records are in **`data/pharmacy.sqlite`**, created on first run. The downloadable application ZIP contains the imported catalog and suppliers, but **does not contain live transactions or a live database**.

Download a backup from Settings regularly and keep a copy on another drive. To restore:

1. Stop the application, including any other terminal running it.
2. Keep a separate copy of the current `data/pharmacy.sqlite` so you can undo the restoration.
3. Copy the chosen downloaded `.sqlite` backup into `data/` and name it `pharmacy.sqlite`.
4. Start the application and check the daily register and accounts.

To update the application, stop it and keep a backup first. Replace the program files while retaining the existing `data/` folder. Before changing an existing database for a versioned schema/data upgrade, startup creates a verified SQLite snapshot under `data/pre-upgrade-backups/` (or `pre-upgrade-backups/` beside a custom database path). Its unique filename includes the old/new versions and a timestamp. All automatic snapshots are retained; the app never prunes them. Fresh installs and unchanged starts do not create redundant snapshots. Upgrades run in a transaction: a failed upgrade rolls back and prints the retained snapshot path. A failed backup prevents the upgrade. Keep copies on another drive because these snapshots share the live database’s disk.

Restore an automatic snapshot using the same stopped-app procedure above. A database from a newer app version is refused to prevent a downgrade. A corrupt or zero-byte existing database is also refused; preserve that file separately and restore a verified backup. If a zero-byte file is from an unused first installation, move it aside and restart to create a fresh catalog.

Bills saved by the earlier version had no payment tracking. The upgrade treats each such bill as fully paid on its bill date. These assumptions settle account balances but are excluded from cash-flow totals because actual old payments are unknown. Earlier returns therefore appear as refunds due because their cash settlement was never recorded. Reconcile those returns before recording new refunds. This is an assumption for older records, not recovered payment history.

## Scope

This is a practical personal pharmacy application, not the full Marg ERP product. It does not include prescription/schedule registers, barcode labels or scanning workflows, multi-user access, a double-entry general ledger, e-invoicing, GSTR filing, bank reconciliation, or automatic updates. Invoice and tax fields should be checked against the requirements applicable to your store before statutory use.

## Development checks

Run the database, API, migration, and extracted-package checks:

```sh
python3 -m unittest discover -s tests -v
```

For the real-browser workflow check, install Playwright and Chromium on a development machine, then run:

```sh
python3 scripts/browser_smoke.py
python3 scripts/council_purchase_check.py
python3 scripts/council_adjustment_check.py
python3 scripts/council_reporting_check.py
python3 scripts/council_search_check.py
```

The council proposals, sequential checklist, and verification evidence are in `COUNCIL_TODO.md`.

Tests create temporary databases and leave live business records alone. The runtime application itself needs no third-party Python packages.

Build the offline package with:

```sh
python3 scripts/package_app.py
```

The output is `dist/Pharmacy-Desk-Offline.zip`. Runtime options are `PORT` (default `8765`), `PHARMACY_DB` (alternative database path), and `PHARMACY_HOST` (default `127.0.0.1`). `PHARMACY_NO_BROWSER=1` suppresses browser opening in the launcher. The default binds only to the local computer; the application has no login and is intended for single-user local use.
