/** The live price as a daily candle: which session a price belongs to, and how it joins the stored bars. Pure.
 *
 *  quotes_live holds only a last price and the previous close, so a day's real open, high and low are not known
 *  until the worker stores the bar. A candle added here is built only from prices seen while the app was open;
 *  the chart labels it that way and shows no open for it. */
import type { Bar } from "./model";

/** First, highest and lowest price received in one session since the app was opened. */
export type Seen = { session: string; first: number; high: number; low: number };
export type LiveTick = { session: string; price: number; seen?: Seen };
/** none: stored bars only. updated: the last stored bar follows the price. added: a new, provisional bar. */
export type Merged = { bars: Bar[]; change: "none" | "updated" | "added" };

const isCrypto = (ticker: string) => ticker.endsWith("-USD");

/** Live quotes always carry Yahoo-style symbols, so the suffix gives the exchange. */
function timeZone(ticker: string): string {
  if (isCrypto(ticker)) return "UTC";
  if (ticker.endsWith(".NS") || ticker.startsWith("^NSE")) return "Asia/Kolkata";
  if (ticker.endsWith(".L") || ticker === "^FTSE") return "Europe/London";
  if (ticker.endsWith(".T") || ticker === "^N225") return "Asia/Tokyo";
  return "America/New_York";
}

const formats = new Map<string, Intl.DateTimeFormat>();
function dayIn(tz: string, t: number): string {
  let f = formats.get(tz);
  if (!f) formats.set(tz, (f = new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" })));
  return f.format(t);
}

/** The session a quote's time falls in, as "YYYY-MM-DD" in the exchange's timezone. Exchanges are shut at weekends,
 *  so a price stamped then is Friday's. Exchange holidays are not known here. */
export function sessionDate(ticker: string, ts: string): string | null {
  const t = Date.parse(ts);
  if (!Number.isFinite(t)) return null;
  const day = dayIn(timeZone(ticker), t);
  if (isCrypto(ticker)) return day;
  const d = new Date(`${day}T00:00:00Z`);
  const back = d.getUTCDay() === 6 ? 1 : d.getUTCDay() === 0 ? 2 : 0;
  d.setUTCDate(d.getUTCDate() - back);
  return d.toISOString().slice(0, 10);
}

/** Add one price to what was seen; a new session starts again. */
export function seeTick(seen: Seen | undefined, session: string, price: number): Seen {
  if (seen?.session !== session) return { session, first: price, high: price, low: price };
  return { ...seen, high: Math.max(seen.high, price), low: Math.min(seen.low, price) };
}

/** Stored bars with the live price in them. `tick` is null when there is no fresh quote. */
export function mergeLiveBar(bars: Bar[], tick: LiveTick | null): Merged {
  const last = bars.at(-1);
  if (!last || !tick || tick.session < last.d) return { bars, change: "none" };
  const { session, price } = tick;
  const seen = tick.seen?.session === session ? tick.seen : { session, first: price, high: price, low: price };
  const high = Math.max(seen.high, price), low = Math.min(seen.low, price);
  if (session === last.d) {
    return { bars: [...bars.slice(0, -1), { ...last, high: Math.max(last.high, high), low: Math.min(last.low, low), close: price }], change: "updated" };
  }
  return { bars: [...bars, { d: session, open: seen.first, high, low, close: price, volume: 0 }], change: "added" };
}
