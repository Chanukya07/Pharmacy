import { describe, it, expect } from "vitest";
import { batchesUsed, createCooldown, normaliseCode, stockProblem } from "@/lib/barcode";

const EAN = "8901234567890";

describe("normaliseCode", () => {
  it("gives every GS1 spelling of a GTIN the same code as its EAN-13", () => {
    for (const raw of [
      EAN, `  ${EAN}\r\n`, `0${EAN}`, `]E0${EAN}`,
      `010${EAN}17270131` + "10AB12\x1d21XYZ", `]d2010${EAN}10AB12`, `\x1d010${EAN}`, `]C1010${EAN}`,
      `(01)0${EAN}(17)270131(10)AB12`, `https://id.example.com/01/0${EAN}/10/AB12?17=270131`,
    ]) expect(normaliseCode(raw), JSON.stringify(raw)).toBe(EAN);
  });
  it("treats UPC-A like its EAN-13 and keeps outer-case GTINs and EAN-8 apart", () => {
    expect(normaliseCode("036000291452")).toBe("0036000291452");
    expect(normaliseCode("18901234567897")).toBe("18901234567897");
    expect(normaliseCode("96385074")).toBe("96385074");
    expect(normaliseCode("00000096385074")).toBe("96385074");
  });
  it("keeps store codes as typed", () => {
    expect(normaliseCode(" BOX-12 a ")).toBe("BOX-12 a");
    expect(normaliseCode("0123456")).toBe("0123456");
  });
  it("rejects empty, over-long, control characters, other URLs and GS1 data with no GTIN", () => {
    for (const raw of ["", "ab", "x".repeat(65), "abc\tdef", "दवा123", "]d210AB12", "10AB\x1d21X", "https://example.com/x", "(01)08901234567891"])
      expect(normaliseCode(raw), JSON.stringify(raw)).toBeNull();
  });
});

const now = new Date("2026-06-01");
const batch = (id: string, expiry: string, qty: number) => ({ id, batchNo: id, expiry: new Date(expiry), qty, mrpPaise: 1000 });
const batches = [batch("late", "2028-01-01", 20), batch("old", "2026-01-01", 50), batch("soon", "2027-01-01", 5)];

describe("stock for a scan", () => {
  it("allows up to the unexpired stock, counting what is in the bill", () => {
    expect(stockProblem("X", batches, 15, 10, now)).toBeNull();
    expect(stockProblem("X", batches, 16, 10, now)).toContain("25 units available, 16 already in the bill");
  });
  it("says when there is no unexpired stock", () => {
    expect(stockProblem("X", [batches[1]], 0, 1, now)).toContain("expired");
    expect(stockProblem("X", [], 0, 1, now)).toBe("No unexpired stock of X.");
  });
  it("lists batches first-expiry-first-out", () => {
    expect(batchesUsed(batches, 8, now).map((b) => [b.batchNo, b.take])).toEqual([["soon", 5], ["late", 3]]);
    expect(batchesUsed(batches, 999, now).reduce((a, b) => a + b.take, 0)).toBe(25);
    expect(batchesUsed([], 1, now)).toEqual([]);
  });
});

describe("camera cooldown", () => {
  it("ignores repeats until the code has been out of view", () => {
    const fresh = createCooldown(1000);
    expect([fresh("a", 0), fresh("a", 500), fresh("a", 1400), fresh("b", 1401), fresh("a", 2400)]).toEqual([true, false, false, true, true]);
  });
});
