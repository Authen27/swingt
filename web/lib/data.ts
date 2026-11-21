import { createClient } from "@/lib/supabase/server";

export type Regime = {
  market: string; state: "risk-on" | "risk-off" | "unknown"; close: number | null; sma: number | null;
  dist_pct: number | null; chg_1d_pct: number | null; stale: boolean; as_of: string;
};

export type ScreenRow = {
  ticker: string; market: string; d: string; close: number; chg_1d_pct: number | null;
  chg_1w_pct: number | null; chg_1m_pct: number | null; vol_x_avg: number | null; rsi: number | null;
  above_200dma: boolean | null; above_50ema: boolean | null; pct_from_52w_high: number | null;
  new_52w_high: boolean; new_52w_low: boolean; rs_vs_bench_3m_pct: number | null;
  name: string | null; sector: string | null; asset_class: string | null; currency: string | null;
  industry: string | null; market_cap: number | null; pe_ttm: number | null; pe_forward: number | null;
  pb: number | null; ev_ebitda: number | null; roe: number | null; operating_margin: number | null;
  profit_margin: number | null; revenue_growth: number | null; earnings_growth: number | null;
  debt_to_equity: number | null; dividend_yield: number | null; beta: number | null;
};

export type SetupRow = {
  ticker: string; market: string; setup: string; status: "triggered" | "near"; close: number | null;
  trigger: number | null; needs_pct: number | null; stop: number | null; target: number | null;
  note: string | null; regime: string | null; name: string | null;
};

export type Bar = { d: string; open: number; high: number; low: number; close: number; volume: number };

export async function latestAsOf(): Promise<string | null> {
  const sb = await createClient();
  const { data } = await sb.from("latest_run").select("as_of").maybeSingle();
  return (data?.as_of as string | null) ?? null;
}

export async function regimes(): Promise<Regime[]> {
  const sb = await createClient();
  const { data } = await sb.from("v_regimes").select("*").order("market");
  return (data ?? []) as Regime[];
}

export async function screener(): Promise<ScreenRow[]> {
  const sb = await createClient();
  const { data } = await sb.from("v_screener").select("*").limit(2000);
  return (data ?? []) as ScreenRow[];
}

export async function setups(): Promise<SetupRow[]> {
  const sb = await createClient();
  const { data } = await sb.from("v_setups").select("*").order("needs_pct", { ascending: true });
  return (data ?? []) as SetupRow[];
}

export async function bars(ticker: string, days = 420): Promise<Bar[]> {
  const sb = await createClient();
  const since = new Date(Date.now() - days * 864e5).toISOString().slice(0, 10);
  const { data } = await sb.from("prices_daily").select("d,open,high,low,close,volume")
    .eq("ticker", ticker).gte("d", since).order("d").limit(1000);
  return (data ?? []) as Bar[];
}
