import Papa from "papaparse";
import * as XLSX from "xlsx";
import { istDay, startOfDay } from "./time";
import { UserError } from "./errors";

const pad = (n: number) => String(n).padStart(2, "0");

/** Excel stores dates as numbers shown in any style ("Mar-28"). Turn them into YYYY-MM-DD before reading. */
function readSheet(buf: Buffer): Record<string, unknown>[] {
  const wb = XLSX.read(buf, { type: "buffer", cellNF: true });
  const ws = wb.Sheets[wb.SheetNames[0]];
  const date1904 = !!wb.Workbook?.WBProps?.date1904;
  for (const [key, c] of Object.entries(ws)) {
    if (key.startsWith("!") || c.t !== "n" || !c.z || !XLSX.SSF.is_date(String(c.z))) continue;
    const d = XLSX.SSF.parse_date_code(c.v as number, { date1904 });
    ws[key] = { t: "s", v: `${d.y}-${pad(d.m)}-${pad(d.d)}` };
  }
  return XLSX.utils.sheet_to_json(ws, { defval: "", raw: false });
}

/** Parse a CSV or Excel upload into rows with lower-cased, trimmed header keys. */
export async function parseUpload(file: File): Promise<Record<string, string>[]> {
  const buf = Buffer.from(await file.arrayBuffer());
  let rows: Record<string, unknown>[];
  try {
    rows = /\.xlsx?$/i.test(file.name)
      ? readSheet(buf)
      : Papa.parse<Record<string, unknown>>(buf.toString("utf8"), { header: true, skipEmptyLines: true }).data;
  } catch {
    throw new UserError("Could not read that file. Save it again as .xlsx or CSV.");
  }
  return rows.map((r) => Object.fromEntries(Object.entries(r).map(([k, v]) => [k.trim().toLowerCase().replace(/[\s_]+/g, ""), String(v ?? "").trim()])));
}

/** A number from a cell. Blank or missing gives `d`; anything unreadable gives NaN, never a silent default. */
export const num = (v: string | undefined, d = 0) => {
  const s = String(v ?? "").replace(/[₹,\s]/g, "");
  return s === "" ? d : Number(s);
};
export const paise = (v: string | undefined) => Math.round(num(v) * 100);

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const month = (s: string) => (/^\d+$/.test(s) ? Number(s) : MONTHS.indexOf(s.slice(0, 3).toLowerCase()) + 1);
const year = (s: string) => (s.length === 2 ? 2000 + Number(s) : Number(s));
const lastDay = (y: number, m: number) => new Date(Date.UTC(y, m, 0)).getUTCDate();

/** Year, month and (if written) day. Indian day-month order. Null for anything else. */
function parts(v: string): { y: number; m: number; d?: number } | null {
  const s = v.trim();
  let a: RegExpMatchArray | null;
  let y: number, m: number, d: number | undefined;
  if ((a = s.match(/^(\d{4})-(\d{1,2})(?:-(\d{1,2}))?$/))) { y = +a[1]; m = +a[2]; d = a[3] ? +a[3] : undefined; }
  else if ((a = s.match(/^(\d{1,2})[\/\-. ](\d{1,2}|[a-z]{3,9})[\/\-. ](\d{2}|\d{4})$/i))) { d = +a[1]; m = month(a[2]); y = year(a[3]); }
  else if ((a = s.match(/^(\d{1,2}|[a-z]{3,9})[\/\-. ](\d{2}|\d{4})$/i))) { m = month(a[1]); y = year(a[2]); }
  else return null;
  if (y < 2000 || y > 2099 || m < 1 || m > 12) return null;
  if (d !== undefined && (d < 1 || d > lastDay(y, m))) return null;
  return { y, m, d };
}

/** Accepts MM/YY, MM/YYYY, Mar-28, YYYY-MM(-DD) or DD/MM/YYYY. Returns last day of that month. */
export function parseExpiry(v: string): Date | null {
  const p = parts(v);
  return p ? new Date(Date.UTC(p.y, p.m, 0, 23, 59, 59)) : null;
}

/** Invoice date: DD/MM/YYYY (Indian order) or YYYY-MM-DD. Empty means today; unreadable gives null. */
export function parseDate(v?: string): Date | null {
  if (!v?.trim()) return startOfDay(istDay());
  const p = parts(v);
  return p?.d ? startOfDay(`${p.y}-${pad(p.m)}-${pad(p.d)}`) : null;
}
