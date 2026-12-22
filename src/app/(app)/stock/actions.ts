"use server";
import { revalidatePath } from "next/cache";
import { db } from "@/lib/db";
import { requireOwner, requireUser } from "@/lib/auth";
import { adjustStock } from "@/lib/adjust";
import { attempt, UserError, type FormState } from "@/lib/errors";

/** Return stock of a batch to a supplier (e.g. expired). Removes the quantity from stock. */
export async function returnToSupplier(_: FormState, fd: FormData): Promise<FormState> {
  await requireUser();
  return attempt(async () => {
    const batchId = String(fd.get("batchId"));
    const supplierId = String(fd.get("supplierId"));
    const qty = Number(fd.get("qty"));
    if (!supplierId || !Number.isInteger(qty) || qty <= 0) throw new UserError("Choose a supplier and a valid quantity");
    await db.$transaction(async (tx) => {
      const dec = await tx.batch.updateMany({ where: { id: batchId, qty: { gte: qty } }, data: { qty: { decrement: qty } } });
      if (dec.count !== 1) throw new UserError("Not enough stock in this batch");
      await tx.supplierReturn.create({ data: { supplierId, note: String(fd.get("note") ?? ""), items: { create: { batchId, qty } } } });
    });
    revalidatePath("/stock");
  });
}

export async function correctStock(_: FormState, fd: FormData): Promise<FormState> {
  const user = await requireOwner();
  return attempt(async () => {
    const counted = String(fd.get("qty") ?? "").trim();
    await adjustStock({
      batchId: String(fd.get("batchId")), userId: user.uid, expectedQty: Number(fd.get("expected")),
      newQty: counted === "" ? NaN : Number(counted), reason: String(fd.get("reason") ?? ""),
    });
    revalidatePath("/stock");
  });
}
