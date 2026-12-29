/** Plain-language labels for column keys (CLAUDE.md guardrail 9). */
export const LABELS: Record<string, string> = {
  ticker: "Symbol",
  name: "Name",
  sector: "Sector",
  market: "Market",
  close: "Last close",
  chg_1d_pct: "1 day",
  chg_1w_pct: "1 week",
  chg_1m_pct: "1 month",
  vol_x_avg: "Volume vs 20-day avg",
  rsi: "RSI (14)",
  above_200dma: "Above 200-day avg",
  above_50ema: "Above 50-day avg",
  pct_from_52w_high: "From 52-week high",
  rs_vs_bench_3m_pct: "vs benchmark, 3 months",
  market_cap: "Market cap",
  pe_ttm: "P/E",
  pe_forward: "Forward P/E",
  pb: "Price / book",
  ps_ttm: "Price / sales",
  ev_ebitda: "EV / EBITDA",
  peg: "PEG",
  roe: "Return on equity",
  roa: "Return on assets",
  gross_margin: "Gross margin",
  operating_margin: "Operating margin",
  profit_margin: "Net margin",
  revenue_growth: "Revenue growth (yoy)",
  earnings_growth: "Earnings growth (yoy)",
  debt_to_equity: "Debt / equity",
  current_ratio: "Current ratio",
  dividend_yield: "Dividend yield",
  payout_ratio: "Payout ratio",
  beta: "Beta",
  eps_ttm: "EPS (12 months)",
  book_value: "Book value / share",
  revenue: "Revenue (12 months)",
  free_cash_flow: "Free cash flow",
  target_mean_price: "Analyst mean target",
};

export const label = (k: string) => LABELS[k] ?? k;

/** Worker job names (`python -m swingt.jobs <job>`) as the System page shows them (guardrail 9). */
export const JOB_NAMES: Record<string, string> = {
  seed: "Seed reference data", refresh_prices: "Refresh prices", backfill: "Backfill price history",
  refresh_fundamentals: "Refresh fundamentals", compute: "Compute scores and signals", prune: "Clean up old data",
  keepalive: "Keep database awake", live_bridge: "Live price bridge", fno_contracts: "Refresh F&O contracts", algo_paper: "Paper trade the algos", intraday_scan: "Intraday paper scan",
  btst_scan: "BTST paper scan", paper_recheck: "Paper re-check", refresh_mf: "Refresh fund NAVs",
  compute_funds: "Compute fund metrics", brief: "Morning briefing",
};
const STATUS_NAMES: Record<string, string> = { ok: "OK", failed: "Failed", running: "Running" };

/** "rebuild_sector_index" → "Rebuild sector index": never show an internal name raw. */
const words = (k: string) => { const t = k.replace(/_/g, " ").trim(); return t.charAt(0).toUpperCase() + t.slice(1); };
export const jobName = (k: string) => JOB_NAMES[k] ?? words(k);
export const jobStatus = (k: string) => STATUS_NAMES[k] ?? words(k);

export const MARKET_NAMES: Record<string, string> = {
  IN: "India", US: "United States", UK: "United Kingdom", JP: "Japan", CRYPTO: "Crypto", METALS: "Metals",
};

export const SETUP_NAMES: Record<string, string> = {
  breakout: "Breakout", pullback: "Pullback in uptrend", base: "Any day (base rate)",
};
