/** Quant analyst tools: deterministic numbers over stored bars. Each call writes one ledger entry. */
import type { Bar, StockRow } from "../model";
import { fingerprint, type Evidence, type Ledger } from "./ledger";

const r2 = (v: number | null) => (v == null || !Number.isFinite(v) ? null : Math.round(v * 100) / 100);
const inputsOf = (bars: Bar[]) => fingerprint(bars.map((b) => `${b.d}:${b.close.toFixed(4)}`).join("|"));

export function returns(bars: Bar[]) { return bars.slice(1).map((b, i) => b.close / bars[i].close - 1); }

export function maxDrawdown(closes: number[]) {
  let peak = closes[0] ?? 0, dd = 0;
  for (const c of closes) { peak = Math.max(peak, c); dd = Math.min(dd, c / peak - 1); }
  return dd * 100;
}

export function atr(bars: Bar[], n = 14) {
  let a = 0;
  bars.forEach((x, i) => {
    const tr = i === 0 ? x.high - x.low : Math.max(x.high - x.low, Math.abs(x.high - bars[i - 1].close), Math.abs(x.low - bars[i - 1].close));
    a = i < n ? a + tr / n : (a * (n - 1) + tr) / n;
  });
  return a;
}

export function assetLookup(ledger: Ledger, row: StockRow): Evidence {
  return ledger.write({ tool: "asset_lookup@1", agent: "quant", subject: row.ticker, params: {}, window: null, inputs: fingerprint(row.ticker),
    values: { name: row.name, market: row.market, sector: row.sector, currency: row.currency, price: r2(row.price), score: row.score, signal: row.signal,
      rsi: r2(row.rsi), pe: r2(row.pe), roe: r2(row.roe), de: r2(row.de), beta: r2(row.beta), above200: row.above200, rsVsBench: r2(row.rsVsBench) } });
}

/** Annualised return, volatility, max drawdown over the last `days` sessions. */
export function computeMetrics(ledger: Ledger, ticker: string, bars: Bar[], days = 252): Evidence {
  const w = bars.slice(-days - 1);
  const rets = returns(w);
  const mean = rets.reduce((a, b) => a + b, 0) / Math.max(1, rets.length);
  const sd = Math.sqrt(rets.reduce((a, b) => a + (b - mean) ** 2, 0) / Math.max(1, rets.length - 1));
  const total = w.length > 1 ? w.at(-1)!.close / w[0].close - 1 : 0;
  const annRet = rets.length ? ((1 + total) ** (252 / rets.length) - 1) * 100 : null;
  return ledger.write({ tool: "compute_metrics@1", agent: "quant", subject: ticker, params: { days },
    window: { from: w[0]?.d ?? null, to: w.at(-1)?.d ?? null, observations: w.length }, inputs: inputsOf(w),
    values: { returnPct: r2(total * 100), annReturnPct: r2(annRet), annVolPct: r2(sd * Math.sqrt(252) * 100), maxDrawdownPct: r2(maxDrawdown(w.map((b) => b.close))),
      atrPct: r2(w.length ? atr(w) / w.at(-1)!.close * 100 : null) },
    notes: w.length < days * 0.8 ? [`Only ${w.length} sessions available for a ${days}-session window.`] : [] });
}

/** Sensitivity to the period: the same metrics over 3, 6 and 12 months. */
export function stressWindow(ledger: Ledger, ticker: string, bars: Bar[]): Evidence[] {
  return [63, 126, 252].map((d) => computeMetrics(ledger, ticker, bars, d));
}

export function correlation(ledger: Ledger, series: Record<string, Bar[]>, days = 126): Evidence {
  const ts = Object.keys(series);
  const rets = ts.map((t) => returns(series[t].slice(-days - 1)));
  const n = Math.min(...rets.map((r) => r.length));
  const corr = (a: number[], b: number[]) => {
    const x = a.slice(-n), y = b.slice(-n); const mx = x.reduce((s, v) => s + v, 0) / n, my = y.reduce((s, v) => s + v, 0) / n;
    let num = 0, dx = 0, dy = 0; for (let i = 0; i < n; i++) { num += (x[i] - mx) * (y[i] - my); dx += (x[i] - mx) ** 2; dy += (y[i] - my) ** 2; }
    return num / Math.sqrt(dx * dy || 1);
  };
  const values: Record<string, number | null> = {};
  for (let i = 0; i < ts.length; i++) for (let j = i + 1; j < ts.length; j++) values[`${ts[i]}~${ts[j]}`] = r2(corr(rets[i], rets[j]));
  return ledger.write({ tool: "correlation_matrix@1", agent: "quant", subject: ts.join(","), params: { days }, window: { from: null, to: null, observations: n },
    inputs: fingerprint(ts.map((t) => inputsOf(series[t])).join("|")), values });
}

export function portfolioMetrics(ledger: Ledger, weights: Record<string, number>, series: Record<string, Bar[]>, days = 252): Evidence {
  const ts = Object.keys(weights); const tot = ts.reduce((a, t) => a + weights[t], 0) || 1;
  const rets = ts.map((t) => returns(series[t].slice(-days - 1)));
  const n = Math.min(...rets.map((r) => r.length));
  const port = Array.from({ length: n }, (_, i) => ts.reduce((a, t, k) => a + (weights[t] / tot) * rets[k][rets[k].length - n + i], 0));
  let eq = 1; const curve = port.map((r) => (eq *= 1 + r));
  const mean = port.reduce((a, b) => a + b, 0) / Math.max(1, n);
  const sd = Math.sqrt(port.reduce((a, b) => a + (b - mean) ** 2, 0) / Math.max(1, n - 1));
  const top = Math.max(...ts.map((t) => weights[t] / tot * 100));
  return ledger.write({ tool: "portfolio_metrics@1", agent: "quant", subject: ts.map((t) => `${t}:${weights[t]}`).join(","), params: { days, rebalance: "none" },
    window: { from: null, to: null, observations: n }, inputs: fingerprint(ts.map((t) => inputsOf(series[t])).join("|")),
    values: { returnPct: r2((eq - 1) * 100), annVolPct: r2(sd * Math.sqrt(252) * 100), maxDrawdownPct: r2(maxDrawdown([1, ...curve])), largestWeightPct: r2(top) } });
}

export function positionSize(ledger: Ledger, p: { ticker: string; currency: string; capital: number; riskPct: number; maxPosPct: number; entry: number; stop: number; rr: number }): Evidence {
  const per = Math.abs(p.entry - p.stop);
  const byRisk = per > 0 ? Math.floor(p.capital * p.riskPct / 100 / per) : 0;
  const byCap = Math.floor(p.capital * p.maxPosPct / 100 / p.entry);
  const qty = Math.max(0, Math.min(byRisk, byCap));
  return ledger.write({ tool: "position_size@1", agent: "quant", subject: p.ticker,
    params: { capital: p.capital, riskPct: p.riskPct, maxPosPct: p.maxPosPct, entry: r2(p.entry), stop: r2(p.stop), rr: p.rr }, window: null, inputs: fingerprint(JSON.stringify(p)),
    values: { qty, qtyByRisk: byRisk, qtyByCap: byCap, riskAmount: r2(qty * per), positionValue: r2(qty * p.entry), pctOfCapital: r2(qty * p.entry / p.capital * 100),
      target: r2(p.entry > p.stop ? p.entry + per * p.rr : p.entry - per * p.rr), stopDistancePct: r2(per / p.entry * 100), capped: byCap < byRisk } });
}

export function screen(ledger: Ledger, rows: StockRow[], name: string, test: (r: StockRow) => boolean): { ev: Evidence; rows: StockRow[] } {
  const hit = rows.filter(test).sort((a, b) => b.score - a.score);
  const ev = ledger.write({ tool: "screen@1", agent: "quant", subject: name, params: { universe: rows.length }, window: null,
    inputs: fingerprint(rows.map((r) => `${r.ticker}:${r.score}`).join("|")),
    values: { matches: hit.length, universe: rows.length, top: hit.slice(0, 10).map((r) => r.ticker).join(", ") } });
  return { ev, rows: hit };
}
