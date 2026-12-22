import { describe, it, expect } from "vitest";
import { csvCell, forecast, isStillOnOrder, parseDays, type ForecastInput } from "@/lib/reorder";

const now = new Date("2026-06-15T12:00:00+05:30");
const inDays = (n: number) => new Date(now.getTime() + n * 86400000);
const run = (o: Partial<ForecastInput>) =>
  forecast({ days: 14, soldUnits: 900, firstSeen: inDays(-200), batches: [{ qty: 50, expiry: inDays(400) }], level: 10, onOrder: 0, packSize: 10, ...o }, now);

describe("reorder forecast", () => {
  it("suggests whole packs to cover the horizon and keep the reorder level", () => {
    const f = run({}); // 10/day, 50 on hand: need 140 - 50 + 10 = 100
    expect(f).toMatchObject({ avgDaily: 10, historyDays: 90, daysLeft: 5, packs: 10 });
    expect(run({ soldUnits: 909 }).packs).toBe(11);
  });

  it("orders nothing when stock lasts beyond the horizon", () => {
    expect(run({ batches: [{ qty: 200, expiry: inDays(400) }] })).toMatchObject({ daysLeft: 20, packs: 0 });
  });

  it("with no sales, only tops up to the reorder level", () => {
    expect(run({ soldUnits: 0, firstSeen: null, batches: [] })).toMatchObject({ avgDaily: 0, daysLeft: 0, packs: 1 });
    expect(run({ soldUnits: 0 })).toMatchObject({ daysLeft: Infinity, packs: 0 });
    expect(run({ soldUnits: -5 }).avgDaily).toBe(0);
  });

  it("averages a new product over the days it has been stocked, at least a week", () => {
    expect(run({ soldUnits: 100, firstSeen: inDays(-9) })).toMatchObject({ historyDays: 10, avgDaily: 10 });
    expect(run({ soldUnits: 35, firstSeen: inDays(-4) })).toMatchObject({ historyDays: 7, avgDaily: 5 });
  });

  it("ignores expired stock and counts near-expiry stock only until it expires", () => {
    expect(run({ batches: [{ qty: 500, expiry: inDays(-1) }] })).toMatchObject({ stock: 0, daysLeft: 0, packs: 15 });
    // 100 units expiring in 3 days: only 30 can be sold, then 40 more last 4 days.
    const f = run({ batches: [{ qty: 40, expiry: inDays(300) }, { qty: 100, expiry: inDays(3) }] });
    expect(f.daysLeft).toBeCloseTo(7);
    expect(f.wasted).toBe(70);
    expect(f.packs).toBe(8); // 140 demand - 70 sold + 10 to keep
  });

  it("takes open orders off the suggestion", () => {
    expect(run({ onOrder: 60 }).packs).toBe(4);
    expect(run({ onOrder: 100 }).packs).toBe(0);
  });
});

describe("open orders", () => {
  const ordered = new Date("2026-06-10T15:00:00+05:30");
  const purchase = (enteredAt: Date, day: string) => ({ id: `c${enteredAt.getTime().toString(36)}abcdefgh`, date: new Date(`${day}T00:00:00+05:30`) });
  const open = (p: ReturnType<typeof purchase>[]) => isStillOnOrder(ordered, p, now);

  it("counts until a delivery is entered after the order, even the same day", () => {
    expect(open([])).toBe(true);
    expect(open([purchase(new Date("2026-06-10T09:00:00+05:30"), "2026-06-10")])).toBe(true);
    expect(open([purchase(new Date("2026-06-10T18:00:00+05:30"), "2026-06-10")])).toBe(false);
  });
  it("is not closed by back-entering an older invoice", () => {
    expect(open([purchase(inDays(0), "2026-06-01")])).toBe(true);
  });
  it("lapses after 30 days", () => {
    expect(isStillOnOrder(inDays(-30), [], now)).toBe(true);
    expect(isStillOnOrder(inDays(-31), [], now)).toBe(false);
  });
});

it("neutralises spreadsheet formulas in CSV", () => {
  for (const bad of ["=1+1", "+1", "-1", "@SUM(A1)", "\t=1", "  =1"]) expect(csvCell(bad)).toBe(`"'${bad}"`);
  expect(csvCell('Dolo "650"')).toBe('"Dolo ""650"""');
  expect(csvCell(-5)).toBe('"-5"');
});

it("falls back to 14 days for a bad horizon", () => {
  expect([parseDays("30"), parseDays(undefined), parseDays("0"), parseDays("999"), parseDays("x")]).toEqual([30, 14, 14, 14, 14]);
});
