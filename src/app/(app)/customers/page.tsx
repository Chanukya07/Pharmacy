import { revalidatePath } from "next/cache";
import { db } from "@/lib/db";
import { requireUser } from "@/lib/auth";
import { formatINR } from "@/lib/gst";

async function add(fd: FormData) {
  "use server";
  await requireUser();
  await db.customer.create({ data: { name: String(fd.get("name")), phone: String(fd.get("phone") ?? ""), address: String(fd.get("address") ?? "") } });
  revalidatePath("/customers");
}

export default async function Customers() {
  await requireUser();
  const rows = await db.customer.findMany({ include: { sales: { select: { totalPaise: true, returns: { select: { refundPaise: true } } } } }, orderBy: { name: "asc" }, take: 300 });
  return (
    <div className="space-y-4">
      <h1 className="text-xl font-semibold">Customers</h1>
      <form action={add} className="card grid grid-cols-1 gap-3 md:grid-cols-4">
        <div><label className="label">Name</label><input name="name" className="input" required /></div>
        <div><label className="label">Phone</label><input name="phone" className="input" inputMode="tel" /></div>
        <div><label className="label">Address</label><input name="address" className="input" /></div>
        <div className="flex items-end"><button className="btn">Add customer</button></div>
      </form>
      <div className="card overflow-x-auto p-0"><table className="w-full">
        <thead><tr><th className="th">Name</th><th className="th">Phone</th><th className="th">Bills</th><th className="th text-right">Total spent</th></tr></thead>
        <tbody>{rows.map((c) => (<tr key={c.id} className="tr"><td className="td">{c.name}</td><td className="td">{c.phone}</td><td className="td">{c.sales.length}</td><td className="td text-right">{formatINR(c.sales.reduce((a, s) => a + s.totalPaise - s.returns.reduce((b, r) => b + r.refundPaise, 0), 0))}</td></tr>))}</tbody>
      </table></div>
    </div>
  );
}
