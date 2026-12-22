import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { endOfDay, fmtDate, startOfDay } from "@/lib/time";

export default async function H1Register({ searchParams }: { searchParams: Promise<{ from?: string; to?: string }> }) {
  await requireUser();
  const { from, to } = await searchParams;
  const rows = await db.h1Entry.findMany({
    where: { date: { ...(from ? { gte: startOfDay(from) } : {}), ...(to ? { lte: endOfDay(to) } : {}) } },
    include: { sale: { select: { invoiceNo: true, returns: { include: { items: { include: { saleItem: { include: { batch: true } } } } } } } } }, orderBy: { date: "desc" }, take: 500,
  });
  return (
    <div className="space-y-4">
      <div className="no-print flex flex-wrap items-center justify-between gap-2">
        <h1 className="text-xl font-semibold">Schedule H1 register</h1>
        <form className="flex gap-2"><input type="date" name="from" defaultValue={from} className="input" /><input type="date" name="to" defaultValue={to} className="input" /><button className="btn-ghost">Filter</button></form>
      </div>
      <div className="card overflow-x-auto p-0"><table className="w-full">
        <thead><tr>{["Date", "Invoice", "Medicine", "Batch", "Qty", "Returned", "Patient", "Doctor", "Reg. no."].map((h) => <th key={h} className="th">{h}</th>)}</tr></thead>
        <tbody>{rows.map((r) => (<tr key={r.id} className="tr"><td className="td">{fmtDate(r.date)}</td><td className="td">{r.sale.invoiceNo}</td><td className="td">{r.productName}</td><td className="td">{r.batchNo}</td><td className="td">{r.qty}</td><td className="td">{r.sale.returns.flatMap((x) => x.items).filter((i) => i.saleItem.batch.batchNo === r.batchNo).reduce((a, i) => a + i.qty, 0) || ""}</td><td className="td">{r.patientName}</td><td className="td">Dr. {r.doctorName}</td><td className="td">{r.doctorRegNo}</td></tr>))}</tbody>
      </table>{!rows.length && <p className="p-4 text-sm" style={{ color: "var(--muted)" }}>No H1 sales recorded.</p>}</div>
    </div>
  );
}
