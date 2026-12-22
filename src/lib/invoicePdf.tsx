import { Document, Font, Image, Page, Text, View, StyleSheet } from "@react-pdf/renderer";
import { formatINR } from "./gst";
import { fmtDateTime } from "./time";
import { mmYY, type Invoice } from "./invoice";

const st = StyleSheet.create({
  page: { padding: 24, fontSize: 9, fontFamily: "Helvetica" },
  c: { textAlign: "center" }, row: { flexDirection: "row", borderBottom: "0.5pt solid #999", paddingVertical: 2 },
  head: { fontWeight: 700, borderBottom: "1pt solid #000" }, split: { flexDirection: "row", justifyContent: "space-between" },
});
// Long unbroken words (batch numbers, combination names) wrap instead of running over the next column.
Font.registerHyphenationCallback((w) => (w.length > 12 ? w.match(/.{1,6}/g)! : [w]));

const cols: [string, number, string?][] = [["#", 4], ["Item", 45], ["Qty", 7], ["MRP", 13, "right"], ["Disc", 11, "right"], ["GST%", 7, "right"], ["Amount", 13, "right"]];
const cell = (k: number) => ({ width: `${cols[k][1]}%`, paddingRight: 3, textAlign: (cols[k][2] as "right") ?? "left" });
const amount = (p: number) => (p / 100).toFixed(2);
const money = (p: number) => formatINR(p).replace("₹", "Rs. ");

export function InvoicePdf({ inv, size }: { inv: Invoice; size: "A4" | "A5" }) {
  const { sale, settings: s } = inv;
  return (
    <Document>
      <Page size={size} style={st.page}>
        <View style={st.c}>
          {s.logo ? <Image src={s.logo} style={{ height: 40, objectFit: "contain", marginBottom: 3 }} /> : null}
          <Text style={{ fontSize: 15, fontWeight: 700 }}>{s.storeName}</Text>
          {s.address ? <Text>{s.address}</Text> : null}
          <Text>{[s.phone && `Ph: ${s.phone}`, s.gstin && `GSTIN: ${s.gstin}`, s.dlNo && `DL: ${s.dlNo}`].filter(Boolean).join("  ")}</Text>
          <Text style={{ marginTop: 3, fontWeight: 700 }}>{s.gstin ? "TAX INVOICE" : "INVOICE"}</Text>
          {inv.cancelled ? <Text style={{ fontWeight: 700 }}>CANCELLED / FULLY RETURNED</Text> : null}
        </View>
        <View style={[st.split, { marginVertical: 6 }]}><Text>Invoice: {sale.invoiceNo}</Text><Text>{fmtDateTime(sale.date)}</Text></View>
        {sale.customer ? <Text>Customer: {sale.customer.name} {sale.customer.phone}</Text> : null}
        {sale.customer?.address ? <Text>Address: {sale.customer.address}</Text> : null}
        {sale.customerGstin ? <Text>Customer GSTIN: {sale.customerGstin}</Text> : null}
        {sale.interState && sale.placeOfSupply ? <Text>Place of supply: state {sale.placeOfSupply}</Text> : null}
        {sale.patientName ? <Text>Patient: {sale.patientName}</Text> : null}
        {sale.doctor ? <Text>Doctor: Dr. {sale.doctor.name} {sale.doctor.regNo ? `(Reg. ${sale.doctor.regNo})` : ""}</Text> : null}
        {/* Repeated on every page, so a loose second sheet can still be read and matched to its bill. */}
        <View fixed style={[st.row, st.head, { marginTop: 6 }]}>{cols.map(([h], k) => <Text key={h} style={cell(k)}>{h}</Text>)}</View>
        {sale.items.map((i, n) => (
          <View key={i.id} wrap={false} style={st.row}>
            <Text style={cell(0)}>{n + 1}</Text>
            <View style={cell(1)}>
              <Text>{i.productName}</Text>
              <Text style={{ fontSize: 7, color: "#444" }}>Pack {i.packSize}  HSN {i.hsn}  Exp {mmYY(i.batch.expiry)}</Text>
              <Text style={{ fontSize: 7, color: "#444" }}>Batch {i.batch.batchNo}</Text>
            </View>
            {[String(i.qty), amount(i.lineMrpPaise), i.discountPaise ? amount(i.discountPaise) : "-", String(i.gstRate), amount(i.totalPaise)].map((t, k) => <Text key={k} style={cell(k + 2)}>{t}</Text>)}
          </View>
        ))}
        <View style={{ marginTop: 8, alignSelf: "flex-end", width: "50%" }}>
          <View style={st.split}><Text>Taxable value</Text><Text>{money(sale.subtotalPaise)}</Text></View>
          {sale.interState ? <View style={st.split}><Text>IGST</Text><Text>{money(sale.igstPaise)}</Text></View> : (<>
            <View style={st.split}><Text>CGST</Text><Text>{money(sale.cgstPaise)}</Text></View>
            <View style={st.split}><Text>SGST</Text><Text>{money(sale.sgstPaise)}</Text></View></>)}
          <View style={st.split}><Text>Round off</Text><Text>{money(sale.roundOffPaise)}</Text></View>
          <View style={[st.split, { fontSize: 12, fontWeight: 700, marginTop: 3 }]}><Text>Grand total</Text><Text>{money(sale.totalPaise)}</Text></View>
        </View>
        <Text style={{ marginTop: 4 }}>{inv.words}</Text>
        {sale.returns.map((r) => <Text key={r.id}>Credit note {r.creditNo}: {money(r.refundPaise)} refunded</Text>)}
        {inv.savingsPaise > 0 ? <Text>You saved {money(inv.savingsPaise)} on MRP</Text> : null}

        <View wrap={false} style={{ marginTop: 10, width: "75%" }}>
          <View style={[st.row, st.head]}>{(sale.interState ? ["GST %", "Taxable", "IGST"] : ["GST %", "Taxable", "CGST", "SGST"]).map((h) => <Text key={h} style={{ width: "25%" }}>{h}</Text>)}</View>
          {inv.slabs.map((g) => (
            <View key={g.rate} style={st.row}>
              {[`${g.rate}%`, money(g.taxablePaise), ...(sale.interState ? [money(g.igstPaise)] : [money(g.cgstPaise), money(g.sgstPaise)])].map((t, k) => <Text key={k} style={{ width: "25%" }}>{t}</Text>)}
            </View>
          ))}
        </View>

        <View wrap={false} style={[st.split, { marginTop: 16, alignItems: "flex-end" }]}>
          <View style={{ width: "60%", fontSize: 8 }}>
            {inv.upiQr ? (<View style={{ marginBottom: 6 }}>
              <Image src={inv.upiQr} style={{ width: 70, height: 70 }} />
              <Text>Scan to pay {money(inv.due)} - {s.upiId}</Text></View>) : null}
            {inv.scheduled ? <Text>Schedule H/H1 drugs sold on the prescription of a registered medical practitioner.</Text> : null}
            <Text>{s.footerNote}</Text>
            <Text>E. &amp; O.E.{s.pharmacist ? `  Pharmacist: ${s.pharmacist}` : ""}</Text>
          </View>
          <View style={{ alignItems: "flex-end" }}>
            <Text>For {s.storeName}</Text>
            <Text style={{ marginTop: 28 }}>Authorised signatory</Text>
          </View>
        </View>
        <Text fixed style={{ position: "absolute", bottom: 10, right: 24, fontSize: 7 }} render={({ pageNumber, totalPages }) => `${sale.invoiceNo}  -  page ${pageNumber} of ${totalPages}`} />
      </Page>
    </Document>
  );
}
