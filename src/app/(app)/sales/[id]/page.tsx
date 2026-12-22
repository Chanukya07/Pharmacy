import { requireUser } from "@/lib/auth";
import { notFound } from "next/navigation";
import Link from "next/link";
import InvoiceView from "@/components/InvoiceView";
import ReturnForm from "./ReturnForm";
import PrintButton from "@/components/PrintButton";
import { getInvoice, whatsappLink } from "@/lib/invoice";

export default async function SalePage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ fmt?: string; dup?: string }> }) {
  const user = await requireUser();
  const { id } = await params;
  const sp = await searchParams;
  const inv = await getInvoice(id);
  if (!inv) notFound();
  const fmt = sp.fmt ?? inv.settings.printFormat;
  return (
    <div className="space-y-3">
      <div className="no-print flex flex-wrap items-center gap-2">
        <PrintButton />
        <a className="btn-ghost" href={`/api/invoices/${id}/pdf?fmt=${fmt}`}>{fmt === "80mm" || fmt === "58mm" ? "Download A4 PDF" : "Download PDF"}</a>
        <a className="btn-ghost" target="_blank" href={whatsappLink(inv)}>WhatsApp</a>
        {["A4", "A5", "80mm", "58mm"].map((f) => (<Link key={f} href={`/sales/${id}?fmt=${f}${sp.dup ? "&dup=1" : ""}`} className={f === fmt ? "btn" : "btn-ghost"}>{f}</Link>))}
        <Link href="/billing" className="btn-ghost ml-auto">New bill</Link>
      </div>
      <InvoiceView inv={inv} fmt={fmt} duplicate={!!sp.dup} />
      {user.role === "OWNER" && !inv.cancelled && <ReturnForm key={inv.sale.returns.length} inv={inv} />}
    </div>
  );
}
