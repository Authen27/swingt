/** Deterministic demo data. Same values all day; changes daily. Clearly labelled "Demo data" in the UI. */
import type {
  Bar, Briefing, EquityPoint, IndexQuote, JobRun, Market, Position, Signal, StockRow, Trade,
} from "../model";
import { label, score } from "../scoring";
import { istDaysAgo } from "../dates";
import type { PaperTrade } from "../paper";
import type { AnalystView, Impact, NewsItem, TrackRow } from "../news";

// ------------------------------------------------------------------ PRNG
function mulberry32(a: number) {
  return () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
function hash(s: string) { let h = 2166136261; for (const c of s) h = Math.imul(h ^ c.charCodeAt(0), 16777619); return h >>> 0; }
function gauss(r: () => number) { const u = Math.max(r(), 1e-9), v = r(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v); }
const DAY_SEED = () => Math.floor(Date.now() / 864e5);

// ------------------------------------------------------------------ universe
type U = [ticker: string, name: string, market: Market, sector: string, industry: string, price: number, mcapB: number];
const UNIVERSE: U[] = [
  ["RELIANCE", "Reliance Industries", "IN", "Energy", "Oil & Gas Refining", 1420, 230],
  ["TCS", "Tata Consultancy Services", "IN", "IT", "IT Services", 3480, 150],
  ["HDFCBANK", "HDFC Bank", "IN", "Financials", "Private Banks", 1980, 180],
  ["ICICIBANK", "ICICI Bank", "IN", "Financials", "Private Banks", 1395, 120],
  ["INFY", "Infosys", "IN", "IT", "IT Services", 1610, 80],
  ["BHARTIARTL", "Bharti Airtel", "IN", "Telecom", "Telecom Services", 2050, 140],
  ["SBIN", "State Bank of India", "IN", "Financials", "PSU Banks", 905, 98],
  ["LT", "Larsen & Toubro", "IN", "Industrials", "Engineering & Construction", 3860, 63],
  ["ITC", "ITC", "IN", "Consumer", "Tobacco & FMCG", 412, 62],
  ["HINDUNILVR", "Hindustan Unilever", "IN", "Consumer", "Personal Products", 2490, 70],
  ["BAJFINANCE", "Bajaj Finance", "IN", "Financials", "NBFC", 985, 73],
  ["MARUTI", "Maruti Suzuki", "IN", "Auto", "Passenger Vehicles", 15800, 60],
  ["M&M", "Mahindra & Mahindra", "IN", "Auto", "Passenger Vehicles", 3620, 54],
  ["SUNPHARMA", "Sun Pharmaceutical", "IN", "Healthcare", "Pharmaceuticals", 1760, 51],
  ["TITAN", "Titan Company", "IN", "Consumer", "Jewellery & Watches", 3740, 40],
  ["ULTRACEMCO", "UltraTech Cement", "IN", "Materials", "Cement", 12150, 42],
  ["NTPC", "NTPC", "IN", "Utilities", "Power Generation", 352, 41],
  ["TATAMOTORS", "Tata Motors", "IN", "Auto", "Passenger Vehicles", 690, 30],
  ["TATASTEEL", "Tata Steel", "IN", "Materials", "Steel", 168, 25],
  ["HCLTECH", "HCL Technologies", "IN", "IT", "IT Services", 1590, 52],
  ["AXISBANK", "Axis Bank", "IN", "Financials", "Private Banks", 1185, 44],
  ["KOTAKBANK", "Kotak Mahindra Bank", "IN", "Financials", "Private Banks", 2120, 50],
  ["ADANIPORTS", "Adani Ports & SEZ", "IN", "Industrials", "Ports & Logistics", 1440, 37],
  ["ASIANPAINT", "Asian Paints", "IN", "Consumer", "Paints", 2380, 27],
  ["TRENT", "Trent", "IN", "Consumer", "Retail", 5250, 22],
  ["BEL", "Bharat Electronics", "IN", "Industrials", "Defence Electronics", 412, 36],
  ["DRREDDY", "Dr. Reddy's Laboratories", "IN", "Healthcare", "Pharmaceuticals", 1285, 13],
  ["DIVISLAB", "Divi's Laboratories", "IN", "Healthcare", "Pharmaceuticals", 6420, 20],
  ["DIXON", "Dixon Technologies", "IN", "Industrials", "Electronics Manufacturing", 16900, 12],
  ["PERSISTENT", "Persistent Systems", "IN", "IT", "IT Services", 6050, 11],
  ["POLYCAB", "Polycab India", "IN", "Industrials", "Cables & Wires", 7280, 13],
  ["HAL", "Hindustan Aeronautics", "IN", "Industrials", "Aerospace & Defence", 4780, 38],
  ["COALINDIA", "Coal India", "IN", "Energy", "Coal", 395, 29],
  ["ETERNAL", "Eternal", "IN", "Consumer", "Online Services", 318, 35],
  ["AAPL", "Apple", "US", "Technology", "Consumer Electronics", 262, 3900],
  ["MSFT", "Microsoft", "US", "Technology", "Software", 512, 3800],
  ["NVDA", "NVIDIA", "US", "Technology", "Semiconductors", 188, 4600],
  ["AMZN", "Amazon", "US", "Consumer", "Internet Retail", 231, 2450],
  ["GOOGL", "Alphabet", "US", "Communication", "Internet Content", 254, 3050],
  ["META", "Meta Platforms", "US", "Communication", "Internet Content", 742, 1870],
  ["AVGO", "Broadcom", "US", "Technology", "Semiconductors", 345, 1620],
  ["TSLA", "Tesla", "US", "Consumer", "Autos", 428, 1380],
  ["JPM", "JPMorgan Chase", "US", "Financials", "Banks", 306, 840],
  ["V", "Visa", "US", "Financials", "Payments", 351, 680],
  ["LLY", "Eli Lilly", "US", "Healthcare", "Pharmaceuticals", 812, 730],
  ["COST", "Costco", "US", "Consumer", "Discount Stores", 942, 418],
  ["NFLX", "Netflix", "US", "Communication", "Entertainment", 1190, 505],
  ["AMD", "Advanced Micro Devices", "US", "Technology", "Semiconductors", 214, 347],
  ["PLTR", "Palantir", "US", "Technology", "Software", 181, 428],
  ["CRM", "Salesforce", "US", "Technology", "Software", 246, 236],
  ["XOM", "Exxon Mobil", "US", "Energy", "Oil & Gas", 116, 495],
  ["UNH", "UnitedHealth", "US", "Healthcare", "Managed Care", 342, 310],
];

const INR_PER_USD = 88.4;

// ------------------------------------------------------------------ price series
const seriesCache = new Map<string, Bar[]>();

export function bars(ticker: string, n = 300): Bar[] {
  const key = `${ticker}:${DAY_SEED()}:${n}`;
  const hit = seriesCache.get(key);
  if (hit) return hit;
  const u = UNIVERSE.find((x) => x[0] === ticker);
  const r = mulberry32(hash(ticker) ^ 0x9e37);
  const drift = (r() - 0.35) * 0.0016;
  const vol = 0.011 + r() * 0.014;
  const end = new Date(); end.setUTCHours(0, 0, 0, 0);
  const days: Date[] = [];
  for (const d = new Date(end); days.length < n; d.setUTCDate(d.getUTCDate() - 1)) {
    if (d.getUTCDay() !== 0 && d.getUTCDay() !== 6) days.unshift(new Date(d));
  }
  // walk backwards-anchored so the last close lands near the reference price
  const rets = days.map(() => drift + vol * gauss(r) + (r() < 0.02 ? (r() - 0.5) * 0.08 : 0));
  const total = rets.reduce((a, b) => a + b, 0);
  let px = (u?.[5] ?? 100) / Math.exp(total);
  const baseVol = 2e5 + r() * 4e6;
  const out = days.map((d, i) => {
    const open = px * (1 + gauss(r) * vol * 0.3);
    px = px * Math.exp(rets[i]);
    const hi = Math.max(open, px) * (1 + Math.abs(gauss(r)) * vol * 0.5);
    const lo = Math.min(open, px) * (1 - Math.abs(gauss(r)) * vol * 0.5);
    return { d: d.toISOString().slice(0, 10), open, high: hi, low: lo, close: px,
      volume: Math.round(baseVol * (0.6 + r() * 0.9) * (1 + Math.abs(rets[i]) * 25)) };
  });
  seriesCache.set(key, out);
  return out;
}

// ------------------------------------------------------------------ indicators
export function sma(v: number[], n: number) { return v.map((_, i) => (i < n - 1 ? null : v.slice(i - n + 1, i + 1).reduce((a, b) => a + b, 0) / n)); }
export function ema(v: number[], n: number) {
  const k = 2 / (n + 1); let p: number | null = null;
  return v.map((x, i) => { if (i < n - 1) return null; p = p === null ? v.slice(0, n).reduce((a, b) => a + b, 0) / n : x * k + p * (1 - k); return p; });
}
export function rsi(v: number[], n = 14) {
  const out: (number | null)[] = [null]; let g = 0, l = 0;
  for (let i = 1; i < v.length; i++) {
    const d = v[i] - v[i - 1], up = Math.max(d, 0), dn = Math.max(-d, 0);
    if (i <= n) { g += up / n; l += dn / n; out.push(i === n ? (l === 0 ? 100 : 100 - 100 / (1 + g / l)) : null); continue; }
    g = (g * (n - 1) + up) / n; l = (l * (n - 1) + dn) / n; out.push(l === 0 ? 100 : 100 - 100 / (1 + g / l));
  }
  return out;
}
export function atr(b: Bar[], n = 14) {
  let a = 0;
  b.forEach((x, i) => {
    const tr = i === 0 ? x.high - x.low : Math.max(x.high - x.low, Math.abs(x.high - b[i - 1].close), Math.abs(x.low - b[i - 1].close));
    a = i < n ? a + tr / n : (a * (n - 1) + tr) / n;
  });
  return a;
}

// ------------------------------------------------------------------ universe rows
const ret = (c: number[], k: number) => (c.length > k ? (c.at(-1)! / c.at(-1 - k)! - 1) * 100 : null);

let rowsCache: { day: number; rows: StockRow[] } | null = null;

export function stocks(): StockRow[] {
  const day = DAY_SEED();
  if (rowsCache?.day === day) return rowsCache.rows;
  const bench: Record<Market, number[]> = { IN: indexSeries("NIFTY 50").map((b) => b.close), US: indexSeries("S&P 500").map((b) => b.close) };
  const rows = UNIVERSE.map(([ticker, name, market, sector, industry, , mcapB]) => {
    const b = bars(ticker); const c = b.map((x) => x.close);
    const r = mulberry32(hash(ticker) ^ 0x51ed);
    const s200 = sma(c, 200).at(-1)!, e50 = ema(c, 50).at(-1)!, rs = rsi(c).at(-1)!;
    const hi = Math.max(...b.slice(-252).map((x) => x.high));
    const vol20 = b.slice(-21, -1).reduce((a, x) => a + x.volume, 0) / 20;
    const r3 = ret(c, 63), b3 = ret(bench[market], 63);
    const row: Omit<StockRow, "score" | "signal" | "setup"> = {
      ticker, name, market, exchange: market === "IN" ? "NSE" : r() > 0.4 ? "NASDAQ" : "NYSE", sector, industry,
      currency: market === "IN" ? "INR" : "USD", price: c.at(-1)!, chg: c.at(-1)! - c.at(-2)!, chgPct: ret(c, 1)!,
      rsi: rs, ret1w: ret(c, 5), ret1m: ret(c, 21), ret3m: r3, ret1y: ret(c, 250),
      pctFrom52wHigh: (c.at(-1)! / hi - 1) * 100, above200: c.at(-1)! > s200, above50: c.at(-1)! > e50,
      volX: b.at(-1)!.volume / vol20, rsVsBench: r3 !== null && b3 !== null ? r3 - b3 : null,
      mcap: market === "IN" ? mcapB * 1e9 * INR_PER_USD : mcapB * 1e9,
      pe: Math.round((12 + r() * 55) * 10) / 10, pb: Math.round((1.2 + r() * 12) * 10) / 10,
      roe: Math.round((6 + r() * 30) * 10) / 10, opm: Math.round((8 + r() * 35) * 10) / 10,
      revGrowth: Math.round((-4 + r() * 30) * 10) / 10, epsGrowth: Math.round((-12 + r() * 45) * 10) / 10,
      de: sector === "Financials" ? null : Math.round(r() * 140), divYield: Math.round(r() * 3.2 * 100) / 100,
      beta: Math.round((0.6 + r() * 1.1) * 100) / 100,
    };
    const sc = score({ ...row, rsVsBench: row.rsVsBench, ret1m: row.ret1m, ret3m: row.ret3m });
    const hh55 = Math.max(...b.slice(-56, -1).map((x) => x.high));
    const setup = row.above200 && c.at(-1)! >= hh55 * 0.985 ? "Breakout" as const
      : row.above200 && (row.rsi ?? 50) < 48 && (row.rsi ?? 50) > 32 ? "Pullback" as const : null;
    return { ...row, score: sc, signal: label(sc), setup };
  });
  rowsCache = { day, rows };
  return rows;
}

export function stock(ticker: string) { return stocks().find((s) => s.ticker === ticker) ?? null; }

/** "IT Services" → "IT services": lower-case for running text, but keep acronyms (IT, FMCG) in capitals. */
const lowerKeepAcronyms = (t: string) => t.split(" ").map((w) => (/^[A-Z0-9&]{2,}$/.test(w) ? w : w.toLowerCase())).join(" ");

export function businessSummary(s: StockRow) {
  return `${s.name} operates in ${lowerKeepAcronyms(s.industry)} within the ${lowerKeepAcronyms(s.sector)} sector, listed on ${s.exchange}. Figures shown are generated demo values for interface testing and do not describe the real company.`;
}

// ------------------------------------------------------------------ indices
const INDICES: [string, Market, number][] = [["NIFTY 50", "IN", 25850], ["BANK NIFTY", "IN", 58200], ["S&P 500", "US", 6720], ["NASDAQ", "US", 22950]];
function indexSeries(name: string) {
  const ref = INDICES.find((x) => x[0] === name)!;
  const r = mulberry32(hash(name));
  const out: Bar[] = []; let px = ref[2] * 0.86;
  const end = new Date(); end.setUTCHours(0, 0, 0, 0);
  for (let i = 299; i >= 0; i--) {
    const d = new Date(end.getTime() - i * 864e5 * 1.4);
    const open = px; px = px * Math.exp(0.0005 + 0.009 * gauss(r));
    out.push({ d: d.toISOString().slice(0, 10), open, high: Math.max(open, px) * 1.003, low: Math.min(open, px) * 0.997, close: px, volume: 0 });
  }
  const k = ref[2] / out.at(-1)!.close;
  return out.map((b) => ({ ...b, open: b.open * k, high: b.high * k, low: b.low * k, close: b.close * k }));
}
export function indices(): IndexQuote[] {
  return INDICES.map(([name, market]) => {
    const c = indexSeries(name).map((b) => b.close);
    return { name, market, value: c.at(-1)!, chg: c.at(-1)! - c.at(-2)!, chgPct: (c.at(-1)! / c.at(-2)! - 1) * 100, spark: c.slice(-30) };
  });
}
export function indexBars(name: string) { return indexSeries(name); }

// ------------------------------------------------------------------ signals
const STRATS = { Intraday: ["Opening range breakout", "VWAP reclaim"], Swing: ["55-day breakout", "Pullback to 20-day avg", "Relative strength leader"], Longterm: ["Quality at fair value", "Compounder trend"] } as const;

export function signals(): Signal[] {
  const r = mulberry32(DAY_SEED());
  const today = new Date();
  return stocks().filter((s) => s.signal !== "HOLD").slice(0, 40).flatMap((s, i) => {
    const horizon = (["Swing", "Swing", "Intraday", "Longterm"] as const)[i % 4];
    const side = s.signal === "BUY" ? "BUY" as const : "SELL" as const;
    const a = atr(bars(s.ticker));
    const m = horizon === "Intraday" ? 0.6 : horizon === "Swing" ? 2 : 4;
    const stop = side === "BUY" ? s.price - a * m : s.price + a * m;
    const target = side === "BUY" ? s.price + a * m * 2.5 : s.price - a * m * 2.5;
    const created = new Date(today.getTime() - Math.floor(r() * 5) * 864e5 - Math.floor(r() * 8) * 36e5);
    const strategies = STRATS[horizon];
    return [{
      id: `${s.ticker}-${horizon}`, ticker: s.ticker, name: s.name, market: s.market, horizon, side,
      strategy: strategies[i % strategies.length], entry: s.price, stop, target, rr: 2.5,
      confidence: Math.round(Math.min(95, Math.max(40, side === "BUY" ? s.score + r() * 10 : 100 - s.score + r() * 10))),
      status: r() < 0.25 ? "Executed" as const : r() < 0.1 ? "Expired" as const : "Pending" as const,
      createdAt: created.toISOString(), currency: s.currency,
      rationale: [
        s.above200 ? "Price above its 200-day average" : "Price below its 200-day average",
        `RSI ${Math.round(s.rsi ?? 0)}`,
        `${s.rsVsBench !== null && s.rsVsBench >= 0 ? "Outperformed" : "Underperformed"} benchmark by ${Math.abs(s.rsVsBench ?? 0).toFixed(1)} pts over 3 months`,
        s.setup ? `${s.setup} pattern on the daily chart` : `1-month return ${(s.ret1m ?? 0).toFixed(1)}%`,
      ],
    }];
  });
}

// ------------------------------------------------------------------ portfolio / paper / journal
const toInr = (v: number, cur: string) => (cur === "USD" ? v * INR_PER_USD : v);

export function positions(): Position[] {
  const r = mulberry32(4242);
  return stocks().filter((_, i) => i % 5 === 1).slice(0, 9).map((s, i) => {
    const avg = s.price * (0.86 + r() * 0.2);
    const qty = s.market === "IN" ? Math.max(1, Math.round(60000 / s.price)) : Math.max(1, Math.round(900 / s.price));
    const a = atr(bars(s.ticker));
    return {
      ticker: s.ticker, name: s.name, market: s.market, exchange: s.exchange, qty, avg, ltp: s.price,
      pnl: (s.price - avg) * qty, pnlPct: (s.price / avg - 1) * 100, dayPnl: s.chg * qty,
      strategy: ["55-day breakout", "Pullback to 20-day avg", "Quality at fair value"][i % 3],
      stop: Math.max(avg * 0.9, s.price - 2 * a), target: avg + (avg - (avg - 2 * a)) * 2.5, days: 3 + Math.floor(r() * 40),
      currency: s.currency, valueInr: toInr(s.price * qty, s.currency),
    };
  });
}

/** Rupees per dollar in DEMO. */
export const USD_INR = INR_PER_USD;

/** Sample paper trades: six open positions and the recent exits of the two scan strategies. */
export function paperTrades(): PaperTrade[] {
  const r = mulberry32(DAY_SEED() ^ 77);
  const now = Date.now();
  const open = stocks().filter((s) => s.signal === "BUY").slice(0, 6).map((s, i): PaperTrade => {
    const entry = s.price * (0.97 + r() * 0.05);
    const a = atr(bars(s.ticker));
    return {
      id: `sample-${s.ticker}`, ticker: s.ticker, name: s.name, currency: s.currency === "USD" ? "USD" : "INR",
      source: (["Intraday scan", "BTST scan", "Swing scan"] as const)[i % 3], entryAt: new Date(now - (i + 1) * 3.1 * 36e5).toISOString(),
      entry, qty: Math.round((s.market === "IN" ? 50000 : 600) / s.price) || 1, stop: entry - 1.5 * a, target: entry + 3 * a,
      exitAt: null, exit: null, exitReason: "", exitFx: null,
    };
  });
  const since = istDaysAgo(25);
  const closed = trades().filter((t) => t.date > since && (t.strategy === "Opening range breakout" || t.strategy === "BTST momentum")).map((t): PaperTrade => ({
    id: `sample-${t.id}`, ticker: t.ticker, name: t.name, currency: t.currency === "USD" ? "USD" : "INR",
    source: t.strategy === "BTST momentum" ? "BTST scan" : "Intraday scan", entryAt: `${t.date}T04:00:00.000Z`, entry: t.entry, qty: t.qty,
    stop: t.entry - (t.exit - t.entry) / t.r, target: null, exitAt: `${t.date}T09:30:00.000Z`, exit: t.exit,
    exitReason: t.r > 0 ? "Exited in profit" : "Stop reached", exitFx: toInr(1, t.currency),
  }));
  return [...open, ...closed];
}

export function trades(): Trade[] {
  const r = mulberry32(9001);
  const list = stocks();
  const out: Trade[] = [];
  for (let i = 0; i < 64; i++) {
    const s = list[Math.floor(r() * list.length)];
    const daysAgo = Math.round(i * 2.2 + r() * 2); // whole days back from today in IST, so the date holds all day
    const win = r() < 0.54;
    const rr = win ? 0.4 + r() * 2.6 : -(0.3 + r() * 0.9);
    const entry = s.price * (0.8 + r() * 0.3);
    const risk = entry * (0.03 + r() * 0.04);
    const exit = entry + rr * risk;
    const qty = s.market === "IN" ? Math.max(1, Math.round(50000 / entry)) : Math.max(1, Math.round(700 / entry));
    const strat = ["55-day breakout", "Pullback to 20-day avg", "Opening range breakout", "BTST momentum"][Math.floor(r() * 4)];
    const tagPool = ["A+ setup", "Followed plan", "Early exit", "Chased entry", "Earnings", "Trend day", "Moved stop"];
    out.push({
      id: `T${1000 + i}`, date: istDaysAgo(daysAgo), ticker: s.ticker, name: s.name, market: s.market, strategy: strat,
      side: "LONG", entry, exit, qty, pnl: toInr((exit - entry) * qty, s.currency), pnlPct: (exit / entry - 1) * 100, r: rr,
      holdDays: strat.startsWith("Opening") ? 0 : 1 + Math.floor(r() * 18),
      tags: [tagPool[Math.floor(r() * tagPool.length)], ...(r() < 0.4 ? [tagPool[Math.floor(r() * tagPool.length)]] : [])].filter((v, k, a) => a.indexOf(v) === k),
      notes: win ? "Entry per plan; scaled out near target." : "Stop hit after failed follow-through.", currency: s.currency, // entry/exit currency; pnl is INR
    });
  }
  return out;
}

/** Demo equity curve that ends at today's portfolio value, so the chart and the Portfolio figure agree.
 *  The benchmark starts at the same value as the portfolio. */
export function equityCurve(days = 90): EquityPoint[] {
  const r = mulberry32(31337);
  const nifty = indexSeries("NIFTY 50").slice(-days).map((b) => b.close);
  let eq = 1;
  const path = nifty.map(() => (eq *= 1 + 0.0009 + 0.0075 * gauss(r)));
  const end = positions().reduce((a, p) => a + p.valueInr, 0);
  const start = (end / path.at(-1)!) * path[0];
  return nifty.map((b, i) => ({ d: istDaysAgo(days - 1 - i), equity: (end * path[i]) / path.at(-1)!, bench: (start * b) / nifty[0] }));
}

export function jobs(): JobRun[] {
  const now = Date.now();
  // Fundamentals are weekly, so 204 hours ago is always late and the rest never are: the sample shows the warning.
  return [
    ["refresh_prices", 2.1, 48, "ok", "84 symbols · 1,512 rows"], ["compute", 2.0, 31, "ok", "snapshots 84 · setups 9"],
    ["refresh_fundamentals", 204, 212, "ok", "saved 71 of 74"], ["intraday_scan", 5.4, 19, "ok", "6 picks"],
    ["btst_scan", 1.3, 22, "ok", "3 picks"], ["paper_recheck", 0.4, 6, "ok", "6 positions checked"],
    ["prune", 9, 3, "ok", "retention applied"], ["keepalive", 3, 1, "ok", ""],
  ].map(([job, hAgo, secs, status, detail]) => ({
    job: job as string, startedAt: new Date(now - (hAgo as number) * 36e5).toISOString(), seconds: secs as number, status: status as string, detail: detail as string,
  }));
}

export function briefing(): Briefing {
  const st = stocks(), idx = indices();
  const buys = st.filter((s) => s.signal === "BUY").length, sells = st.filter((s) => s.signal === "SELL").length;
  const brk = st.filter((s) => s.setup === "Breakout").map((s) => s.ticker);
  const pos = positions();
  const hot = pos.filter((p) => p.ltp <= p.stop * 1.02).map((p) => p.ticker);
  // Same formula as the Portfolio page, so the two pages agree.
  const total = pos.reduce((a, p) => a + p.valueInr, 0);
  const heat = total ? pos.reduce((a, p) => a + Math.max(0, toInr((p.ltp - p.stop) * p.qty, p.currency)), 0) / total * 100 : 0;
  const sectorOf = new Map(st.map((s) => [s.ticker, s.sector]));
  const bySector = new Map<string, number>();
  for (const p of pos) { const k = sectorOf.get(p.ticker) ?? "Other"; bySector.set(k, (bySector.get(k) ?? 0) + 1); }
  const [topSector, topCount] = [...bySector].sort((a, b) => b[1] - a[1])[0] ?? ["", 0];
  return {
    date: new Date().toISOString().slice(0, 10),
    regimes: idx.filter((i) => i.name === "NIFTY 50" || i.name === "S&P 500").map((i) => ({
      market: i.name, state: i.spark.at(-1)! > i.spark[0] ? "Above 200-day avg" as const : "Below 200-day avg" as const,
      note: `${i.chgPct >= 0 ? "+" : ""}${i.chgPct.toFixed(2)}% last session`,
    })),
    sections: [
      { title: "Action", tone: "action", lines: [
        hot.length ? `Review stops on ${hot.join(", ")} — within 2% of stop.` : "No position within 2% of its stop.",
        `${brk.length} breakout${brk.length === 1 ? "" : "s"} on the watchlist: ${brk.slice(0, 5).join(", ") || "none"}.`] },
      { title: "Signals", tone: "watch", lines: [`Score labels: ${buys} BUY and ${sells} SELL across ${st.length} symbols. These rank stocks; they are not signals.`, "The top-scored BUY labels are on Picks."] },
      { title: "Risk", tone: heat > 6 ? "block" : "ok", lines: [`Portfolio heat ${heat.toFixed(1)}% of equity (limit 6%).`,
        topCount > 2 ? `${topSector} has ${topCount} open positions (cap 2).` : "No sector above 2 open positions."] },
      { title: "Compliance", tone: "block", lines: ["LRS used this FY: ₹6.2 lakh of the USD 250,000 limit (about ₹2.2 crore).", "US-situs holdings below the estate-tax watch threshold."] },
    ],
  };
}

// ------------------------------------------------------------------ news (plan 18.3)
/** Sample headlines linked to the demo universe, with the move measured the way the worker measures it
 *  (excess over the index, in units of the stock's usual daily move). Labelled "Sample headline" in the UI. */
type N = [daysAgo: number, kind: "news" | "filing", headline: string, symbols: string[], sectors: string[], themes: string[]];
const NEWS: N[] = [
  [0, "news", "OPEC+ keeps output targets unchanged at its monthly meeting", ["RELIANCE"], ["Energy"], ["crude-oil"]],
  [0, "news", "NVIDIA announces new data-centre chips", ["NVDA", "AMD", "AVGO"], ["Technology"], ["ai-chips"]],
  [0, "filing", "Trent: board meeting to consider raising funds", ["TRENT"], ["Consumer"], []],
  [1, "news", "RBI keeps the repo rate unchanged", ["HDFCBANK", "ICICIBANK", "SBIN"], ["Financials", "Realty"], ["rates"]],
  [1, "news", "Rupee weakens against the US dollar", ["TCS", "INFY", "HCLTECH"], ["IT", "Healthcare"], ["rupee"]],
  [1, "filing", "Bharat Electronics receives new defence orders", ["BEL", "HAL"], ["Industrials"], ["defence"]],
  [2, "filing", "Tata Steel reports quarterly results", ["TATASTEEL"], ["Materials"], ["metals"]],
  [2, "news", "Sun Pharma receives US FDA approval for a generic drug", ["SUNPHARMA"], ["Healthcare"], ["pharma-us"]],
  [3, "filing", "Apple files its quarterly report (10-Q)", ["AAPL"], ["Technology"], []],
  [3, "filing", "Maruti Suzuki reports monthly sales", ["MARUTI"], ["Auto"], []],
  [4, "news", "Government cuts import duty on gold", ["TITAN"], ["Consumer"], ["gold"]],
  [6, "news", "Monsoon rainfall ends the season above average", ["HINDUNILVR", "M&M"], ["Consumer", "Auto"], ["monsoon"]],
];

/** Sample analyst views for some headlines (index into NEWS). Direction and confidence only, no numbers. */
const SAMPLE_VIEWS: Record<number, AnalystView[]> = {
  0: [{ kind: "symbol", target: "RELIANCE", direction: "flat", horizon: 1, confidence: "low", reason: "Unchanged output targets were widely expected, so the headline adds little new for refiners." }],
  3: [{ kind: "sector", target: "Financials", direction: "flat", horizon: 1, confidence: "medium", reason: "A hold on the repo rate matches what the headline says markets expected." },
      { kind: "symbol", target: "HDFCBANK", direction: "flat", horizon: 1, confidence: "low", reason: "No change in rates leaves lending margins where they were." }],
  4: [{ kind: "symbol", target: "TCS", direction: "up", horizon: 5, confidence: "medium", reason: "A weaker rupee lifts export earnings once converted, as the headline describes." },
      { kind: "theme", target: "rupee", direction: "down", horizon: 1, confidence: "low", reason: "The headline reports the rupee weakening against the dollar." }],
  7: [{ kind: "symbol", target: "SUNPHARMA", direction: "up", horizon: 5, confidence: "medium", reason: "A US approval opens a new market for the drug named in the headline." }],
  8: [{ kind: "symbol", target: "AAPL", direction: "flat", horizon: 1, confidence: "low", reason: "A routine quarterly filing repeats results already published.",
    score: { outcome: "hit", realised: "flat", excessPct: 0.3 } }],
  9: [{ kind: "symbol", target: "MARUTI", direction: "up", horizon: 1, confidence: "medium", reason: "Monthly sales are reported as higher than a year earlier.",
    score: { outcome: "miss", realised: "down", excessPct: -1.4 } }],
};

/** A sample track record, labelled as demo data with the rest of DEMO. */
export function newsTrackRecord(): TrackRow[] {
  return [
    { grp: "all", value: "all", views: 31, hits: 15, misses: 11, unclear: 5 },
    { grp: "confidence", value: "medium", views: 17, hits: 9, misses: 5, unclear: 3 },
    { grp: "confidence", value: "low", views: 10, hits: 4, misses: 4, unclear: 2 },
    { grp: "confidence", value: "high", views: 4, hits: 2, misses: 2, unclear: 0 },
  ];
}

export function news(): NewsItem[] {
  const day = DAY_SEED();
  const rows = new Map(stocks().map((s) => [s.ticker, s]));
  const idx: Record<Market, number[]> = { IN: indexSeries("NIFTY 50").map((b) => b.close), US: indexSeries("S&P 500").map((b) => b.close) };
  const hourNow = Math.floor(Date.now() / 36e5) * 36e5;
  return NEWS.map(([d, kind, headline, symbols, sectors, themes], i) => {
    const published = d === 0 ? hourNow - (2 + i) * 36e5 : hourNow - d * 864e5 - (i % 5) * 36e5;
    const impacts: Impact[] = [];
    for (const t of symbols) {
      const s = rows.get(t);
      if (!s) continue;
      const c = bars(t).map((b) => b.close), ic = idx[s.market];
      const k = Math.min(d, 5);                                   // sessions since publication
      const base = c.at(-2 - k)!, ib = ic.at(-2 - k)!;
      const rets = c.slice(-62 - k, -1 - k).map((v, j, a) => (j ? (v / a[j - 1] - 1) * 100 : 0)).slice(1);
      const sd = Math.sqrt(rets.reduce((a, r) => a + r * r, 0) / rets.length) || 1;
      const points: [Impact["horizon"], number, number, number, boolean][] = [["now", c.at(-1)!, ic.at(-1)!, k + 1, false]];
      if (k >= 1) points.push(["1d", c.at(-1 - k)!, ic.at(-1 - k)!, 1, true]);
      if (k >= 5) points.push(["5d", c.at(-1)!, ic.at(-1)!, 5, true]);
      for (const [horizon, p, ip, n, final] of points) {
        const retPct = (p / base - 1) * 100, excessPct = retPct - (ip / ib - 1) * 100, typicalPct = sd * Math.sqrt(n);
        const z = excessPct / typicalPct;
        impacts.push({ symbol: t, horizon, retPct, excessPct, typicalPct, z, final,
          label: Math.abs(z) >= 2 ? (d === 0 ? "large_after" : "large_around") : "usual",
          direction: Math.abs(excessPct) < 0.25 * typicalPct ? "flat" : excessPct > 0 ? "up" : "down" });
      }
    }
    return { id: day * 100 + i, source: "demo", kind, url: null, headline, summary: "", publishedAt: new Date(published).toISOString(),
      symbols, sectors, themes, impacts, views: SAMPLE_VIEWS[i] ?? [] };
  });
}
