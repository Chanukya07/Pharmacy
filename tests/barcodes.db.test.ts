// Database tests. Run with TEST_DATABASE_URL set to an empty, disposable, migrated database.
import { afterAll, describe, it, expect } from "vitest";

const url = process.env.TEST_DATABASE_URL;
if (url) process.env.DATABASE_URL = url;

describe.skipIf(!url)("barcode linking", async () => {
  if (!url) return;
  const { db } = await import("@/lib/db");
  const { findByBarcode, linkBarcode, unlinkBarcode } = await import("@/lib/barcodes");
  const { validGtin } = await import("@/lib/barcode");
  const stem = String(Date.now()).slice(-12);
  const ean = [..."0123456789"].map((c) => stem + c).find(validGtin)!;
  const a = await db.product.create({ data: { name: `bc-a-${stem}`, packSize: 10 } });
  const b = await db.product.create({ data: { name: `bc-b-${stem}`, packSize: 15 } });
  await db.batch.create({ data: { productId: a.id, batchNo: "B1", expiry: new Date("2099-01-01"), mrpPaise: 5000, purchasePaise: 3000, qty: 30 } });

  afterAll(async () => {
    await db.$disconnect();
  });

  it("finds a linked product from any GS1 spelling", async () => {
    expect(await findByBarcode(ean)).toEqual({ code: ean, unknown: true });
    await linkBarcode({ code: `010${ean}10LOT`, productId: a.id, units: 10, role: "STAFF" });
    const hit = await findByBarcode(`(01)0${ean}`);
    expect(hit).toMatchObject({ code: ean, units: 10, product: { id: a.id, inStock: 30 }, batches: [{ batchNo: "B1", qty: 30 }] });
  });

  it("never overwrites a link silently, and only the owner can change one", async () => {
    const relink = (role: "OWNER" | "STAFF", replaceProductId?: string) =>
      linkBarcode({ code: ean, productId: b.id, units: 15, role, replaceProductId });
    await linkBarcode({ code: ean, productId: a.id, units: 10, role: "STAFF" }); // same link again is fine
    await expect(relink("STAFF", a.id)).rejects.toThrow("Only the owner");
    await expect(relink("OWNER")).rejects.toThrow("already linked");
    await expect(relink("OWNER", b.id)).rejects.toThrow("already linked");
    await expect(linkBarcode({ code: ean, productId: a.id, units: 100, role: "STAFF" })).rejects.toThrow("Only the owner");
    expect((await db.barcode.findUniqueOrThrow({ where: { code: ean } })).productId).toBe(a.id);
    await relink("OWNER", a.id);
    expect(await db.barcode.findUniqueOrThrow({ where: { code: ean } })).toMatchObject({ productId: b.id, units: 15 });
  });

  it("lets only the owner unlink, and checks input", async () => {
    await expect(unlinkBarcode(ean, "STAFF")).rejects.toThrow("Only the owner");
    await unlinkBarcode(ean, "OWNER");
    expect(await findByBarcode(ean)).toMatchObject({ unknown: true });
    await expect(linkBarcode({ code: ean, productId: a.id, units: 0, role: "OWNER" })).rejects.toThrow("Units");
    await expect(linkBarcode({ code: "x", productId: a.id, units: 1, role: "OWNER" })).rejects.toThrow("not a product barcode");
    await db.product.update({ where: { id: b.id }, data: { active: false } });
    await expect(linkBarcode({ code: ean, productId: b.id, units: 1, role: "OWNER" })).rejects.toThrow("active product");
  });
});
