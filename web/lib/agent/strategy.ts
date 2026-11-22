/** Strategy builder + backtester (the alphaforge.one flow): plain English → rule spec → historical test.
 *  Long-only, next-day-open entries, no leverage. Past behaviour, not a forecast. */
import type { Bar } from "../model";
import { fingerprint, type Evidence, type Ledger } from "./ledger";
import { atr, maxDrawdown } from "./quant";

export type EntryRule =
  | { kind: "breakout"; lookback: number; volMult: number }
  | { kind: "near_high"; withinPct: number }
  | { kind: "rsi_bounce"; below: number }
  | { kind: "sma_cross"; fast: number; slow: number }
  | { kind: "pullback"; rsiDip: number; ema: number };

export type StrategySpec = {
  name: string; entry: EntryRule; trendFilter: number | null;
  stopAtr: number; targetR: number; trailEma: number | null; timeStopDays: number; riskPct: number;
  rules: string[]; assumptions: string[];
};

const num = (rx: RegExp, s: string, d: number) => { const m = s.match(rx); return m ? Number(m[1]) : d; };

export function buildStrategy(text: string): StrategySpec {
  const q = text.toLowerCase();
  let entry: EntryRule;
  if (/52[- ]?week high|near (the )?high/.test(q)) entry = { kind: "near_high", withinPct: num(/within (\d+(?:\.\d+)?)\s*%/, q, 3) };
  else if (/rsi/.test(q) && /(oversold|bounce|below)/.test(q)) entry = { kind: "rsi_bounce", below: num(/rsi\b[^.]*?(?:below|under|<)\s*(\d+)/, q, 30) };
  else if (/cross/.test(q)) entry = { kind: "sma_cross", fast: num(/(\d+)\s*(?:-day)?\s*(?:sma|ema|dma)?\s*(?:crosses|cross)/, q, 20), slow: num(/(?:above|over)\s*(?:the\s*)?(\d+)/, q, 50) };
  else if (/pullback|dip/.test(q)) entry = { kind: "pullback", rsiDip: num(/rsi\b[^.]*?(?:below|under|<)\s*(\d+)/, q, 40), ema: 20 };
  else entry = { kind: "breakout", lookback: num(/(\d+)[- ]?day high/, q, 55), volMult: num(/(\d+(?:\.\d+)?)\s*x\s*(?:avg|average)?\s*volume/, q, 1.5) };
  const trendFilter = /no trend filter|ignore trend/.test(q) ? null : num(/above (?:the )?(\d+)[- ]?day/, q, 200);
  const spec: StrategySpec = {
    name: ({ breakout: "Breakout", near_high: "Near 52-week high", rsi_bounce: "RSI oversold bounce", sma_cross: "Moving-average crossover", pullback: "Pullback in uptrend" } as const)[entry.kind],
    entry, trendFilter: entry.kind === "rsi_bounce" && !/above/.test(q) ? null : trendFilter,
    stopAtr: num(/(\d+(?:\.\d+)?)\s*(?:x\s*)?atr/, q, 2), targetR: num(/(\d+(?:\.\d+)?)\s*r\b|target (\d+(?:\.\d+)?)/, q, 2.5),
    trailEma: /trail/.test(q) ? num(/trail(?:ing)? (?:on |with |the )?(\d+)/, q, 20) : null,
    timeStopDays: num(/(\d+)\s*(?:sessions|days) (?:time stop|max)/, q, 20), riskPct: num(/risk (\d+(?:\.\d+)?)\s*%/, q, 1), rules: [], assumptions: [],
  };
  const e = spec.entry;
  spec.rules = [
    e.kind === "breakout" ? `Enter when the close exceeds the prior ${e.lookback}-day high on at least ${e.volMult}× average volume`
      : e.kind === "near_high" ? `Enter when the close is within ${e.withinPct}% of the 52-week high`
      : e.kind === "rsi_bounce" ? `Enter when RSI(14) crosses back above ${e.below} from below`
      : e.kind === "sma_cross" ? `Enter when the ${e.fast}-day average crosses above the ${e.slow}-day average`
      : `Enter when RSI(14) dipped below ${e.rsiDip} in the last 5 sessions and the close reclaims the ${e.ema}-day average`,
    ...(spec.trendFilter ? [`Only when the close is above its ${spec.trendFilter}-day average`] : []),
    `Stop ${spec.stopAtr}× ATR(14) below entry; target ${spec.targetR}R`,
    ...(spec.trailEma ? [`After +1R, trail the stop on the ${spec.trailEma}-day average`] : []),
    `Exit after ${spec.timeStopDays} sessions if neither stop nor target is hit`,
    `Risk ${spec.riskPct}% of equity per trade`,
  ];
  spec.assumptions = ["Entries fill at the next session's open", "Stops and targets fill at their level (no gap modelling beyond the open)",
    "No costs or slippage in this quick test — the worker backtester adds them", "One position per symbol at a time"];
  return spec;
}

const sma = (v: number[], n: number, i: number) => (i < n - 1 ? NaN : v.slice(i - n + 1, i + 1).reduce((a, b) => a + b, 0) / n);
function emaSeries(v: number[], n: number) { const k = 2 / (n + 1); let p = NaN; return v.map((x, i) => (i < n - 1 ? NaN : (p = Number.isNaN(p) ? sma(v, n, i) : x * k + p * (1 - k)))); }
function rsiSeries(v: number[], n = 14) {
  const out = [NaN]; let g = 0, l = 0;
  for (let i = 1; i < v.length; i++) { const d = v[i] - v[i - 1], up = Math.max(d, 0), dn = Math.max(-d, 0);
    if (i <= n) { g += up / n; l += dn / n; out.push(i === n ? (l === 0 ? 100 : 100 - 100 / (1 + g / l)) : NaN); continue; }
    g = (g * (n - 1) + up) / n; l = (l * (n - 1) + dn) / n; out.push(l === 0 ? 100 : 100 - 100 / (1 + g / l)); }
  return out;
}

export type BtTrade = { ticker: string; entryDate: string; exitDate: string; entry: number; exit: number; r: number; reason: string };

export function backtest(ledger: Ledger, spec: StrategySpec, series: Record<string, Bar[]>): { ev: Evidence; trades: BtTrade[]; curve: { d: string; r: number }[] } {
  const trades: BtTrade[] = [];
  for (const [ticker, bars] of Object.entries(series)) {
    const c = bars.map((b) => b.close), v = bars.map((b) => b.volume);
    const rsi = rsiSeries(c), trail = spec.trailEma ? emaSeries(c, spec.trailEma) : null;
    const e = spec.entry; const emaE = e.kind === "pullback" ? emaSeries(c, e.ema) : null;
    let i = 252 > bars.length - 30 ? 60 : 210;
    while (i < bars.length - 2) {
      const trendOk = spec.trendFilter == null || c[i] > sma(c, spec.trendFilter, i);
      let sig = false;
      if (trendOk) {
        if (e.kind === "breakout") { const hh = Math.max(...bars.slice(i - e.lookback, i).map((b) => b.high)); const va = v.slice(i - 20, i).reduce((a, b) => a + b, 0) / 20; sig = c[i] > hh && v[i] >= e.volMult * va; }
        else if (e.kind === "near_high") { const hi = Math.max(...bars.slice(Math.max(0, i - 252), i + 1).map((b) => b.high)); sig = c[i] >= hi * (1 - e.withinPct / 100) && c[i - 1] < hi * (1 - e.withinPct / 100); }
        else if (e.kind === "rsi_bounce") sig = rsi[i - 1] < e.below && rsi[i] >= e.below;
        else if (e.kind === "sma_cross") sig = sma(c, e.fast, i - 1) <= sma(c, e.slow, i - 1) && sma(c, e.fast, i) > sma(c, e.slow, i);
        else sig = rsi.slice(i - 5, i).some((x) => x < e.rsiDip) && c[i] > emaE![i] && c[i - 1] <= emaE![i - 1];
      }
      if (!sig) { i++; continue; }
      const entry = bars[i + 1].open, a = atr(bars.slice(0, i + 1));
      let stop = entry - spec.stopAtr * a; const risk = entry - stop; const target = entry + risk * spec.targetR;
      let j = i + 1, exit = entry, reason = "time";
      for (; j < Math.min(bars.length, i + 1 + spec.timeStopDays); j++) {
        const b = bars[j];
        if (b.low <= stop) { exit = Math.min(b.open, stop); reason = "stop"; break; }
        if (b.high >= target) { exit = Math.max(b.open, target); reason = "target"; break; }
        if (trail && b.close - entry >= risk && !Number.isNaN(trail[j])) stop = Math.max(stop, trail[j]);
        exit = b.close;
      }
      j = Math.min(j, bars.length - 1);
      trades.push({ ticker, entryDate: bars[i + 1].d, exitDate: bars[j].d, entry, exit, r: risk > 0 ? (exit - entry) / risk : 0, reason });
      i = j + 1;
    }
  }
  trades.sort((a, b) => a.exitDate.localeCompare(b.exitDate));
  let cum = 0; const curve = trades.map((t) => ({ d: t.exitDate, r: Math.round((cum += t.r) * 100) / 100 }));
  const wins = trades.filter((t) => t.r > 0), losses = trades.filter((t) => t.r <= 0);
  const gw = wins.reduce((s, t) => s + t.r, 0), gl = Math.abs(losses.reduce((s, t) => s + t.r, 0));
  const eqPct = trades.reduce((eq, t) => eq * (1 + t.r * spec.riskPct / 100), 1);
  const r2 = (x: number) => Math.round(x * 100) / 100;
  const ev = ledger.write({ tool: "backtest@1", agent: "strategy", subject: Object.keys(series).join(","),
    params: { strategy: spec.name, stopAtr: spec.stopAtr, targetR: spec.targetR, trend: spec.trendFilter, timeStop: spec.timeStopDays, riskPct: spec.riskPct },
    window: { from: Object.values(series)[0]?.[0]?.d ?? null, to: Object.values(series)[0]?.at(-1)?.d ?? null, observations: Object.values(series).reduce((a, b) => a + b.length, 0) },
    inputs: fingerprint(Object.entries(series).map(([t, b]) => `${t}:${b.length}:${b.at(-1)?.close}`).join("|")),
    values: { trades: trades.length, winRatePct: trades.length ? r2(wins.length / trades.length * 100) : null, profitFactor: gl ? r2(gw / gl) : null,
      expectancyR: trades.length ? r2((gw - gl) / trades.length) : null, totalR: r2(gw - gl), equityReturnPct: r2((eqPct - 1) * 100),
      maxDrawdownR: r2(-Math.min(0, ...curve.map((p, k) => p.r - Math.max(0, ...curve.slice(0, k + 1).map((x) => x.r))))),
      maxDrawdownPct: r2(maxDrawdown([1, ...trades.reduce<number[]>((acc, t) => [...acc, (acc.at(-1) ?? 1) * (1 + t.r * spec.riskPct / 100)], [])])) },
    notes: trades.length < 30 ? [`Only ${trades.length} trades — too few to judge an edge.`] : [] });
  return { ev, trades, curve };
}
