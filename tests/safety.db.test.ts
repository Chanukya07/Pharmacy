// Database tests. Run with TEST_DATABASE_URL set to an empty, disposable, migrated database.
import { afterAll, describe, expect, it } from "vitest";

const url = process.env.TEST_DATABASE_URL;
if (url) process.env.DATABASE_URL = url;

describe.skipIf(!url)("money, stock and import safety", async () => {
  if (!url) return;
  const { db } = await import("@/lib/db");
  const { createSale } = await import("@/lib/sale");
  const { recordPurchase } = await import("@/lib/purchase");
  const { importProductRows } = await import("@/lib/productImport");
  const { importPurchaseRows } = await import("@/lib/purchaseImport");
  const { LocalProvider } = await import("@/lib/drug/LocalProvider");
  const { quoteLine } = await import("@/lib/cart");
  const { invoiceTotals } = await import("@/lib/gst");

  const tag = `s${Date.now()}`;
  let n = 0;
  const user = await db.user.create({ data: { username: tag, name: tag, passwordHash: "x", role: "OWNER" } });
  const supplier = await db.supplier.create({ data: { name: tag } });
  const product = (over = {}) => db.product.create({ data: { name: `${tag}-${++n}`, packSize: 10, ...over } });
  const batch = (productId: string, over = {}) =>
    db.batch.create({ data: { productId, batchNo: "B", expiry: new Date("2099-01-31"), mrpPaise: 10000, purchasePaise: 6000, qty: 100, ...over } });
  const sell = (ids: string[], over = {}) =>
    createSale({ userId: user.id, payMode: "CASH", interState: false, lines: ids.map((productId) => ({ productId, qty: 1, discountPct: 0 })), ...over });
  const buy = (productId: string, over = {}) =>
    recordPurchase({ supplierId: supplier.id, invoiceNo: `${tag}-${++n}`, date: new Date(), lines: [{ productId, batchNo: "B", expiry: new Date("2099-01-31"), mrpPaise: 10000, ratePaise: 10000, qtyPacks: 10, freePacks: 0, ...over }] });

  afterAll(() => db.$disconnect());

  it("keeps cost averaged and never raises the MRP of stock on the shelf", async () => {
    const p = await product();
    await buy(p.id);
    await buy(p.id, { qtyPacks: 10, freePacks: 2, mrpPaise: 12000 });
    const read = () => db.batch.findFirstOrThrow({ where: { productId: p.id } });
    expect(await read()).toMatchObject({ qty: 220, purchasePaise: 9091, mrpPaise: 10000 });
    await buy(p.id, { qtyPacks: 0, freePacks: 1, ratePaise: 0 });
    expect(await read()).toMatchObject({ qty: 230, purchasePaise: 8696 });
    await expect(buy(p.id, { mrpPaise: 0 })).rejects.toThrow("MRP");
    await expect(buy(p.id, { ratePaise: 0 })).rejects.toThrow("Rate");
  });

  it("saves the total the screen shows, and refuses a stale one", async () => {
    const p = await product();
    await batch(p.id, { batchNo: "OLD", qty: 5, expiry: new Date("2098-01-31") });
    await batch(p.id, { batchNo: "NEW", mrpPaise: 13000 });
    const info = (await LocalProvider.getById(p.id))!;
    const shown = invoiceTotals(quoteLine({ p: info, packs: "2", loose: "0", disc: "0" }, false).parts!).totalPaise;
    const lines = [{ productId: p.id, qty: 20, discountPct: 0 }];
    await expect(sell([], { lines, expectedTotalPaise: shown - 100 })).rejects.toThrow("changed");
    expect((await sell([], { lines, expectedTotalPaise: shown })).totalPaise).toBe(shown);
  });

  it("bills a retried save once, and refuses a changed bill under the same id", async () => {
    const p = await product();
    await batch(p.id);
    const requestId = `${tag}-request-1`;
    const [a, b] = await Promise.all([sell([p.id], { requestId }), sell([p.id], { requestId })]);
    expect(b.id).toBe(a.id);
    expect((await db.batch.findFirstOrThrow({ where: { productId: p.id } })).qty).toBe(99);
    await expect(sell([], { requestId, lines: [{ productId: p.id, qty: 2, discountPct: 0 }] })).rejects.toThrow(a.invoiceNo);
  });

  it("never deadlocks two counters billing in opposite order", async () => {
    const a = await product(), b = await product();
    await batch(a.id);
    await batch(b.id);
    const bills = await Promise.all(Array.from({ length: 20 }, (_, i) => sell(i % 2 ? [a.id, b.id] : [b.id, a.id])));
    expect(bills).toHaveLength(20);
  });

  it("leaves unlisted product fields alone on import", async () => {
    const p = await product({ schedule: "H1", salt: "alprazolam", gstRate: 18, hsn: "3003" });
    const r = await importProductRows([{ name: p.name, reorderlevel: "7", schedule: "", salt: "" }], "OWNER");
    expect(r).toMatchObject({ updated: 1, errors: [] });
    expect(await db.product.findUniqueOrThrow({ where: { id: p.id } })).toMatchObject({ schedule: "H1", salt: "alprazolam", gstRate: 18, hsn: "3003", reorderLevel: 7 });
    const bad = await importProductRows([{ name: `${tag}-new`, packsize: "10x10" }, { name: `${tag}-new2` }], "OWNER");
    expect(bad.errors).toHaveLength(1);
    expect((await db.product.findFirstOrThrow({ where: { name: `${tag}-new2` } })).gstRate).toBe(5);
  });

  it("imports a purchase onto the right strength, or not at all", async () => {
    const name = `${tag}-dolo`;
    const weak = await db.product.create({ data: { name, strength: "500mg" } });
    const strong = await db.product.create({ data: { name, strength: "650mg", packSize: 15 } });
    const row = { supplier: tag, invoiceno: `${tag}-imp`, product: name, batchno: "Z", expiry: "Mar-28", mrp: "100", rate: "60", qty: "2" };
    const failed = await importPurchaseRows([{ ...row, strength: "650 mg" }, { ...row, strength: "650mg", rate: "abc" }]);
    expect(failed.invoices).toBe(0);
    expect((await importPurchaseRows([row])).errors.join()).toContain("several products");
    expect(await importPurchaseRows([{ ...row, strength: "650 mg" }])).toMatchObject({ invoices: 1, errors: [] });
    expect((await db.batch.findFirstOrThrow({ where: { productId: strong.id } })).qty).toBe(30);
    expect(await db.batch.count({ where: { productId: weak.id } })).toBe(0);
  });
});

describe.skipIf(!url)("staff limits", async () => {
  if (!url) return;
  const { db } = await import("@/lib/db");
  const { importProductRows } = await import("@/lib/productImport");
  const { returnStock } = await import("@/lib/supplierReturn");
  const tag = `p${Date.now()}`;

  it("stops staff changing a drug's schedule or GST", async () => {
    const p = await db.product.create({ data: { name: tag, schedule: "H1" } });
    for (const change of [{ schedule: "NONE" }, { gst: "18" }] as Record<string, string>[])
      expect((await importProductRows([{ name: tag, ...change }], "STAFF")).errors.join()).toContain("Only the owner");
    expect((await importProductRows([{ name: tag, reorderlevel: "3" }], "STAFF")).updated).toBe(1);
    expect((await db.product.findUniqueOrThrow({ where: { id: p.id } })).schedule).toBe("H1");
  });

  it("lets only the owner return stock, and records who did", async () => {
    const user = await db.user.create({ data: { username: tag, name: tag, passwordHash: "x", role: "OWNER" } });
    const supplier = await db.supplier.create({ data: { name: tag } });
    const product = await db.product.create({ data: { name: `${tag}-r` } });
    const batch = await db.batch.create({ data: { productId: product.id, batchNo: "R", expiry: new Date("2099-01-31"), mrpPaise: 100, purchasePaise: 50, qty: 10 } });
    const input = { batchId: batch.id, supplierId: supplier.id, qty: 4, note: "", userId: user.id };
    await expect(returnStock({ ...input, role: "STAFF" })).rejects.toThrow("Only the owner");
    await returnStock({ ...input, role: "OWNER" });
    expect((await db.batch.findUniqueOrThrow({ where: { id: batch.id } })).qty).toBe(6);
    expect((await db.supplierReturn.findFirstOrThrow({ where: { supplierId: supplier.id } })).userId).toBe(user.id);
  });
});
