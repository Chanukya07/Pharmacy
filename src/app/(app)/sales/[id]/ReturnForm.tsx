import ActionForm from "@/components/ActionForm";
import type { Invoice } from "@/lib/invoice";
import { returnBill } from "./actions";

export default function ReturnForm({ inv }: { inv: Invoice }) {
  return (
    <details className="no-print card">
      <summary className="cursor-pointer text-sm font-medium">Return items or cancel this bill</summary>
      <ActionForm action={returnBill.bind(null, inv.sale.id)} className="mt-3 space-y-2">
        {inv.sale.items.map((i) => {
          const left = i.qty - i.returns.reduce((a, r) => a + r.qty, 0);
          return (
            <label key={i.id} className="flex items-center justify-between gap-2 text-sm">
              <span>{i.batch.product.name} · batch {i.batch.batchNo} · {left} of {i.qty} units can be returned</span>
              <input name={`qty:${i.id}`} type="number" min="0" max={left} defaultValue="0" disabled={!left} className="input w-24" />
            </label>
          );
        })}
        <div><label className="label">Reason</label><input name="reason" className="input" required /></div>
        <div className="flex flex-wrap gap-2">
          <button name="mode" value="items" className="btn">Return entered quantities</button>
          <button name="mode" value="all" className="btn-danger">Cancel bill (return everything left)</button>
        </div>
        <p className="text-xs" style={{ color: "var(--muted)" }}>Returned units go back into the same batch. This cannot be undone.</p>
      </ActionForm>
    </details>
  );
}
