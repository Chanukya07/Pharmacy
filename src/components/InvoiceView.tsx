import { formatINR } from "@/lib/gst";
import { fmtDateTime } from "@/lib/time";
import { mmYY, type Invoice } from "@/lib/invoice";
import ReceiptPage from "./ReceiptPage";

export default function InvoiceView({ inv, fmt, duplicate }: { inv: Invoice; fmt: string; duplicate?: boolean }) {
  const { sale, settings: s, slabs } = inv;
  const thermal = fmt === "80mm" || fmt === "58mm";
  const width = fmt === "80mm" ? "76mm" : fmt === "58mm" ? "54mm" : fmt === "A5" ? "148mm" : "210mm";
  const small = fmt === "58mm" ? "10px" : thermal ? "11px" : "12px";
  return (
    <div id="receipt" className="receipt mx-auto bg-white p-3" style={{ width, maxWidth: "100%", fontSize: small, color: "#111", overflowWrap: "anywhere" }}>
      {thermal ? <ReceiptPage width={fmt} /> : <style>{`@media print { @page { size: ${fmt === "A5" ? "A5" : "A4"}; margin: 8mm; } }`}</style>}
      <div className="text-center">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        {s.logo && <img src={s.logo} alt="" style={{ margin: "0 auto", maxHeight: thermal ? "32px" : "48px", maxWidth: "60%" }} />}
        <div style={{ fontSize: thermal ? "14px" : "18px", fontWeight: 700 }}>{s.storeName}</div>
        {s.address && <div>{s.address}</div>}
        <div>{[s.phone && `Ph: ${s.phone}`, s.gstin && `GSTIN: ${s.gstin}`, s.dlNo && `DL: ${s.dlNo}`].filter(Boolean).join(" · ")}</div>
        <div className="mt-1 font-semibold">{s.gstin ? "TAX INVOICE" : "INVOICE"}{duplicate ? " (DUPLICATE COPY)" : ""}</div>
        {inv.cancelled && <div className="font-bold">CANCELLED / FULLY RETURNED</div>}
      </div>
      <div className="my-2 flex justify-between border-y py-1">
        <span>No: {sale.invoiceNo}</span><span>{fmtDateTime(sale.date)}</span>
      </div>
      {(sale.customer || sale.doctor) && (
        <div className="mb-2">
          {sale.customer && <div>Customer: {sale.customer.name} {sale.customer.phone && `(${sale.customer.phone})`}</div>}
          {sale.customer?.address && <div>Address: {sale.customer.address}</div>}
          {sale.customerGstin && <div>Customer GSTIN: {sale.customerGstin}</div>}
          {sale.interState && sale.placeOfSupply && <div>Place of supply: state {sale.placeOfSupply}</div>}
          {sale.patientName && <div>Patient: {sale.patientName}</div>}
          {sale.doctor && <div>Doctor: Dr. {sale.doctor.name} {sale.doctor.regNo && `(Reg. ${sale.doctor.regNo})`}</div>}
        </div>
      )}
      {thermal ? (
        <div>
          {sale.items.map((i) => (
            <div key={i.id} className="border-b py-1">
              <div className="font-medium">{i.productName}</div>
              <div>HSN {i.hsn} · B:{i.batch.batchNo} · E:{mmYY(i.batch.expiry)}</div>
              <div className="flex justify-between gap-2"><span>Qty {i.qty} · MRP {formatINR(i.lineMrpPaise)}{i.discountPaise ? ` · Disc ${formatINR(i.discountPaise)}` : ""} · GST {i.gstRate}%</span><span className="whitespace-nowrap font-medium">{formatINR(i.totalPaise)}</span></div>
            </div>
          ))}
        </div>
      ) : (
        <table className="w-full border-collapse">
          <thead><tr className="border-b text-left">{["#", "Item", "Qty", "MRP", "Disc", "GST%", "Amount"].map((h) => <th key={h} className={`py-1 pr-1 ${h === "Amount" ? "text-right" : ""}`}>{h}</th>)}</tr></thead>
          <tbody>
            {sale.items.map((i, n) => (
              <tr key={i.id} className="border-b align-top">
                <td className="py-1 pr-1">{n + 1}</td>
                <td className="py-1 pr-1">{i.productName}<div style={{ fontSize: "0.85em", color: "#444" }}>Pack {i.packSize} · HSN {i.hsn} · Batch {i.batch.batchNo} · Exp {mmYY(i.batch.expiry)}</div></td>
                <td className="py-1 pr-1">{i.qty}</td>
                <td className="py-1 pr-1">{(i.lineMrpPaise / 100).toFixed(2)}</td><td className="py-1 pr-1">{i.discountPaise ? (i.discountPaise / 100).toFixed(2) : "-"}</td>
                <td className="py-1 pr-1">{i.gstRate}</td><td className="py-1 text-right">{(i.totalPaise / 100).toFixed(2)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <div className="mt-2 ml-auto" style={{ maxWidth: thermal ? "100%" : "60%" }}>
        {([["Taxable value", sale.subtotalPaise], ...(sale.interState ? [["IGST", sale.igstPaise]] : [["CGST", sale.cgstPaise], ["SGST", sale.sgstPaise]]), ["Round off", sale.roundOffPaise]] as [string, number][]).map(([k, v]) => (
          <div key={k} className="flex justify-between"><span>{k}</span><span>{formatINR(v)}</span></div>
        ))}
        <div className="mt-1 flex justify-between border-t pt-1 text-base font-bold"><span>Grand total</span><span>{formatINR(sale.totalPaise)}</span></div>
      </div>
      <div className="mt-1">{inv.words}</div>
      {sale.returns.map((r) => <div key={r.id} className="font-medium">Credit note {r.creditNo}: {formatINR(r.refundPaise)} refunded on {fmtDateTime(r.date)}</div>)}
      {inv.savingsPaise > 0 && <div>You saved {formatINR(inv.savingsPaise)} on MRP</div>}
      <table className="mt-2 w-full border-collapse text-left"><thead><tr className="border-b"><th>GST %</th><th>Taxable</th><th>{sale.interState ? "IGST" : "CGST"}</th><th>{sale.interState ? "" : "SGST"}</th></tr></thead>
        <tbody>{slabs.map((g) => (<tr key={g.rate}><td>{g.rate}%</td><td>{formatINR(g.taxablePaise)}</td><td>{formatINR(sale.interState ? g.igstPaise : g.cgstPaise)}</td><td>{sale.interState ? "" : formatINR(g.sgstPaise)}</td></tr>))}</tbody></table>
      <div className="mt-3 border-t pt-1 text-center" style={{ fontSize: "10px" }}>
        {inv.upiQr && (<div>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={inv.upiQr} alt="UPI payment QR code" style={{ margin: "0 auto", width: thermal ? "110px" : "100px" }} />
          <div>Scan to pay {formatINR(inv.due)} · {s.upiId}</div></div>)}
        {inv.scheduled && <div>Schedule H/H1 drugs sold on the prescription of a registered medical practitioner.</div>}
        <div>{s.footerNote}</div><div>E. &amp; O.E. {s.pharmacist && `· Pharmacist: ${s.pharmacist}`}</div>
        {!thermal && <div className="mt-6 text-right">For {s.storeName}<br /><br />Authorised signatory</div>}
      </div>
    </div>
  );
}
