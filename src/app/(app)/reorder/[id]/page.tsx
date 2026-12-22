import Link from "next/link";
import { notFound } from "next/navigation";
import ActionForm from "@/components/ActionForm";
import PrintButton from "@/components/PrintButton";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { getSettings } from "@/lib/settings";
import { fmtDate } from "@/lib/time";
import { updateOrder } from "../actions";
import StatusBadge from "../StatusBadge";

export default async function Order({ params }: { params: Promise<{ id: string }> }) {
  const user = await requireUser();
  const { id } = await params;
  const [order, s] = await Promise.all([
    db.purchaseOrder.findUnique({ where: { id }, include: { supplier: true, user: true, items: { include: { product: true }, orderBy: { product: { name: "asc" } } } } }),
    getSettings(),
  ]);
  if (!order) notFound();
  const draft = order.status === "DRAFT";
  const owner = user.role === "OWNER";
  return (
    <div className="space-y-4">
      <div className="no-print flex flex-wrap items-center gap-2">
        <Link href="/reorder" className="btn-ghost">Back</Link>
        {order.status !== "CANCELLED" && <><PrintButton /><a className="btn-ghost" href={`/api/reorder/${order.id}`}>Export CSV</a></>}
      </div>
      <ActionForm key={order.items.map((i) => `${i.id}:${i.qtyPacks}`).join() + order.status} action={updateOrder} className="card space-y-3">
        <input type="hidden" name="orderId" value={order.id} />
        <div className="flex flex-wrap justify-between gap-3 text-sm">
          <div>
            <div className="font-semibold">{s.storeName}</div>
            <div>{s.address}</div>
            <div>{[s.phone, s.gstin && `GSTIN ${s.gstin}`, s.dlNo && `DL ${s.dlNo}`].filter(Boolean).join(" · ")}</div>
          </div>
          <div className="text-right">
            <h1 className="text-lg font-semibold">Purchase order <StatusBadge status={order.status} /></h1>
            <div>To: <b>{order.supplier.name}</b> {order.supplier.phone}</div>
            <div>{fmtDate(order.createdAt)} · drafted by {order.user.name}</div>
          </div>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full">
            <thead><tr>
              <th className="th">Medicine</th><th className="th">Pack</th><th className="th">Order qty</th>
              <th className="th no-print">Suggested</th>{draft && <th className="th no-print">Remove</th>}
            </tr></thead>
            <tbody>{order.items.map((i) => (
              <tr key={i.id} className="tr">
                <td className="td">{i.product.name} <span className="text-xs" style={{ color: "var(--muted)" }}>{i.product.strength}</span></td>
                <td className="td">{i.product.packUnit} of {i.product.packSize}</td>
                <td className="td">
                  {draft ? <>
                    <input type="hidden" name="item" value={i.id} />
                    <div className="no-print w-20"><input name={`packs:${i.id}`} type="number" min="1" defaultValue={i.qtyPacks} className="input" aria-label={`Packs of ${i.product.name}`} /></div>
                    <span className="hidden print:inline">{i.qtyPacks}</span>
                  </> : i.qtyPacks}
                </td>
                <td className="td no-print">{i.suggestedPacks}</td>
                {draft && <td className="td no-print"><input type="checkbox" name={`remove:${i.id}`} aria-label={`Remove ${i.product.name}`} /></td>}
              </tr>))}</tbody>
          </table>
        </div>
        {draft
          ? <label className="no-print block"><span className="label">Note to distributor</span><input name="note" defaultValue={order.note} maxLength={500} className="input" /></label>
          : null}
        {order.note && <p className={`text-sm ${draft ? "hidden print:block" : ""}`}>Note: {order.note}</p>}
        {order.status !== "CANCELLED" && (
          <div className="no-print flex flex-wrap gap-2">
            {draft && <button name="intent" value="save" className="btn-ghost">Save changes</button>}
            {draft && owner && <button name="intent" value="approve" className="btn">Approve</button>}
            {(draft || owner) && <button name="intent" value="cancel" formNoValidate className="btn-danger">Cancel order</button>}
          </div>
        )}
        {draft && !owner && <p className="no-print text-sm" style={{ color: "var(--muted)" }}>The owner approves orders.</p>}
      </ActionForm>
    </div>
  );
}
