/** One data API for every page. Demo mode → lib/mock; Live mode → Supabase (empty where no table exists yet). */
import * as mock from "./mock";
import * as mockFno from "./mock/fno";
import * as mockAlgos from "./mock/algos";
import type { Algo, AlgoAccount, AlgoDay, AlgoSummary, AlgoTest, AlgoTrade } from "./algos";
import { getMode } from "./mode";
import { createClient } from "./supabase/server";
import type { Bar, Briefing, EquityPoint, IndexQuote, JobRun, Market, Position, Signal, StockRow, Trade } from "./model";
import { label, score } from "./scoring";
import { openToPosition, rowToOpen, rowToTrade, type OpenTrade, type PositionRow } from "./journal";
import { istToday } from "./dates";
import { expired, parseContract, settlementPrice, type Contract } from "./fno";
import { ORDER_COLUMNS, rowToOrder, serviceState, type OrderDesk, type OrderRow } from "./orders";
import { rowToPaper, type PaperRow, type PaperTrade } from "./paper";
import { cleanDrawings, drawingsSymbol, type Drawing } from "./drawings";
import { retOver, setupToSignal, type SetupRow } from "./setups";
import type { AnalystView, Impact, NewsItem, TrackRow, ViewScore } from "./news";

const CUR: Record<string, string> = { IN: "INR", US: "USD", UK: "GBP", JP: "JPY", CRYPTO: "USD", METALS: "USD" };
const BENCH_NAME: Record<string, string> = { IN: "NIFTY 50", US: "S&P 500", UK: "FTSE 100", JP: "NIKKEI 225", CRYPTO: "Bitcoin", METALS: "Gold" };

type LiveRow = Record<string, unknown>;
const n = (v: unknown) => (typeof v === "number" ? v : null);

function fromLive(r: LiveRow): StockRow {
  const base = {
    ticker: String(r.ticker), name: String(r.name ?? r.ticker), market: (r.market === "US" ? "US" : "IN") as Market,
    exchange: String(r.market ?? ""), sector: String(r.sector ?? "—"), industry: String(r.industry ?? "—"),
    currency: String(r.currency ?? CUR[String(r.market)] ?? "INR"), price: n(r.close) ?? 0,
    chg: (n(r.close) ?? 0) * (n(r.chg_1d_pct) ?? 0) / 100, chgPct: n(r.chg_1d_pct) ?? 0,
    rsi: n(r.rsi), ret1w: n(r.chg_1w_pct), ret1m: n(r.chg_1m_pct), ret3m: null, ret1y: null,
    pctFrom52wHigh: n(r.pct_from_52w_high), above200: (r.above_200dma as boolean | null) ?? null,
    above50: (r.above_50ema as boolean | null) ?? null, volX: n(r.vol_x_avg), rsVsBench: n(r.rs_vs_bench_3m_pct),
    mcap: n(r.market_cap), pe: n(r.pe_ttm), pb: n(r.pb), roe: n(r.roe), opm: n(r.operating_margin),
    revGrowth: n(r.revenue_growth), epsGrowth: n(r.earnings_growth), de: n(r.debt_to_equity), divYield: n(r.dividend_yield), beta: n(r.beta),
  };
  const sc = score(base);
  return { ...base, score: sc, signal: label(sc), setup: null };
}

export async function stocks(): Promise<StockRow[]> {
  if ((await getMode()) === "demo") return mock.stocks();
  const { data } = await (await createClient()).from("v_screener").select("*").limit(2000);
  return (data ?? []).map(fromLive);
}

export async function stockDetail(ticker: string): Promise<{ row: StockRow | null; bars: Bar[]; summary: string | null }> {
  if ((await getMode()) === "demo") {
    const row = mock.stock(ticker);
    return { row, bars: row ? mock.bars(ticker) : [], summary: row ? mock.businessSummary(row) : null };
  }
  const sb = await createClient();
  const since = new Date(Date.now() - 440 * 864e5).toISOString().slice(0, 10);
  const [s, b, f] = await Promise.all([
    sb.from("v_screener").select("*").eq("ticker", ticker).maybeSingle(),
    sb.from("prices_daily").select("d,open,high,low,close,volume").eq("ticker", ticker).gte("d", since).order("d").limit(1000),
    sb.from("fundamentals").select("summary").eq("ticker", ticker).maybeSingle(),
  ]);
  const bars = (b.data ?? []) as Bar[];
  const row = s.data ? fromLive(s.data) : null;
  // The screener view has no 3-month or 1-year return; the stock page has the history to compute them.
  if (row) { const c = bars.map((x) => x.close); row.ret3m ??= retOver(c, 63); row.ret1y ??= retOver(c, 252); }
  return { row, bars, summary: (f.data?.summary as string) ?? null };
}

export async function indices(): Promise<IndexQuote[]> {
  if ((await getMode()) === "demo") return mock.indices();
  const { data } = await (await createClient()).from("v_regimes").select("*");
  return (data ?? []).filter((r) => r.close !== null).map((r) => ({
    name: BENCH_NAME[r.market] ?? r.market, market: (r.market === "US" ? "US" : "IN") as Market,
    value: r.close, chgPct: r.chg_1d_pct ?? 0, chg: (r.close * (r.chg_1d_pct ?? 0)) / 100, spark: [],
  }));
}

const SINCE_DAYS = 440;
const since = () => new Date(Date.now() - SINCE_DAYS * 864e5).toISOString().slice(0, 10);

/** Daily bars for one symbol (about 300 sessions), oldest first. */
export async function bars(ticker: string): Promise<Bar[]> {
  if ((await getMode()) === "demo") return mock.stock(ticker) ? mock.bars(ticker) : [];
  const { data } = await (await createClient()).from("prices_daily").select("d,open,high,low,close,volume")
    .eq("ticker", ticker).gte("d", since()).order("d").limit(1000);
  return (data ?? []) as Bar[];
}

const INDEX_TICKER: Record<string, string> = { "NIFTY 50": "^NSEI", "S&P 500": "^GSPC", "FTSE 100": "^FTSE", "NIKKEI 225": "^N225" };

export async function indexBars(name: string): Promise<Bar[]> {
  if ((await getMode()) === "demo") return mock.indices().some((i) => i.name === name) ? mock.indexBars(name) : [];
  const t = INDEX_TICKER[name];
  return t ? bars(t) : [];
}

export async function signals(): Promise<Signal[]> {
  if ((await getMode()) === "demo") return mock.signals();
  const { data } = await (await createClient()).from("v_setups").select("*");
  return ((data ?? []) as SetupRow[]).map((s) => setupToSignal(s, CUR[s.market] ?? "INR"));
}

/** LIVE positions are the owner's open Journal trades valued at the latest close (rupees; US at USD/INR). */
export async function positions(): Promise<Position[]> {
  if ((await getMode()) === "demo") return mock.positions();
  const [open, fx] = await Promise.all([openTrades(), usdInr()]);
  return open.flatMap((t) => { const p = openToPosition(t, fx ?? 0); return p && (t.market !== "US" || fx) ? [p] : []; });
}

/** Latest USD/INR close from prices_daily, or null before the first data run. */
async function usdInr(): Promise<number | null> {
  const { data } = await (await createClient()).from("prices_daily").select("close").eq("ticker", "USDINR=X").order("d", { ascending: false }).limit(1).maybeSingle();
  return typeof data?.close === "number" && data.close > 0 ? data.close : null;
}

/** The owner's open trades (LIVE only; DEMO keeps them in the browser). Readable only when signed in (RLS). */
export async function openTrades(): Promise<OpenTrade[]> {
  if ((await getMode()) === "demo") return [];
  const sb = await createClient();
  const { data } = await sb.from("swing_positions").select("*").eq("status", "open").order("entry_date", { ascending: false }).limit(500);
  const rows = (data ?? []) as PositionRow[];
  if (!rows.length) return [];
  const contracts = rows.flatMap((r) => (r.contract ? [r.contract] : []));
  const [{ data: px }, fno] = await Promise.all([
    sb.from("v_screener").select("ticker, close").in("ticker", [...new Set(rows.map((r) => r.ticker))]),
    contracts.length ? contractPrices(contracts) : Promise.resolve({} as Record<string, ContractPrice>),
  ]);
  const last = new Map((px ?? []).map((p) => [String(p.ticker), typeof p.close === "number" ? p.close : null]));
  const today = istToday();
  return rows.map((r) => rowToOpen(r, (r.contract ? fno[r.contract]?.price : last.get(r.ticker)) ?? null, today));
}

/** The shares and indices with futures and options. Empty in LIVE unless signed in (RLS). */
export async function fnoUnderlyings(): Promise<{ ticker: string; name: string }[]> {
  if ((await getMode()) === "demo") return mockFno.underlyings();
  const { data } = await (await createClient()).from("fno_contracts").select("underlying,symbol").eq("kind", "FUT").limit(1000);
  const names = new Map((data ?? []).map((r) => [String(r.underlying), parseContract(String(r.symbol))?.name ?? String(r.underlying)]));
  return [...names].map(([ticker, name]) => ({ ticker, name })).sort((a, b) => Number(b.ticker.startsWith("^")) - Number(a.ticker.startsWith("^")) || a.name.localeCompare(b.name));
}

/** Contracts of one underlying that have a stored price and can still be opened (not on their expiry day). */
export async function contracts(underlying: string): Promise<Contract[]> {
  if ((await getMode()) === "demo") return mockFno.contracts(underlying);
  const { data } = await (await createClient()).from("fno_contracts")
    .select("symbol,underlying,kind,strike,expiry,lot_size,margin_per_lot,fno_quotes!inner(ltp,bid,ask,ts)")
    .eq("underlying", underlying).gt("expiry", istToday()).order("expiry").order("strike").limit(1000);
  type Q = { ltp: number | null; bid: number | null; ask: number | null; ts: string };
  type Row = { symbol: string; underlying: string; kind: Contract["kind"]; strike: number | null; expiry: string; lot_size: number; margin_per_lot: number | null; fno_quotes: Q | Q[] };
  return ((data ?? []) as Row[]).map((r) => {
    const q = Array.isArray(r.fno_quotes) ? r.fno_quotes[0] : r.fno_quotes;
    return { symbol: r.symbol, underlying: r.underlying, kind: r.kind, strike: r.strike, expiry: r.expiry, lotSize: r.lot_size, marginPerLot: r.margin_per_lot, ltp: q.ltp, bid: q.bid, ask: q.ask, at: q.ts };
  });
}

/** The latest price of a contract; or, once it has expired, an estimate of what it settled at. */
export type ContractPrice = { price: number | null; at: string | null; settle: number | null };

/** Prices for contracts the owner holds. After expiry, `settle` uses the underlying's stored close that day: close to the
 *  exchange's settlement price, which is an average over the last part of the session, but not the same. */
export async function contractPrices(symbols: string[]): Promise<Record<string, ContractPrice>> {
  const today = istToday();
  const list = [...new Set(symbols)].flatMap((s) => { const c = parseContract(s); return c ? [c] : []; });
  if (!list.length) return {};
  if ((await getMode()) === "demo") return Object.fromEntries(list.map((c) => [c.symbol, mockFno.price(c, today)]));
  const sb = await createClient();
  const done = list.filter((c) => expired(c.expiry, today)), open = list.filter((c) => !expired(c.expiry, today));
  const [q, p] = await Promise.all([
    open.length ? sb.from("fno_quotes").select("symbol,ltp,bid,ask,ts").in("symbol", open.map((c) => c.symbol)) : Promise.resolve({ data: [] }),
    done.length ? sb.from("prices_daily").select("ticker,d,close").in("ticker", [...new Set(done.map((c) => c.underlying))]).in("d", [...new Set(done.map((c) => c.expiry))]) : Promise.resolve({ data: [] }),
  ]);
  const out: Record<string, ContractPrice> = {};
  for (const r of q.data ?? []) out[r.symbol] = { price: r.ltp ?? (r.bid && r.ask ? (r.bid + r.ask) / 2 : null), at: r.ts, settle: null };
  for (const c of done) {
    const spot = (p.data ?? []).find((r) => r.ticker === c.underlying && r.d === c.expiry)?.close;
    if (typeof spot === "number") out[c.symbol] = { price: null, at: null, settle: settlementPrice(c, spot) };
  }
  return out;
}
/** The order service's state and the latest requests. LIVE and signed in only: DEMO's live in the browser (lib/mock/orders.ts).
 *  `service` is null when nobody is signed in or migration 0015 isn't in place. */
export async function orderDesk(): Promise<OrderDesk> {
  if ((await getMode()) === "demo") return { service: null, orders: [] };
  const sb = await createClient();
  const [s, o] = await Promise.all([
    sb.from("order_service").select("last_seen,stopped,limits").maybeSingle(),
    sb.from("order_requests").select(ORDER_COLUMNS).order("id", { ascending: false }).limit(12),
  ]);
  return { service: s.data ? serviceState(s.data, new Date()) : null, orders: ((o.data ?? []) as OrderRow[]).map(rowToOrder) };
}
/** The owner's paper trades, open and exited: DEMO samples, or their account in LIVE (empty unless signed in). */
export async function paperTrades(): Promise<PaperTrade[]> {
  if ((await getMode()) === "demo") return mock.paperTrades();
  const { data } = await (await createClient()).from("paper_trades").select("*").order("entry_at", { ascending: false }).limit(1000);
  return ((data ?? []) as PaperRow[]).map(rowToPaper);
}
/** The paper accounts behind these algo versions, with every day and trade. */
async function algoAccounts(ids: number[]): Promise<Map<number, AlgoAccount>> {
  const sb = await createClient();
  const { data } = await sb.from("algo_accounts").select("version_id,started,last_day").in("version_id", ids);
  return new Map(await Promise.all((data ?? []).map(async (a): Promise<[number, AlgoAccount]> => {
    const [d, t] = await Promise.all([ // newest first, so the limit can only cut off the oldest days (about four years back)
      sb.from("algo_days").select("d,worth,held,nifty").eq("version_id", a.version_id).order("d", { ascending: false }).limit(1000),
      sb.from("algo_trades").select("symbol,name,entry_day,entry,qty,stop,target,last,exit_day,exit,reason,pnl").eq("version_id", a.version_id).order("entry_day", { ascending: false }).limit(1000),
    ]);
    return [a.version_id, { started: a.started, lastDay: a.last_day, days: ((d.data ?? []) as AlgoDay[]).reverse(), trades: (t.data ?? []) as AlgoTrade[] }];
  })));
}
/** Every algo in its newest version, with its paper account if it has one. Empty in LIVE unless signed in (RLS). */
export async function algos(): Promise<AlgoSummary[]> {
  if ((await getMode()) === "demo") return mockAlgos.algos();
  const { data } = await (await createClient()).from("algo_versions")
    .select("id,key,version,name:rules->>name,family:rules->>family,why:rules->>why,from:test->>from,to:test->>to,result:test->result,held:test->held,index:test->index,drawdown:test->drawdown,trades:test->trades,chance:test->chance,passed:test->passed")
    .order("version", { ascending: false }).limit(1000);
  type Row = { id: number; key: string; version: number; name: string; family: string; why: string } & AlgoTest;
  const newest = [...new Map(((data ?? []) as unknown as Row[]).toReversed().map((r) => [r.key, r])).values()];
  const accounts = newest.length ? await algoAccounts(newest.map((r) => r.id)) : new Map<number, AlgoAccount>();
  return newest.map(({ id, key, version, name, family, why, ...test }) => ({ key, version, name, family, why, test, account: accounts.get(id) ?? null }));
}
/** One algo with its rules and the whole one-year test. */
export async function algo(key: string): Promise<Algo | null> {
  if ((await getMode()) === "demo") return mockAlgos.algo(key);
  const { data } = await (await createClient()).from("algo_versions").select("id,key,version,rules,test").eq("key", key).order("version", { ascending: false }).limit(1).maybeSingle();
  if (!data) return null;
  const { name, family, why, ...rules } = data.rules;
  return { key: data.key, version: data.version, name, family, why, rules, test: data.test, account: (await algoAccounts([data.id])).get(data.id) ?? null };
}
/** Rupees per dollar, for sizing and totals. */
export async function dollarRate(): Promise<number | null> { return (await getMode()) === "demo" ? mock.USD_INR : usdInr(); }
/** Closed trades: DEMO sample data, or the owner's closed Journal trades in LIVE (empty unless signed in). */
export async function trades(): Promise<Trade[]> {
  if ((await getMode()) === "demo") return mock.trades();
  const { data } = await (await createClient()).from("swing_positions").select("*").eq("status", "closed").order("exit_date", { ascending: false }).limit(1000);
  return ((data ?? []) as PositionRow[]).map(rowToTrade);
}
export async function equityCurve(days = 90): Promise<EquityPoint[]> { return (await getMode()) === "demo" ? mock.equityCurve(days) : []; }

export async function jobs(): Promise<JobRun[]> {
  if ((await getMode()) === "demo") return mock.jobs();
  const { data } = await (await createClient()).from("job_runs").select("*").order("started_at", { ascending: false }).limit(30);
  const seen = new Set<string>();
  return (data ?? []).filter((j) => (seen.has(j.job) ? false : (seen.add(j.job), true))).map((j) => ({
    job: j.job, startedAt: j.started_at, status: j.status,
    seconds: j.finished_at ? (new Date(j.finished_at).getTime() - new Date(j.started_at).getTime()) / 1000 : null,
    detail: Object.entries(j.detail ?? {}).filter(([k]) => k !== "missing" && k !== "failed").map(([k, v]) => `${k}: ${String(v)}`).join(" · "),
  }));
}

export async function briefing(): Promise<Briefing | null> {
  if ((await getMode()) === "demo") return mock.briefing();
  const sb = await createClient();
  const [reg, st] = await Promise.all([sb.from("v_regimes").select("*"), sb.from("v_setups").select("ticker,status,needs_pct").order("needs_pct")]);
  if (!reg.data?.length) return null;
  const trig = (st.data ?? []).filter((s) => s.status === "triggered").map((s) => s.ticker);
  const near = (st.data ?? []).filter((s) => s.status === "near").map((s) => `${s.ticker} (${Number(s.needs_pct).toFixed(1)}% away)`);
  return {
    date: new Date().toISOString().slice(0, 10),
    regimes: reg.data.map((r) => ({ market: BENCH_NAME[r.market] ?? r.market, state: r.state === "risk-on" ? "Above 200-day avg" : "Below 200-day avg",
      note: r.stale ? "Data stale" : `${(r.chg_1d_pct ?? 0).toFixed(2)}% last session` })),
    sections: [{ title: "Setups", tone: "watch", lines: [trig.length ? `Triggered: ${trig.join(", ")}` : "No setups triggered at the last close.",
      ...(near.length ? [`Near trigger, no stop or target until a close above the trigger: ${near.join(", ")}`] : [])] }],
  };
}

/** The owner's chart lines for a symbol from their account (LIVE, signed in). Empty when none are saved. */
export async function chartDrawings(ticker: string): Promise<Drawing[]> {
  const { data } = await (await createClient()).from("chart_drawings").select("drawings").eq("symbol", drawingsSymbol(ticker)).maybeSingle();
  return cleanDrawings(data?.drawings);
}

type ScoreRow = { outcome: ViewScore["outcome"]; realised: ViewScore["realised"]; excess_pct: number };
const toScore = (s: ScoreRow | ScoreRow[] | null): ViewScore | null => {
  const r = Array.isArray(s) ? s[0] : s;
  return r ? { outcome: r.outcome, realised: r.realised, excessPct: r.excess_pct } : null;
};

type NewsRow = { id: number; source: string; kind: "filing" | "news"; url: string; headline: string; summary: string; published_at: string;
  symbols: string[]; sectors: string[]; themes: string[];
  news_views: (Omit<AnalystView, "score"> & { news_view_scores: ScoreRow | ScoreRow[] | null })[] | null; news_impacts: { symbol: string; horizon: Impact["horizon"]; label: Impact["label"];
  direction: Impact["direction"]; ret_pct: number; excess_pct: number; typical_pct: number; z: number; final: boolean }[] | null };

/** Recent news and filings with their measured moves, newest first; only items linked to `symbol` when given. */
export async function news(symbol?: string, limit = 60): Promise<NewsItem[]> {
  if ((await getMode()) === "demo") {
    const all = mock.news();
    return (symbol ? all.filter((n) => n.symbols.includes(symbol)) : all).sort((a, b) => b.publishedAt.localeCompare(a.publishedAt)).slice(0, limit);
  }
  let q = (await createClient()).from("news_items")
    .select("id,source,kind,url,headline,summary,published_at,symbols,sectors,themes,news_impacts(symbol,horizon,label,direction,ret_pct,excess_pct,typical_pct,z,final),news_views(kind,target,direction,horizon,confidence,reason,news_view_scores(outcome,realised,excess_pct))")
    .order("published_at", { ascending: false }).limit(limit);
  if (symbol) q = q.contains("symbols", [symbol]);
  const { data } = await q;
  return ((data ?? []) as NewsRow[]).map((r) => ({
    id: r.id, source: r.source, kind: r.kind, url: r.url, headline: r.headline, summary: r.summary, publishedAt: r.published_at,
    symbols: r.symbols, sectors: r.sectors, themes: r.themes,
    views: (r.news_views ?? []).map(({ news_view_scores, ...v }) => ({ ...v, score: toScore(news_view_scores) })),
    impacts: (r.news_impacts ?? []).map((i) => ({ symbol: i.symbol, horizon: i.horizon, label: i.label, direction: i.direction,
      retPct: i.ret_pct, excessPct: i.excess_pct, typicalPct: i.typical_pct, z: i.z, final: i.final })),
  }));
}

/** The news analyst's measured track record by group, as the worker last rebuilt it (18.5). */
export async function newsTrackRecord(): Promise<TrackRow[]> {
  if ((await getMode()) === "demo") return mock.newsTrackRecord();
  const { data } = await (await createClient()).from("news_track_record").select("grp,value,views,hits,misses,unclear");
  return (data ?? []) as TrackRow[];
}
