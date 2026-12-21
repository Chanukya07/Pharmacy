"use server";
import { z } from "zod";
import { requireUser } from "@/lib/auth";
import { createSale, SaleError } from "@/lib/sale";

const schema = z.object({
  customerName: z.string().optional(), customerPhone: z.string().optional(), patientName: z.string().optional(),
  doctorName: z.string().optional(), doctorRegNo: z.string().optional(),
  payMode: z.enum(["CASH", "UPI", "CARD", "CREDIT"]), interState: z.boolean(),
  lines: z.array(z.object({ productId: z.string(), qty: z.number().int().positive(), discountPct: z.number().min(0).max(100), batchId: z.string().optional() })),
});

export async function submitSale(raw: unknown): Promise<{ id?: string; error?: string }> {
  const user = await requireUser();
  try {
    const sale = await createSale({ ...schema.parse(raw), userId: user.uid });
    return { id: sale.id };
  } catch (e) {
    if (e instanceof SaleError) return { error: e.message };
    if (e instanceof z.ZodError) return { error: "Please check the bill details" };
    throw e;
  }
}
