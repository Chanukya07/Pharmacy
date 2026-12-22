"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { db } from "@/lib/db";
import { requireUser } from "@/lib/auth";
import { recordPurchase, type PurchaseLine } from "@/lib/purchase";
import { parseExpiry, parseUpload } from "@/lib/import";
import { importPurchaseRows, type PurchaseImportResult } from "@/lib/purchaseImport";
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

export async function importPurchases(_: PurchaseImportResult, fd: FormData): Promise<PurchaseImportResult> {
  await requireUser();
  const file = fd.get("file") as File | null;
  if (!file || !file.size) return { invoices: 0, lines: 0, errors: ["Choose a file"] };
  let result: PurchaseImportResult;
  try {
    result = await importPurchaseRows(await parseUpload(file));
  } catch (e) {
    if (!(e instanceof UserError)) throw e;
    return { invoices: 0, lines: 0, errors: [e.message] };
  }
  revalidatePath("/purchases");
  return result;
}
