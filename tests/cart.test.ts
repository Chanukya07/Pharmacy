import { describe, it, expect } from "vitest";
import { addToCart, lineUnits, swapProduct } from "@/lib/cart";
import type { DrugInfo } from "@/lib/drug/types";

const p = { id: "a", packSize: 10 } as DrugInfo;

describe("addToCart", () => {
  it("adds a line, then raises it on a repeat", () => {
    let c = addToCart([], p, 10);
    c = addToCart([{ ...c[0], disc: "5" }], p, 4);
    expect(c).toHaveLength(1);
    expect([c[0].packs, c[0].loose, c[0].disc, lineUnits(c[0])]).toEqual(["1", "4", "5", 14]);
  });
  it("keeps different products apart", () => {
    expect(addToCart(addToCart([], p, 1), { ...p, id: "b" }, 1)).toHaveLength(2);
  });
});

describe("swapProduct", () => {
  const q = { ...p, id: "b" };
  it("keeps the quantity on the new product", () => {
    expect(swapProduct(addToCart([], p, 14), 0, q).map((l) => [l.p.id, lineUnits(l)])).toEqual([["b", 14]]);
  });
  it("merges into a line that already has it", () => {
    const c = addToCart(addToCart([], p, 10), q, 5);
    expect(swapProduct(c, 0, q).map((l) => [l.p.id, lineUnits(l)])).toEqual([["b", 15]]);
  });
});
