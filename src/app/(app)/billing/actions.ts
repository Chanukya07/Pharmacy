"use server";
import { z } from "zod";
import { requireUser } from "@/lib/auth";
import { AlreadySavedError, createSale, PriceChangedError, SaleError } from "@/lib/sale";

const schema = z.object({
  customerName: z.string().optional(), customerPhone: z.string().optional(), patientName: z.string().optional(),
  doctorName: z.string().optional(), doctorRegNo: z.string().optional(), doctorAddress: z.string().optional(),
  customerGstin: z.string().optional(), customerState: z.string().optional(),
  payMode: z.enum(["CASH", "UPI", "CARD", "CREDIT"]), interState: z.boolean(),
  lines: z.array(z.object({ productId: z.string(), qty: z.number().int().positive(), discountPct: z.number().min(0).max(100), batchId: z.string().optional() })),
  requestId: z.string().min(16).max(64), expectedTotalPaise: z.number().int(),
});

export async function submitSale(raw: unknown): Promise<{ id?: string; error?: string; savedId?: string; stale?: boolean }> {
  const user = await requireUser();
  try {
    const sale = await createSale({ ...schema.parse(raw), userId: user.uid });
    return { id: sale.id };
  } catch (e) {
    if (e instanceof AlreadySavedError) return { error: e.message, savedId: e.saleId };
    if (e instanceof SaleError) return { error: e.message, stale: e instanceof PriceChangedError };
    if (e instanceof z.ZodError) return { error: "Please check the bill details" };
    throw e;
  }
}
