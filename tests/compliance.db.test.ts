// Database tests. Run with TEST_DATABASE_URL set to an empty, disposable, migrated database.
import { afterAll, describe, expect, it } from "vitest";

const url = process.env.TEST_DATABASE_URL;
if (url) process.env.DATABASE_URL = url;

describe.skipIf(!url)("bills as sold", async () => {
  if (!url) return;
  const { db } = await import("@/lib/db");
  const { createSale } = await import("@/lib/sale");
  const { getInvoice } = await import("@/lib/invoice");
  const { gstRows, range } = await import("@/lib/reports");

  const tag = `c${Date.now()}`;
  const user = await db.user.create({ data: { username: tag, name: tag, passwordHash: "x", role: "OWNER" } });
  const make = async (name: string, over = {}) => {
    const p = await db.product.create({ data: { name: `${tag}-${name}`, packSize: 10, hsn: "3004", gstRate: 12, ...over } });
    await db.batch.create({ data: { productId: p.id, batchNo: "B", expiry: new Date("2099-01-31"), mrpPaise: 10000, purchasePaise: 6000, qty: 100 } });
    return p;
  };
  const sell = (productId: string, over = {}) =>
    createSale({ userId: user.id, payMode: "CASH", interState: false, lines: [{ productId, qty: 1, discountPct: 0 }], ...over });

  afterAll(() => db.$disconnect());

  it("keeps an old bill and the GST figures when the product is edited", async () => {
    const p = await make("plain");
    const sale = await sell(p.id);
    await db.product.update({ where: { id: p.id }, data: { name: `${tag}-renamed`, hsn: "9999", packSize: 15 } });
    expect((await getInvoice(sale.id))!.sale.items[0]).toMatchObject({ productName: `${tag}-plain`, hsn: "3004", packSize: 10 });
    const { start, end } = range();
    expect((await gstRows(start, end)).find((r) => r.docNo === sale.invoiceNo)).toMatchObject({ hsn: "3004", name: `${tag}-plain` });
  });

  it("needs the doctor's address for H1 and remembers it", async () => {
    const p = await make("h1", { schedule: "H1" });
    const rx = { patientName: "P", doctorName: `${tag} Doc`, doctorRegNo: "R1" };
    await expect(sell(p.id, rx)).rejects.toThrow("address");
    await sell(p.id, { ...rx, doctorAddress: "Main Road" });
    const next = await sell(p.id, rx);
    expect(await db.h1Entry.findFirst({ where: { saleId: next.id }, include: { saleItem: true } }))
      .toMatchObject({ doctorAddress: "Main Road", saleItem: { schedule: "H1" } });
  });

  it("charges IGST only with a place of supply, and records a business buyer", async () => {
    const p = await make("igst");
    await expect(sell(p.id, { interState: true })).rejects.toThrow("state code");
    expect(await sell(p.id, { interState: true, customerState: "29" })).toMatchObject({ placeOfSupply: "29", cgstPaise: 0 });
    await expect(sell(p.id, { customerGstin: "29ABCDE1234F1Z5", customerName: "Clinic" })).rejects.toThrow("Inter-state");
    await expect(sell(p.id, { customerGstin: "bad" })).rejects.toThrow("15 characters");
    expect(await sell(p.id, { customerGstin: "36abcde1234f1z5", customerName: "Clinic" })).toMatchObject({ customerGstin: "36ABCDE1234F1Z5" });
  });
});
