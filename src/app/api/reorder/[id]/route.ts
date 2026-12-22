import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { toCsv } from "@/lib/reorder";
import { istDay } from "@/lib/time";

/** CSV export of one purchase order. */
export async function GET(_: Request, { params }: { params: Promise<{ id: string }> }) {
  await requireUser();
  const order = await db.purchaseOrder.findUnique({
    where: { id: (await params).id },
    include: { supplier: true, items: { include: { product: true }, orderBy: { product: { name: "asc" } } } },
  });
  if (!order || order.status === "CANCELLED") return new Response("Not found", { status: 404 });
  const csv = toCsv([
    ["Distributor", "Order date", "Status", "Medicine", "Strength", "Manufacturer", "Pack", "Pack size", "Packs", "Note"],
    ...order.items.map((i) => [
      order.supplier.name, istDay(order.createdAt), order.status, i.product.name, i.product.strength,
      i.product.manufacturer, i.product.packUnit, i.product.packSize, i.qtyPacks, order.note,
    ]),
  ]);
  return new Response(csv, {
    headers: { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="po-${istDay(order.createdAt)}-${order.id.slice(-6)}.csv"` },
  });
}
