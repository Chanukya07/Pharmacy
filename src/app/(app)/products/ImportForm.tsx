"use client";
import { useActionState } from "react";
import { importProducts } from "./actions";
import type { ImportResult } from "@/lib/productImport";

export default function ImportForm() {
  const [res, action, pending] = useActionState<ImportResult, FormData>(importProducts, null);
  return (
    <form action={action} className="card space-y-2">
      <div className="text-sm font-medium">Import from CSV / Excel</div>
      <p className="text-xs" style={{ color: "var(--muted)" }}>
        Columns: name, brand, manufacturer, salt, strength, form, packSize, hsn, gstRate, schedule (NONE/H/H1/X), reorderLevel.
      </p>
      <input type="file" name="file" accept=".csv,.xlsx,.xls" className="text-sm" />
      <button className="btn" disabled={pending}>{pending ? "Importing…" : "Import"}</button>
      {res && (
        <div className="text-sm">
          <div>{res.created} added, {res.updated} updated.</div>
          {res.errors.map((e) => <div key={e} className="text-red-600">{e}</div>)}
        </div>
      )}
    </form>
  );
}
