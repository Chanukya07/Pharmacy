import type { Product } from "@prisma/client";
import { db } from "../db";
import type { DrugDataProvider, DrugInfo } from "./types";
import { variantKey } from "../rx/match";
import { byRank, searchTerms, searchWhere } from "../search";

type Stocked = Product & { batches: { qty: number; expiry: Date; mrpPaise: number; batchNo: string }[] };

const stockOf = (p: Stocked) => {
  const now = new Date();
  const ok = p.batches.filter((b) => b.qty > 0 && b.expiry > now);
  ok.sort((a, b) => +a.expiry - +b.expiry); // stable, so ties keep the id order the sale uses
  return { qty: ok.reduce((a, b) => a + b.qty, 0), mrp: ok[0]?.mrpPaise, batches: ok.map((b) => ({ qty: b.qty, mrpPaise: b.mrpPaise, batchNo: b.batchNo, expiry: b.expiry.toISOString() })) };
};

const toInfo = (p: Stocked): DrugInfo => {
  const s = stockOf(p);
  return {
    id: p.id, name: p.name, brand: p.brand, manufacturer: p.manufacturer, salt: p.salt, strength: p.strength, form: p.form,
    packSize: p.packSize, hsn: p.hsn, gstRate: p.gstRate, schedule: p.schedule, mrpPaise: s.mrp, inStock: s.qty, batches: s.batches,
  };
};

const include = { batches: { select: { qty: true, expiry: true, mrpPaise: true, batchNo: true }, orderBy: { id: "asc" as const } } };

/** Backed by the store's own product master. */
export const LocalProvider: DrugDataProvider = {
  name: "local",
  async searchByName(q, limit = 20) {
    const terms = searchTerms(q);
    if (!terms.length) return [];
    // Ranked before cutting to the limit, so a good match late in the alphabet is not lost.
    const found = await db.product.findMany({ where: { active: true, ...searchWhere(terms) }, select: { id: true, name: true, brand: true } });
    const ids = found.sort(byRank(terms)).slice(0, limit).map((p) => p.id);
    const rows = await db.product.findMany({ where: { id: { in: ids } }, include });
    return rows.sort(byRank(terms)).map(toInfo);
  },
  async searchBySalt(salt, limit = 20) {
    const rows = await db.product.findMany({ where: { active: true, salt: { contains: salt, mode: "insensitive" } }, include, take: limit });
    return rows.map(toInfo);
  },
  async getById(id) {
    const p = await db.product.findUnique({ where: { id }, include });
    return p ? toInfo(p) : null;
  },
  async alternatives(id, opts) {
    const p = await db.product.findUnique({ where: { id } });
    if (!p || !p.salt) return [];
    const rows = await db.product.findMany({
      where: { active: true, id: { not: id }, salt: p.salt, strength: p.strength, form: p.form }, include, take: 20,
    });
    const out = rows.map(toInfo).filter((o) => variantKey(o.name) === variantKey(p.name)); // never offer SR for plain
    return opts?.inStockOnly ? out.filter((o) => (o.inStock ?? 0) > 0) : out;
  },
};
