import { expect, it } from "vitest";
import { passwordProblem } from "@/lib/passwords";

it("refuses published defaults and short passwords", () => {
  for (const p of ["change-me-now", "staff123", "short", ""]) expect(passwordProblem(p), p).toBeTruthy();
  expect(passwordProblem("a-long-own-one")).toBeNull();
});
