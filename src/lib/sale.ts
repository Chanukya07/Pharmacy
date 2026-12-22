import { db } from "./db";
import { computeLine, invoiceTotals } from "./gst";
import { allocateFEFO, stockValuePaise } from "./stock";
import type { PayMode } from "@prisma/client";

export type SaleLineInput = { productId: string; qty: number; discountPct: number; batchId?: string };
export type SaleInput = {
  userId: string;
  customerName?: string; customerPhone?: string;
  patientName?: string; doctorName?: string; doctorRegNo?: string;
  payMode: PayMode; interState: boolean;
  lines: SaleLineInput[];
};

export class SaleError extends Error {}

export async function createSale(input: SaleInput) {
  if (!input.lines.length) throw new SaleError("Add at least one item");
  return db.$transaction(async (tx) => {
    const settings = await tx.setting.upsert({ where: { id: 1 }, update: {}, create: { id: 1 } });
    const now = new Date();

    // Resolve lines to batch allocations.
    const resolved: { productId: string; batchId: string; qty: number; discountPct: number }[] = [];
    let needsRx = false;
    for (const l of input.lines) {
      if (!Number.isInteger(l.qty) || l.qty <= 0) throw new SaleError("Quantity must be a positive whole number");
      const product = await tx.product.findUniqueOrThrow({ where: { id: l.productId }, include: { batches: true } });
      if (product.schedule !== "NONE") needsRx = true;
      const pool = l.batchId ? product.batches.filter((b) => b.id === l.batchId) : product.batches;
      try {
        for (const a of allocateFEFO(pool, l.qty, now)) resolved.push({ productId: product.id, batchId: a.batchId, qty: a.qty, discountPct: l.discountPct });
      } catch {
        throw new SaleError(`Not enough unexpired stock for ${product.name}`);
      }
    }
    if (needsRx && (!input.doctorName?.trim() || !input.patientName?.trim()))
      throw new SaleError("Patient name and doctor name are required for Schedule H/H1/X medicines");

    // Customer and doctor.
    let customerId: string | undefined;
    if (input.customerName?.trim() || input.customerPhone?.trim()) {
      const phone = input.customerPhone?.trim() ?? "";
      const existing = phone ? await tx.customer.findFirst({ where: { phone } }) : null;
      customerId = (existing ?? (await tx.customer.create({ data: { name: input.customerName?.trim() || "Walk-in", phone } }))).id;
    }
    let doctorId: string | undefined;
    if (input.doctorName?.trim()) {
      const name = input.doctorName.trim();
      const existing = await tx.doctor.findFirst({ where: { name: { equals: name, mode: "insensitive" }, regNo: input.doctorRegNo?.trim() ?? "" } });
      doctorId = (existing ?? (await tx.doctor.create({ data: { name, regNo: input.doctorRegNo?.trim() ?? "" } }))).id;
    }

    // Price each allocation and decrement stock safely.
    const items = [];
    for (const r of resolved) {
      const batch = await tx.batch.findUniqueOrThrow({ where: { id: r.batchId }, include: { product: true } });
      const dec = await tx.batch.updateMany({ where: { id: r.batchId, qty: { gte: r.qty } }, data: { qty: { decrement: r.qty } } });
      if (dec.count !== 1) throw new SaleError(`Stock changed for ${batch.product.name}, please retry`);
      const calc = computeLine({ qty: r.qty, packSize: batch.product.packSize, mrpPaise: batch.mrpPaise, discountPct: r.discountPct, gstRate: batch.product.gstRate, interState: input.interState });
      items.push({ batch, r, calc });
    }
    const totals = invoiceTotals(items.map((i) => i.calc));

    // Increment first and use the returned value: the row lock stops two bills taking the same number.
    const counter = await tx.setting.update({ where: { id: 1 }, data: { nextInvoiceNo: { increment: 1 } } });
    const no = counter.nextInvoiceNo - 1;
    const invoiceNo = `${settings.invoicePrefix}-${String(no).padStart(5, "0")}`;

    const sale = await tx.sale.create({
      data: {
        invoiceNo, userId: input.userId, customerId, doctorId, patientName: input.patientName?.trim() ?? "",
        interState: input.interState, payMode: input.payMode, ...totals,
        items: {
          create: items.map(({ batch, r, calc }) => ({
            batchId: batch.id, qty: r.qty, unitMrpPaise: Math.round(batch.mrpPaise / batch.product.packSize), lineMrpPaise: calc.grossPaise,
            discountPaise: calc.discountPaise, taxablePaise: calc.taxablePaise, gstRate: batch.product.gstRate,
            cgstPaise: calc.cgstPaise, sgstPaise: calc.sgstPaise, igstPaise: calc.igstPaise, totalPaise: calc.totalPaise,
            costPaise: stockValuePaise(r.qty, batch.purchasePaise, batch.product.packSize),
          })),
        },
      },
    });

    // Schedule H1 register entries.
    for (const { batch, r } of items) {
      if (batch.product.schedule === "H1" || batch.product.schedule === "X") {
        await tx.h1Entry.create({
          data: { saleId: sale.id, productName: batch.product.name, batchNo: batch.batchNo, qty: r.qty, patientName: input.patientName?.trim() ?? "", doctorName: input.doctorName?.trim() ?? "", doctorRegNo: input.doctorRegNo?.trim() ?? "" },
        });
      }
    }
    return sale;
  });
}
