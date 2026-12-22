import { renderToBuffer } from "@react-pdf/renderer";
import { getSession } from "@/lib/auth";
import { getInvoice } from "@/lib/invoice";
import { InvoicePdf } from "@/lib/invoicePdf";

export const runtime = "nodejs";

export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!(await getSession())) return new Response("Unauthorized", { status: 401 });
  const inv = await getInvoice((await params).id);
  if (!inv) return new Response("Not found", { status: 404 });
  const size = new URL(req.url).searchParams.get("fmt") === "A5" ? "A5" : "A4";
  const buf = await renderToBuffer(<InvoicePdf inv={inv} size={size} />);
  return new Response(new Uint8Array(buf), { headers: { "Content-Type": "application/pdf", "Cache-Control": "private, no-store", "Content-Disposition": `inline; filename="${inv.sale.invoiceNo}.pdf"` } });
}
