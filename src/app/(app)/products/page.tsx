import { requireUser } from "@/lib/auth";
import Link from "next/link";
import { db } from "@/lib/db";
import ProductForm from "./ProductForm";
import ImportForm from "./ImportForm";
import { toggleProduct } from "./actions";

export default async function Products({ searchParams }: { searchParams: Promise<{ q?: string; edit?: string }> }) {
  await requireUser();
  const { q = "", edit } = await searchParams;
  const rows = await db.product.findMany({
    where: q ? { OR: [{ name: { contains: q, mode: "insensitive" } }, { salt: { contains: q, mode: "insensitive" } }, { brand: { contains: q, mode: "insensitive" } }] } : {},
    orderBy: { name: "asc" }, take: 200,
  });
  const editing = edit ? await db.product.findUnique({ where: { id: edit } }) : null;
  return (
    <div className="space-y-4">
      <h1 className="text-xl font-semibold">Products</h1>
      <ProductForm key={editing?.id ?? "new"} p={editing ?? undefined} />
      <ImportForm />
      <form className="flex gap-2"><input name="q" defaultValue={q} placeholder="Search name, brand or salt" className="input max-w-sm" /><button className="btn-ghost">Search</button></form>
      <div className="card overflow-x-auto p-0">
        <table className="w-full">
          <thead><tr><th className="th">Name</th><th className="th">Composition</th><th className="th">Pack</th><th className="th">HSN</th><th className="th">GST</th><th className="th">Sch.</th><th className="th"></th></tr></thead>
          <tbody>
            {rows.map((p) => (
              <tr key={p.id} className="tr" style={p.active ? {} : { opacity: 0.5 }}>
                <td className="td"><div className="font-medium">{p.name}</div><div className="text-xs" style={{ color: "var(--muted)" }}>{p.manufacturer}</div></td>
                <td className="td">{p.salt} {p.strength}</td>
                <td className="td">{p.packSize} {p.packUnit}</td>
                <td className="td">{p.hsn}</td>
                <td className="td">{p.gstRate}%</td>
                <td className="td">{p.schedule !== "NONE" && <span className="badge bg-amber-100 text-amber-800">{p.schedule}</span>}</td>
                <td className="td whitespace-nowrap">
                  <Link href={`/products?edit=${p.id}`} className="text-sm underline">Edit</Link>{" "}
                  <form action={toggleProduct.bind(null, p.id, !p.active)} className="inline"><button className="text-sm underline">{p.active ? "Disable" : "Enable"}</button></form>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
