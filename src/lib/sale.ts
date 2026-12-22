import { db } from "./db";
import { computeLine, invoiceTotals } from "./gst";
import { allocateFEFO, stockValuePaise } from "./stock";
import { lockBatches, TX_OPTIONS } from "./lock";
import { isGstin } from "./gstin";
import type { PayMode, Prisma } from "@prisma/client";

export type SaleLineInput = { productId: string; qty: number; discountPct: number; batchId?: string };
export type SaleInput = {
  userId: string;
  customerName?: string; customerPhone?: string;
  patientName?: string; doctorName?: string; doctorRegNo?: string; doctorAddress?: string;
  customerGstin?: string; customerState?: string;
  payMode: PayMode; interState: boolean;
  lines: SaleLineInput[];
  requestId?: string; // the same id on a retry returns the bill already saved
  expectedTotalPaise?: number; // the total the cashier was shown
};

export class SaleError extends Error {}
export class PriceChangedError extends SaleError {}
export class AlreadySavedError extends SaleError {
  constructor(public saleId: string, message: string) { super(message); }
}

/** A repeated save of the same bill returns it. A changed bill under the same id is refused. */
async function alreadySaved(tx: Prisma.TransactionClient, input: SaleInput) {
  const sale = await tx.sale.findUnique({ where: { requestId: input.requestId }, include: { items: { include: { batch: true } } } });
  if (!sale) return null;
  const sum = (rows: { productId: string; qty: number }[]) =>
    JSON.stringify([...rows.reduce((m, r) => m.set(r.productId, (m.get(r.productId) ?? 0) + r.qty), new Map<string, number>())].sort());
  const same = sale.userId === input.userId && sum(input.lines) === sum(sale.items.map((i) => ({ productId: i.batch.productId, qty: i.qty })))
    && (input.expectedTotalPaise === undefined || input.expectedTotalPaise === sale.totalPaise);
  if (!same) throw new AlreadySavedError(sale.id, `An earlier save of this bill went through as ${sale.invoiceNo}. Check it before billing again.`);
  return sale;
}

export async function createSale(input: SaleInput) {
  if (!input.lines.length) throw new SaleError("Add at least one item");
  return db.$transaction(async (tx) => {
    const settings = await tx.setting.upsert({ where: { id: 1 }, update: {}, create: { id: 1 } });
    const now = new Date();
    await lockBatches(tx, input.lines.map((l) => l.productId));
    if (input.requestId) {
      const sale = await alreadySaved(tx, input);
      if (sale) return sale;
    }

    // Resolve lines to batch allocations.
    const resolved: { productId: string; batchId: string; qty: number; discountPct: number }[] = [];
    let needsRx = false, needsAddress = false;
    for (const l of input.lines) {
      if (!Number.isInteger(l.qty) || l.qty <= 0) throw new SaleError("Quantity must be a positive whole number");
      const product = await tx.product.findUniqueOrThrow({ where: { id: l.productId }, include: { batches: { orderBy: [{ expiry: "asc" }, { id: "asc" }] } } });
      if (product.schedule !== "NONE") needsRx = true;
      if (product.schedule === "H1" || product.schedule === "X") needsAddress = true;
      const pool = l.batchId ? product.batches.filter((b) => b.id === l.batchId) : product.batches;
      try {
        for (const a of allocateFEFO(pool, l.qty, now)) resolved.push({ productId: product.id, batchId: a.batchId, qty: a.qty, discountPct: l.discountPct });
      } catch {
        throw new SaleError(`Not enough unexpired stock for ${product.name}`);
      }
    }
    if (needsRx && (!input.doctorName?.trim() || !input.patientName?.trim()))
      throw new SaleError("Patient name and doctor name are required for Schedule H/H1/X medicines");

    // Where the goods are supplied decides IGST against CGST + SGST.
    const gstin = input.customerGstin?.trim().toUpperCase() ?? "";
    if (gstin && !isGstin(gstin)) throw new SaleError("Customer GSTIN should be 15 characters, like 36ABCDE1234F1Z5");
    const state = gstin ? gstin.slice(0, 2) : input.interState ? input.customerState?.trim() ?? "" : settings.stateCode;
    if (input.interState && (!/^\d{2}$/.test(state) || state === settings.stateCode)) throw new SaleError("For an inter-state sale, enter the customer's 2-digit state code");
    if (!input.interState && gstin && state !== settings.stateCode) throw new SaleError("This GSTIN is from another state. Tick Inter-state sale.");
    if (gstin && !input.customerName?.trim()) throw new SaleError("Enter the registered customer's name");

    // Customer and doctor.
    let customerId: string | undefined;
    if (input.customerName?.trim() || input.customerPhone?.trim()) {
      const phone = input.customerPhone?.trim() ?? "";
      const existing = phone ? await tx.customer.findFirst({ where: { phone } }) : null;
      customerId = (existing ?? (await tx.customer.create({ data: { name: input.customerName?.trim() || "Walk-in", phone } }))).id;
    }
    let doctorId: string | undefined;
    let doctorAddress = input.doctorAddress?.trim() ?? "";
    if (input.doctorName?.trim()) {
      const name = input.doctorName.trim(), regNo = input.doctorRegNo?.trim() ?? "";
      const existing = await tx.doctor.findFirst({ where: { name: { equals: name, mode: "insensitive" }, regNo } });
      doctorAddress ||= existing?.address ?? "";
      if (existing && doctorAddress && !existing.address) await tx.doctor.update({ where: { id: existing.id }, data: { address: doctorAddress } });
      doctorId = (existing ?? (await tx.doctor.create({ data: { name, regNo, address: doctorAddress } }))).id;
    }
    if (needsAddress && !doctorAddress) throw new SaleError("Doctor's address is required for Schedule H1/X medicines");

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
    if (input.expectedTotalPaise !== undefined && input.expectedTotalPaise !== totals.totalPaise)
      throw new PriceChangedError("Prices or stock changed. Check the new total, then save again.");

    // Increment first and use the returned value: the row lock stops two bills taking the same number.
    const counter = await tx.setting.update({ where: { id: 1 }, data: { nextInvoiceNo: { increment: 1 } } });
    const no = counter.nextInvoiceNo - 1;
    const invoiceNo = `${settings.invoicePrefix}-${String(no).padStart(5, "0")}`;

    const sale = await tx.sale.create({
      data: {
        invoiceNo, requestId: input.requestId, userId: input.userId, customerId, doctorId, patientName: input.patientName?.trim() ?? "",
        interState: input.interState, customerGstin: gstin, placeOfSupply: state, payMode: input.payMode, ...totals,
        items: {
          create: items.map(({ batch, r, calc }) => ({
            batchId: batch.id, qty: r.qty, unitMrpPaise: Math.round(batch.mrpPaise / batch.product.packSize), lineMrpPaise: calc.grossPaise,
            discountPaise: calc.discountPaise, taxablePaise: calc.taxablePaise, gstRate: batch.product.gstRate,
            cgstPaise: calc.cgstPaise, sgstPaise: calc.sgstPaise, igstPaise: calc.igstPaise, totalPaise: calc.totalPaise,
            costPaise: stockValuePaise(r.qty, batch.purchasePaise, batch.product.packSize),
            productName: batch.product.name, hsn: batch.product.hsn, packSize: batch.product.packSize, schedule: batch.product.schedule,
          })),
        },
      },
    });

    // Schedule H1 register entries.
    const saved = await tx.saleItem.findMany({ where: { saleId: sale.id } });
    for (const { batch, r } of items) {
      if (batch.product.schedule !== "H1" && batch.product.schedule !== "X") continue;
      const [line] = saved.splice(saved.findIndex((x) => x.batchId === batch.id && x.qty === r.qty), 1);
      await tx.h1Entry.create({
        data: {
          saleId: sale.id, saleItemId: line.id, productName: batch.product.name, batchNo: batch.batchNo, qty: r.qty, patientName: input.patientName?.trim() ?? "",
          doctorName: input.doctorName?.trim() ?? "", doctorRegNo: input.doctorRegNo?.trim() ?? "", doctorAddress,
        },
      });
    }
    return sale;
  }, TX_OPTIONS);
}
