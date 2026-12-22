"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { db } from "@/lib/db";
import { requireUser } from "@/lib/auth";
import { recordPurchase, type PurchaseLine } from "@/lib/purchase";
import { parseDate, parseExpiry, parseUpload, num, paise } from "@/lib/import";
import { attempt, UserError, type FormState } from "@/lib/errors";
import { istDay, startOfDay } from "@/lib/time";

export async function saveSupplier(_: FormState, fd: FormData): Promise<FormState> {
  await requireUser();
  return attempt(async () => {
    const d = z.object({ name: z.string().min(1), gstin: z.string().default(""), phone: z.string().default(""), stateCode: z.string().default("36") }).parse(Object.fromEntries(fd));
    await db.supplier.create({ data: d });
    revalidatePath("/purchases/new");
  });
}

const lineSchema = z.object({
  productId: z.string(), batchNo: z.string().min(1), expiry: z.string(), mrp: z.number().positive(),
  rate: z.number().min(0), qty: z.number().int().min(0), free: z.number().int().min(0),
});

export async function savePurchase(payload: { supplierId: string; invoiceNo: string; date: string; lines: unknown[] }): Promise<FormState> {
  await requireUser();
  const result = await attempt(async () => {
    const lines: PurchaseLine[] = payload.lines.map((raw) => {
      const l = lineSchema.parse(raw);
      const expiry = parseExpiry(l.expiry);
      if (!expiry) throw new UserError(`Bad expiry "${l.expiry}" (use MM/YY)`);
      return { productId: l.productId, batchNo: l.batchNo.trim(), expiry, mrpPaise: Math.round(l.mrp * 100), ratePaise: Math.round(l.rate * 100), qtyPacks: l.qty, freePacks: l.free };
    });
    if (!payload.supplierId || !payload.invoiceNo.trim()) throw new UserError("Supplier and invoice number are required");
    await recordPurchase({ supplierId: payload.supplierId, invoiceNo: payload.invoiceNo.trim(), date: startOfDay(payload.date || istDay()), lines });
  });
  if (result?.error) return result;
  revalidatePath("/purchases");
  redirect("/purchases");
}

export type PurchaseImportResult = { invoices: number; lines: number; errors: string[] } | null;

/** CSV/Excel columns: invoiceNo, supplier, date, product, batchNo, expiry, mrp, rate, qty, free */
export async function importPurchases(_: PurchaseImportResult, fd: FormData): Promise<PurchaseImportResult> {
  await requireUser();
  const file = fd.get("file") as File | null;
  if (!file || !file.size) return { invoices: 0, lines: 0, errors: ["Choose a file"] };
  const rows = await parseUpload(file);
  const errors: string[] = [];
  const groups = new Map<string, { supplier: string; invoiceNo: string; date: Date; lines: PurchaseLine[] }>();
  for (const [i, r] of rows.entries()) {
    const tag = `Row ${i + 2}`;
    const product = await db.product.findFirst({ where: { name: { equals: r.product, mode: "insensitive" } } });
    const expiry = parseExpiry(r.expiry ?? "");
    if (!product) { errors.push(`${tag}: product "${r.product}" not found`); continue; }
    if (!expiry) { errors.push(`${tag}: bad expiry "${r.expiry}"`); continue; }
    if (!r.batchno || !r.invoiceno || !r.supplier) { errors.push(`${tag}: invoiceNo, supplier and batchNo are required`); continue; }
    const key = `${r.supplier}|${r.invoiceno}`;
    const g = groups.get(key) ?? { supplier: r.supplier, invoiceNo: r.invoiceno, date: parseDate(r.date), lines: [] };
    g.lines.push({ productId: product.id, batchNo: r.batchno, expiry, mrpPaise: paise(r.mrp), ratePaise: paise(r.rate), qtyPacks: num(r.qty), freePacks: num(r.free) });
    groups.set(key, g);
  }
  let invoices = 0, lines = 0;
  for (const g of groups.values()) {
    try {
      const sup = (await db.supplier.findFirst({ where: { name: { equals: g.supplier, mode: "insensitive" } } })) ?? (await db.supplier.create({ data: { name: g.supplier } }));
      await recordPurchase({ supplierId: sup.id, invoiceNo: g.invoiceNo, date: g.date, lines: g.lines });
      invoices++; lines += g.lines.length;
    } catch (e) { errors.push(`Invoice ${g.invoiceNo}: ${e instanceof Error ? e.message : e}`); }
  }
  revalidatePath("/purchases");
  return { invoices, lines, errors: errors.slice(0, 20) };
}
