import QRCode from "qrcode";
import { db } from "./db";
import { upiLink } from "./branding";
import { amountInWords, gstSummary } from "./gst";
import { getSettings } from "./settings";

export async function getInvoice(id: string) {
  const sale = await db.sale.findUnique({
    where: { id },
    include: { customer: true, doctor: true, user: true, returns: { orderBy: { date: "asc" } }, items: { include: { returns: true, batch: { include: { product: true } } } } },
  });
  if (!sale) return null;
  const settings = await getSettings();
  const slabs = gstSummary(sale.items.map((i) => ({ ...i, grossPaise: i.lineMrpPaise })));
  const mrpTotal = sale.items.reduce((a, i) => a + i.lineMrpPaise, 0);
  const cancelled = sale.items.every((i) => i.returns.reduce((a, r) => a + r.qty, 0) === i.qty);
  // Payment QR only when money is still to be collected by UPI or on credit.
  const due = sale.totalPaise - sale.returns.reduce((a, r) => a + r.refundPaise, 0);
  const upiQr = settings.upiId && !cancelled && due > 0 && (sale.payMode === "UPI" || sale.payMode === "CREDIT")
    ? await QRCode.toDataURL(upiLink({ upiId: settings.upiId, payee: settings.storeName, amountPaise: due, note: sale.invoiceNo }), { margin: 1, width: 240 })
    : "";
  const scheduled = sale.items.some((i) => i.batch.product.schedule !== "NONE");
  return { sale, cancelled, upiQr, due, scheduled, settings, slabs, words: amountInWords(sale.totalPaise), savingsPaise: mrpTotal - sale.items.reduce((a, i) => a + i.totalPaise, 0) };
}
export type Invoice = NonNullable<Awaited<ReturnType<typeof getInvoice>>>;

export const mmYY = (d: Date) => `${String(d.getUTCMonth() + 1).padStart(2, "0")}/${String(d.getUTCFullYear()).slice(2)}`;

export function whatsappLink(inv: Invoice) {
  const phone = inv.sale.customer?.phone.replace(/\D/g, "");
  const num = phone ? (phone.length === 10 ? "91" + phone : phone) : "";
  const text = `Thank you for shopping at ${inv.settings.storeName}.\nInvoice ${inv.sale.invoiceNo}\nAmount: ₹${(inv.sale.totalPaise / 100).toFixed(2)}`;
  return `https://wa.me/${num}?text=${encodeURIComponent(text)}`;
}
