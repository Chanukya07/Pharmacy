import { db } from "./db";
import { refundAmount, returnShare } from "./returns";
import { UserError } from "./errors";
import { lockBatches, TX_OPTIONS } from "./lock";

/** Returns items from a bill: restores batch stock and records a credit note. Omit lines to cancel the bill. */
export async function createReturn(input: { saleId: string; userId: string; reason: string; lines?: { saleItemId: string; qty: number }[] }) {
  if (!input.reason.trim()) throw new UserError("Give a reason for the return");
  return db.$transaction(async (tx) => {
    // Lock the bill so two returns cannot both take the same quantity.
    await tx.$queryRaw`SELECT id FROM "Sale" WHERE id = ${input.saleId} FOR UPDATE`;
    const sale = await tx.sale.findUnique({ where: { id: input.saleId }, include: { items: { include: { returns: true } }, returns: true } });
    if (!sale) throw new UserError("Bill not found");
    const batches = await tx.batch.findMany({ where: { id: { in: sale.items.map((i) => i.batchId) } }, select: { productId: true } });
    await lockBatches(tx, batches.map((b) => b.productId));

    const done = (i: (typeof sale.items)[number]) => i.returns.reduce((a, r) => a + r.qty, 0);
    const wanted = input.lines ?? sale.items.map((i) => ({ saleItemId: i.id, qty: i.qty - done(i) }));
    const lines = wanted.filter((l) => l.qty > 0);
    if (!lines.length) throw new UserError(input.lines ? "Enter a quantity to return" : "This bill is already fully returned");
    if (new Set(lines.map((l) => l.saleItemId)).size !== lines.length) throw new UserError("Each line can be listed only once");

    const items = [];
    for (const l of lines) {
      const sold = sale.items.find((i) => i.id === l.saleItemId);
      if (!sold) throw new UserError("Item is not on this bill");
      if (!Number.isInteger(l.qty) || done(sold) + l.qty > sold.qty) throw new UserError(`Only ${sold.qty - done(sold)} units can still be returned`);
      items.push({ saleItemId: sold.id, qty: l.qty, ...returnShare(sold, done(sold), l.qty) });
      await tx.batch.update({ where: { id: sold.batchId }, data: { qty: { increment: l.qty } } });
    }

    const completes = sale.items.every((i) => done(i) + (lines.find((l) => l.saleItemId === i.id)?.qty ?? 0) === i.qty);
    const refundPaise = refundAmount(sale.totalPaise, sale.returns.reduce((a, r) => a + r.refundPaise, 0), items.reduce((a, i) => a + i.totalPaise, 0), completes);
    return tx.saleReturn.create({
      data: {
        creditNo: `CN-${sale.invoiceNo}-${sale.returns.length + 1}`, saleId: sale.id, userId: input.userId,
        reason: input.reason.trim(), refundPaise, items: { create: items },
      },
    });
  }, TX_OPTIONS);
}
