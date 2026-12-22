import { db } from "./db";
import { UserError } from "./errors";

/**
 * Sets a batch to the counted quantity and records the change. `expectedQty` is what the person saw:
 * if a sale moved stock in the meantime, the correction is refused instead of overwriting it.
 */
export async function adjustStock(input: { batchId: string; userId: string; expectedQty: number; newQty: number; reason: string }) {
  const { batchId, userId, expectedQty, newQty } = input;
  const reason = input.reason.trim();
  if (!Number.isInteger(newQty) || newQty < 0) throw new UserError("Counted quantity must be 0 or more");
  if (!reason) throw new UserError("Give a reason for the correction");
  if (newQty === expectedQty) throw new UserError("The counted quantity is the same as the current stock");
  await db.$transaction(async (tx) => {
    const done = await tx.batch.updateMany({ where: { id: batchId, qty: expectedQty }, data: { qty: newQty } });
    if (done.count !== 1) throw new UserError("Stock changed while you were counting. Reload and try again.");
    await tx.stockAdjustment.create({ data: { batchId, userId, oldQty: expectedQty, newQty, reason } });
  });
}
