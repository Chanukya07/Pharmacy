import { describe, it, expect } from "vitest";
import { addToCart, lineUnits } from "@/lib/cart";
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
