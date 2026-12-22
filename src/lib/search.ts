// Medicine search: every typed word must be found somewhere, and names that start with it come first.
import type { Prisma } from "@prisma/client";

export const searchTerms = (q: string) => q.trim().toLowerCase().split(/\s+/).filter(Boolean).slice(0, 6);

const FIELDS = ["name", "brand", "salt", "manufacturer", "strength"] as const;

export const searchWhere = (terms: string[]): Prisma.ProductWhereInput => ({
  AND: terms.map((t) => ({ OR: FIELDS.map((f) => ({ [f]: { contains: t, mode: "insensitive" as const } })) })),
});

/** Lower is better: name starts with the first word, then brand, then the name contains it, then the rest. */
export function searchRank(p: { name: string; brand: string }, terms: string[]) {
  const t = terms[0] ?? "", name = p.name.toLowerCase();
  if (name.startsWith(t)) return 0;
  if (p.brand.toLowerCase().startsWith(t)) return 1;
  return name.includes(t) ? 2 : 3;
}

export const byRank = (terms: string[]) => (a: { name: string; brand: string }, b: { name: string; brand: string }) =>
  searchRank(a, terms) - searchRank(b, terms) || a.name.localeCompare(b.name);
