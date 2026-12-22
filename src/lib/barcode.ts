// Barcode text handling. Pure, so it runs on both the server and the client.
import { allocateFEFO, isExpired, type BatchLite } from "./stock";

const GS = "\x1d"; // GS1 field separator (FNC1)

/** Check digit test shared by EAN-8, UPC-A, EAN-13 and GTIN-14. */
export function validGtin(d: string) {
  if (!/^(\d{8}|\d{12,14})$/.test(d)) return false;
  const sum = [...d.slice(0, -1)].reverse().reduce((a, c, i) => a + Number(c) * (i % 2 ? 1 : 3), 0);
  return (10 - (sum % 10)) % 10 === Number(d.at(-1));
}

/** One spelling per GTIN: EAN-13 (also for UPC-A and GTIN-14 with a leading 0), or EAN-8. */
function canonicalGtin(d: string) {
  const g = d.padStart(14, "0");
  if (g.startsWith("000000")) return g.slice(6);
  return g.startsWith("0") ? g.slice(1) : g;
}

/**
 * The stored form of a scanned or typed code, or null if it is not a usable product code.
 * GS1: element strings "01<GTIN>..." (DataMatrix, GS1-128), "(01)<GTIN>..." and Digital Link
 * URLs ".../01/<GTIN>" are reduced to the GTIN, so batch, expiry and serial are ignored.
 * AI 01 must come first. Other GS1 data without it is rejected.
 */
export function normaliseCode(raw: string): string | null {
  if (typeof raw !== "string" || raw.length > 512) return null;
  let s = raw.trim();
  const symbology = /^\][A-Za-z]\d/.exec(s)?.[0];
  if (symbology) s = s.slice(3);
  let gs1 = symbology !== undefined && ["]C1", "]d2", "]Q3", "]e0"].includes(symbology);
  while (s.startsWith(GS)) { s = s.slice(1); gs1 = true; }

  const link = /^https?:\/\/[^?#]*\/01\/(\d{14})(?:[/?#]|$)/i.exec(s);
  const element = /^(?:\(01\)|01)(\d{14})/.exec(s);
  const gtin = link?.[1] ?? element?.[1];
  if (gtin && validGtin(gtin)) return canonicalGtin(gtin);
  if (gs1 && /^\d+$/.test(s) && validGtin(s)) return canonicalGtin(s);
  if (gs1 || s.includes(GS) || s.startsWith("(01)") || /^https?:/i.test(s)) return null;

  if (validGtin(s)) return canonicalGtin(s);
  return /^[\x20-\x7e]{3,64}$/.test(s) ? s : null;
}

export type ScanBatch = BatchLite & { batchNo: string; mrpPaise: number };

/** Why a scan cannot be added to the bill, or null if it can. */
export function stockProblem(name: string, batches: ScanBatch[], inCart: number, units: number, now = new Date()) {
  const usable = batches.filter((b) => b.qty > 0 && !isExpired(b.expiry, now));
  const have = usable.reduce((a, b) => a + b.qty, 0);
  if (!have) {
    const expired = batches.some((b) => b.qty > 0);
    return `No unexpired stock of ${name}.${expired ? " The stock on hand has expired; do not sell it." : ""}`;
  }
  if (inCart + units > have)
    return `Not enough stock of ${name}: ${have} units available, ${inCart} already in the bill, this scan adds ${units}.`;
  return null;
}

/** Which batches the server will take for this many units (same FEFO rule as saving the bill). */
export function batchesUsed(batches: ScanBatch[], qty: number, now = new Date()) {
  const have = batches.filter((b) => b.qty > 0 && !isExpired(b.expiry, now)).reduce((a, b) => a + b.qty, 0);
  const n = Math.min(qty, have);
  if (n <= 0) return [];
  return allocateFEFO(batches, n, now).map((a) => ({ ...batches.find((b) => b.id === a.batchId)!, take: a.qty }));
}

/**
 * Camera frames repeat the same code many times a second. Returns a test that is true only when a code
 * has not been seen for `ms`; holding it in view keeps it blocked.
 */
export function createCooldown(ms = 1500) {
  const seen = new Map<string, number>();
  return (code: string, now = Date.now()) => {
    const last = seen.get(code);
    seen.set(code, now);
    return last === undefined || now - last >= ms;
  };
}
