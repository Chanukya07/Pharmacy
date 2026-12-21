import { describe, it, expect } from "vitest";
import {
  allocateFEFO, InsufficientStockError, isNearExpiry, isExpired, toBaseUnits, splitUnits,
  isLowStock, stockValuePaise, purchaseUnits, effectiveRatePaise,
} from "@/lib/stock";

const now = new Date("2026-06-01");
const d = (s: string) => new Date(s);

describe("allocateFEFO", () => {
  const batches = [
    { id: "late", expiry: d("2027-12-31"), qty: 50 },
    { id: "early", expiry: d("2026-09-30"), qty: 8 },
    { id: "expired", expiry: d("2026-01-31"), qty: 100 },
    { id: "empty", expiry: d("2026-07-31"), qty: 0 },
  ];
  it("takes earliest expiry first and spills into the next batch", () => {
    expect(allocateFEFO(batches, 20, now)).toEqual([
      { batchId: "early", qty: 8 },
      { batchId: "late", qty: 12 },
    ]);
  });
  it("never uses expired or empty batches", () => {
    const ids = allocateFEFO(batches, 58, now).map((a) => a.batchId);
    expect(ids).not.toContain("expired");
    expect(ids).not.toContain("empty");
  });
  it("throws when stock is short, reporting the shortfall", () => {
    try { allocateFEFO(batches, 100, now); throw new Error("no throw"); }
    catch (e) { expect(e).toBeInstanceOf(InsufficientStockError); expect((e as InsufficientStockError).short).toBe(42); }
  });
});

describe("units", () => {
  it("converts packs and loose to base units and back", () => {
    expect(toBaseUnits(2, 3, 10)).toBe(23);
    expect(splitUnits(23, 10)).toEqual({ packs: 2, loose: 3 });
  });
  it("adds free packs to stock on purchase", () => {
    expect(purchaseUnits(10, 2, 10)).toBe(120);
  });
  it("computes effective rate with free packs", () => {
    expect(effectiveRatePaise(10000, 10, 2)).toBe(8333);
  });
});

describe("alerts and valuation", () => {
  it("flags expired and near-expiry", () => {
    expect(isExpired(d("2026-05-31"), now)).toBe(true);
    expect(isNearExpiry(d("2026-07-15"), 90, now)).toBe(true);
    expect(isNearExpiry(d("2027-01-01"), 90, now)).toBe(false);
    expect(isNearExpiry(d("2026-05-01"), 90, now)).toBe(false);
  });
  it("low stock uses product level else global", () => {
    expect(isLowStock(5, 20, 10)).toBe(true);
    expect(isLowStock(15, 0, 10)).toBe(false);
    expect(isLowStock(10, 0, 10)).toBe(true);
  });
  it("values stock at pack cost", () => {
    expect(stockValuePaise(25, 8000, 10)).toBe(20000);
  });
});
