import { describe, expect, it } from "vitest";
import { gstr1Sheets } from "@/lib/gstr1";
import { isGstin } from "@/lib/gstin";
import { range } from "@/lib/reports";
import type { GstRow } from "@/lib/reports";

const row = (over: Partial<GstRow> = {}): GstRow => ({
  docType: "Invoice", docNo: "INV-1", date: new Date(), day: "01/12/2026", original: "", interState: false, gstin: "", placeOfSupply: "36",
  invoiceTotalPaise: 11200, hsn: "3004", name: "A", qty: 10, gstRate: 12, taxablePaise: 10000, igstPaise: 0, cgstPaise: 600, sgstPaise: 600, totalPaise: 11200, ...over,
});
const sheet = (rows: GstRow[], name: string) => gstr1Sheets(rows).find((s) => s.name === name)!.rows.slice(1);

describe("GSTR-1 tables", () => {
  const b2b = row({ docNo: "INV-2", gstin: "36ABCDE1234F1Z5" });
  const big = row({ docNo: "INV-3", interState: true, placeOfSupply: "29", invoiceTotalPaise: 2_00_000_00, cgstPaise: 0, sgstPaise: 0, igstPaise: 1200 });
  const credit = row({ docType: "Credit Note", docNo: "CN-1", original: "INV-1", qty: -5, taxablePaise: -5000, cgstPaise: -300, sgstPaise: -300, totalPaise: -5600 });
  const exempt = row({ docNo: "INV-4", gstRate: 0, cgstPaise: 0, sgstPaise: 0, totalPaise: 10000 });
  const rows = [row(), b2b, big, credit, exempt];

  it("puts each sale in one table, netting small credit notes", () => {
    expect(sheet(rows, "b2b")).toEqual([["36ABCDE1234F1Z5", "INV-2", "01/12/2026", 112, "36", 12, 100, 0, 6, 6]]);
    expect(sheet(rows, "b2cl")).toEqual([["INV-3", "01/12/2026", 200000, "29", 12, 100, 12, 0, 0]]);
    expect(sheet(rows, "b2cs")).toEqual([["36", 12, 50, 0, 3, 3]]);
    expect(sheet(rows, "nil")).toEqual([["Intra-state", 100]]);
  });

  it("lists registered buyers' credit notes and counts documents", () => {
    expect(sheet([{ ...credit, gstin: b2b.gstin }], "cdnr")).toHaveLength(1);
    expect(sheet(rows, "cdnr")).toEqual([]);
    expect(sheet(rows, "docs")).toEqual([["Invoices for outward supply", "INV-1", "INV-4", 4, 0], ["Credit notes", "CN-1", "CN-1", 1, 0]]);
  });

  it("summarises by HSN and rate", () => {
    expect(sheet(rows, "hsn")).toEqual([["3004", "NOS", 0, 10, 100, 100, 0, 0, 0], ["3004", "NOS", 12, 25, 280, 250, 12, 9, 9]]);
  });
});

describe("inputs", () => {
  it("checks the GSTIN shape", () => {
    expect(isGstin("36ABCDE1234F1Z5")).toBe(true);
    expect(isGstin("36ABCDE1234F1X5")).toBe(false);
  });
  it("ignores a nonsense date instead of failing", () => {
    expect(range("abc", "2026-13-45").start.getTime()).not.toBeNaN();
  });
});
