import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import PrintButton from "@/components/PrintButton";
import { range } from "@/lib/reports";
import { fmtDate, istDay } from "@/lib/time";

export default async function H1Register({ searchParams }: { searchParams: Promise<{ from?: string; to?: string }> }) {
  await requireUser();
  const sp = await searchParams;
  const { start, end } = range(sp.from, sp.to);
  // Every entry in the period, never a cut-off list: this is a statutory register.
  const rows = await db.h1Entry.findMany({
    where: { date: { gte: start, lte: end } },
    include: { sale: { select: { invoiceNo: true } }, saleItem: { select: { schedule: true, returns: { select: { qty: true } } } } },
    orderBy: { date: "asc" },
  });
  return (
    <div className="space-y-4">
      <div className="no-print flex flex-wrap items-center justify-between gap-2">
        <h1 className="text-xl font-semibold">Schedule H1 register</h1>
        <form className="flex flex-wrap gap-2"><input type="date" name="from" aria-label="From" defaultValue={istDay(start)} className="input w-auto" /><input type="date" name="to" aria-label="To" defaultValue={istDay(end)} className="input w-auto" /><button className="btn-ghost">Filter</button></form>
        <PrintButton />
      </div>
      <p className="text-sm">{fmtDate(start)} to {fmtDate(end)}: {rows.length} entries</p>
      <div className="card overflow-x-auto p-0"><table className="w-full">
        <thead><tr>{["Date", "Invoice", "Medicine", "Sch.", "Batch", "Qty", "Returned", "Patient", "Doctor", "Doctor address", "Reg. no."].map((h) => <th key={h} className="th">{h}</th>)}</tr></thead>
        <tbody>{rows.map((r) => (<tr key={r.id} className="tr"><td className="td">{fmtDate(r.date)}</td><td className="td">{r.sale.invoiceNo}</td><td className="td">{r.productName}</td><td className="td">{r.saleItem?.schedule}</td><td className="td">{r.batchNo}</td><td className="td">{r.qty}</td><td className="td">{r.saleItem?.returns.reduce((a, x) => a + x.qty, 0) || ""}</td><td className="td">{r.patientName}</td><td className="td">Dr. {r.doctorName}</td><td className="td">{r.doctorAddress || "Not recorded"}</td><td className="td">{r.doctorRegNo}</td></tr>))}</tbody>
      </table>{!rows.length && <p className="p-4 text-sm" style={{ color: "var(--muted)" }}>No H1 sales in this period.</p>}</div>
    </div>
  );
}
