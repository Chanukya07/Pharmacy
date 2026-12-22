// Database tests. Run with TEST_DATABASE_URL set to an empty, disposable, migrated database.
import { afterAll, describe, it, expect } from "vitest";

const url = process.env.TEST_DATABASE_URL;
if (url) process.env.DATABASE_URL = url;

describe.skipIf(!url)("sale, return and purchase flows", async () => {
  if (!url) return;
  const { db } = await import("@/lib/db");
  const { createSale } = await import("@/lib/sale");
  const { createReturn } = await import("@/lib/returnSale");
  const { recordPurchase } = await import("@/lib/purchase");
  const tag = `t${Date.now()}`;

  const user = await db.user.create({ data: { username: tag, name: tag, passwordHash: "x", role: "OWNER" } });
  const supplier = await db.supplier.create({ data: { name: tag } });
  const product = await db.product.create({ data: { name: tag, packSize: 10, gstRate: 5 } });
  const line = { productId: product.id, batchNo: "B1", expiry: new Date("2099-01-01"), mrpPaise: 10000, ratePaise: 6000, qtyPacks: 5, freePacks: 0 };
  const stock = async () => (await db.batch.findFirstOrThrow({ where: { productId: product.id } })).qty;
  const buy = (invoiceNo: string) => recordPurchase({ supplierId: supplier.id, invoiceNo, date: new Date(), lines: [line] });

  afterAll(() => db.$disconnect());

  it("rejects the same supplier invoice twice, in any letter case", async () => {
    await buy("INV-A");
    await expect(buy("inv-a")).rejects.toThrow("already entered");
    expect(await stock()).toBe(50);
  });

  it("returns restore stock and can never exceed what was sold", async () => {
    const sale = await createSale({ userId: user.id, payMode: "CASH", interState: false, lines: [{ productId: product.id, qty: 7, discountPct: 0 }] });
    const item = await db.saleItem.findFirstOrThrow({ where: { saleId: sale.id } });
    expect(await stock()).toBe(43);
    const back = (qty: number) => createReturn({ saleId: sale.id, userId: user.id, reason: "test", lines: [{ saleItemId: item.id, qty }] });
    const first = await back(3);
    expect(await stock()).toBe(46);
    await expect(back(5)).rejects.toThrow("can still be returned");
    const rest = await createReturn({ saleId: sale.id, userId: user.id, reason: "cancel" });
    expect(await stock()).toBe(50);
    expect(first.refundPaise + rest.refundPaise).toBe(sale.totalPaise);
    await expect(createReturn({ saleId: sale.id, userId: user.id, reason: "again" })).rejects.toThrow("already fully returned");
  });
});
