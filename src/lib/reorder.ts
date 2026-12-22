// Reorder forecast. Pure functions only; database reads are in reorderData.ts.
import { isExpired } from "./stock";
import { istDay } from "./time";

export const DEFAULT_DAYS = 14;
export const MAX_DAYS = 90;
/** Sales history used for the daily average. */
export const LOOKBACK_DAYS = 90;
/** Shortest period sales are averaged over, so one busy first day is not read as the daily rate. */
export const MIN_HISTORY_DAYS = 7;
/** An order line with no delivery stops counting as "on order" after this many days. */
export const ORDER_LAPSE_DAYS = 30;

const DAY = 86400000;
const dayNo = (d: Date) => Date.parse(istDay(d)) / DAY;

export const parseDays = (v: unknown) => {
  const n = Number(v);
  return Number.isInteger(n) && n >= 1 && n <= MAX_DAYS ? n : DEFAULT_DAYS;
};

export type ForecastInput = {
  days: number; // horizon
  soldUnits: number; // sold in the last LOOKBACK_DAYS, net of returns
  firstSeen: Date | null; // when the product was first stocked or sold
  batches: { qty: number; expiry: Date }[];
  level: number; // stock to keep, in base units
  onOrder: number; // base units on open orders
  packSize: number;
};

export type Forecast = {
  avgDaily: number;
  historyDays: number;
  stock: number; // unexpired units on hand
  wasted: number; // units that will expire unsold within the horizon
  daysLeft: number; // Infinity when nothing is selling and there is stock
  packs: number; // suggested order; 0 = nothing to order
};

export function forecast(i: ForecastInput, now = new Date()): Forecast {
  const age = i.firstSeen ? dayNo(now) - dayNo(i.firstSeen) + 1 : 0;
  const historyDays = Math.min(LOOKBACK_DAYS, Math.max(MIN_HISTORY_DAYS, age));
  const avgDaily = Math.max(0, i.soldUnits) / historyDays;

  const usable = i.batches
    .filter((b) => b.qty > 0 && !isExpired(b.expiry, now))
    .sort((a, b) => a.expiry.getTime() - b.expiry.getTime());
  // Sell first-expiry-first at the average rate; a batch can only be sold until it expires.
  let t = 0; // days from now until the stock sold so far is used up
  let sold = 0; // within the horizon
  let endStock = 0; // still on the shelf and unexpired when the horizon ends
  let wasted = 0;
  for (const b of usable) {
    const expiresIn = (b.expiry.getTime() - now.getTime()) / DAY;
    const take = avgDaily ? Math.min(b.qty, avgDaily * Math.max(0, expiresIn - t)) : 0;
    const inHorizon = avgDaily ? Math.min(take, avgDaily * Math.max(0, i.days - t)) : 0;
    sold += inHorizon;
    if (avgDaily) t += take / avgDaily;
    if (expiresIn > i.days) endStock += b.qty - inHorizon;
    else wasted += b.qty - take;
  }
  const stock = usable.reduce((a, b) => a + b.qty, 0);
  const daysLeft = stock === 0 ? 0 : avgDaily ? t : Infinity;

  const needs = daysLeft < i.days || stock <= i.level;
  // Cover the demand stock cannot meet and end the horizon at the level, less what is already coming.
  const short = avgDaily * i.days - sold + i.level - endStock - i.onOrder;
  const packs = needs && short > 1e-6 ? Math.ceil((short - 1e-6) / i.packSize) : 0;
  return { avgDaily, historyDays, stock, wasted: Math.round(wasted), daysLeft, packs };
}

/** When a cuid was generated; Purchase has no created-at column. */
const cuidTime = (id: string) => parseInt(id.slice(1, 9), 36);

/**
 * Whether an order line still counts as stock on the way. It stops counting when a purchase of that product
 * from that supplier is entered after the order was created (and is not dated before the order's day),
 * or after ORDER_LAPSE_DAYS. Cancelled orders are never passed in.
 */
export function isStillOnOrder(orderedAt: Date, deliveries: { id: string; date: Date }[], now = new Date()) {
  if (dayNo(now) - dayNo(orderedAt) > ORDER_LAPSE_DAYS) return false;
  return !deliveries.some((p) => cuidTime(p.id) >= orderedAt.getTime() && dayNo(p.date) >= dayNo(orderedAt));
}

export function explain(f: Forecast, level: number, onOrder: number) {
  const n = (v: number) => (Math.round(v * 10) / 10).toString();
  return [
    f.avgDaily ? `Sells ${n(f.avgDaily)}/day (over ${f.historyDays} days)` : "No recent sales",
    f.stock === 0 ? "out of stock" : f.daysLeft === Infinity ? `${f.stock} in stock` : `${f.stock} in stock lasts ${n(f.daysLeft)} days`,
    f.wasted > 0 && `${f.wasted} will expire unsold`,
    `keep ${level}`,
    onOrder > 0 && `${onOrder} already on order`,
  ].filter(Boolean).join(" · ");
}

/** CSV cell. Text that a spreadsheet would run as a formula is prefixed with an apostrophe. */
export const csvCell = (v: string | number) => {
  let s = String(v);
  if (typeof v === "string" && /^\s*[=+\-@]|^[\t\r\n]/.test(s)) s = "'" + s;
  return `"${s.replace(/"/g, '""')}"`;
};
export const toCsv = (rows: (string | number)[][]) => rows.map((r) => r.map(csvCell).join(",")).join("\r\n");
