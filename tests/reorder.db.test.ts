// Database tests. Run with TEST_DATABASE_URL set to an empty, disposable, migrated database.
import { afterAll, describe, it, expect } from "vitest";

const url = process.env.TEST_DATABASE_URL;
if (url) process.env.DATABASE_URL = url;

describe.skipIf(!url)("reorder flow", async () => {
  if (!url) return;
  const { db } = await import("@/lib/db");
  const { createSale } = await import("@/lib/sale");
  const { createReturn } = await import("@/lib/returnSale");
  const { recordPurchase } = await import("@/lib/purchase");
  const { getSuggestions, createDrafts, changeOrder } = await import("@/lib/reorderData");
  const tag = `r${Date.now()}`;

  const user = await db.user.create({ data: { username: tag, name: tag, passwordHash: "x", role: "STAFF" } });
  const supplier = await db.supplier.create({ data: { name: tag } });
  const product = await db.product.create({ data: { name: tag, packSize: 10, reorderLevel: 20 } });
  const never = await db.product.create({ data: { name: `${tag}-new`, packSize: 10, reorderLevel: 30 } });
  const buy = (invoiceNo: string, qtyPacks: number) => recordPurchase({
    supplierId: supplier.id, invoiceNo, date: new Date(),
    lines: [{ productId: product.id, batchNo: invoiceNo, expiry: new Date("2099-01-01"), mrpPaise: 10000, ratePaise: 6000, qtyPacks, freePacks: 0 }],
  });
  const mine = async () => (await getSuggestions(14)).find((s) => s.productId === product.id);
  const stock = async () => (await db.batch.aggregate({ where: { productId: product.id }, _sum: { qty: true } }))._sum.qty;

  afterAll(() => db.$disconnect());

  it("drafts per distributor, does not suggest twice, and only the owner approves", async () => {
    await buy("P1", 10);
    const sale = await createSale({ userId: user.id, payMode: "CASH", interState: false, lines: [{ productId: product.id, qty: 80, discountPct: 0 }] });
    const item = await db.saleItem.findFirstOrThrow({ where: { saleId: sale.id } });
    await createReturn({ saleId: sale.id, userId: user.id, reason: "test", lines: [{ saleItemId: item.id, qty: 10 }] });

    // 70 net units over the 7-day minimum = 10/day; 30 on hand: 140 - 30 + 20 = 130 units.
    expect(await mine()).toMatchObject({ packs: 13, avgDaily: 10, supplierId: supplier.id });
    const unassigned = (await getSuggestions(14)).find((s) => s.productId === never.id);
    expect(unassigned).toMatchObject({ supplierId: null, packs: 3 });
    await expect(createDrafts({ userId: user.id, days: 14, lines: [{ productId: never.id, qtyPacks: 3 }] })).rejects.toThrow("Choose a distributor");

    const line = { productId: product.id, qtyPacks: 13 };
    const both = await Promise.allSettled([1, 2].map(() => createDrafts({ userId: user.id, days: 14, lines: [line] })));
    expect(both.map((r) => r.status).sort()).toEqual(["fulfilled", "rejected"]);
    expect(await mine()).toBeUndefined();

    const order = await db.purchaseOrder.findFirstOrThrow({ where: { supplierId: supplier.id }, include: { items: true } });
    const lines = [{ itemId: order.items[0].id, qtyPacks: 5, remove: false }];
    await expect(changeOrder({ orderId: order.id, intent: "approve", isOwner: false, lines })).rejects.toThrow("Only the owner");
    await expect(changeOrder({ orderId: order.id, intent: "save", isOwner: false, lines: [{ ...lines[0], remove: true }] })).rejects.toThrow("at least one item");
    await changeOrder({ orderId: order.id, intent: "approve", isOwner: true, lines });
    await expect(changeOrder({ orderId: order.id, intent: "save", isOwner: true, lines })).rejects.toThrow("already approved");
    await expect(changeOrder({ orderId: order.id, intent: "cancel", isOwner: false })).rejects.toThrow("Only the owner");
    expect(await mine()).toMatchObject({ packs: 8 });
    expect(await stock()).toBe(30);

    // The delivery closes the open line, so only real stock counts from here.
    await buy("P2", 5);
    expect(await mine()).toMatchObject({ packs: 8 }); // 140 - 80 + 20
    await changeOrder({ orderId: order.id, intent: "cancel", isOwner: true });
    expect(await mine()).toMatchObject({ packs: 8 });
  });
});
