# Pharmacy Desk

Billing and inventory for Indian medical stores. Next.js (App Router, TypeScript), Tailwind, PostgreSQL + Prisma. Mobile friendly. Works offline when run locally; deployable to Vercel.

## Features
- Product master (salt, strength, pack size, HSN, GST, Schedule H/H1/X) with CSV/Excel import
- Purchases with batch, expiry, MRP, rate, free quantity (manual or CSV/Excel import)
- POS billing: keyboard search by name, salt or company (F2, arrows, Enter) showing stock, batch, expiry and MRP, FEFO batch selection, discounts, strips or loose units
- GST invoice (HSN, CGST/SGST or IGST, place of supply, buyer GSTIN, round-off, amount in words): A4, A5, 80 mm, 58 mm print, PDF (A4/A5), WhatsApp share link. Old bills keep the product details as sold.
- Same-composition alternatives that are in stock
- Owner-only stock correction with reason and history
- Optional store logo and UPI payment QR (UPI and credit bills) on invoices
- Batch-wise stock, low-stock and near-expiry alerts, expiry returns to supplier
- Smart reordering with purchase order drafts per distributor (see below)
- Sales returns and bill cancellation with credit notes (owner only); stock goes back to the same batch
- Customers, doctors, Schedule H/H1 register (patient and doctor required for scheduled drugs; doctor address for H1/X), printable for any date range
- Reports: daily sales, profit by item and batch, GST summary, GSTR-1 tables (Excel: b2b, b2cl, b2cs, cdnr, hsn, nil, docs) and line CSV, stock valuation
- Owner and staff logins (owner-only: reports, settings, users, stock corrections, supplier returns, changing a product's Schedule or GST)

## Barcode billing
On the bill screen, scan a strip or box to add it; the batch is chosen first-expiry-first-out and shown under the scan box. An unknown code can be linked to a product on the spot. **Barcodes** lists and searches links. Anyone can link a new code; only the owner can unlink or reassign one.

- **USB scanner:** must type the code and press Enter (the usual default). No field needs to be clicked. A burst of 6 or more characters with under 50 ms between keys is read as a scan, and the field it landed in is restored. Shorter or slower input (e.g. some Bluetooth scanners) works if the barcode box is clicked first.
- **Camera:** tap Camera. Browsers allow it only on `https://` or `localhost`, so a phone on your shop Wi-Fi needs HTTPS.
- **GS1:** DataMatrix / GS1-128 text starting with AI `01` (also the `(01)` form and Digital Link `/01/` URLs) is reduced to its GTIN, so it matches the EAN-13 (or UPC-A) link. Batch, expiry and serial in the code are ignored: stock batches are still picked by expiry. GS1 data without a leading `01` and other QR text are rejected. UPC-E is not expanded.

## Reordering
The Reorder page lists medicines that will run out within the next N days (default 14) or are at their reorder level (the product's, else the low-stock level in Settings), grouped by the distributor of the latest purchase.

- Daily sale = units sold minus returns over the last 90 days, divided by the days since the product was first stocked (at least 7, at most 90).
- Stock is used first-expiry-first. Expired batches are ignored; a batch expiring inside the period counts only up to its expiry.
- Suggested packs cover the sales stock cannot meet and leave the reorder level at the end of the period.
- Draft and approved orders count as "on order" until a purchase of that medicine from that distributor is entered after the order (part deliveries close the line too), or for 30 days.
- Owner and staff can draft, edit, print and export CSV; only the owner approves. Nothing is sent automatically and stock never changes.

## Shop computer (Windows), runs without internet
Internet is needed only to install and update.

1. Install [Node.js LTS](https://nodejs.org) and [PostgreSQL](https://www.postgresql.org/download/windows/). Keep the default port 5432 and write down the password you choose.
2. Download this project (Code → Download ZIP) and unzip it, for example to `C:\pharmacy`.
3. Double-click `windows\install.bat` and answer the questions.
4. Every day, double-click `windows\start.bat`. It takes a backup, then opens the app. Keep the window open.

To open it when Windows starts: press Win+R, type `shell:startup`, and put a shortcut to `start.bat` there. To update: close the app, copy the new files over the folder (keep `.env` and `backups`), and run `install.bat` again.

Without internet, everything works except **Scan Rx** (it reads the photo online) and sending on WhatsApp.

## Setup by hand (Mac, Linux, developers)
Requires Node 20+ and PostgreSQL 14+.

```bash
cp .env.example .env              # set SESSION_SECRET (32+ random chars) and SEED_OWNER_PASSWORD
docker compose up -d              # or use your own Postgres and set DATABASE_URL
npm install
npx prisma migrate deploy
npm run db:seed                   # your owner login, plus ~50 sample medicines
npm run build && npm start        # or: npm run dev
```

Open http://localhost:3000 and sign in as `owner` with your password. Add staff in Settings → Users, then fill in store name, GSTIN, state code and licence number.

Other PCs and phones on the shop network use `http://<this-computer's-IP>:3000`. Plain http is not encrypted: keep the shop Wi-Fi private.

**Upgrading an older install:** run `npm install && npx prisma migrate deploy && npm run build`, then `docker compose up -d` (closes the database to the network). Settings → Users warns if a published default password is still in use. Forgotten password: `npm run set-password -- owner`.

## Backup and restore
```bash
npm run backup                                        # writes backups/pharmacy-<date>.dump, keeps 30
npm run restore -- backups/<file>.dump --yes          # replaces all data: stop the app first
```
**Back up every day and copy the file off this computer.** To automate it, run `npm run backup` from the app folder with Windows Task Scheduler or cron. It uses `pg_dump` if installed, else the Docker database. The file holds patient data: keep it private.

Because the database runs on your own machine, billing keeps working with no internet. Install the app from the browser menu ("Install app") for a desktop/phone shortcut. The service worker caches the app shell only; queuing bills while the server is unreachable is not implemented.

## Deploy to Vercel
1. Create a hosted PostgreSQL database (Neon, Supabase, etc.) and copy its connection string.
2. Import the repo in Vercel; set `DATABASE_URL` and `SESSION_SECRET`.
3. Deploy. Production builds apply new migrations (`vercel-build`); previews do not. If your host pools connections and the migration fails, use its direct connection string.
4. Create your login once: `DATABASE_URL=... SEED_OWNER_PASSWORD=... npm run db:seed` (this also adds the sample medicines).

## Tests
```bash
npm test        # unit tests (GST, stock, returns, dates)
npm run lint    # type check
# database tests: point at an empty, disposable database
DATABASE_URL=<test-db-url> npx prisma migrate deploy && TEST_DATABASE_URL=<test-db-url> npm test
```

## Prescription reader
**Scan Rx** reads a photo of a prescription with the Claude API, matches each line to your product master and, after you review it, pre-fills a bill. It never saves or finalizes a sale.

Set `ANTHROPIC_API_KEY` to turn it on (the page says so when it is missing). `PRESCRIPTION_MODEL` overrides the model (default `claude-opus-5-6`, which needs 30-day data retention on your Anthropic organisation; with the default model a request declined by a safety check is retried on Anthropic's fallback model).

The photo is shrunk in the browser and sent to Anthropic. This app does not store or log it. Quantities that are not clearly written are left for you to enter, and a product whose strength, composition or form differs from the paper needs an explicit tick.

## Drug data providers
All medicine lookups go through `DrugDataProvider` (`src/lib/drug/types.ts`).
- `LocalProvider` (default) uses your own product master.
- `LicensedProvider` is a stub. To use a licensed source (e.g. CIMS, Eka Care): get an API key from the vendor, set `DRUG_PROVIDER=licensed`, `DRUG_API_KEY`, `DRUG_API_BASE_URL`, and implement the four methods in `src/lib/drug/LicensedProvider.ts`.

## Import formats
- Products: `name, brand, manufacturer, salt, strength, form, packSize, hsn, gstRate, schedule, reorderLevel`
- Purchases: `invoiceNo, supplier, date (DD/MM/YYYY), product, batchNo, expiry (MM/YY), mrp, rate, qty, free` (product names must exist; add `strength` and `packSize` when two products share a name). An invoice with any bad row is not saved.
- A product import only changes the fields the file fills in. A missing column or blank cell changes nothing.

## Notes
- GST: since 22 September 2025 most medicines are taxed at 5% and listed life-saving drugs are nil. Product rates offered are 0, 5, 18 and 40%. Set nil-rated drugs yourself and confirm rates with your accountant.
- All dates and reports use Indian time (IST), whatever the server's time zone.
- Five wrong passwords lock that account for 15 minutes. An owner can unlock it by resetting the password.
- Money is stored as integer paise; stock as base units (tablets, ml). MRP is GST-inclusive, so tax is carved out of the net amount.
- Seed medicine names, manufacturers and prices are illustrative sample data, not a real catalogue.
- GSTR-1 export is a working sheet for your accountant, not a file the GST portal accepts directly. Receipt printing is checked in Chromium, not on a physical printer.
- The bill screen's running total uses the earliest batch's MRP; the saved invoice prices each batch at its own MRP.
