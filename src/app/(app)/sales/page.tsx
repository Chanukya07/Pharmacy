import { requireUser } from "@/lib/auth";
import Link from "next/link";
import { db } from "@/lib/db";
import { fmtDateTime } from "@/lib/time";
import { formatINR } from "@/lib/gst";

export default async function Sales() {
  await requireUser();
  const rows = await db.sale.findMany({ include: { customer: true, returns: true }, orderBy: { date: "desc" }, take: 100 });
  return (
    <div className="space-y-4">
      <h1 className="text-xl font-semibold">Sales</h1>
      <div className="card overflow-x-auto p-0">
        <table className="w-full">
          <thead><tr><th className="th">Invoice</th><th className="th">Date</th><th className="th">Customer</th><th className="th">Mode</th><th className="th text-right">Total</th><th className="th"></th></tr></thead>
          <tbody>{rows.map((s) => (
            <tr key={s.id} className="tr"><td className="td">{s.invoiceNo}</td><td className="td">{fmtDateTime(s.date)}</td><td className="td">{s.customer?.name ?? "Walk-in"}</td><td className="td">{s.payMode}</td>
              <td className="td text-right">{formatINR(s.totalPaise)}{s.returns.length > 0 && <div className="text-xs text-red-600">Returned {formatINR(s.returns.reduce((a, r) => a + r.refundPaise, 0))}</div>}</td><td className="td"><Link className="underline" href={`/sales/${s.id}?dup=1`}>Open</Link></td></tr>
          ))}</tbody>
        </table>
        {!rows.length && <p className="p-4 text-sm" style={{ color: "var(--muted)" }}>No sales yet.</p>}
      </div>
    </div>
  );
}
