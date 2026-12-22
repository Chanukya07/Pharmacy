// GSTR-1 figures laid out table by table. Pure: the database rows come from reports.ts.
import type { GstRow } from "./reports";

/** Inter-state invoices to unregistered buyers above this are listed one by one (B2CL). */
export const B2CL_LIMIT_PAISE = 100_000_00;

export type Sheet = { name: string; rows: (string | number)[][] };
type Money = { taxablePaise: number; igstPaise: number; cgstPaise: number; sgstPaise: number; totalPaise: number };

const rs = (p: number) => Math.round(p) / 100;
const blank = (): Money & { qty: number } => ({ qty: 0, taxablePaise: 0, igstPaise: 0, cgstPaise: 0, sgstPaise: 0, totalPaise: 0 });
const tax = (m: Money) => [rs(m.taxablePaise), rs(m.igstPaise), rs(m.cgstPaise), rs(m.sgstPaise)];
const TAX_HEAD = ["Taxable value", "IGST", "CGST", "SGST"];

function group(rows: GstRow[], keyOf: (r: GstRow) => (string | number)[]) {
  const m = new Map<string, { key: (string | number)[]; sum: ReturnType<typeof blank> }>();
  for (const r of rows) {
    const key = keyOf(r), id = JSON.stringify(key);
    const g = m.get(id) ?? { key, sum: blank() };
    for (const k of Object.keys(g.sum) as (keyof typeof g.sum)[]) g.sum[k] += r[k];
    m.set(id, g);
  }
  return [...m.values()].sort((a, b) => JSON.stringify(a.key).localeCompare(JSON.stringify(b.key)));
}

export function gstr1Sheets(rows: GstRow[]): Sheet[] {
  const registered = (r: GstRow) => !!r.gstin;
  const large = (r: GstRow) => !r.gstin && r.interState && r.invoiceTotalPaise > B2CL_LIMIT_PAISE;
  const taxed = rows.filter((r) => r.gstRate > 0);
  const sold = taxed.filter((r) => r.docType === "Invoice");
  const list = (name: string, head: string[], data: GstRow[], keyOf: (r: GstRow) => (string | number)[]): Sheet =>
    ({ name, rows: [[...head, ...TAX_HEAD], ...group(data, keyOf).map((g) => [...g.key, ...tax(g.sum)])] });
  const invoice = (r: GstRow) => [r.docNo, r.day, rs(r.invoiceTotalPaise), r.placeOfSupply, r.gstRate];
  const invoiceHead = ["Invoice no", "Date", "Invoice value", "Place of supply", "Rate %"];

  const series = (type: string, label: string) => {
    const nos = [...new Set(rows.filter((r) => r.docType === type).map((r) => r.docNo))].sort((a, b) => a.length - b.length || a.localeCompare(b));
    return [label, nos[0] ?? "", nos.at(-1) ?? "", nos.length, 0];
  };

  return [
    list("b2b", ["GSTIN", ...invoiceHead], sold.filter(registered), (r) => [r.gstin, ...invoice(r)]),
    list("b2cl", invoiceHead, sold.filter(large), invoice),
    // Small sales to unregistered buyers, net of their credit notes.
    list("b2cs", ["Place of supply", "Rate %"], taxed.filter((r) => !registered(r) && !large(r)), (r) => [r.placeOfSupply, r.gstRate]),
    list("cdnr", ["GSTIN", "Credit note no", "Date", "Original invoice", "Place of supply", "Rate %"], taxed.filter((r) => r.docType === "Credit Note" && (registered(r) || large(r))),
      (r) => [r.gstin || "Unregistered", r.docNo, r.day, r.original, r.placeOfSupply, r.gstRate]),
    {
      name: "hsn",
      rows: [["HSN", "UQC", "Rate %", "Total quantity", "Total value", ...TAX_HEAD],
        ...group(rows, (r) => [r.hsn, "NOS", r.gstRate]).map((g) => [...g.key, g.sum.qty, rs(g.sum.totalPaise), ...tax(g.sum)])],
    },
    {
      name: "nil",
      rows: [["Supply", "Nil rated / exempt value"], ...group(rows.filter((r) => r.gstRate === 0), (r) => [r.interState ? "Inter-state" : "Intra-state"]).map((g) => [...g.key, rs(g.sum.totalPaise)])],
    },
    { name: "docs", rows: [["Document", "From", "To", "Total", "Cancelled"], series("Invoice", "Invoices for outward supply"), series("Credit Note", "Credit notes")] },
  ];
}
