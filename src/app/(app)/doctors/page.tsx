import { revalidatePath } from "next/cache";
import { db } from "@/lib/db";
import { requireUser } from "@/lib/auth";

async function add(fd: FormData) {
  "use server";
  await requireUser();
  await db.doctor.create({ data: { name: String(fd.get("name")), regNo: String(fd.get("regNo") ?? ""), phone: String(fd.get("phone") ?? "") } });
  revalidatePath("/doctors");
}

export default async function Doctors() {
  await requireUser();
  const rows = await db.doctor.findMany({ include: { _count: { select: { sales: true } } }, orderBy: { name: "asc" }, take: 300 });
  return (
    <div className="space-y-4">
      <h1 className="text-xl font-semibold">Doctors</h1>
      <form action={add} className="card grid grid-cols-1 gap-3 md:grid-cols-4">
        <div><label className="label">Name</label><input name="name" className="input" required /></div>
        <div><label className="label">Registration no.</label><input name="regNo" className="input" /></div>
        <div><label className="label">Phone</label><input name="phone" className="input" /></div>
        <div className="flex items-end"><button className="btn">Add doctor</button></div>
      </form>
      <div className="card overflow-x-auto p-0"><table className="w-full">
        <thead><tr><th className="th">Name</th><th className="th">Reg. no.</th><th className="th">Phone</th><th className="th">Prescribed bills</th></tr></thead>
        <tbody>{rows.map((d) => (<tr key={d.id} className="tr"><td className="td">Dr. {d.name}</td><td className="td">{d.regNo}</td><td className="td">{d.phone}</td><td className="td">{d._count.sales}</td></tr>))}</tbody>
      </table></div>
    </div>
  );
}
