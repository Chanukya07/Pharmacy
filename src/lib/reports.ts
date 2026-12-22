import { db } from "./db";
import { stockValuePaise } from "./stock";
import { toCsv } from "./reorder";
import { endOfDay, fmtDate, istDay, startOfDay } from "./time";

/** Date range in Indian time; defaults to the current month. A date that makes no sense is ignored. */
export const range = (from?: string, to?: string) => {
  const today = istDay();
  const ok = (d?: string) => (d && /^\d{4}-\d{2}-\d{2}$/.test(d) && !isNaN(+startOfDay(d)) ? d : undefined);
  return { start: startOfDay(ok(from) || today.slice(0, 8) + "01"), end: endOfDay(ok(to) || today) };
};

const returnsIn = (start: Date, end: Date) =>
  db.saleReturn.findMany({
    where: { date: { gte: start, lte: end } },
    include: { sale: true, items: { include: { saleItem: true } } },
    orderBy: { date: "asc" },
  });

/** Net sales per day: bills made that day, less refunds given that day. */
export async function dailySales(start: Date, end: Date) {
  const [sales, returns] = await Promise.all([db.sale.findMany({ where: { date: { gte: start, lte: end } } }), returnsIn(start, end)]);
  const m = new Map<string, { day: string; bills: number; returnsPaise: number; totalPaise: number; cash: number; upi: number; card: number; credit: number }>();
  const row = (d: Date) => {
    const day = istDay(d);
    const r = m.get(day) ?? { day, bills: 0, returnsPaise: 0, totalPaise: 0, cash: 0, upi: 0, card: 0, credit: 0 };
    m.set(day, r);
    return r;
  };
  const mode = (p: string) => p.toLowerCase() as "cash" | "upi" | "card" | "credit";
  for (const s of sales) {
    const r = row(s.date);
    r.bills++; r.totalPaise += s.totalPaise; r[mode(s.payMode)] += s.totalPaise;
  }
  for (const x of returns) {
    const r = row(x.date);
    r.returnsPaise += x.refundPaise; r.totalPaise -= x.refundPaise; r[mode(x.sale.payMode)] -= x.refundPaise;
  }
  return [...m.values()].sort((a, b) => a.day.localeCompare(b.day));
}

/** Profit = taxable value − purchase cost (both exclude GST), net of returns. */
export async function profitByBatch(start: Date, end: Date) {
  const [items, returns] = await Promise.all([
    db.saleItem.findMany({ where: { sale: { date: { gte: start, lte: end } } }, include: { batch: true } }),
    returnsIn(start, end),
  ]);
  const m = new Map<string, { product: string; batchNo: string; qty: number; taxablePaise: number; costPaise: number }>();
  const batchNos = new Map((await db.batch.findMany({ where: { id: { in: returns.flatMap((x) => x.items.map((i) => i.saleItem.batchId)) } } })).map((b) => [b.id, b.batchNo]));
  const add = (product: string, batchNo: string, batchId: string, qty: number, taxable: number, cost: number) => {
    const r = m.get(batchId) ?? { product, batchNo, qty: 0, taxablePaise: 0, costPaise: 0 };
    r.qty += qty; r.taxablePaise += taxable; r.costPaise += cost;
    m.set(batchId, r);
  };
  for (const i of items) add(i.productName, i.batch.batchNo, i.batchId, i.qty, i.taxablePaise, i.costPaise);
  for (const x of returns) for (const i of x.items) add(i.saleItem.productName, batchNos.get(i.saleItem.batchId) ?? "", i.saleItem.batchId, -i.qty, -i.taxablePaise, -i.costPaise);
  return [...m.values()].map((r) => ({ ...r, profitPaise: r.taxablePaise - r.costPaise })).sort((a, b) => b.profitPaise - a.profitPaise);
}

/** One row per bill line, plus negative rows for credit notes. Product details are as they were when sold. */
export async function gstRows(start: Date, end: Date) {
  const [items, returns] = await Promise.all([
    db.saleItem.findMany({ where: { sale: { date: { gte: start, lte: end } } }, include: { sale: true }, orderBy: { sale: { date: "asc" } } }),
    returnsIn(start, end),
  ]);
  const about = (sale: (typeof items)[number]["sale"]) => ({
    interState: sale.interState, gstin: sale.customerGstin, placeOfSupply: sale.placeOfSupply || (sale.interState ? "" : "Home state"), invoiceTotalPaise: sale.totalPaise,
  });
  const sold = items.map((i) => ({
    docType: "Invoice", docNo: i.sale.invoiceNo, date: i.sale.date, day: fmtDate(i.sale.date), original: "", ...about(i.sale),
    hsn: i.hsn, name: i.productName, qty: i.qty, gstRate: i.gstRate,
    taxablePaise: i.taxablePaise, igstPaise: i.igstPaise, cgstPaise: i.cgstPaise, sgstPaise: i.sgstPaise, totalPaise: i.totalPaise,
  }));
  const credited = returns.flatMap((r) => r.items.map((i) => ({
    docType: "Credit Note", docNo: r.creditNo, date: r.date, day: fmtDate(r.date), original: r.sale.invoiceNo, ...about(r.sale),
    hsn: i.saleItem.hsn, name: i.saleItem.productName, qty: -i.qty, gstRate: i.saleItem.gstRate,
    taxablePaise: -i.taxablePaise, igstPaise: -i.igstPaise, cgstPaise: -i.cgstPaise, sgstPaise: -i.sgstPaise, totalPaise: -i.totalPaise,
  })));
  return [...sold, ...credited];
}
export type GstRow = Awaited<ReturnType<typeof gstRows>>[number];

export async function valuation() {
  const batches = await db.batch.findMany({ where: { qty: { gt: 0 } }, include: { product: true } });
  const rows = batches.map((b) => ({
    product: b.product.name, batchNo: b.batchNo, qty: b.qty,
    costPaise: stockValuePaise(b.qty, b.purchasePaise, b.product.packSize),
    mrpPaise: stockValuePaise(b.qty, b.mrpPaise, b.product.packSize),
  }));
  return { rows, costPaise: rows.reduce((a, r) => a + r.costPaise, 0), mrpPaise: rows.reduce((a, r) => a + r.mrpPaise, 0) };
}

/** One row per bill line with its rate-wise values. Text that a spreadsheet could run as a formula is defused. */
export function gstr1Csv(rows: GstRow[]) {
  const head = ["Document Type", "Document No", "Date", "Original Invoice", "Supply Type", "GSTIN", "Place of supply", "HSN", "Description", "Qty", "Rate %", "Taxable Value", "IGST", "CGST", "SGST", "Line Value"];
  return toCsv([head, ...rows.map((r) => [
    r.docType, r.docNo, r.day, r.original, r.interState ? "Inter-State" : "Intra-State", r.gstin, r.placeOfSupply, r.hsn, r.name, r.qty, r.gstRate,
    r.taxablePaise / 100, r.igstPaise / 100, r.cgstPaise / 100, r.sgstPaise / 100, r.totalPaise / 100,
  ])]);
}
