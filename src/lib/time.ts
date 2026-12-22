// The store runs on Indian time, whatever the server's time zone is (Vercel uses UTC). IST has no DST.
const TZ = "Asia/Kolkata";

/** "YYYY-MM-DD" in IST. */
export const istDay = (d = new Date()) => d.toLocaleDateString("en-CA", { timeZone: TZ });
export const startOfDay = (day: string) => new Date(`${day}T00:00:00.000+05:30`);
export const endOfDay = (day: string) => new Date(`${day}T23:59:59.999+05:30`);
export const fmtDate = (d: Date) => d.toLocaleDateString("en-GB", { timeZone: TZ });
export const fmtDateTime = (d: Date) => d.toLocaleString("en-IN", { timeZone: TZ });

/** Indian financial year (April to March) containing the date. */
export function financialYear(d: Date) {
  const [y, m] = istDay(d).split("-").map(Number);
  const first = m >= 4 ? y : y - 1;
  return { start: startOfDay(`${first}-04-01`), end: endOfDay(`${first + 1}-03-31`) };
}
