import { describe, it, expect } from "vitest";
import { computeLine, invoiceTotals, gstSummary, amountInWords, isInterState, formatINR } from "@/lib/gst";

const base = { qty: 10, packSize: 10, mrpPaise: 11200, discountPct: 0, gstRate: 12, interState: false };

describe("computeLine", () => {
  it("carves tax out of an inclusive MRP and splits CGST/SGST", () => {
    const r = computeLine(base);
    expect(r.totalPaise).toBe(11200);
    expect(r.taxablePaise).toBe(10000);
    expect(r.cgstPaise).toBe(600);
    expect(r.sgstPaise).toBe(600);
    expect(r.igstPaise).toBe(0);
  });
  it("uses IGST for inter-state", () => {
    const r = computeLine({ ...base, interState: true });
    expect(r.igstPaise).toBe(1200);
    expect(r.cgstPaise + r.sgstPaise).toBe(0);
  });
  it("prices loose units pro-rata", () => {
    const r = computeLine({ ...base, qty: 3 });
    expect(r.grossPaise).toBe(3360);
  });
  it("applies discount before tax", () => {
    const r = computeLine({ ...base, discountPct: 10 });
    expect(r.discountPaise).toBe(1120);
    expect(r.totalPaise).toBe(10080);
    expect(r.taxablePaise + r.cgstPaise + r.sgstPaise).toBe(10080);
  });
  it("keeps CGST equal to SGST and the parts adding up, for any amount and rate", () => {
    for (const gstRate of [0, 5, 18, 40]) {
      for (let mrpPaise = 1; mrpPaise <= 5000; mrpPaise++) {
        const r = computeLine({ ...base, qty: 1, packSize: 1, mrpPaise, gstRate });
        expect(r.cgstPaise).toBe(r.sgstPaise);
        expect(r.taxablePaise + r.cgstPaise + r.sgstPaise).toBe(mrpPaise);
      }
    }
  });
  it("matches across a multi-line bill that used to differ by 2 paise", () => {
    const t = invoiceTotals([12000, 3300].map((mrpPaise) => computeLine({ ...base, mrpPaise, gstRate: 5 })));
    expect([t.cgstPaise, t.sgstPaise, t.subtotalPaise, t.totalPaise]).toEqual([365, 365, 14570, 15300]);
  });
  it("handles 0% GST", () => {
    const r = computeLine({ ...base, gstRate: 0 });
    expect(r.taxablePaise).toBe(11200);
    expect(r.cgstPaise + r.sgstPaise).toBe(0);
  });
  it("rejects bad input", () => {
    expect(() => computeLine({ ...base, qty: 0 })).toThrow();
    expect(() => computeLine({ ...base, discountPct: 101 })).toThrow();
  });
});

describe("invoiceTotals", () => {
  it("rounds grand total to the nearest rupee with a round-off line", () => {
    const l = computeLine({ ...base, qty: 3 }); // 3360
    const t = invoiceTotals([l, computeLine({ ...base, qty: 1, mrpPaise: 1049, packSize: 1, gstRate: 5 })]);
    expect(t.totalPaise % 100).toBe(0);
    expect(t.totalPaise).toBe(3360 + 1049 + t.roundOffPaise);
  });
  it("sums components", () => {
    const a = computeLine(base);
    const t = invoiceTotals([a, a]);
    expect(t.subtotalPaise).toBe(20000);
    expect(t.cgstPaise).toBe(1200);
    expect(t.totalPaise).toBe(22400);
    expect(t.roundOffPaise).toBe(0);
  });
});

describe("gstSummary", () => {
  it("groups by rate", () => {
    const a = { ...computeLine(base), gstRate: 12 };
    const b = { ...computeLine({ ...base, gstRate: 5 }), gstRate: 5 };
    const s = gstSummary([a, a, b]);
    expect(s.map((x) => x.rate)).toEqual([5, 12]);
    expect(s[1].taxablePaise).toBe(20000);
  });
});

describe("misc", () => {
  it("detects inter-state", () => {
    expect(isInterState("36", "36")).toBe(false);
    expect(isInterState("36", "29")).toBe(true);
    expect(isInterState("36", "")).toBe(false);
  });
  it("amount in words, Indian system", () => {
    expect(amountInWords(0)).toBe("Zero Rupees Only");
    expect(amountInWords(12345)).toBe("One Hundred Twenty Three Rupees and Forty Five Paise Only");
    expect(amountInWords(15000000)).toBe("One Lakh Fifty Thousand Rupees Only");
    expect(amountInWords(1234567800)).toBe("One Crore Twenty Three Lakh Forty Five Thousand Six Hundred Seventy Eight Rupees Only");
  });
  it("formats rupees", () => {
    expect(formatINR(123456)).toBe("₹1,234.56");
  });
});
