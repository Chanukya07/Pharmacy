import { Prisma } from "@prisma/client";

/**
 * Locks every batch of these products, always in id order. Bills, purchases and returns all take the
 * locks this way first, so two of them can never deadlock or work from a stale stock count.
 */
export async function lockBatches(tx: Prisma.TransactionClient, productIds: string[]) {
  if (productIds.length) await tx.$queryRaw`SELECT id FROM "Batch" WHERE "productId" IN (${Prisma.join(productIds)}) ORDER BY id FOR UPDATE`;
}

/** Room for a busy counter to wait its turn instead of failing. */
export const TX_OPTIONS = { maxWait: 10000, timeout: 15000 };
