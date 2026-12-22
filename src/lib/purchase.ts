import { db } from "./db";
import { effectiveRatePaise, purchaseUnits } from "./stock";
import { UserError } from "./errors";
import { financialYear } from "./time";

export type PurchaseLine = {
  productId: string; batchNo: string; expiry: Date; mrpPaise: number; ratePaise: number; qtyPacks: number; freePacks: number;
};

/** Records a distributor invoice and adds stock per batch. All-or-nothing. */
export async function recordPurchase(input: { supplierId: string; invoiceNo: string; date: Date; lines: PurchaseLine[] }) {
  if (!input.lines.length) throw new UserError("Add at least one item");
  return db.$transaction(async (tx) => {
    // Lock the supplier so the same invoice cannot be saved twice at once.
    await tx.$queryRaw`SELECT id FROM "Supplier" WHERE id = ${input.supplierId} FOR UPDATE`;
    const fy = financialYear(input.date);
    const dup = await tx.purchase.findFirst({
      where: { supplierId: input.supplierId, invoiceNo: { equals: input.invoiceNo, mode: "insensitive" }, date: { gte: fy.start, lte: fy.end } },
    });
    if (dup) throw new UserError(`Invoice ${input.invoiceNo} from this supplier is already entered`);
    const purchase = await tx.purchase.create({ data: { supplierId: input.supplierId, invoiceNo: input.invoiceNo, date: input.date } });
    let total = 0;
    for (const l of input.lines) {
      if (l.qtyPacks + l.freePacks <= 0) throw new UserError(`Quantity required for ${l.batchNo}`);
      const product = await tx.product.findUniqueOrThrow({ where: { id: l.productId } });
      const units = purchaseUnits(l.qtyPacks, l.freePacks, product.packSize);
      const cost = l.qtyPacks > 0 ? effectiveRatePaise(l.ratePaise, l.qtyPacks, l.freePacks) : 0;
      const batch = await tx.batch.upsert({
        where: { productId_batchNo_expiry: { productId: l.productId, batchNo: l.batchNo, expiry: l.expiry } },
        update: { qty: { increment: units }, mrpPaise: l.mrpPaise, purchasePaise: cost },
        create: { productId: l.productId, batchNo: l.batchNo, expiry: l.expiry, mrpPaise: l.mrpPaise, purchasePaise: cost, qty: units },
      });
      await tx.purchaseItem.create({
        data: { purchaseId: purchase.id, batchId: batch.id, qtyPacks: l.qtyPacks, freePacks: l.freePacks, ratePaise: l.ratePaise, gstRate: product.gstRate },
      });
      total += Math.round(l.ratePaise * l.qtyPacks * (1 + product.gstRate / 100));
    }
    return tx.purchase.update({ where: { id: purchase.id }, data: { totalPaise: total } });
  });
}
