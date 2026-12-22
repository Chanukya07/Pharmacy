import * as XLSX from "xlsx";
import { getSession } from "@/lib/auth";
import { gstr1Sheets } from "@/lib/gstr1";
import { gstRows, gstr1Csv, range } from "@/lib/reports";

const file = (name: string, type: string) => ({ "Content-Type": type, "Content-Disposition": `attachment; filename="${name}"`, "Cache-Control": "private, no-store" });

export async function GET(req: Request) {
  const s = await getSession();
  if (s?.role !== "OWNER") return new Response("Forbidden", { status: 403 });
  const sp = new URL(req.url).searchParams;
  const { start, end } = range(sp.get("from") ?? undefined, sp.get("to") ?? undefined);
  const rows = await gstRows(start, end);
  if (sp.get("format") !== "xlsx") return new Response(gstr1Csv(rows), { headers: file("gstr1.csv", "text/csv") });
  const book = XLSX.utils.book_new();
  for (const sheet of gstr1Sheets(rows)) XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet(sheet.rows), sheet.name);
  return new Response(new Uint8Array(XLSX.write(book, { type: "buffer", bookType: "xlsx" })), { headers: file("gstr1.xlsx", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet") });
}
