/**
 * Calendar dates as "YYYY-MM-DD" / "YYYY-MM" strings in IST.
 *
 * The server runs in UTC (Vercel, CI) and the owner's browser in IST. Local-time Date maths renders
 * different text on each side (React hydration error #418) and, combined with toISOString(), keys a
 * local-midnight date to the previous UTC day. Strings plus UTC arithmetic avoid both.
 */
const IST_DAY = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit" });

/** Today's date in IST, e.g. "2026-11-23". */
export function istToday(now: Date = new Date()): string {
  return IST_DAY.format(now);
}

const parseYm = (ym: string) => { const [y, m] = ym.split("-").map(Number); return { y, m: m - 1 }; };
const iso = (t: number) => new Date(t).toISOString().slice(0, 10);

/** The IST date n whole days before today, e.g. istDaysAgo(1) is yesterday in IST. Stable all day long. */
export function istDaysAgo(n: number, now: Date = new Date()): string {
  const [y, m, d] = istToday(now).split("-").map(Number);
  return iso(Date.UTC(y, m - 1, d) - n * 864e5);
}

/** "YYYY-MM" shifted by n months. */
export function addMonths(ym: string, n: number): string {
  const { y, m } = parseYm(ym);
  return new Date(Date.UTC(y, m + n, 1)).toISOString().slice(0, 7);
}

/** 42 days (6 weeks, Sunday first) covering the month. */
export function monthGrid(ym: string): string[] {
  const { y, m } = parseYm(ym);
  const first = Date.UTC(y, m, 1);
  const start = first - new Date(first).getUTCDay() * 864e5;
  return Array.from({ length: 42 }, (_, i) => iso(start + i * 864e5));
}

/** "November 2026". */
export function monthLabel(ym: string): string {
  const { y, m } = parseYm(ym);
  return new Intl.DateTimeFormat("en-IN", { timeZone: "UTC", month: "long", year: "numeric" }).format(new Date(Date.UTC(y, m, 1)));
}
