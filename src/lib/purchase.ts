import { db } from "./db";
import { purchaseUnits } from "./stock";
import { lockBatches, TX_OPTIONS } from "./lock";
import { UserError } from "./errors";
import { financialYear } from "./time";

export type PurchaseLine = {
  productId: string; batchNo: string; expiry: Date; mrpPaise: number; ratePaise: number; qtyPacks: number; freePacks: number;
};

/** What is wrong with a line's numbers, or null. Checked for typed and imported purchases alike. */
export function purchaseLineProblem(l: PurchaseLine): string | null {
  const whole = (n: number) => Number.isInteger(n) && n >= 0;
  if (!(Number.isInteger(l.mrpPaise) && l.mrpPaise > 0)) return "MRP must be more than 0";
  if (!whole(l.qtyPacks) || !whole(l.freePacks) || l.qtyPacks + l.freePacks <= 0) return "Qty and free must be whole packs, with at least one";
  if (!whole(l.ratePaise) || (l.qtyPacks > 0 && l.ratePaise === 0)) return "Rate must be more than 0";
  return null;
}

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
    await lockBatches(tx, input.lines.map((l) => l.productId));
    for (const l of input.lines) {
      const problem = purchaseLineProblem(l);
      if (problem) throw new UserError(`Batch ${l.batchNo}: ${problem}`);
      const product = await tx.product.findUniqueOrThrow({ where: { id: l.productId } });
      const units = purchaseUnits(l.qtyPacks, l.freePacks, product.packSize);
      const key = { productId_batchNo_expiry: { productId: l.productId, batchNo: l.batchNo, expiry: l.expiry } };
      const old = await tx.batch.findUnique({ where: key });
      const onHand = Math.max(old?.qty ?? 0, 0);
      // Cost is averaged over what is on the shelf and what arrives, free packs included.
      const cost = Math.round((onHand * (old?.purchasePaise ?? 0) + l.qtyPacks * product.packSize * l.ratePaise) / (onHand + units));
      // Strips already on the shelf must never be billed above their own MRP, so the lower one wins.
      const mrpPaise = old && onHand > 0 ? Math.min(old.mrpPaise, l.mrpPaise) : l.mrpPaise;
      const batch = await tx.batch.upsert({
        where: key,
        update: { qty: { increment: units }, mrpPaise, purchasePaise: cost },
        create: { productId: l.productId, batchNo: l.batchNo, expiry: l.expiry, mrpPaise, purchasePaise: cost, qty: units },
      });
      await tx.purchaseItem.create({
        data: { purchaseId: purchase.id, batchId: batch.id, qtyPacks: l.qtyPacks, freePacks: l.freePacks, ratePaise: l.ratePaise, gstRate: product.gstRate },
      });
      total += Math.round(l.ratePaise * l.qtyPacks * (1 + product.gstRate / 100));
    }
    return tx.purchase.update({ where: { id: purchase.id }, data: { totalPaise: total } });
  }, TX_OPTIONS);
}
