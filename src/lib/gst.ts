// All money is integer paise. MRP in India is GST-inclusive, so tax is carved out of the net amount.

export type LineInput = {
  qty: number; // base units (tablets, ml...)
  packSize: number; // base units per pack
  mrpPaise: number; // MRP per pack, GST inclusive
  discountPct: number; // 0..100 on MRP
  gstRate: number; // 0,5,12,18,28
  interState: boolean;
};

export type LineResult = {
  grossPaise: number;
  discountPaise: number;
  taxablePaise: number;
  cgstPaise: number;
  sgstPaise: number;
  igstPaise: number;
  totalPaise: number;
};

const rnd = (n: number) => Math.round(n);

export function computeLine(i: LineInput): LineResult {
  if (i.qty <= 0 || i.packSize <= 0) throw new Error("qty and packSize must be positive");
  if (i.discountPct < 0 || i.discountPct > 100) throw new Error("discount must be 0-100");
  const grossPaise = rnd((i.qty * i.mrpPaise) / i.packSize);
  const discountPaise = rnd((grossPaise * i.discountPct) / 100);
  const totalPaise = grossPaise - discountPaise;
  if (i.interState) {
    const taxablePaise = rnd((totalPaise * 100) / (100 + i.gstRate));
    return { grossPaise, discountPaise, taxablePaise, cgstPaise: 0, sgstPaise: 0, igstPaise: totalPaise - taxablePaise, totalPaise };
  }
  // CGST and SGST are the same rate, so each is rounded once and used for both. Taxable takes the remainder.
  const half = rnd((totalPaise * i.gstRate) / (2 * (100 + i.gstRate)));
  return { grossPaise, discountPaise, taxablePaise: totalPaise - 2 * half, cgstPaise: half, sgstPaise: half, igstPaise: 0, totalPaise };
}

export type InvoiceTotals = {
  subtotalPaise: number; // taxable
  discountPaise: number;
  cgstPaise: number;
  sgstPaise: number;
  igstPaise: number;
  roundOffPaise: number;
  totalPaise: number; // rounded to whole rupees
};

export function invoiceTotals(lines: LineResult[]): InvoiceTotals {
  const sum = (k: keyof LineResult) => lines.reduce((a, l) => a + l[k], 0);
  const raw = sum("totalPaise");
  const rounded = Math.round(raw / 100) * 100;
  return {
    subtotalPaise: sum("taxablePaise"),
    discountPaise: sum("discountPaise"),
    cgstPaise: sum("cgstPaise"),
    sgstPaise: sum("sgstPaise"),
    igstPaise: sum("igstPaise"),
    roundOffPaise: rounded - raw,
    totalPaise: rounded,
  };
}

export type GstSlab = { rate: number; taxablePaise: number; cgstPaise: number; sgstPaise: number; igstPaise: number };

export function gstSummary(lines: (LineResult & { gstRate: number })[]): GstSlab[] {
  const m = new Map<number, GstSlab>();
  for (const l of lines) {
    const s = m.get(l.gstRate) ?? { rate: l.gstRate, taxablePaise: 0, cgstPaise: 0, sgstPaise: 0, igstPaise: 0 };
    s.taxablePaise += l.taxablePaise;
    s.cgstPaise += l.cgstPaise;
    s.sgstPaise += l.sgstPaise;
    s.igstPaise += l.igstPaise;
    m.set(l.gstRate, s);
  }
  return [...m.values()].sort((a, b) => a.rate - b.rate);
}

/** Inter-state if the buyer/supplier state code differs from the store's. */
export const isInterState = (storeState: string, partyState: string) =>
  !!partyState && storeState !== partyState;

const ones = ["", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine", "Ten", "Eleven", "Twelve",
  "Thirteen", "Fourteen", "Fifteen", "Sixteen", "Seventeen", "Eighteen", "Nineteen"];
const tens = ["", "", "Twenty", "Thirty", "Forty", "Fifty", "Sixty", "Seventy", "Eighty", "Ninety"];

function below1000(n: number): string {
  const p: string[] = [];
  if (n >= 100) { p.push(ones[Math.floor(n / 100)], "Hundred"); n %= 100; }
  if (n >= 20) { p.push(tens[Math.floor(n / 10)]); n %= 10; }
  if (n > 0) p.push(ones[n]);
  return p.join(" ");
}

/** Indian numbering: crore, lakh, thousand. */
export function amountInWords(paise: number): string {
  const rupees = Math.floor(Math.abs(paise) / 100);
  const ps = Math.abs(paise) % 100;
  const parts: string[] = [];
  let n = rupees;
  const crore = Math.floor(n / 10000000); n %= 10000000;
  const lakh = Math.floor(n / 100000); n %= 100000;
  const thousand = Math.floor(n / 1000); n %= 1000;
  if (crore) parts.push(below1000(crore), "Crore");
  if (lakh) parts.push(below1000(lakh), "Lakh");
  if (thousand) parts.push(below1000(thousand), "Thousand");
  if (n) parts.push(below1000(n));
  let out = (parts.length ? parts.join(" ") : "Zero") + " Rupees";
  if (ps) out += ` and ${below1000(ps)} Paise`;
  return out + " Only";
}

export const formatINR = (paise: number) =>
  "₹" + (paise / 100).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
