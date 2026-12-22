import Link from "next/link";
import { requireOwner } from "@/lib/auth";
import { formatINR, gstSummary } from "@/lib/gst";
import { istDay } from "@/lib/time";
import { dailySales, gstRows, profitByBatch, range, valuation } from "@/lib/reports";

const tabs = [["daily", "Daily sales"], ["profit", "Profit"], ["gst", "GST summary"], ["valuation", "Stock valuation"]] as const;

export default async function Reports({ searchParams }: { searchParams: Promise<{ r?: string; from?: string; to?: string }> }) {
  await requireOwner();
  const { r = "daily", from, to } = await searchParams;
  const { start, end } = range(from, to);
  const f = istDay(start), t = istDay(end);
  const th = (h: string[]) => <thead><tr>{h.map((x) => <th key={x} className="th">{x}</th>)}</tr></thead>;
  let body: React.ReactNode;
  if (r === "daily") {
    const rows = await dailySales(start, end);
    body = <table className="w-full">{th(["Date", "Bills", "Cash", "UPI", "Card", "Credit", "Returns", "Net total"])}<tbody>
      {rows.map((x) => <tr key={x.day} className="tr"><td className="td">{x.day}</td><td className="td">{x.bills}</td><td className="td">{formatINR(x.cash)}</td><td className="td">{formatINR(x.upi)}</td><td className="td">{formatINR(x.card)}</td><td className="td">{formatINR(x.credit)}</td><td className="td">{formatINR(x.returnsPaise)}</td><td className="td font-medium">{formatINR(x.totalPaise)}</td></tr>)}
      <tr className="tr font-semibold"><td className="td">Total</td><td className="td">{rows.reduce((a, x) => a + x.bills, 0)}</td><td colSpan={4}></td><td className="td">{formatINR(rows.reduce((a, x) => a + x.returnsPaise, 0))}</td><td className="td">{formatINR(rows.reduce((a, x) => a + x.totalPaise, 0))}</td></tr></tbody></table>;
  } else if (r === "profit") {
    const rows = await profitByBatch(start, end);
    body = <table className="w-full">{th(["Item", "Batch", "Qty", "Sales (excl. GST)", "Cost", "Profit"])}<tbody>
      {rows.map((x) => <tr key={x.product + x.batchNo} className="tr"><td className="td">{x.product}</td><td className="td">{x.batchNo}</td><td className="td">{x.qty}</td><td className="td">{formatINR(x.taxablePaise)}</td><td className="td">{formatINR(x.costPaise)}</td><td className="td font-medium">{formatINR(x.profitPaise)}</td></tr>)}
      <tr className="tr font-semibold"><td className="td" colSpan={5}>Total profit</td><td className="td">{formatINR(rows.reduce((a, x) => a + x.profitPaise, 0))}</td></tr></tbody></table>;
  } else if (r === "gst") {
    const items = await gstRows(start, end);
    const slabs = gstSummary(items.map((i) => ({ ...i, grossPaise: i.totalPaise, discountPaise: 0 })));
    body = (<div className="space-y-3"><div className="flex flex-wrap gap-2 p-3"><a className="btn-ghost" href={`/api/reports/gstr1?format=xlsx&from=${f}&to=${t}`}>GSTR-1 tables (Excel)</a>
        <a className="btn-ghost" href={`/api/reports/gstr1?from=${f}&to=${t}`}>Line details (CSV)</a></div>
      <table className="w-full">{th(["Rate", "Taxable", "CGST", "SGST", "IGST", "Total tax"])}<tbody>
        {slabs.map((g) => <tr key={g.rate} className="tr"><td className="td">{g.rate}%</td><td className="td">{formatINR(g.taxablePaise)}</td><td className="td">{formatINR(g.cgstPaise)}</td><td className="td">{formatINR(g.sgstPaise)}</td><td className="td">{formatINR(g.igstPaise)}</td><td className="td font-medium">{formatINR(g.cgstPaise + g.sgstPaise + g.igstPaise)}</td></tr>)}</tbody></table>
      <p className="text-xs" style={{ color: "var(--muted)" }}>Review figures with your accountant before filing returns.</p></div>);
  } else {
    const v = await valuation();
    body = <div className="space-y-2"><div className="text-sm">At cost: <b>{formatINR(v.costPaise)}</b> · At MRP: <b>{formatINR(v.mrpPaise)}</b></div>
      <table className="w-full">{th(["Item", "Batch", "Units", "Cost value", "MRP value"])}<tbody>
        {v.rows.map((x) => <tr key={x.product + x.batchNo} className="tr"><td className="td">{x.product}</td><td className="td">{x.batchNo}</td><td className="td">{x.qty}</td><td className="td">{formatINR(x.costPaise)}</td><td className="td">{formatINR(x.mrpPaise)}</td></tr>)}</tbody></table></div>;
  }
  return (
    <div className="space-y-4">
      <h1 className="text-xl font-semibold">Reports</h1>
      <div className="flex flex-wrap gap-2">{tabs.map(([k, l]) => <Link key={k} href={`/reports?r=${k}&from=${f}&to=${t}`} className={r === k ? "btn" : "btn-ghost"}>{l}</Link>)}</div>
      {r !== "valuation" && <form className="flex flex-wrap gap-2"><input type="hidden" name="r" value={r} /><input type="date" name="from" defaultValue={f} className="input w-auto" /><input type="date" name="to" defaultValue={t} className="input w-auto" /><button className="btn-ghost">Apply</button></form>}
      <div className="card overflow-x-auto p-0">{body}</div>
    </div>
  );
}
