import type { DrugInfo } from "./drug/types";
import { splitUnits, toBaseUnits } from "./stock";
import { computeLine, type LineResult } from "./gst";

export type CartLine = { p: DrugInfo; packs: string; loose: string; disc: string; alts?: DrugInfo[] };

export const lineUnits = (l: CartLine) => toBaseUnits(Number(l.packs || 0), Number(l.loose || 0), l.p.packSize);

/**
 * Adds base units of a product to the cart. A product already in the cart has its quantity raised,
 * so there is never a second line for it (the server allocates batches line by line).
 */
export function addToCart(lines: CartLine[], p: DrugInfo, units: number): CartLine[] {
  const i = lines.findIndex((l) => l.p.id === p.id);
  const total = units + (i >= 0 ? lineUnits(lines[i]) : 0);
  const s = splitUnits(total, p.packSize);
  const next = { p, packs: String(s.packs), loose: String(s.loose), disc: i >= 0 ? lines[i].disc : "0" };
  return i >= 0 ? lines.map((l, k) => (k === i ? next : l)) : [...lines, next];
}

/** Replaces the product on a line, keeping its packs, loose units and discount. Merges if already in the cart. */
export function swapProduct(lines: CartLine[], i: number, p: DrugInfo): CartLine[] {
  const old = lines[i];
  const at = lines.findIndex((l, k) => k !== i && l.p.id === p.id);
  if (at < 0) return lines.map((l, k) => (k === i ? { p, packs: old.packs, loose: old.loose, disc: old.disc } : l));
  return addToCart(lines, p, toBaseUnits(Number(old.packs || 0), Number(old.loose || 0), p.packSize)).filter((_, k) => k !== i);
}

export type Quote = { parts: LineResult[]; problem?: undefined } | { parts?: undefined; problem: string };

/**
 * Prices a cart line the way the server will: batch by batch, each at its own MRP. Anything that
 * cannot be billed comes back as a message, never as an exception.
 */
export function quoteLine(l: CartLine, interState: boolean): Quote {
  const packs = Number(l.packs || 0), loose = Number(l.loose || 0), disc = Number(l.disc || 0);
  if (![packs, loose].every((n) => Number.isInteger(n) && n >= 0)) return { problem: "Packs and loose must be whole numbers" };
  if (!(disc >= 0 && disc <= 100)) return { problem: "Discount must be 0 to 100" };
  let left = lineUnits(l);
  if (left <= 0) return { problem: "Enter a quantity, or remove this line" };
  const parts: LineResult[] = [];
  for (const b of l.p.batches ?? []) {
    const take = Math.min(b.qty, left);
    if (take <= 0) continue;
    parts.push(computeLine({ qty: take, packSize: l.p.packSize, mrpPaise: b.mrpPaise, discountPct: disc, gstRate: l.p.gstRate, interState }));
    left -= take;
  }
  return left > 0 ? { problem: `Only ${l.p.inStock ?? 0} units available` } : { parts };
}
