"use server";
import { revalidatePath } from "next/cache";
import { db } from "@/lib/db";
import { requireUser } from "@/lib/auth";

/** Return stock of a batch to a supplier (e.g. expired). Removes the quantity from stock. */
export async function returnToSupplier(fd: FormData) {
  await requireUser();
  const batchId = String(fd.get("batchId"));
  const supplierId = String(fd.get("supplierId"));
  const qty = Number(fd.get("qty"));
  if (!supplierId || !Number.isInteger(qty) || qty <= 0) throw new Error("Choose a supplier and a valid quantity");
  await db.$transaction(async (tx) => {
    const dec = await tx.batch.updateMany({ where: { id: batchId, qty: { gte: qty } }, data: { qty: { decrement: qty } } });
    if (dec.count !== 1) throw new Error("Not enough stock in this batch");
    await tx.supplierReturn.create({ data: { supplierId, note: String(fd.get("note") ?? ""), items: { create: { batchId, qty } } } });
  });
  revalidatePath("/stock");
}
