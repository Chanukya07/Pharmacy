import { Document, Image, Page, Text, View, StyleSheet } from "@react-pdf/renderer";
import { formatINR } from "./gst";
import { fmtDateTime } from "./time";
import { mmYY, type Invoice } from "./invoice";

const st = StyleSheet.create({
  page: { padding: 24, fontSize: 9, fontFamily: "Helvetica" },
  c: { textAlign: "center" }, row: { flexDirection: "row", borderBottom: "0.5pt solid #999", paddingVertical: 2 },
  head: { fontWeight: 700, borderBottom: "1pt solid #000" }, split: { flexDirection: "row", justifyContent: "space-between" },
});
const cols: [string, number, string?][] = [["#", 3], ["Item", 29], ["Pack", 5], ["HSN", 7], ["Batch", 9], ["Exp", 6], ["Qty", 5], ["MRP", 10], ["Disc", 8], ["GST%", 6], ["Amount", 12, "right"]];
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
          <Text style={{ marginTop: 3, fontWeight: 700 }}>TAX INVOICE</Text>
          {inv.cancelled ? <Text style={{ fontWeight: 700 }}>CANCELLED / FULLY RETURNED</Text> : null}
        </View>
        <View style={[st.split, { marginVertical: 6 }]}><Text>Invoice: {sale.invoiceNo}</Text><Text>{fmtDateTime(sale.date)}</Text></View>
        {sale.customer ? <Text>Customer: {sale.customer.name} {sale.customer.phone}</Text> : null}
        {sale.customer?.address ? <Text>Address: {sale.customer.address}</Text> : null}
        {sale.patientName ? <Text>Patient: {sale.patientName}</Text> : null}
        {sale.doctor ? <Text>Doctor: Dr. {sale.doctor.name} {sale.doctor.regNo ? `(Reg. ${sale.doctor.regNo})` : ""}</Text> : null}
        <View style={[st.row, st.head, { marginTop: 6 }]}>{cols.map(([h, w, a]) => <Text key={h} style={{ width: `${w}%`, textAlign: (a as "right") ?? "left" }}>{h}</Text>)}</View>
        {sale.items.map((i, n) => {
          const v = [String(n + 1), i.batch.product.name, String(i.batch.product.packSize), i.batch.product.hsn, i.batch.batchNo, mmYY(i.batch.expiry), String(i.qty), money(i.lineMrpPaise), i.discountPaise ? money(i.discountPaise) : "-", String(i.gstRate), money(i.totalPaise)];
          return <View key={i.id} style={st.row}>{v.map((t, k) => <Text key={k} style={{ width: `${cols[k][1]}%`, textAlign: (cols[k][2] as "right") ?? "left" }}>{t}</Text>)}</View>;
        })}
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
      </Page>
    </Document>
  );
}
