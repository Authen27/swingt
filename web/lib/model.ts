/** Shared view models. Both the demo generator and the live Supabase adapter produce these. */
export type Market = "IN" | "US";
export type SignalSide = "BUY" | "HOLD" | "SELL";
export type Horizon = "Intraday" | "Swing" | "Longterm";

export type Bar = { d: string; open: number; high: number; low: number; close: number; volume: number };

export type StockRow = {
  ticker: string; name: string; market: Market; exchange: string; sector: string; industry: string;
  currency: string; price: number; chg: number; chgPct: number;
  rsi: number | null; ret1w: number | null; ret1m: number | null; ret3m: number | null; ret1y: number | null;
  pctFrom52wHigh: number | null; above200: boolean | null; above50: boolean | null; volX: number | null;
  rsVsBench: number | null;
  mcap: number | null; pe: number | null; pb: number | null; roe: number | null; opm: number | null;
  revGrowth: number | null; epsGrowth: number | null; de: number | null; divYield: number | null; beta: number | null;
  score: number; signal: SignalSide; setup: "Breakout" | "Pullback" | null;
};

export type IndexQuote = { name: string; market: Market; value: number; chg: number; chgPct: number; spark: number[] };

export type Signal = {
  id: string; ticker: string; name: string; market: Market; horizon: Horizon; side: "BUY" | "SELL";
  /** stop, target and rr are null until a setup triggers (LIVE "near" setups). */
  strategy: string; entry: number; stop: number | null; target: number | null; rr: number | null; confidence: number;
  status: "Pending" | "Executed" | "Expired" | "Near trigger"; createdAt: string; rationale: string[]; currency: string;
};

export type Position = {
  ticker: string; name: string; market: Market; exchange: string; qty: number; avg: number; ltp: number;
  pnl: number; pnlPct: number; dayPnl: number; strategy: string; stop: number; target: number | null; days: number;
  currency: string; valueInr: number;
};

export type Trade = {
  id: string; date: string; ticker: string; name: string; market: Market; strategy: string; side: "LONG" | "SHORT";
  entry: number; exit: number; qty: number; pnl: number; pnlPct: number; r: number; holdDays: number;
  /** Currency of entry/exit prices; pnl is always INR. */
  tags: string[]; notes: string; currency: string;
};

export type PaperPosition = Position & {
  openedAt: string; lastCheck: string; source: "Intraday scan" | "BTST scan" | "Swing scan";
  verdict: "Hold" | "Trail stop" | "Exit at target" | "Exit on stop";
};

export type EquityPoint = { d: string; equity: number; bench: number };

export type JobRun = { job: string; startedAt: string; seconds: number | null; status: string; detail: string };

export type Briefing = {
  date: string;
  regimes: { market: string; state: "Above 200-day avg" | "Below 200-day avg"; note: string }[];
  sections: { title: string; tone: "action" | "watch" | "ok" | "block"; lines: string[] }[];
};

export type Mode = "demo" | "live";
