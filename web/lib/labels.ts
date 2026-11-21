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

export const MARKET_NAMES: Record<string, string> = {
  IN: "India", US: "United States", UK: "United Kingdom", JP: "Japan", CRYPTO: "Crypto", METALS: "Metals",
};

export const SETUP_NAMES: Record<string, string> = {
  breakout: "Breakout", pullback: "Pullback in uptrend", base: "Any day (base rate)",
};
