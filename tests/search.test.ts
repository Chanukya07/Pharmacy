import { describe, expect, it } from "vitest";
import { byRank, searchTerms, searchWhere } from "@/lib/search";

describe("medicine search", () => {
  it("splits the query into words that must all match", () => {
    expect(searchTerms("  Dolo   650 ")).toEqual(["dolo", "650"]);
    expect(searchWhere(["dolo", "650"]).AND).toHaveLength(2);
  });
  it("puts names starting with the word first", () => {
    const list = [{ name: "Acepara", brand: "" }, { name: "Zed", brand: "Para Co" }, { name: "Paracip", brand: "" }, { name: "Dolo", brand: "" }];
    expect(list.sort(byRank(["para"])).map((p) => p.name)).toEqual(["Paracip", "Zed", "Acepara", "Dolo"]);
  });
});
