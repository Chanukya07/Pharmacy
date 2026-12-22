import { requireUser } from "@/lib/auth";
import Link from "next/link";
import { db } from "@/lib/db";
import { getSettings } from "@/lib/settings";
import { formatINR } from "@/lib/gst";
import { isExpired, isNearExpiry, isLowStock, splitUnits, stockValuePaise } from "@/lib/stock";
import { mmYY } from "@/lib/invoice";
import ActionForm from "@/components/ActionForm";
import { correctStock, returnToSupplier } from "./actions";
import { fmtDateTime } from "@/lib/time";

const views = [["all", "All"], ["low", "Low stock"], ["near", "Near expiry"], ["expired", "Expired"], ["empty", "Empty batches"]] as const;

export default async function Stock({ searchParams }: { searchParams: Promise<{ view?: string; q?: string }> }) {
  const user = await requireUser();
  const { view = "all", q = "" } = await searchParams;
  const s = await getSettings();
  const suppliers = await db.supplier.findMany({ orderBy: { name: "asc" } });
  const products = await db.product.findMany({
    where: { active: true, ...(q ? { OR: [{ name: { contains: q, mode: "insensitive" } }, { salt: { contains: q, mode: "insensitive" } }] } : {}) },
    include: { batches: { where: { qty: view === "empty" ? 0 : { gt: 0 } }, orderBy: { expiry: "asc" } } }, orderBy: { name: "asc" },
  });
  const rows = products.map((p) => ({ p, total: p.batches.reduce((a, b) => a + b.qty, 0) }));
  const shown = rows.filter(({ p, total }) =>
    view === "low" ? isLowStock(total, p.reorderLevel, s.lowStockLevel)
    : view === "near" ? p.batches.some((b) => isNearExpiry(b.expiry, s.nearExpiryDays))
    : view === "expired" ? p.batches.some((b) => isExpired(b.expiry))
    : view === "empty" ? p.batches.length > 0 : true);
  const history = user.role === "OWNER"
    ? await db.stockAdjustment.findMany({ include: { user: true, batch: { include: { product: true } } }, orderBy: { date: "desc" }, take: 50 })
    : [];
  const returns = user.role === "OWNER"
    ? await db.supplierReturn.findMany({ include: { user: true, supplier: true, items: { include: { batch: { include: { product: true } } } } }, orderBy: { date: "desc" }, take: 50 })
    : [];
  const value = rows.reduce((a, { p }) => a + p.batches.reduce((x, b) => x + stockValuePaise(b.qty, b.purchasePaise, p.packSize), 0), 0);
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2"><h1 className="text-xl font-semibold">Stock</h1>{view !== "empty" && <div className="text-sm">Stock value at cost: <b>{formatINR(value)}</b></div>}</div>
      <div className="flex flex-wrap gap-2">
        {views.map(([k, l]) => <Link key={k} href={`/stock?view=${k}`} className={view === k ? "btn" : "btn-ghost"}>{l}</Link>)}
        <form className="ml-auto flex gap-2"><input type="hidden" name="view" value={view} /><input name="q" defaultValue={q} placeholder="Search" className="input" /></form>
      </div>
      <div className="space-y-3">
        {shown.map(({ p, total }) => (
          <div key={p.id} className="card">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <div><span className="font-medium">{p.name}</span> <span className="text-xs" style={{ color: "var(--muted)" }}>{p.salt} {p.strength}</span></div>
              {view !== "empty" && <div className="text-sm">{splitUnits(total, p.packSize).packs} {p.packUnit}s + {splitUnits(total, p.packSize).loose} loose {isLowStock(total, p.reorderLevel, s.lowStockLevel) && <span className="badge bg-red-100 text-red-800">Low</span>}</div>}
            </div>
            <div className="mt-2 overflow-x-auto">
              <table className="w-full"><tbody>
                {p.batches.map((b) => (
                  <tr key={b.id} className="tr">
                    <td className="td">{b.batchNo}</td>
                    <td className="td">{mmYY(b.expiry)} {isExpired(b.expiry) ? <span className="badge bg-red-100 text-red-800">Expired</span> : isNearExpiry(b.expiry, s.nearExpiryDays) && <span className="badge bg-amber-100 text-amber-800">Near expiry</span>}</td>
                    <td className="td">{b.qty} units</td><td className="td">MRP {formatINR(b.mrpPaise)}</td>
                    <td className="td">
                      {(isExpired(b.expiry) || isNearExpiry(b.expiry, s.nearExpiryDays)) && suppliers.length > 0 && user.role === "OWNER" && (
                        <ActionForm action={returnToSupplier} className="flex flex-wrap gap-1">
                          <input type="hidden" name="batchId" value={b.id} />
                          <select name="supplierId" className="input w-32 py-1">{suppliers.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select>
                          <input name="qty" type="number" min="1" max={b.qty} defaultValue={b.qty} className="input w-20 py-1" />
                          <button className="btn-ghost">Return</button>
                        </ActionForm>)}
                      {user.role === "OWNER" && (
                        <details>
                          <summary className="cursor-pointer text-sm underline">Correct stock</summary>
                          <ActionForm key={b.qty} action={correctStock} className="mt-2 flex flex-wrap gap-1">
                            <input type="hidden" name="batchId" value={b.id} /><input type="hidden" name="expected" value={b.qty} />
                            <input name="qty" type="number" min="0" placeholder="Counted units" aria-label="Counted units" className="input w-32 py-1" required />
                            <input name="reason" list="adjust-reasons" placeholder="Reason" aria-label="Reason" className="input w-44 py-1" required />
                            <button className="btn-ghost">Save count</button>
                          </ActionForm>
                        </details>)}
                    </td>
                  </tr>))}
              </tbody></table>
              {!p.batches.length && <div className="text-xs" style={{ color: "var(--muted)" }}>No stock</div>}
            </div>
          </div>
        ))}
        {!shown.length && <p className="text-sm" style={{ color: "var(--muted)" }}>Nothing to show.</p>}
      </div>
      <datalist id="adjust-reasons">{["Counting error", "Breakage / damage", "Missing", "Destroyed (expired)", "Found"].map((r) => <option key={r} value={r} />)}</datalist>
      {returns.length > 0 && (
        <div className="card overflow-x-auto p-0">
          <div className="px-3 pt-3 text-sm font-medium">Recent supplier returns</div>
          <table className="w-full">
            <thead><tr>{["When", "Medicine", "Batch", "Units", "Supplier", "By"].map((h) => <th key={h} className="th">{h}</th>)}</tr></thead>
            <tbody>{returns.flatMap((r) => r.items.map((i) => (
              <tr key={i.id} className="tr">
                <td className="td">{fmtDateTime(r.date)}</td><td className="td">{i.batch.product.name}</td><td className="td">{i.batch.batchNo}</td>
                <td className="td">{i.qty}</td><td className="td">{r.supplier.name}</td><td className="td">{r.user?.name ?? "Not recorded"}</td>
              </tr>)))}</tbody>
          </table>
        </div>
      )}
      {history.length > 0 && (
        <div className="card overflow-x-auto p-0">
          <div className="px-3 pt-3 text-sm font-medium">Recent stock corrections</div>
          <table className="w-full">
            <thead><tr>{["When", "Medicine", "Batch", "Units", "Cost effect", "Reason", "By"].map((h) => <th key={h} className="th">{h}</th>)}</tr></thead>
            <tbody>{history.map((a) => (
              <tr key={a.id} className="tr">
                <td className="td">{fmtDateTime(a.date)}</td><td className="td">{a.batch.product.name}</td><td className="td">{a.batch.batchNo}</td>
                <td className="td">{a.oldQty} → {a.newQty}</td>
                <td className="td">{formatINR(stockValuePaise(a.newQty - a.oldQty, a.batch.purchasePaise, a.batch.product.packSize))}</td>
                <td className="td">{a.reason}</td><td className="td">{a.user.name}</td>
              </tr>))}</tbody>
          </table>
        </div>
      )}
    </div>
  );
}
