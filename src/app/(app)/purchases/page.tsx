import { requireUser } from "@/lib/auth";
import Link from "next/link";
import { db } from "@/lib/db";
import { fmtDate } from "@/lib/time";
import { formatINR } from "@/lib/gst";
import ImportForm from "./ImportForm";

export default async function Purchases() {
  await requireUser();
  const rows = await db.purchase.findMany({ include: { supplier: true, items: true }, orderBy: { date: "desc" }, take: 100 });
  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between"><h1 className="text-xl font-semibold">Purchases</h1><Link className="btn" href="/purchases/new">Enter purchase</Link></div>
      <ImportForm />
      <div className="card overflow-x-auto p-0">
        <table className="w-full">
          <thead><tr><th className="th">Date</th><th className="th">Invoice</th><th className="th">Supplier</th><th className="th">Lines</th><th className="th text-right">Total</th></tr></thead>
          <tbody>{rows.map((p) => (
            <tr key={p.id} className="tr"><td className="td">{fmtDate(p.date)}</td><td className="td">{p.invoiceNo}</td><td className="td">{p.supplier.name}</td><td className="td">{p.items.length}</td><td className="td text-right">{formatINR(p.totalPaise)}</td></tr>
          ))}</tbody>
        </table>
        {!rows.length && <p className="p-4 text-sm" style={{ color: "var(--muted)" }}>No purchases yet.</p>}
      </div>
    </div>
  );
}
