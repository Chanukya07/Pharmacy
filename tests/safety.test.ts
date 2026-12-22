import { describe, expect, it } from "vitest";
import * as XLSX from "xlsx";
import { parseDate, parseExpiry, parseUpload } from "@/lib/import";
import { quoteLine, type CartLine } from "@/lib/cart";
import { matchLine } from "@/lib/rx/match";
import type { DrugDataProvider, DrugInfo } from "@/lib/drug/types";
import type { RxLine } from "@/lib/rx/extract";
import { istDay } from "@/lib/time";

const drug = (name: string, salt: string, strength: string, form = "Tablet", brand = name.split(" ")[0]): DrugInfo =>
  ({ id: name, name, brand, manufacturer: "x", salt, strength, form, packSize: 10, hsn: "3004", gstRate: 5, schedule: "NONE", inStock: 100, mrpPaise: 1000 });

describe("imported dates", () => {
  it("reads month names and Indian order, and refuses what it cannot read", () => {
    expect(parseExpiry("Mar-28")?.toISOString().slice(0, 10)).toBe("2028-03-31");
    expect(parseExpiry("01-03-28")?.toISOString().slice(0, 7)).toBe("2028-03");
    for (const bad of ["0827", "827", "13/27", "31/02/2027", "soon"]) expect(parseExpiry(bad), bad).toBeNull();
    expect(istDay(parseDate("05-01-26")!)).toBe("2026-01-05");
    expect(parseDate("31/02/2026")).toBeNull();
    expect(parseDate("31/13/2026")).toBeNull();
  });

  it("reads Excel date cells by their value, not their display style", async () => {
    const ws = XLSX.utils.aoa_to_sheet([["expiry", "date"], [46082, 46027]]);
    ws.A2.z = "mmm-yy";
    ws.B2.z = "m/d/yy";
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, "s");
    const [row] = await parseUpload(new File([XLSX.write(wb, { type: "buffer", bookType: "xlsx" })], "a.xlsx"));
    expect(row).toEqual({ expiry: "2026-03-01", date: "2026-01-05" });
  });

  it("turns a corrupt file into a message", async () => {
    const zip = new Uint8Array([0x50, 0x4b, 3, 4, 1, 2, 3, 4, 5]);
    await expect(parseUpload(new File([zip], "a.xlsx"))).rejects.toThrow("Could not read");
  });
});

describe("pricing a bill line", () => {
  const line = (over: Partial<CartLine>): CartLine => ({
    p: { ...drug("A", "a", "1mg"), inStock: 105, batches: [{ qty: 5, mrpPaise: 10000 }, { qty: 100, mrpPaise: 13000 }] },
    packs: "2", loose: "0", disc: "0", ...over,
  });

  it("charges each batch at its own MRP", () => {
    expect(quoteLine(line({}), false).parts?.reduce((a, p) => a + p.totalPaise, 0)).toBe(24500);
  });

  it("answers bad input with a message instead of throwing", () => {
    for (const over of [{ disc: "101" }, { disc: "-5" }, { disc: "x" }, { packs: "1.5" }, { packs: "0" }, { packs: "99" }])
      expect(quoteLine(line(over), false).problem, JSON.stringify(over)).toBeTruthy();
  });
});

describe("prescription safety", () => {
  const master = [drug("Pantop 40", "pantoprazole", "40mg"), drug("Glycomet 500", "metformin", "500mg"), drug("Moxif 400", "moxifloxacin", "400mg"), drug("Digene Gel", "antacid", "170ml", "Syrup")];
  const has = (a: string, b: string) => a.toLowerCase().includes(b.toLowerCase());
  const provider: DrugDataProvider = {
    name: "fake",
    searchByName: async (q) => master.filter((p) => has(p.name, q) || has(p.salt, q)),
    searchBySalt: async (s) => master.filter((p) => has(p.salt, s)),
    getById: async () => null,
    alternatives: async () => [],
  };
  const match = (name: string, genericName: string, strength = "") =>
    matchLine(provider, { name, genericName, strength, quantity: 1, quantityUnit: "packs", asWritten: name, unclear: false } as RxLine);

  it("never swaps in an unstocked brand or another release type on its own", async () => {
    for (const [name, salt, strength] of [["Tab Pantocid DSR", "pantoprazole", "40mg"], ["Tab Gluconorm SR 500", "metformin", ""], ["Glycomet SR 500", "metformin", ""]]) {
      const m = await match(name, salt, strength);
      expect(m.product, name).toBeNull();
      expect(m.status, name).toBe("check");
    }
  });

  it("never preselects a tablet for drops or a gel", async () => {
    expect((await match("Moxif Eye Drops", "moxifloxacin")).product).toBeNull();
    expect((await match("Glycomet Gel", "metformin")).product).toBeNull();
    expect((await match("Digene Gel", "")).product?.name).toBe("Digene Gel");
  });
});
