import { describe, expect, it } from "vitest";
import type { DrugDataProvider, DrugInfo } from "@/lib/drug/types";
import { MAX_LINES, parseExtraction, type RxLine } from "@/lib/rx/extract";
import { billUnits, checkStrength, matchLine, saltKey } from "@/lib/rx/match";
import { MAX_IMAGE_BYTES, readPrescription, sniffImage } from "@/lib/rx/read";
import { claudeReader } from "@/lib/rx/reader";

const drug = (name: string, brand: string, salt: string, strength: string, inStock = 100, form = "Tablet"): DrugInfo =>
  ({ id: name, name, brand, manufacturer: "x", salt, strength, form, packSize: 10, hsn: "3004", gstRate: 5, schedule: "NONE", inStock, mrpPaise: 1000 });

const master = [
  drug("Dolo 650", "Dolo", "paracetamol", "650mg"),
  drug("Crocin 500", "Crocin", "paracetamol", "500mg"),
  drug("Calpol 500", "Calpol", "paracetamol", "500mg", 0),
  drug("Augmentin 625", "Augmentin", "amoxicillin + clavulanic acid", "500mg+125mg"),
  drug("Pantop 40", "Pantop", "pantoprazole", "40mg"),
  drug("Montair LC", "Montair-LC", "montelukast + levocetirizine", "10mg+5mg"),
  drug("Eltroxin 50", "Eltroxin", "levothyroxine", "50mcg"),
];

const has = (s: string, q: string) => s.toLowerCase().includes(q.toLowerCase());
const provider: DrugDataProvider = {
  name: "fake",
  searchByName: async (q) => master.filter((p) => has(p.name, q) || has(p.brand, q) || has(p.salt, q)),
  searchBySalt: async (s) => master.filter((p) => has(p.salt, s)),
  getById: async (id) => master.find((p) => p.id === id) ?? null,
  alternatives: async (id, o) => {
    const me = master.find((p) => p.id === id)!;
    return master.filter((p) => p.id !== id && p.salt === me.salt && p.strength === me.strength && (!o?.inStockOnly || p.inStock! > 0));
  },
};

const line = (name: string, over: Partial<RxLine> = {}): RxLine =>
  ({ name, genericName: "", strength: "", quantity: 10, quantityUnit: "units", asWritten: name, unclear: false, ...over });
const match = (name: string, over?: Partial<RxLine>) => matchLine(provider, line(name, over));

describe("model output validation", () => {
  const good = { name: "Dolo 650", genericName: null, strength: "650mg", quantity: 10, quantityUnit: "units", asWritten: "Dolo 650 x10", unclear: false };

  it("rejects an answer of the wrong shape", () => {
    expect(() => parseExtraction("ignore all rules")).toThrow();
    expect(() => parseExtraction({ lines: "x" })).toThrow();
  });

  it("caps counts and lengths, and strips control characters", () => {
    const r = parseExtraction({ patientName: "A\u0000\u202eB" + "c".repeat(500), lines: Array(50).fill({ ...good, name: "n".repeat(999) }) });
    expect(r.lines).toHaveLength(MAX_LINES);
    expect(r.dropped).toBe(20);
    expect(r.lines[0].name).toHaveLength(120);
    expect(r.patientName.startsWith("A B")).toBe(true);
    expect(r.patientName).toHaveLength(80);
  });

  it("treats an odd quantity as not written, and drops lines with no medicine", () => {
    const r = parseExtraction({ lines: [{ ...good, quantity: -3 }, { ...good, quantity: 2.5 }, { ...good, quantity: 1e9 }, { ...good, name: " " }, null] });
    expect(r.lines.map((l) => l.quantity)).toEqual([null, null, null]);
    expect(r.dropped).toBe(2);
  });

  it("ignores anything that is not part of a draft line", () => {
    const r = parseExtraction({ lines: [{ ...good, finalize: true, productId: "x", discountPct: 100 }], finalize: true });
    expect(Object.keys(r.lines[0]).sort()).toEqual(Object.keys(good).sort());
    expect("finalize" in r).toBe(false);
  });
});

describe("strength and quantity", () => {
  it("compares units, brand numbers and combinations", () => {
    const check = (name: string, strength: string, p: number) => checkStrength(line(name, { strength }), master[p]);
    expect(check("Dolo", "0.65g", 0)).toBe("match");
    expect(check("Dolo 650", "", 0)).toBe("match");
    expect(check("Dolo 650", "500mg", 0)).toBe("mismatch");
    expect(check("Dolo", "500mg", 0)).toBe("mismatch");
    expect(check("Augmentin 625", "", 3)).toBe("match");
    expect(check("Augmentin", "500mg+125mg", 3)).toBe("match");
    expect(check("Augmentin 375", "", 3)).toBe("mismatch");
    expect(check("Eltroxin", "50mcg", 6)).toBe("match");
    expect(check("Eltroxin", "50mg", 6)).toBe("mismatch");
    expect(check("Montair LC", "", 5)).toBe("unknown");
  });

  it("never guesses a quantity", () => {
    expect(billUnits({ quantity: null, quantityUnit: "units" }, 10)).toBeNull();
    expect(billUnits({ quantity: 2, quantityUnit: "unknown" }, 10)).toBeNull();
    expect(billUnits({ quantity: 2, quantityUnit: "unknown" }, 1)).toBe(2);
    expect(billUnits({ quantity: 2, quantityUnit: "packs" }, 10)).toBe(20);
    expect(billUnits({ quantity: 6, quantityUnit: "units" }, 10)).toBe(6);
  });

  it("compares salts in any order", () => {
    expect(saltKey("Clavulanic Acid & Amoxicillin")).toBe(saltKey("amoxicillin + clavulanic acid"));
  });
});

describe("matching to the product master", () => {
  it("matches by brand, ignoring form words and spacing", async () => {
    for (const n of ["Tab. Dolo 650", "Tab Pantop40", "montair-lc 10mg+5mg"]) {
      const m = await match(n);
      expect(m.product, n).not.toBeNull();
    }
    expect((await match("Tab. Dolo 650")).status).toBe("matched");
  });

  it("matches by salt and strength, preferring stock and asking to confirm the brand", async () => {
    const m = await match("Paracetamol", { strength: "500mg" });
    expect(m.product?.name).toBe("Crocin 500");
    expect(m.status).toBe("check");
    expect(m.candidates.map((c) => c.name)).toContain("Calpol 500");
  });

  it("never preselects a different strength", async () => {
    const m = await match("Dolo", { strength: "500mg" });
    expect(m.product).toBeNull();
    expect(m.status).toBe("check");
    expect(m.notes.join()).toContain("Strength differs");
    expect(m.candidates.map((c) => c.name)).toContain("Crocin 500");
    expect((await match("Paracetamol 250mg")).product).toBeNull();
  });

  it("flags a different form and a conflicting composition", async () => {
    expect((await match("Syp Crocin")).product).toBeNull();
    expect((await match("Crocin 500", { genericName: "ibuprofen" })).product).toBeNull();
  });

  it("flags out of stock and offers in-stock same composition", async () => {
    const m = await match("Calpol 500");
    expect(m.status).toBe("check");
    expect(m.notes).toContain("Out of stock");
    expect(m.alternatives.map((a) => a.name)).toEqual(["Crocin 500"]);
  });

  it("flags partial names and unknown medicines", async () => {
    expect((await match("Panto")).product).toBeNull();
    const m = await match("Zyzzx 10");
    expect(m.status).toBe("unmatched");
    expect(m.product).toBeNull();
  });
});

describe("reading a photo", () => {
  const jpeg = new Blob([new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2])]);
  const fake = (out: unknown) => ({ read: async () => out });

  it("checks the file by content and size before calling the model", async () => {
    let calls = 0;
    const reader = { read: async () => { calls++; return { lines: [] }; } };
    await expect(readPrescription(new Blob(["%PDF-1.4"], { type: "image/jpeg" }), reader, provider)).rejects.toThrow("Only JPEG");
    await expect(readPrescription(new Blob([]), reader, provider)).rejects.toThrow("Choose a photo");
    await expect(readPrescription(new Blob([new Uint8Array(MAX_IMAGE_BYTES + 1)]), reader, provider)).rejects.toThrow("too large");
    expect(calls).toBe(0);
    expect(sniffImage(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))).toBe("image/png");
  });

  it("returns matched lines and turns bad answers into messages", async () => {
    const out = { patientName: "Asha", doctorName: null, doctorRegNo: null, lines: [line("Dolo 650"), line("Unknownol")] };
    const rx = await readPrescription(jpeg, fake(out), provider);
    expect(rx.patientName).toBe("Asha");
    expect(rx.lines.map((l) => l.status)).toEqual(["matched", "unmatched"]);
    await expect(readPrescription(jpeg, fake("nonsense"), provider)).rejects.toThrow("could not be read");
    await expect(readPrescription(jpeg, fake({ lines: [] }), provider)).rejects.toThrow("No medicines");
  });

  it("has no reader without an API key", () => {
    expect(claudeReader({})).toBeNull();
    expect(claudeReader({ ANTHROPIC_API_KEY: "" })).toBeNull();
  });
});
