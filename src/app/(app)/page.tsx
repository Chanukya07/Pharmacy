import { requireUser } from "@/lib/auth";
import Link from "next/link";
import { db } from "@/lib/db";
import { istDay, startOfDay } from "@/lib/time";
import { getSettings } from "@/lib/settings";
import { formatINR } from "@/lib/gst";
import { isNearExpiry } from "@/lib/stock";

export default async function Dashboard() {
  await requireUser();
  const s = await getSettings();
  const start = startOfDay(istDay());
  const [today, refunds, batches, products] = await Promise.all([
    db.sale.aggregate({ where: { date: { gte: start } }, _sum: { totalPaise: true }, _count: true }),
    db.saleReturn.aggregate({ where: { date: { gte: start } }, _sum: { refundPaise: true } }),
    db.batch.findMany({ where: { qty: { gt: 0 } }, include: { product: true } }),
    db.product.findMany({ where: { active: true }, include: { batches: true } }),
  ]);
  const near = batches.filter((b) => isNearExpiry(b.expiry, s.nearExpiryDays));
  const expired = batches.filter((b) => b.expiry < new Date());
  const low = products.filter((p) => {
    const q = p.batches.reduce((a, b) => a + b.qty, 0);
    return q <= (p.reorderLevel > 0 ? p.reorderLevel : s.lowStockLevel);
  });
  const tiles = [
    ["Today's sales", formatINR((today._sum.totalPaise ?? 0) - (refunds._sum.refundPaise ?? 0)), "/sales"],
    ["Bills today", String(today._count), "/sales"],
    ["Low stock", String(low.length), "/stock?view=low"],
    ["Near expiry", String(near.length), "/stock?view=near"],
    ["Expired in stock", String(expired.length), "/stock?view=expired"],
  ];
  return (
    <div className="space-y-5">
      <div className="flex items-center justify-between">
        <h1 className="text-xl font-semibold">{s.storeName}</h1>
        <Link href="/billing" className="btn">New bill</Link>
      </div>
      <div className="grid grid-cols-2 gap-3 md:grid-cols-5">
        {tiles.map(([k, v, href]) => (
          <Link key={k} href={href} className="card block">
            <div className="text-xs" style={{ color: "var(--muted)" }}>{k}</div>
            <div className="mt-1 text-2xl font-semibold">{v}</div>
          </Link>
        ))}
      </div>
    </div>
  );
}
