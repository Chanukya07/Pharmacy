import type { Prisma } from "@prisma/client";
import { db } from "./db";
import { UserError } from "./errors";
import { getSettings } from "./settings";
import { explain, forecast, isStillOnOrder, LOOKBACK_DAYS, ORDER_LAPSE_DAYS } from "./reorder";
import { istDay, startOfDay } from "./time";

export type Suggestion = {
  productId: string; name: string; packSize: number; packUnit: string;
  supplierId: string | null; packs: number; daysLeft: number; avgDaily: number; why: string;
};

/** Products that need ordering to last `days` days, most urgent first. */
export async function getSuggestions(days: number, tx: Prisma.TransactionClient = db, now = new Date()): Promise<Suggestion[]> {
  const settings = await tx.setting.findUnique({ where: { id: 1 } });
  const lowStockLevel = settings?.lowStockLevel ?? 10;
  const since = new Date(startOfDay(istDay(now)).getTime() - (LOOKBACK_DAYS - 1) * 86400000);
  // A day of slack; isStillOnOrder applies the exact cut-off.
  const orderedSince = new Date(now.getTime() - (ORDER_LAPSE_DAYS + 1) * 86400000);

  const [products, sold, firstBatch, orderLines] = await Promise.all([
    tx.product.findMany({ where: { active: true }, include: { batches: true }, orderBy: { name: "asc" } }),
    tx.saleItem.findMany({
      where: { sale: { date: { gte: since } } },
      select: { qty: true, batch: { select: { productId: true } }, returns: { select: { qty: true } } },
    }),
    tx.batch.groupBy({ by: ["productId"], _min: { createdAt: true } }),
    tx.purchaseOrderItem.findMany({
      where: { order: { status: { not: "CANCELLED" }, createdAt: { gte: orderedSince } } },
      include: { order: true },
    }),
  ]);
  // Purchases of every product, newest first: gives the usual distributor and the deliveries against open orders.
  const purchases = await tx.purchaseItem.findMany({
    select: { batch: { select: { productId: true } }, purchase: { select: { id: true, date: true, supplierId: true } } },
    orderBy: [{ purchase: { date: "desc" } }, { purchase: { id: "desc" } }],
  });

  const net = new Map<string, number>();
  for (const i of sold) {
    const left = i.qty - i.returns.reduce((a, r) => a + r.qty, 0);
    net.set(i.batch.productId, (net.get(i.batch.productId) ?? 0) + left);
  }
  const first = new Map(firstBatch.map((b) => [b.productId, b._min.createdAt]));
  const bought = new Map<string, { id: string; date: Date; supplierId: string }[]>();
  for (const p of purchases) {
    const list = bought.get(p.batch.productId);
    if (list) list.push(p.purchase);
    else bought.set(p.batch.productId, [p.purchase]);
  }

  const out: Suggestion[] = [];
  for (const p of products) {
    // Never stocked and no level set: it is only a catalogue entry, not something this shop carries.
    if (!p.batches.length && p.reorderLevel <= 0) continue;
    const history = bought.get(p.id) ?? [];
    const onOrder = orderLines
      .filter((l) => l.productId === p.id && isStillOnOrder(l.order.createdAt, history.filter((h) => h.supplierId === l.order.supplierId), now))
      .reduce((a, l) => a + l.qtyPacks * p.packSize, 0);
    const level = p.reorderLevel > 0 ? p.reorderLevel : lowStockLevel;
    const f = forecast({ days, soldUnits: net.get(p.id) ?? 0, firstSeen: first.get(p.id) ?? null, batches: p.batches, level, onOrder, packSize: p.packSize }, now);
    if (!f.packs) continue;
    out.push({
      productId: p.id, name: p.name, packSize: p.packSize, packUnit: p.packUnit, supplierId: history[0]?.supplierId ?? null,
      packs: f.packs, daysLeft: f.daysLeft, avgDaily: f.avgDaily, why: explain(f, level, onOrder),
    });
  }
  return out.sort((a, b) => a.daysLeft - b.daysLeft || a.name.localeCompare(b.name));
}

const validPacks = (n: number) => Number.isInteger(n) && n >= 1 && n <= 100000;

/** Saves the chosen suggestions as one draft per distributor. `supplierId` is used only for never-purchased products. */
export async function createDrafts(input: { userId: string; days: number; lines: { productId: string; qtyPacks: number; supplierId?: string }[] }) {
  if (!input.lines.length) throw new UserError("Tick at least one item");
  await getSettings(); // make sure the row to lock exists
  return db.$transaction(async (tx) => {
    // One draft creation at a time, so a double click cannot order the same stock twice.
    await tx.$queryRaw`SELECT id FROM "Setting" WHERE id = 1 FOR UPDATE`;
    const suggested = new Map((await getSuggestions(input.days, tx)).map((s) => [s.productId, s]));
    const bySupplier = new Map<string, { productId: string; suggestedPacks: number; qtyPacks: number }[]>();
    for (const l of input.lines) {
      const s = suggested.get(l.productId);
      if (!s) throw new UserError("The suggestions have changed. Reload the page and try again.");
      suggested.delete(l.productId);
      if (!validPacks(l.qtyPacks)) throw new UserError(`Enter a whole number of packs for ${s.name}`);
      const supplierId = s.supplierId ?? l.supplierId;
      if (!supplierId) throw new UserError(`Choose a distributor for ${s.name}`);
      const items = bySupplier.get(supplierId) ?? [];
      items.push({ productId: l.productId, suggestedPacks: s.packs, qtyPacks: l.qtyPacks });
      bySupplier.set(supplierId, items);
    }
    const ids: string[] = [];
    for (const [supplierId, items] of bySupplier) {
      if (!(await tx.supplier.findUnique({ where: { id: supplierId } }))) throw new UserError("Distributor not found");
      ids.push((await tx.purchaseOrder.create({ data: { supplierId, userId: input.userId, items: { create: items } } })).id);
    }
    return ids;
  });
}

export type OrderIntent = "save" | "approve" | "cancel";

/**
 * Edits, approves or cancels an order. Only drafts can be edited or approved; only the owner approves
 * or cancels an approved order. Stock is never touched.
 */
export async function changeOrder(input: {
  orderId: string; intent: OrderIntent; isOwner: boolean; note?: string;
  lines?: { itemId: string; qtyPacks: number; remove: boolean }[];
}) {
  return db.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM "PurchaseOrder" WHERE id = ${input.orderId} FOR UPDATE`;
    const order = await tx.purchaseOrder.findUnique({ where: { id: input.orderId }, include: { items: true } });
    if (!order) throw new UserError("Order not found");
    if (order.status === "CANCELLED") throw new UserError("This order is cancelled");
    if (input.intent === "cancel") {
      if (order.status === "APPROVED" && !input.isOwner) throw new UserError("Only the owner can cancel an approved order");
      return tx.purchaseOrder.update({ where: { id: order.id }, data: { status: "CANCELLED" } });
    }
    if (input.intent === "approve" && !input.isOwner) throw new UserError("Only the owner can approve orders");
    if (order.status !== "DRAFT") throw new UserError("This order is already approved");

    let left = order.items.length;
    for (const l of input.lines ?? []) {
      if (!order.items.some((i) => i.id === l.itemId)) throw new UserError("The order has changed. Reload the page.");
      if (l.remove) {
        await tx.purchaseOrderItem.delete({ where: { id: l.itemId } });
        left--;
      } else {
        if (!validPacks(l.qtyPacks)) throw new UserError("Enter a whole number of packs, or tick Remove");
        await tx.purchaseOrderItem.update({ where: { id: l.itemId }, data: { qtyPacks: l.qtyPacks } });
      }
    }
    if (!left) throw new UserError("An order needs at least one item. Cancel the order instead.");
    return tx.purchaseOrder.update({
      where: { id: order.id },
      data: { note: input.note?.trim().slice(0, 500), status: input.intent === "approve" ? "APPROVED" : "DRAFT" },
    });
  });
}
