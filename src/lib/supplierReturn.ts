import type { Role } from "@prisma/client";
import { db } from "./db";
import { UserError } from "./errors";

/** Sends stock of a batch back to a supplier. Owner only, and recorded with who did it. */
export async function returnStock(input: { batchId: string; supplierId: string; qty: number; note: string; userId: string; role: Role }) {
  const { batchId, supplierId, qty, note, userId } = input;
  if (input.role !== "OWNER") throw new UserError("Only the owner can return stock to a supplier");
  if (!supplierId || !Number.isInteger(qty) || qty <= 0) throw new UserError("Choose a supplier and a valid quantity");
  await db.$transaction(async (tx) => {
    const dec = await tx.batch.updateMany({ where: { id: batchId, qty: { gte: qty } }, data: { qty: { decrement: qty } } });
    if (dec.count !== 1) throw new UserError("Not enough stock in this batch");
    await tx.supplierReturn.create({ data: { supplierId, userId, note, items: { create: { batchId, qty } } } });
  });
}
