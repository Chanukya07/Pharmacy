import Link from "next/link";
import ActionForm from "@/components/ActionForm";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { MAX_DAYS, ORDER_LAPSE_DAYS, parseDays } from "@/lib/reorder";
import { getSuggestions } from "@/lib/reorderData";
import { fmtDateTime } from "@/lib/time";
import { draftOrders } from "./actions";
import StatusBadge from "./StatusBadge";

export default async function Reorder({ searchParams }: { searchParams: Promise<{ days?: string }> }) {
  await requireUser();
  const days = parseDays((await searchParams).days);
  const [suggestions, suppliers, orders] = await Promise.all([
    getSuggestions(days),
    db.supplier.findMany({ orderBy: { name: "asc" } }),
    db.purchaseOrder.findMany({ include: { supplier: true, items: true }, orderBy: { createdAt: "desc" }, take: 30 }),
  ]);
  const names = new Map(suppliers.map((s) => [s.id, s.name]));
  const groups = [...new Set(suggestions.map((s) => s.supplierId))]
    .map((id) => ({ id, name: id ? names.get(id)! : "Unassigned (never purchased)", rows: suggestions.filter((s) => s.supplierId === id) }))
    .sort((a, b) => Number(!a.id) - Number(!b.id) || a.name.localeCompare(b.name));
  const muted = { color: "var(--muted)" };
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-2">
        <h1 className="text-xl font-semibold">Reorder</h1>
        <form className="flex items-end gap-2">
          <label><span className="label">Stock should last (days)</span><input name="days" type="number" min="1" max={MAX_DAYS} defaultValue={days} className="input w-32" /></label>
          <button className="btn-ghost">Show</button>
        </form>
      </div>
      <p className="text-sm" style={muted}>
        Medicines that will run out within {days} days, or are at their reorder level. Nothing is sent to a distributor and stock does not change.
        An order counts as on the way until a purchase from that distributor is entered, or for {ORDER_LAPSE_DAYS} days.
      </p>

      {groups.map((g) => (
        <ActionForm key={`${days}-${g.id}-${g.rows.map((r) => `${r.productId}:${r.packs}`).join()}`} action={draftOrders} className="card space-y-2 p-0 pb-3">
          <input type="hidden" name="days" value={days} />
          <h2 className="px-3 pt-3 font-medium">{g.name}</h2>
          <div className="overflow-x-auto">
            <table className="w-full">
              <thead><tr><th className="th">Order</th><th className="th">Medicine</th><th className="th">Packs</th></tr></thead>
              <tbody>{g.rows.map((r) => (
                <tr key={r.productId} className="tr">
                  <td className="td"><input type="checkbox" name="pick" value={r.productId} defaultChecked={!!g.id} aria-label={`Order ${r.name}`} /></td>
                  <td className="td w-full">
                    <div className="font-medium">{r.name}</div>
                    <div className="text-xs" style={muted}>{r.why}</div>
                    {!g.id && (
                      <select name={`supplier:${r.productId}`} className="input mt-1 py-1" aria-label={`Distributor for ${r.name}`} defaultValue="">
                        <option value="">Choose distributor</option>
                        {suppliers.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
                      </select>)}
                  </td>
                  <td className="td">
                    <div className="w-20"><input name={`packs:${r.productId}`} type="number" min="1" defaultValue={r.packs} className="input" aria-label={`Packs of ${r.name}`} /></div>
                    <div className="whitespace-nowrap text-xs" style={muted}>{r.packUnit} of {r.packSize}</div>
                  </td>
                </tr>))}</tbody>
            </table>
          </div>
          <div className="px-3">
            <button className="btn">Draft purchase order</button>
            {!g.id && !suppliers.length && <span className="ml-2 text-sm" style={muted}>Add a distributor under Purchases first.</span>}
          </div>
        </ActionForm>
      ))}
      {!groups.length && <p className="card text-sm" style={muted}>Nothing needs ordering for the next {days} days.</p>}

      {orders.length > 0 && (
        <div className="card overflow-x-auto p-0">
          <div className="px-3 pt-3 text-sm font-medium">Recent purchase orders</div>
          <table className="w-full">
            <thead><tr>{["Created", "Distributor", "Items", "Status", ""].map((h) => <th key={h} className="th">{h}</th>)}</tr></thead>
            <tbody>{orders.map((o) => (
              <tr key={o.id} className="tr">
                <td className="td">{fmtDateTime(o.createdAt)}</td><td className="td">{o.supplier.name}</td><td className="td">{o.items.length}</td>
                <td className="td"><StatusBadge status={o.status} /></td>
                <td className="td"><Link className="underline" href={`/reorder/${o.id}`}>Open</Link></td>
              </tr>))}</tbody>
          </table>
        </div>
      )}
    </div>
  );
}
