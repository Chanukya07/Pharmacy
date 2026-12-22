import Papa from "papaparse";
import * as XLSX from "xlsx";
import { istDay, startOfDay } from "./time";

/** Parse a CSV or Excel upload into rows with lower-cased, trimmed header keys. */
export async function parseUpload(file: File): Promise<Record<string, string>[]> {
  const buf = Buffer.from(await file.arrayBuffer());
  let rows: Record<string, unknown>[];
  if (/\.xlsx?$/i.test(file.name)) {
    const wb = XLSX.read(buf, { type: "buffer", cellDates: true });
    rows = XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { defval: "", raw: false });
  } else {
    rows = Papa.parse<Record<string, unknown>>(buf.toString("utf8"), { header: true, skipEmptyLines: true }).data;
  }
  return rows.map((r) => Object.fromEntries(Object.entries(r).map(([k, v]) => [k.trim().toLowerCase().replace(/[\s_]+/g, ""), String(v ?? "").trim()])));
}

export const num = (v: string | undefined, d = 0) => { const n = Number(String(v ?? "").replace(/[₹,]/g, "")); return Number.isFinite(n) && v !== "" ? n : d; };
export const paise = (v: string | undefined) => Math.round(num(v) * 100);

/** Accepts MM/YY, MM/YYYY, YYYY-MM, YYYY-MM-DD, or an ISO date. Returns last day of that month. */
export function parseExpiry(v: string): Date | null {
  const s = v.trim();
  let y: number, m: number;
  let a = s.match(/^(\d{1,2})[\/-](\d{2}|\d{4})$/);
  if (a) { m = +a[1]; y = +a[2]; if (y < 100) y += 2000; }
  else if ((a = s.match(/^(\d{4})-(\d{1,2})(?:-\d{1,2})?$/))) { y = +a[1]; m = +a[2]; }
  else { const d = new Date(s); if (isNaN(+d)) return null; y = d.getFullYear(); m = d.getMonth() + 1; }
  if (m < 1 || m > 12) return null;
  return new Date(Date.UTC(y, m, 0, 23, 59, 59));
}

/** Invoice date: DD/MM/YYYY (Indian order) or YYYY-MM-DD. Empty or unreadable means today. */
export function parseDate(v?: string): Date {
  const s = (v ?? "").trim();
  const dmy = s.match(/^(\d{1,2})[\/-](\d{1,2})[\/-](\d{4})$/);
  const iso = dmy ? `${dmy[3]}-${dmy[2].padStart(2, "0")}-${dmy[1].padStart(2, "0")}` : s;
  const d = startOfDay(/^\d{4}-\d{2}-\d{2}$/.test(iso) ? iso : istDay());
  return isNaN(+d) ? startOfDay(istDay()) : d;
}
