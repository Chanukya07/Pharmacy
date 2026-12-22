import { db } from "./db";
import { parseDate, parseExpiry, num, paise } from "./import";
import { tight } from "./productImport";
import { purchaseLineProblem, recordPurchase, type PurchaseLine } from "./purchase";

export type PurchaseImportResult = { invoices: number; lines: number; errors: string[] } | null;

/**
 * CSV/Excel columns: invoiceNo, supplier, date, product, strength, packSize, batchNo, expiry, mrp, rate, qty, free.
 * strength and packSize are only needed when two products share a name. An invoice with any bad row
 * is left out completely, so the corrected file can be uploaded again.
 */
export async function importPurchaseRows(rows: Record<string, string>[]): Promise<NonNullable<PurchaseImportResult>> {
  const errors: string[] = [];
  const bad = new Set<string>();
  const groups = new Map<string, { supplier: string; invoiceNo: string; date: Date; lines: PurchaseLine[] }>();
  for (const [i, r] of rows.entries()) {
    const key = `${(r.supplier ?? "").toLowerCase()}|${(r.invoiceno ?? "").toLowerCase()}`;
    const fail = (why: string) => { errors.push(`Row ${i + 2}: ${why}`); bad.add(key); };
    if (!r.batchno || !r.invoiceno || !r.supplier) { fail("invoiceNo, supplier and batchNo are required"); continue; }
    const named = r.product ? await db.product.findMany({ where: { name: { equals: r.product, mode: "insensitive" } } }) : [];
    const matches = named.filter((p) => (!r.strength || tight(p.strength) === tight(r.strength)) && (!r.packsize || p.packSize === num(r.packsize)));
    if (!matches.length) { fail(`product "${[r.product, r.strength].filter(Boolean).join(" ")}" not found`); continue; }
    if (matches.length > 1) { fail(`several products are called "${r.product}". Add strength and packSize columns.`); continue; }
    const expiry = parseExpiry(r.expiry ?? "");
    if (!expiry) { fail(`bad expiry "${r.expiry ?? ""}" (use MM/YY)`); continue; }
    const date = parseDate(r.date);
    if (!date) { fail(`bad date "${r.date}" (use DD/MM/YYYY)`); continue; }
    const line = { productId: matches[0].id, batchNo: r.batchno, expiry, mrpPaise: paise(r.mrp), ratePaise: r.rate ? paise(r.rate) : NaN, qtyPacks: num(r.qty), freePacks: num(r.free) };
    const problem = purchaseLineProblem(line);
    if (problem) { fail(problem); continue; }
    const g = groups.get(key) ?? { supplier: r.supplier, invoiceNo: r.invoiceno, date, lines: [] };
    g.lines.push(line);
    groups.set(key, g);
  }
  let invoices = 0, lines = 0;
  for (const [key, g] of groups) {
    if (bad.has(key)) continue;
    try {
      const sup = (await db.supplier.findFirst({ where: { name: { equals: g.supplier, mode: "insensitive" } } })) ?? (await db.supplier.create({ data: { name: g.supplier } }));
      await recordPurchase({ supplierId: sup.id, invoiceNo: g.invoiceNo, date: g.date, lines: g.lines });
      invoices++; lines += g.lines.length;
    } catch (e) { errors.push(`Invoice ${g.invoiceNo}: ${e instanceof Error ? e.message : e}`); }
  }
  const skipped = bad.size ? [`${bad.size} invoice(s) with errors were not saved at all. Fix the rows and upload again.`] : [];
  return { invoices, lines, errors: [...skipped, ...errors].slice(0, 20) };
}
