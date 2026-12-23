/** Live quotes: rows written by the local bridge into quotes_live, pushed to the browser by Supabase Realtime.
 *  Pure helpers only — the subscription lives in components/live/LiveQuotes.tsx. */

import { seeTick, sessionDate, type Seen } from "./live-bar";

export type LiveQuote = {
  ticker: string; ltp: number; prevClose: number | null; chgPct: number | null;
  source: string; ts: string; updatedAt: string;
  /** Prices received this session since the app was opened (set by upsertQuote). */
  seen?: Seen;
};

export type Freshness = "live" | "delayed" | "stale";

/** The bridge heartbeats every 120 s, so anything older than ~2.5 min means the feed stopped. */
export const LIVE_MAX_AGE_S = 150;
export const DELAYED_MAX_AGE_S = 15 * 60;

const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : null);

export function fromRow(r: Record<string, unknown>): LiveQuote | null {
  const ltp = num(r.ltp);
  if (!r.ticker || ltp == null || ltp <= 0) return null;
  return {
    ticker: String(r.ticker), ltp, prevClose: num(r.prev_close), chgPct: num(r.chg_pct),
    source: String(r.source ?? ""), ts: String(r.ts ?? r.updated_at ?? ""), updatedAt: String(r.updated_at ?? r.ts ?? ""),
  };
}

export function freshness(updatedAt: string, now: number): Freshness {
  const age = (now - Date.parse(updatedAt)) / 1000;
  if (!Number.isFinite(age)) return "stale";
  return age <= LIVE_MAX_AGE_S ? "live" : age <= DELAYED_MAX_AGE_S ? "delayed" : "stale";
}

/** Insert or replace, ignoring out-of-order events (an older tick never overwrites a newer one). */
export function upsertQuote(map: Record<string, LiveQuote>, q: LiveQuote): Record<string, LiveQuote> {
  const cur = map[q.ticker];
  if (cur && Date.parse(cur.ts) > Date.parse(q.ts)) return map;
  const session = sessionDate(q.ticker, q.ts);
  return { ...map, [q.ticker]: session ? { ...q, seen: seeTick(cur?.seen, session, q.ltp) } : q };
}

/** Summary for the header pill. */
export function feedSummary(map: Record<string, LiveQuote>, now: number): { count: number; live: number; lastAgeS: number | null } {
  const qs = Object.values(map);
  const latest = qs.reduce((m, q) => Math.max(m, Date.parse(q.updatedAt) || 0), 0);
  return {
    count: qs.length,
    live: qs.filter((q) => freshness(q.updatedAt, now) === "live").length,
    lastAgeS: latest ? Math.max(0, Math.round((now - latest) / 1000)) : null,
  };
}

/** "15 days ago", "3 hours ago", "less than a minute ago". */
export function ageText(seconds: number): string {
  const units: [string, number][] = [["day", 86400], ["hour", 3600], ["minute", 60]];
  for (const [name, size] of units) {
    const n = Math.floor(seconds / size);
    if (n >= 1) return `${n} ${name}${n > 1 ? "s" : ""} ago`;
  }
  return "less than a minute ago";
}

/** Text of the header pill. `now` is 0 until the page has hydrated; until then the feed reads as connecting. */
export function feedLabel(map: Record<string, LiveQuote>, now: number, connected: boolean): { text: string; title: string; on: boolean } {
  const s = feedSummary(map, now);
  if (!now || !connected) return { text: "Prices: connecting", title: "Connecting to the live price feed", on: false };
  if (s.lastAgeS == null) return { text: "Prices: no data", title: "No live prices yet. Start the price bridge: python -m swingt.live", on: false };
  const age = ageText(s.lastAgeS);
  if (s.live > 0) return { text: `Prices: ${s.live} live`, title: `${s.live} of ${s.count} symbols live, last update ${age}`, on: true };
  return { text: `Prices stopped ${age}`, on: false,
    title: `Live prices stopped updating ${age} (${s.count} symbols). The market is closed or the price bridge is not running. Pages show the last close.` };
}

/** DEMO mode only: a small deterministic wobble around the generated price so the interface shows ticking. */
export function demoPrice(base: number, ticker: string, step: number): number {
  let h = 2166136261;
  for (const c of `${ticker}:${step}`) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
  const u = ((h >>> 0) % 10_000) / 10_000 - 0.5; // -0.5..0.5
  return Math.round(base * (1 + u * 0.004) * 100) / 100; // ±0.2%
}

/** DEMO mode only: the range of the simulated prices up to `step`, for the same candle logic as LIVE. */
export function demoSeen(base: number, ticker: string, step: number, session: string): Seen {
  let seen = seeTick(undefined, session, demoPrice(base, ticker, 1));
  for (let s = 2; s <= step; s++) seen = seeTick(seen, session, demoPrice(base, ticker, s));
  return seen;
}
