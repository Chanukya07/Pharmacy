import { NextResponse } from "next/server";
import { getSession } from "@/lib/auth";
import { getDrugProvider } from "@/lib/drug";

export async function GET(req: Request) {
  if (!(await getSession())) return NextResponse.json([], { status: 401 });
  const { searchParams } = new URL(req.url);
  const p = getDrugProvider();
  const ids = searchParams.get("ids");
  if (ids) return NextResponse.json((await Promise.all(ids.split(",").slice(0, 100).map((id) => p.getById(id)))).filter(Boolean));
  const alt = searchParams.get("alternativesFor");
  if (alt) return NextResponse.json(await p.alternatives(alt, { inStockOnly: true }));
  return NextResponse.json(await p.searchByName(searchParams.get("q") ?? "", 15));
}
