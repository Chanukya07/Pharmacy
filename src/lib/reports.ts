import { db } from "./db";
import { stockValuePaise } from "./stock";

export const range = (from?: string, to?: string) => {
  const start = from ? new Date(from) : new Date(new Date().getFullYear(), new Date().getMonth(), 1);
  const end = to ? new Date(to + "T23:59:59.999") : new Date();
  return { start, end };
};

export async function dailySales(start: Date, end: Date) {
  const sales = await db.sale.findMany({ where: { date: { gte: start, lte: end } }, orderBy: { date: "asc" } });
  const m = new Map<string, { day: string; bills: number; totalPaise: number; cash: number; upi: number; card: number; credit: number }>();
  for (const s of sales) {
    const day = s.date.toLocaleDateString("en-CA");
    const r = m.get(day) ?? { day, bills: 0, totalPaise: 0, cash: 0, upi: 0, card: 0, credit: 0 };
    r.bills++; r.totalPaise += s.totalPaise;
    r[s.payMode.toLowerCase() as "cash" | "upi" | "card" | "credit"] += s.totalPaise;
    m.set(day, r);
  }
  return [...m.values()];
}

/** Profit = taxable value − purchase cost (both exclude GST). */
export async function profitByBatch(start: Date, end: Date) {
  const items = await db.saleItem.findMany({ where: { sale: { date: { gte: start, lte: end } } }, include: { batch: { include: { product: true } } } });
  const m = new Map<string, { product: string; batchNo: string; qty: number; taxablePaise: number; costPaise: number }>();
  for (const i of items) {
    const r = m.get(i.batchId) ?? { product: i.batch.product.name, batchNo: i.batch.batchNo, qty: 0, taxablePaise: 0, costPaise: 0 };
    r.qty += i.qty; r.taxablePaise += i.taxablePaise; r.costPaise += i.costPaise;
    m.set(i.batchId, r);
  }
  return [...m.values()].map((r) => ({ ...r, profitPaise: r.taxablePaise - r.costPaise })).sort((a, b) => b.profitPaise - a.profitPaise);
}

export async function gstRows(start: Date, end: Date) {
  return db.saleItem.findMany({ where: { sale: { date: { gte: start, lte: end } } }, include: { sale: true, batch: { include: { product: true } } }, orderBy: { sale: { date: "asc" } } });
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
/** GSTR-1 style (B2C, invoice-line level with rate-wise values). Review before filing. */
export function gstr1Csv(items: Awaited<ReturnType<typeof gstRows>>) {
  const head = ["Invoice No", "Invoice Date", "Supply Type", "HSN", "Description", "Qty", "Rate %", "Taxable Value", "IGST", "CGST", "SGST", "Invoice Value"];
  const lines = items.map((i) => [
    i.sale.invoiceNo, i.sale.date.toLocaleDateString("en-GB"), i.sale.interState ? "Inter-State" : "Intra-State", i.batch.product.hsn, i.batch.product.name, i.qty, i.gstRate,
    (i.taxablePaise / 100).toFixed(2), (i.igstPaise / 100).toFixed(2), (i.cgstPaise / 100).toFixed(2), (i.sgstPaise / 100).toFixed(2), (i.totalPaise / 100).toFixed(2),
  ].map(q).join(","));
  return [head.map(q).join(","), ...lines].join("\n");
}
