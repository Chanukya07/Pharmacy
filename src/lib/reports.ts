import { db } from "./db";
import { stockValuePaise } from "./stock";
import { endOfDay, fmtDate, istDay, startOfDay } from "./time";

/** Date range in Indian time; defaults to the current month. */
export const range = (from?: string, to?: string) => {
  const today = istDay();
  return { start: startOfDay(from || today.slice(0, 8) + "01"), end: endOfDay(to || today) };
};

const returnsIn = (start: Date, end: Date) =>
  db.saleReturn.findMany({
    where: { date: { gte: start, lte: end } },
    include: { sale: true, items: { include: { saleItem: { include: { batch: { include: { product: true } } } } } } },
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
    db.saleItem.findMany({ where: { sale: { date: { gte: start, lte: end } } }, include: { batch: { include: { product: true } } } }),
    returnsIn(start, end),
  ]);
  const m = new Map<string, { product: string; batchNo: string; qty: number; taxablePaise: number; costPaise: number }>();
  const add = (batch: (typeof items)[number]["batch"], batchId: string, qty: number, taxable: number, cost: number) => {
    const r = m.get(batchId) ?? { product: batch.product.name, batchNo: batch.batchNo, qty: 0, taxablePaise: 0, costPaise: 0 };
    r.qty += qty; r.taxablePaise += taxable; r.costPaise += cost;
    m.set(batchId, r);
  };
  for (const i of items) add(i.batch, i.batchId, i.qty, i.taxablePaise, i.costPaise);
  for (const x of returns) for (const i of x.items) add(i.saleItem.batch, i.saleItem.batchId, -i.qty, -i.taxablePaise, -i.costPaise);
  return [...m.values()].map((r) => ({ ...r, profitPaise: r.taxablePaise - r.costPaise })).sort((a, b) => b.profitPaise - a.profitPaise);
}

/** One row per bill line, plus negative rows for credit notes. */
export async function gstRows(start: Date, end: Date) {
  const [items, returns] = await Promise.all([
    db.saleItem.findMany({ where: { sale: { date: { gte: start, lte: end } } }, include: { sale: true, batch: { include: { product: true } } }, orderBy: { sale: { date: "asc" } } }),
    returnsIn(start, end),
  ]);
  const sold = items.map((i) => ({
    docType: "Invoice", docNo: i.sale.invoiceNo, date: i.sale.date, original: "", interState: i.sale.interState,
    hsn: i.batch.product.hsn, name: i.batch.product.name, qty: i.qty, gstRate: i.gstRate,
    taxablePaise: i.taxablePaise, igstPaise: i.igstPaise, cgstPaise: i.cgstPaise, sgstPaise: i.sgstPaise, totalPaise: i.totalPaise,
  }));
  const credited = returns.flatMap((r) => r.items.map((i) => ({
    docType: "Credit Note", docNo: r.creditNo, date: r.date, original: r.sale.invoiceNo, interState: r.sale.interState,
    hsn: i.saleItem.batch.product.hsn, name: i.saleItem.batch.product.name, qty: -i.qty, gstRate: i.saleItem.gstRate,
    taxablePaise: -i.taxablePaise, igstPaise: -i.igstPaise, cgstPaise: -i.cgstPaise, sgstPaise: -i.sgstPaise, totalPaise: -i.totalPaise,
  })));
  return [...sold, ...credited];
}

export async function valuation() {
  const batches = await db.batch.findMany({ where: { qty: { gt: 0 } }, include: { product: true } });
  const rows = batches.map((b) => ({
    product: b.product.name, batchNo: b.batchNo, qty: b.qty,
    costPaise: stockValuePaise(b.qty, b.purchasePaise, b.product.packSize),
    mrpPaise: stockValuePaise(b.qty, b.mrpPaise, b.product.packSize),
  }));
  return { rows, costPaise: rows.reduce((a, r) => a + r.costPaise, 0), mrpPaise: rows.reduce((a, r) => a + r.mrpPaise, 0) };
}

const q = (v: string | number) => `"${String(v).replace(/"/g, '""')}"`;
/** GSTR-1 style (B2C, line level with rate-wise values). Review before filing. */
export function gstr1Csv(rows: Awaited<ReturnType<typeof gstRows>>) {
  const head = ["Document Type", "Document No", "Date", "Original Invoice", "Supply Type", "HSN", "Description", "Qty", "Rate %", "Taxable Value", "IGST", "CGST", "SGST", "Line Value"];
  const money = (p: number) => (p / 100).toFixed(2);
  const lines = rows.map((r) => [
    r.docType, r.docNo, fmtDate(r.date), r.original, r.interState ? "Inter-State" : "Intra-State", r.hsn, r.name, r.qty, r.gstRate,
    money(r.taxablePaise), money(r.igstPaise), money(r.cgstPaise), money(r.sgstPaise), money(r.totalPaise),
  ].map(q).join(","));
  return [head.map(q).join(","), ...lines].join("\n");
}
