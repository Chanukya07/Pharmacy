import { describe, it, expect } from "vitest";
import { returnShare, refundAmount } from "@/lib/returns";
import { istDay, startOfDay, financialYear, fmtDate } from "@/lib/time";
import { parseDate } from "@/lib/import";

const sold = { qty: 3, taxablePaise: 1000, cgstPaise: 25, sgstPaise: 25, igstPaise: 0, costPaise: 700 };

describe("returns", () => {
  it("partial returns add up exactly to the original", () => {
    const parts = [0, 1, 2].map((before) => returnShare(sold, before, 1));
    expect(parts.reduce((a, p) => a + p.taxablePaise, 0)).toBe(1000);
    expect(parts.reduce((a, p) => a + p.totalPaise, 0)).toBe(1050);
    expect(parts.reduce((a, p) => a + p.costPaise, 0)).toBe(700);
  });
  it("rejects returning more than was sold", () => {
    expect(() => returnShare(sold, 2, 2)).toThrow();
    expect(() => returnShare(sold, 0, 0)).toThrow();
  });
  it("refunds whole rupees, and the exact remainder on the last return", () => {
    expect(refundAmount(14000, 0, 4666, false)).toBe(4700);
    expect(refundAmount(14000, 4700, 9334, true)).toBe(9300);
  });
});

describe("Indian time", () => {
  const lateUtc = new Date("2026-03-31T20:00:00Z"); // 1 April 01:30 IST
  it("uses the IST calendar day", () => {
    expect(istDay(lateUtc)).toBe("2026-04-01");
    expect(fmtDate(lateUtc)).toBe("01/04/2026");
    expect(startOfDay("2026-04-01").toISOString()).toBe("2026-03-31T18:30:00.000Z");
  });
  it("puts it in the right financial year", () => {
    expect(istDay(financialYear(lateUtc).start)).toBe("2026-04-01");
    expect(istDay(financialYear(new Date("2026-03-31T10:00:00Z")).start)).toBe("2025-04-01");
  });
  it("reads DD/MM/YYYY in Indian order", () => {
    expect(istDay(parseDate("05/03/2026")!)).toBe("2026-03-05");
    expect(istDay(parseDate("2026-03-05")!)).toBe("2026-03-05");
  });
});
