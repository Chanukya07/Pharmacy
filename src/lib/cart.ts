import type { DrugInfo } from "./drug/types";
import { splitUnits, toBaseUnits } from "./stock";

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
