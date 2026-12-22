// Matching prescription lines to the product master. Pure functions (the review screen uses them too)
// except matchLine, which looks products up through the DrugDataProvider it is given.
import type { DrugDataProvider, DrugInfo } from "../drug/types";
import type { RxLine } from "./extract";

export type StrengthCheck = "match" | "mismatch" | "unknown";

const NUMBER = /(?<![a-z0-9.])(\d+(?:\.\d+)?)\s*(mg|mcg|µg|μg|gm|g|ml|iu|%)?(?![a-z0-9.])/g;
const FORM_WORDS = /\b(tablets?|tabs?|capsules?|caps?|syrup|syp|injection|inj)\b\.?/g;

/** "Tab. Pantop40" -> "tab. pantop 40" (a digit glued to a single letter, as in D3, stays put). */
const spaced = (s: string) => s.toLowerCase().replace(/([a-z]{2,})(\d)/g, "$1 $2");

/** The name without dosage form, strength numbers or punctuation, for exact comparison. */
export const nameKey = (s: string) => spaced(s).replace(FORM_WORDS, " ").replace(NUMBER, " ").replace(/[^a-z0-9]/g, "");

export const saltKey = (s: string) =>
  spaced(s).replace(FORM_WORDS, " ").replace(NUMBER, " ").split(/\+|&|,|\/|\band\b|\bwith\b/)
    .map((x) => x.replace(/[^a-z0-9]/g, "")).filter(Boolean).sort().join("+");

type Amount = { value: number; unit: string };
const amounts = (s: string): Amount[] => [...spaced(s).matchAll(NUMBER)].map((m) => {
  const value = Number(m[1]);
  const unit = m[2] ?? "";
  if (unit === "g" || unit === "gm") return { value: value * 1000, unit: "mg" };
  if (unit === "mcg" || unit === "µg" || unit === "μg") return { value: value / 1000, unit: "mg" };
  return { value, unit };
});

// A number without a unit ("Dolo 650") is read as the product's own unit.
const same = (written: Amount, have: Amount, raw: number) =>
  written.unit ? written.unit === have.unit && Math.abs(written.value - have.value) < 1e-9 : raw === written.value;

/** The strength the prescription asks for: the strength column, else numbers written with the name. */
export function writtenStrength(line: Pick<RxLine, "name" | "genericName" | "strength">): string {
  if (line.strength) return line.strength;
  return [...spaced(`${line.name}`).matchAll(NUMBER)].map((m) => m[0].trim()).join("+");
}

/**
 * Compares what is written with a product. "mismatch" whenever something written disagrees: a number in
 * the written name counts too, so "Dolo 650" with strength "500mg" never matches quietly.
 */
export function checkStrength(line: Pick<RxLine, "name" | "genericName" | "strength">, p: Pick<DrugInfo, "name" | "strength">): StrengthCheck {
  const own = spaced(p.strength);
  const parts = amounts(own);
  const raw = [...own.matchAll(NUMBER)].map((m) => Number(m[1]));
  const nameNumbers = [...spaced(p.name).matchAll(NUMBER)].map((m) => Number(m[1]));
  const sum = raw.reduce((a, b) => a + b, 0);

  const fits = (written: string): boolean => {
    const w = amounts(written);
    if (written.replace(/\s/g, "").toLowerCase() === p.strength.replace(/\s/g, "").toLowerCase()) return true;
    if (w.length === parts.length && w.every((x, i) => same(x, parts[i], raw[i]))) return true;
    // Brand numbers: "Augmentin 625" is 500+125, and a number in the product's own name is its name.
    if (w.length === 1 && w[0].unit === "" && (nameNumbers.includes(w[0].value))) return true;
    return w.length === 1 && parts.length > 1 && ["", "mg"].includes(w[0].unit) && parts.every((x) => x.unit === "mg" || x.unit === "") && w[0].value === sum;
  };

  const inName = [...spaced(line.name).matchAll(NUMBER)].map((m) => m[0].trim()).join("+");
  const claims = [line.strength, inName].filter(Boolean);
  if (!claims.length) return "unknown";
  if (!parts.length) return nameNumbers.length && claims.every(fits) ? "match" : "unknown";
  return claims.every(fits) ? "match" : "mismatch";
}

// Checked in order: "eye drops" before liquid, "rotacaps" before capsule.
const FORMS: [string, RegExp][] = [
  ["drops", /\bdrops?\b/i], ["inhaled", /\b(inhaler|rotacaps?|respules?)\b/i], ["topical", /\b(gel|ointment|oint|cream|lotion)\b/i],
  ["spray", /\bspray\b/i], ["injection", /\b(injection|inj)\b/i], ["liquid", /\b(syrup|syp|suspension|susp)\b/i],
  ["powder", /\b(powder|sachets?)\b/i], ["solid", /\b(tablets?|tabs?|capsules?|caps?)\b/i],
];
const formOf = (s: string) => FORMS.find(([, re]) => re.test(s))?.[0] ?? null;

/** True when the written dosage form plainly disagrees with the product's. */
export function formConflict(line: Pick<RxLine, "name">, p: Pick<DrugInfo, "form"> & { name?: string }): boolean {
  const written = formOf(line.name);
  if (!written || !p.form) return false;
  // "Digene Gel" is filed as a syrup: the same word in the product's own name is not a conflict.
  return written !== (formOf(p.form) ?? "other") && written !== formOf(p.name ?? "");
}

const VARIANT = /\b(sr|xr|cr|mr|er|xl|pr|la|od|dsr|dr|ds|plus|forte)\b/g;
/** Release type and variant words. "Glycomet SR" and "Glycomet" are different medicines. */
export const variantKey = (s: string) => [...spaced(s).matchAll(VARIANT)].map((m) => m[0]).sort().join("+");

/** Why choosing this product needs the pharmacist's explicit confirmation (empty when it does not). */
export function conflicts(line: RxLine, p: DrugInfo, expectedSalt: string): string[] {
  const out: string[] = [];
  if (checkStrength(line, p) === "mismatch") out.push(`Strength differs: written "${writtenStrength(line)}", product is ${p.strength || "not recorded"}`);
  if (expectedSalt && p.salt && saltKey(p.salt) !== expectedSalt) out.push(`Composition differs: product contains ${p.salt}`);
  if (formConflict(line, p)) out.push(`Form differs: product is ${p.form}`);
  if (variantKey(line.name) !== variantKey(p.name)) out.push(`Variant differs: written "${line.name}", product is ${p.name}`);
  return out;
}

/** Base units to put on the bill, or null when the paper does not settle it. Never guesses. */
export function billUnits(line: Pick<RxLine, "quantity" | "quantityUnit">, packSize: number): number | null {
  if (line.quantity === null) return null;
  if (line.quantityUnit === "units") return line.quantity;
  if (line.quantityUnit === "packs" || packSize === 1) return line.quantity * packSize;
  return null;
}

export type MatchStatus = "matched" | "check" | "unmatched";
export type MatchedLine = {
  rx: RxLine;
  status: MatchStatus;
  product: DrugInfo | null; // preselected only when nothing about it conflicts with the paper
  candidates: DrugInfo[];
  alternatives: DrugInfo[]; // in stock, same salt and strength, when the preselected one is out of stock
  expectedSalt: string;
  notes: string[];
};

const inStock = (p: DrugInfo) => (p.inStock ?? 0) > 0;

export async function matchLine(provider: DrugDataProvider, rx: RxLine): Promise<MatchedLine> {
  const key = nameKey(rx.name);
  const generic = saltKey(rx.genericName || rx.name);

  const words = (s: string) => spaced(s).replace(FORM_WORDS, " ").replace(NUMBER, " ").split(/[^a-z0-9]+/).filter((w) => w.length > 1);
  const queries = new Set([words(rx.name)[0], words(rx.genericName)[0], rx.name].filter(Boolean));
  const found = new Map<string, DrugInfo>();
  for (const q of queries) for (const p of await provider.searchByName(q, 50)) found.set(p.id, p);
  const all = [...found.values()];

  const byName = key ? all.filter((p) => nameKey(p.name) === key || (p.brand && nameKey(p.brand) === key)) : [];
  const bySalt = generic ? all.filter((p) => p.salt && saltKey(p.salt) === generic) : [];
  const notes: string[] = [];
  if (rx.unclear) notes.push("Handwriting unclear — check this line against the paper");

  let pool = byName.length ? byName : bySalt;
  const partial = !pool.length;
  if (partial) pool = key.length >= 3 ? all.filter((p) => nameKey(p.name).startsWith(key)) : [];

  // The salt the paper points to: written, or the one the named brand has.
  const nameSalts = new Set(byName.map((p) => saltKey(p.salt)).filter(Boolean));
  const expectedSalt = rx.genericName ? saltKey(rx.genericName) : byName.length ? (nameSalts.size === 1 ? [...nameSalts][0] : "") : bySalt.length ? generic : "";

  const rank = (p: DrugInfo) =>
    (conflicts(rx, p, expectedSalt).length ? 8 : 0) + (checkStrength(rx, p) === "match" ? 0 : 4) +
    (nameKey(p.name) === key && spaced(p.name) === spaced(rx.name).replace(FORM_WORDS, "").trim() ? 0 : 2) + (inStock(p) ? 0 : 1);
  pool = [...pool].sort((a, b) => rank(a) - rank(b));

  // The named brand does not come in this strength: offer the same salt in the written strength.
  const candidates = [...pool];
  if (expectedSalt && !pool.some((p) => !conflicts(rx, p, expectedSalt).length)) {
    for (const p of await provider.searchBySalt(pool[0]?.salt ?? rx.genericName, 50)) {
      if (saltKey(p.salt) === expectedSalt && !conflicts(rx, p, expectedSalt).length && !candidates.some((c) => c.id === p.id)) candidates.push(p);
    }
  }

  if (!candidates.length) return { rx, status: "unmatched", product: null, candidates: [], alternatives: [], expectedSalt, notes: [...notes, "No matching product — search and pick one, or leave it off"] };

  const best = pool[0];
  // A brand we do not stock is never swapped for another on our own: that is the pharmacist's call.
  const otherBrand = !byName.length && !partial && saltKey(rx.name) !== expectedSalt;
  const product = best && !partial && !otherBrand && !conflicts(rx, best, expectedSalt).length ? best : null;
  if (!product) {
    notes.push(otherBrand ? `"${rx.name}" is not stocked. Choose a listed product only if it is a right substitute` : partial && pool.length ? "Name only partly matches — pick the right product" : (best ? conflicts(rx, best, expectedSalt)[0] : undefined) ?? "Pick the right product");
    return { rx, status: "check", product: null, candidates: candidates.slice(0, 8), alternatives: [], expectedSalt, notes };
  }

  const strength = checkStrength(rx, product);
  if (strength === "unknown") notes.push("Strength not written or not comparable — confirm it");
  const equallyGood = pool.filter((p) => rank(p) >> 1 === rank(product) >> 1);
  if (equallyGood.length > 1) notes.push(byName.length ? "More than one product fits — confirm which" : "Written by composition — confirm the brand");
  if (rx.genericName && byName.length && !bySalt.some((p) => p.id === product.id) && !product.salt) notes.push("Composition not recorded for this product");

  const alternatives = inStock(product) ? [] : (await provider.alternatives(product.id, { inStockOnly: true })).filter((p) => !conflicts(rx, p, expectedSalt).length);
  if (!inStock(product)) notes.push("Out of stock");

  return { rx, status: notes.length ? "check" : "matched", product, candidates: candidates.slice(0, 8), alternatives, expectedSalt, notes };
}
