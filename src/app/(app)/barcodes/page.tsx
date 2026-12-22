import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { normaliseCode } from "@/lib/barcode";
import { NewLink, Unlink } from "./Manage";

export default async function Barcodes({ searchParams }: { searchParams: Promise<{ q?: string }> }) {
  const user = await requireUser();
  const q = ((await searchParams).q ?? "").trim();
  const code = normaliseCode(q);
  const rows = await db.barcode.findMany({
    where: q ? { OR: [{ code: { contains: q, mode: "insensitive" } }, ...(code ? [{ code }] : []), { product: { name: { contains: q, mode: "insensitive" } } }] } : {},
    include: { product: true }, orderBy: [{ product: { name: "asc" } }, { code: "asc" }], take: 200,
  });
  const owner = user.role === "OWNER";
  return (
    <div className="space-y-4">
      <h1 className="text-xl font-semibold">Barcodes</h1>
      <NewLink />
      <form className="flex gap-2"><input name="q" defaultValue={q} placeholder="Search barcode or product" className="input max-w-sm" /><button className="btn-ghost">Search</button></form>
      <div className="card overflow-x-auto p-0">
        <table className="w-full">
          <thead><tr><th className="th">Barcode</th><th className="th">Product</th><th className="th">Units per scan</th><th className="th"></th></tr></thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.code} className="tr">
                <td className="td break-all font-mono">{r.code}</td>
                <td className="td">{r.product.name}</td>
                <td className="td">{r.units}</td>
                <td className="td">{owner && <Unlink code={r.code} />}</td>
              </tr>
            ))}
            {!rows.length && <tr className="tr"><td className="td" colSpan={4}>{q ? "No barcodes match." : "No barcodes linked yet."}</td></tr>}
          </tbody>
        </table>
      </div>
    </div>
  );
}
