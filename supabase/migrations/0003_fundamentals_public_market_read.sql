-- Fundamentals (worker-written from yfinance) + helper for incremental price refresh.
-- Also: TEMPORARY public read of MARKET data only, while sign-in is disabled (AUTH_DISABLED=1).
-- Personal tables (holdings, lrs_remittances, swing_*, settings*, allocation, holdings_valued,
-- brief_lines, app_owner) stay owner-only. Revert with a later migration dropping the
-- "public_market_read" policies and anon grants when sign-in is restored.

create table public.fundamentals (
  ticker            text primary key,
  currency          text,
  industry          text,
  summary           text,
  market_cap        double precision,
  pe_ttm            double precision,
  pe_forward        double precision,
  pb                double precision,
  ps_ttm            double precision,
  ev_ebitda         double precision,
  peg               double precision,
  roe               double precision,   -- percent
  roa               double precision,
  gross_margin      double precision,
  operating_margin  double precision,
  profit_margin     double precision,
  revenue_growth    double precision,
  earnings_growth   double precision,
  debt_to_equity    double precision,   -- yfinance reports as percent (e.g. 45 = 0.45x)
  current_ratio     double precision,
  dividend_yield    double precision,   -- percent
  payout_ratio      double precision,
  beta              double precision,
  eps_ttm           double precision,
  book_value        double precision,
  revenue           double precision,
  free_cash_flow    double precision,
  target_mean_price double precision,
  updated_at        timestamptz not null default now()
);
alter table public.fundamentals enable row level security;
revoke all on public.fundamentals from anon;
create policy owner_read on public.fundamentals for select to authenticated using (public.is_owner());
grant select on public.fundamentals to authenticated;

create or replace function public.last_price_dates()
returns table (ticker text, last_d date)
language sql stable security definer set search_path = public as $$
  select ticker, max(d) from public.prices_daily group by ticker;
$$;
revoke execute on function public.last_price_dates() from public, anon, authenticated;

create or replace view public.v_screener with (security_invoker = true) as
  select s.*, i.name, i.sector, i.asset_class, f.currency, f.industry, f.market_cap, f.pe_ttm, f.pe_forward,
         f.pb, f.ev_ebitda, f.roe, f.operating_margin, f.profit_margin, f.revenue_growth, f.earnings_growth,
         f.debt_to_equity, f.dividend_yield, f.beta
  from public.snapshots s
  join public.latest_run l on s.as_of = l.as_of
  left join public.instruments i on i.ticker = s.ticker
  left join public.fundamentals f on f.ticker = s.ticker;
grant select on public.v_screener to authenticated;

-- ---------------------------------------------------------------- TEMPORARY public market read
do $$
declare t text;
  market text[] := array['markets','instruments','prices_daily','compute_runs','regimes','snapshots',
                         'setups','setup_edge','fundamentals','mf_schemes','mf_nav','mf_metrics','nfos','job_runs'];
begin
  foreach t in array market loop
    execute format('create policy public_market_read on public.%I for select to anon using (true)', t);
    execute format('grant select on public.%I to anon', t);
  end loop;
end $$;
grant select on public.latest_run, public.v_snapshots, public.v_setups, public.v_regimes,
                public.v_mf_metrics, public.v_screener to anon;
