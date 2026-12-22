"use client";
import { useActionState } from "react";
import { importPurchases } from "./actions";
import type { PurchaseImportResult } from "@/lib/purchaseImport";

export default function ImportForm() {
  const [res, action, pending] = useActionState<PurchaseImportResult, FormData>(importPurchases, null);
  return (
    <form action={action} className="card space-y-2">
      <div className="text-sm font-medium">Import distributor invoices (CSV / Excel)</div>
      <p className="text-xs" style={{ color: "var(--muted)" }}>Columns: invoiceNo, supplier, date, product, batchNo, expiry (MM/YY), mrp, rate, qty, free. Products must already exist.</p>
      <input type="file" name="file" accept=".csv,.xlsx,.xls" className="text-sm" />
      <button className="btn" disabled={pending}>{pending ? "Importing…" : "Import"}</button>
      {res && <div className="text-sm"><div>{res.invoices} invoices, {res.lines} lines added.</div>{res.errors.map((e) => <div key={e} className="text-red-600">{e}</div>)}</div>}
    </form>
  );
}
