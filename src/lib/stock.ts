export type BatchLite = { id: string; expiry: Date; qty: number };
export type Allocation = { batchId: string; qty: number };

export const isExpired = (expiry: Date, now = new Date()) => expiry.getTime() < now.getTime();

export function isNearExpiry(expiry: Date, days: number, now = new Date()) {
  const limit = new Date(now.getTime() + days * 86400000);
  return !isExpired(expiry, now) && expiry.getTime() <= limit.getTime();
}

/** Convert packs + loose units to base units. */
export const toBaseUnits = (packs: number, loose: number, packSize: number) => packs * packSize + loose;

export function splitUnits(qty: number, packSize: number) {
  return { packs: Math.floor(qty / packSize), loose: qty % packSize };
}

export class InsufficientStockError extends Error {
  constructor(public short: number) {
    super(`Insufficient stock: short by ${short}`);
  }
}

/** First-expiry-first-out. Expired and empty batches are skipped. Throws if stock is not enough. */
export function allocateFEFO(batches: BatchLite[], needed: number, now = new Date()): Allocation[] {
  if (needed <= 0) throw new Error("needed must be positive");
  const usable = batches
    .filter((b) => b.qty > 0 && !isExpired(b.expiry, now))
    .sort((a, b) => a.expiry.getTime() - b.expiry.getTime());
  const out: Allocation[] = [];
  let left = needed;
  for (const b of usable) {
    if (left === 0) break;
    const take = Math.min(b.qty, left);
    out.push({ batchId: b.id, qty: take });
    left -= take;
  }
  if (left > 0) throw new InsufficientStockError(left);
  return out;
}

export const isLowStock = (totalQty: number, reorderLevel: number, globalLevel: number) =>
  totalQty <= (reorderLevel > 0 ? reorderLevel : globalLevel);

/** Value at purchase cost; purchasePaise is per pack. */
export const stockValuePaise = (qty: number, purchasePaise: number, packSize: number) =>
  Math.round((qty * purchasePaise) / packSize);

/** Purchase adds paid + free packs to stock. */
export const purchaseUnits = (qtyPacks: number, freePacks: number, packSize: number) =>
  (qtyPacks + freePacks) * packSize;

/** Effective cost per pack when free packs are given. */
export const effectiveRatePaise = (ratePaise: number, qtyPacks: number, freePacks: number) =>
  Math.round((ratePaise * qtyPacks) / (qtyPacks + freePacks));
