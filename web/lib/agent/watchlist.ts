/** Watchlist check ("what changed"): each name's move over a window against its home index, judged against
 *  the name's own usual move. Method inspired by the Bigdata.com watchlist skill; rebuilt here (no text or code copied).
 *  Every number goes to the evidence ledger; nothing here is a view on any name. */
import type { Bar } from "../model";
import { fmt } from "./explain";
import { fingerprint, type Evidence, type Ledger } from "./ledger";

export const TYPICAL_SESSIONS = 60, CAP_PCT = 10, SMA = 200, RSI_UPPER = 70, RSI_LOWER = 30;
const r2 = (v: number | null) => (v == null || !Number.isFinite(v) ? null : Math.round(v * 100) / 100);

/** The benchmark a name is measured against. Crypto and metals have none. */
export function homeIndex(row: { market: string; exchange: string }): string | null {
  const x = row.exchange.toUpperCase();
  if (x === "CRYPTO" || x === "METALS") return null;
  if (x === "UK") return "FTSE 100";
  if (x === "JP") return "NIKKEI 225";
  return row.market === "US" ? "S&P 500" : "NIFTY 50";
}

/** Sessions in the window the question asks about: today (1), this week (5) or this month (21). */
export function windowSessions(text: string): number {
  if (/\bmonth\b/i.test(text)) return 21;
  if (/\bweek\b|\b5 (days|sessions)\b|\bfive days\b/i.test(text)) return 5;
  return 1;
}
export const windowLabel = (n: number) => (n === 1 ? "today" : n === 5 ? "this week" : "this month");

/** Wilder RSI; flat stretches read 50. */
export function rsiSeries(closes: number[], n = 14): (number | null)[] {
  const out: (number | null)[] = closes.map(() => null);
  let g = 0, l = 0;
  const val = () => (g === 0 && l === 0 ? 50 : l === 0 ? 100 : 100 - 100 / (1 + g / l));
  for (let i = 1; i < closes.length; i++) {
    const ch = closes[i] - closes[i - 1], up = Math.max(ch, 0), dn = Math.max(-ch, 0);
    if (i <= n) { g += up / n; l += dn / n; if (i === n) out[i] = val(); }
    else { g = (g * (n - 1) + up) / n; l = (l * (n - 1) + dn) / n; out[i] = val(); }
  }
  return out;
}

const sd = (xs: number[]) => {
  if (xs.length < 2) return 0;
  const m = xs.reduce((a, b) => a + b, 0) / xs.length;
  return Math.sqrt(xs.reduce((a, b) => a + (b - m) ** 2, 0) / (xs.length - 1));
};

/** One ledger entry per name: move, index move, excess, usual move, and the crossings inside the window. */
export function moveVsIndex(ledger: Ledger, ticker: string, bars: Bar[], indexName: string | null, indexBars: Bar[], sessions: number): Evidence {
  const idx = new Map(indexBars.map((b) => [b.d, b.close]));
  const hasIdx = !!indexName && indexBars.length > 0;
  const common = hasIdx ? bars.filter((b) => idx.has(b.d)) : bars;
  const w = common.slice(-(sessions + 1));
  const first = w[0], last = w.at(-1);
  const ret = first && last && w.length > 1 ? last.close / first.close - 1 : null;
  const idxRet = hasIdx && first && last && w.length > 1 ? idx.get(last.d)! / idx.get(first.d)! - 1 : null;

  // Usual move: spread of daily (excess) returns over the sessions before the window, scaled to the window length.
  const base = common.slice(0, Math.max(0, common.length - sessions)).slice(-(TYPICAL_SESSIONS + 1));
  const daily = base.slice(1).map((b, i) => b.close / base[i].close - 1 - (hasIdx ? idx.get(b.d)! / idx.get(base[i].d)! - 1 : 0));
  const typical = sd(daily) * Math.sqrt(sessions) * 100;
  const threshold = Math.min(2 * typical, CAP_PCT);
  const excess = ret != null && idxRet != null ? (ret - idxRet) * 100 : null;
  const move = excess ?? (ret == null ? null : ret * 100);

  // Crossings between the first and last bar of the window, on the name's own full history.
  const closes = bars.map((b) => b.close);
  const i1 = last ? bars.findIndex((b) => b.d === last.d) : -1, i0 = first ? bars.findIndex((b) => b.d === first.d) : -1;
  const smaAt = (i: number) => (i >= SMA - 1 ? closes.slice(i - SMA + 1, i + 1).reduce((a, b) => a + b, 0) / SMA : null);
  const s0 = i0 >= 0 ? smaAt(i0) : null, s1 = i1 >= 0 ? smaAt(i1) : null;
  const crossed200 = s0 != null && s1 != null && (closes[i0] > s0) !== (closes[i1] > s1) ? (closes[i1] > s1 ? "above" : "below") : null;
  const rsi = rsiSeries(closes);
  const r0 = i0 >= 0 ? rsi[i0] : null, r1 = i1 >= 0 ? rsi[i1] : null;
  const rsiCross = r0 != null && r1 != null ? (r0 <= RSI_UPPER && r1 > RSI_UPPER ? `above ${RSI_UPPER}` : r0 >= RSI_LOWER && r1 < RSI_LOWER ? `below ${RSI_LOWER}` : null) : null;

  const notes: string[] = [];
  if (!hasIdx) notes.push("No home index for this market; the plain move is shown.");
  if (daily.length < TYPICAL_SESSIONS) notes.push(`Usual move from ${daily.length} sessions instead of ${TYPICAL_SESSIONS}.`);
  if (w.length < sessions + 1) notes.push(`Only ${Math.max(0, w.length - 1)} sessions available for a ${sessions}-session window.`);

  return ledger.write({ tool: "move_vs_index@1", agent: "quant", subject: ticker,
    params: { sessions, index: indexName ?? "none", typicalSessions: TYPICAL_SESSIONS, capPct: CAP_PCT, sma: SMA, rsiUpper: RSI_UPPER, rsiLower: RSI_LOWER },
    window: { from: first?.d ?? null, to: last?.d ?? null, observations: sessions },
    inputs: fingerprint([...w, ...base].map((b) => `${b.d}:${b.close.toFixed(4)}:${idx.get(b.d) ?? ""}`).join("|")),
    values: { close: r2(last?.close ?? null), returnPct: r2(ret == null ? null : ret * 100), indexReturnPct: r2(idxRet == null ? null : idxRet * 100),
      excessPct: r2(excess), typicalPct: r2(typical), thresholdPct: r2(threshold),
      bigMove: move != null && daily.length >= 2 && Math.abs(move) > threshold, crossed200, rsiStart: r2(r0), rsiEnd: r2(r1), rsiCross },
    notes });
}

export type WatchRow = {
  ticker: string; evidence: string; index: string | null; close: number | null; movePct: number | null; indexMovePct: number | null;
  excessPct: number | null; typicalPct: number | null; flags: string[]; statement: string;
};

const num = (e: Evidence, k: string) => (typeof e.values[k] === "number" ? (e.values[k] as number) : null);
/** One decimal, or two for moves under 0.1% so a tiny move doesn't read "-0.0%". */
const p = (v: number | null) => fmt.pct(v, v != null && Math.abs(v) < 0.1 ? 2 : 1);

/** Rows for the card and one statement per name, flagged names first, largest move first. */
export function rankWatchlist(evs: Evidence[]): WatchRow[] {
  const moveOf = (e: Evidence) => Math.abs(num(e, "excessPct") ?? num(e, "returnPct") ?? 0);
  const largest = evs.length > 1 ? [...evs].sort((a, b) => moveOf(b) - moveOf(a))[0] : undefined;
  const rows = evs.map((e): WatchRow => {
    const index = e.params.index === "none" ? null : String(e.params.index);
    const flags: string[] = [];
    if (e.values.bigMove === true) flags.push("Moved beyond its usual range");
    if (largest && e === largest && moveOf(e) > 0) flags.push("Largest move in the list");
    if (e.values.crossed200) flags.push(`Crossed ${e.values.crossed200} its 200-day average`);
    if (e.values.rsiCross) flags.push(`RSI crossed ${e.values.rsiCross}`);
    const n = e.window?.observations ?? 1;
    const span = `${n} session${n === 1 ? "" : "s"}`;
    let statement = index
      ? `${e.subject} moved ${p(num(e, "returnPct"))} over ${span} against ${index} at ${p(num(e, "indexReturnPct"))}, ${p(num(e, "excessPct"))} relative to the index; its usual move over that span is about ${p(num(e, "typicalPct"))}.`
      : `${e.subject} moved ${p(num(e, "returnPct"))} over ${span}; its market has no home index, and its usual move over that span is about ${p(num(e, "typicalPct"))}.`;
    if (e.values.crossed200) statement += ` It crossed ${e.values.crossed200} its 200-day average.`;
    if (e.values.rsiCross) statement += ` RSI (14) crossed ${e.values.rsiCross}.`;
    return { ticker: e.subject, evidence: e.id, index, close: num(e, "close"), movePct: num(e, "returnPct"), indexMovePct: num(e, "indexReturnPct"),
      excessPct: num(e, "excessPct"), typicalPct: num(e, "typicalPct"), flags, statement };
  });
  return rows.sort((a, b) => Number(b.flags.length > 0) - Number(a.flags.length > 0) || Math.abs(b.excessPct ?? b.movePct ?? 0) - Math.abs(a.excessPct ?? a.movePct ?? 0));
}
