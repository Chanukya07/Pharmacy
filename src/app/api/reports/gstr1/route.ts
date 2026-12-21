import { getSession } from "@/lib/auth";
import { gstRows, gstr1Csv, range } from "@/lib/reports";

export async function GET(req: Request) {
  const s = await getSession();
  if (s?.role !== "OWNER") return new Response("Forbidden", { status: 403 });
  const sp = new URL(req.url).searchParams;
  const { start, end } = range(sp.get("from") ?? undefined, sp.get("to") ?? undefined);
  return new Response(gstr1Csv(await gstRows(start, end)), { headers: { "Content-Type": "text/csv", "Content-Disposition": 'attachment; filename="gstr1.csv"' } });
}
