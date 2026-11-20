-- SwingT Cloud — initial schema.  Single-user app: every table has RLS; only the owner can read.
-- Worker writes with the service role (bypasses RLS). Browser uses anon/publishable key + the owner's session.

-- ------------------------------------------------------------------ owner gate
create table if not exists public.app_owner (
  id      boolean primary key default true check (id),   -- exactly one row
  email   text not null
);

create or replace function public.is_owner() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.app_owner o
    where lower(o.email) = lower(coalesce(auth.jwt() ->> 'email', ''))
  );
$$;

-- ------------------------------------------------------------------ reference / settings (owner-editable)
create table public.markets (
  code        text primary key,               -- IN, US, UK, JP, CRYPTO, METALS
  name        text not null,
  benchmark   text not null,                  -- e.g. ^NSEI
  currency    text not null,                  -- INR, USD ...
  source      text not null default 'yfinance' check (source in ('yfinance','bhavcopy','kite')),
  active      boolean not null default true
);

create table public.instruments (
  ticker      text primary key,               -- Yahoo-style: RELIANCE.NS, AAPL, BTC-USD, GC=F
  market      text not null references public.markets(code),
  asset_class text not null check (asset_class in ('equity','etf','crypto','commodity','index','fx')),
  sector      text,
  name        text,
  active      boolean not null default true,
  added_at    timestamptz not null default now()
);

create table public.settings (
  key         text primary key,               -- policy, interests, capital, setups, exits, regime, costs, tax, dashboard, fx
  value       jsonb not null,
  updated_at  timestamptz not null default now()
);

create table public.settings_history (
  id          bigint generated always as identity primary key,
  key         text not null,
  value       jsonb not null,
  changed_at  timestamptz not null default now()
);

create or replace function public.settings_audit() returns trigger language plpgsql set search_path = public as $$
begin
  insert into public.settings_history(key, value) values (old.key, old.value);
  new.updated_at := now();
  return new;
end $$;
create trigger trg_settings_audit before update on public.settings
  for each row when (old.value is distinct from new.value) execute function public.settings_audit();

-- ------------------------------------------------------------------ market data (worker-written)
create table public.prices_daily (
  ticker  text not null,
  d       date not null,
  open    double precision,
  high    double precision,
  low     double precision,
  close   double precision not null,
  volume  double precision,
  primary key (ticker, d)
);

create table public.job_runs (
  id          bigint generated always as identity primary key,
  job         text not null,
  started_at  timestamptz not null default now(),
  finished_at timestamptz,
  status      text not null default 'running' check (status in ('running','ok','partial','failed')),
  detail      jsonb not null default '{}'::jsonb,
  error       text
);
create index on public.job_runs (job, started_at desc);

-- every compute run produces one as_of; pages read the latest
create table public.compute_runs (
  as_of       timestamptz primary key,
  job_run_id  bigint references public.job_runs(id) on delete set null,
  scope       text not null default 'all'   -- all | IN | funds ...
);

create table public.regimes (
  as_of       timestamptz not null references public.compute_runs(as_of) on delete cascade,
  market      text not null,
  state       text not null check (state in ('risk-on','risk-off','unknown')),
  close       double precision,
  sma         double precision,
  dist_pct    double precision,
  chg_1d_pct  double precision,
  stale       boolean not null default false,
  primary key (as_of, market)
);

create table public.snapshots (
  as_of               timestamptz not null references public.compute_runs(as_of) on delete cascade,
  ticker              text not null,
  market              text not null,
  d                   date not null,
  close               double precision,
  chg_1d_pct          double precision,
  chg_1w_pct          double precision,
  chg_1m_pct          double precision,
  vol_x_avg           double precision,
  rsi                 double precision,
  above_200dma        boolean,
  above_50ema         boolean,
  pct_from_52w_high   double precision,
  new_52w_high        boolean,
  new_52w_low         boolean,
  rs_vs_bench_3m_pct  double precision,
  primary key (as_of, ticker)
);

create table public.setups (
  as_of       timestamptz not null references public.compute_runs(as_of) on delete cascade,
  ticker      text not null,
  market      text not null,
  setup       text not null check (setup in ('breakout','pullback')),
  status      text not null check (status in ('triggered','near')),
  close       double precision,
  trigger     double precision,
  needs_pct   double precision,
  stop        double precision,
  target      double precision,
  note        text,
  primary key (as_of, ticker, setup)
);

create table public.setup_edge (
  as_of        timestamptz not null references public.compute_runs(as_of) on delete cascade,
  market       text not null,
  setup        text not null,             -- breakout | pullback | base
  horizon      int  not null,
  times_seen   int  not null,
  pct_higher   double precision,
  median_ret   double precision,
  worst_decile double precision,
  primary key (as_of, market, setup, horizon)
);

create table public.brief_lines (
  as_of     timestamptz not null references public.compute_runs(as_of) on delete cascade,
  pos       int  not null,
  severity  text not null check (severity in ('ACTION','BLOCK','WATCH','OK')),
  section   text not null,
  text      text not null,
  rule      text not null,
  primary key (as_of, pos)
);

create table public.allocation (
  as_of         timestamptz not null references public.compute_runs(as_of) on delete cascade,
  sleeve        text not null,
  value_inr     double precision not null,
  weight_pct    double precision not null,
  target_pct    double precision not null,
  drift_pts     double precision not null,
  to_target_inr double precision not null,
  primary key (as_of, sleeve)
);

create table public.holdings_valued (
  as_of       timestamptz not null references public.compute_runs(as_of) on delete cascade,
  holding_id  bigint not null,
  last_price  double precision,
  fx_to_inr   double precision,
  value_inr   double precision,
  pnl_pct     double precision,
  primary key (as_of, holding_id)
);

-- ------------------------------------------------------------------ user-owned (web-written)
create table public.holdings (
  id          bigint generated always as identity primary key,
  sleeve      text not null check (sleeve in ('india_equity','foreign_equity','debt_cash','gold_silver','crypto','swing_book')),
  ticker      text not null,                 -- or 'CASH'
  qty         double precision not null check (qty >= 0),
  avg_cost    double precision not null check (avg_cost >= 0),
  currency    text not null default 'INR',
  account     text,                          -- broker/exchange NAME only — never account numbers
  note        text,
  updated_at  timestamptz not null default now()
);

create table public.lrs_remittances (
  id          bigint generated always as identity primary key,
  remitted_on date not null,
  amount_inr  numeric(14,2) not null check (amount_inr > 0),
  amount_usd  numeric(14,2),
  bank        text,
  purpose     text not null default 'portfolio investment',
  tcs_inr     numeric(14,2) not null default 0,
  note        text
);

-- ------------------------------------------------------------------ swing journal
create table public.swing_proposals (
  id          bigint generated always as identity primary key,
  as_of       timestamptz not null,
  ticker      text not null,
  market      text not null,
  setup       text not null,
  ref_close   double precision not null,
  stop        double precision not null,
  target      double precision not null,
  qty         double precision not null,
  risk_inr    double precision not null,
  decision    text not null default 'proposed' check (decision in ('proposed','approved','skipped','expired','filled')),
  reason      text,
  decided_at  timestamptz,
  unique (as_of, ticker, setup)
);

create table public.swing_positions (
  id            bigint generated always as identity primary key,
  proposal_id   bigint references public.swing_proposals(id) on delete set null,
  ticker        text not null,
  market        text not null,
  setup         text not null,
  entry_date    date not null,
  entry         double precision not null,
  qty           double precision not null check (qty > 0),
  stop          double precision not null,
  initial_stop  double precision not null,
  target        double precision not null,
  status        text not null default 'open' check (status in ('open','closed')),
  exit_date     date,
  exit_price    double precision,
  exit_reason   text,
  costs_inr     double precision not null default 0,
  fx_to_inr     double precision not null default 1,
  pnl_inr       double precision,
  r_multiple    double precision
);
create index on public.swing_positions (status);

-- ------------------------------------------------------------------ mutual funds
create table public.mf_schemes (
  code        int primary key,
  name        text not null,
  amc         text,
  category    text,
  structure   text,
  isin        text,
  matched     boolean not null default false,
  backfilled  boolean not null default false
);

create table public.mf_nav (
  code  int  not null,
  d     date not null,
  nav   double precision not null,
  primary key (code, d)
);

create table public.mf_metrics (
  as_of             timestamptz not null references public.compute_runs(as_of) on delete cascade,
  code              int not null,
  nav               double precision,
  nav_date          date,
  chg_1d_pct        double precision,
  ret_1m_pct        double precision,
  ret_3m_pct        double precision,
  ret_1y_pct        double precision,
  cagr_3y_pct       double precision,
  cagr_5y_pct       double precision,
  vol_3y_pct        double precision,
  max_dd_3y_pct     double precision,
  ret_per_risk_3y   double precision,
  rank_in_category  int,
  category_size     int,
  primary key (as_of, code)
);

create table public.nfos (
  scheme_id   int primary key,
  amc         text,
  name        text not null,
  matched     boolean not null default false,
  first_seen  date not null default current_date,
  last_seen   date not null default current_date
);

-- ------------------------------------------------------------------ convenience views (latest as_of)
create or replace view public.latest_run with (security_invoker = true) as
  select max(as_of) as as_of from public.compute_runs where scope = 'all';

create or replace view public.v_brief with (security_invoker = true) as
  select b.* from public.brief_lines b join public.latest_run l on b.as_of = l.as_of order by b.pos;

create or replace view public.v_snapshots with (security_invoker = true) as
  select s.*, i.name, i.sector, i.asset_class
  from public.snapshots s
  join public.latest_run l on s.as_of = l.as_of
  left join public.instruments i on i.ticker = s.ticker;

create or replace view public.v_setups with (security_invoker = true) as
  select s.*, r.state as regime, i.name
  from public.setups s
  join public.latest_run l on s.as_of = l.as_of
  left join public.regimes r on r.as_of = s.as_of and r.market = s.market
  left join public.instruments i on i.ticker = s.ticker;

create or replace view public.v_regimes with (security_invoker = true) as
  select r.* from public.regimes r join public.latest_run l on r.as_of = l.as_of;

create or replace view public.v_mf_metrics with (security_invoker = true) as
  select m.*, s.name, s.amc, s.category
  from public.mf_metrics m
  join (select max(as_of) as as_of from public.mf_metrics) x on m.as_of = x.as_of
  join public.mf_schemes s on s.code = m.code;

create or replace view public.v_lrs_fy with (security_invoker = true) as
  select case when extract(month from remitted_on) >= 4 then extract(year from remitted_on)::int
              else extract(year from remitted_on)::int - 1 end as fy_start,
         sum(amount_inr) as total_inr, sum(coalesce(amount_usd,0)) as total_usd, sum(tcs_inr) as total_tcs
  from public.lrs_remittances group by 1;

create or replace function public.db_size_bytes() returns bigint
language sql stable security definer set search_path = public as $$
  select case when public.is_owner() then pg_database_size(current_database()) else null end;
$$;

-- ------------------------------------------------------------------ RLS
do $$
declare t text;
  read_only text[] := array['prices_daily','job_runs','compute_runs','regimes','snapshots','setups','setup_edge',
                            'brief_lines','allocation','holdings_valued','mf_schemes','mf_nav','mf_metrics','nfos',
                            'settings_history','app_owner'];
  owner_rw  text[] := array['markets','instruments','settings','holdings','lrs_remittances',
                            'swing_proposals','swing_positions'];
begin
  foreach t in array read_only || owner_rw loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon', t);
  end loop;
  foreach t in array read_only loop
    execute format('create policy owner_read on public.%I for select to authenticated using (public.is_owner())', t);
    execute format('grant select on public.%I to authenticated', t);
  end loop;
  foreach t in array owner_rw loop
    execute format('create policy owner_all on public.%I for all to authenticated using (public.is_owner()) with check (public.is_owner())', t);
    execute format('grant select, insert, update, delete on public.%I to authenticated', t);
  end loop;
end $$;

revoke all on function public.db_size_bytes() from anon;
grant execute on function public.db_size_bytes() to authenticated;
grant select on public.latest_run, public.v_brief, public.v_snapshots, public.v_setups, public.v_regimes,
                public.v_mf_metrics, public.v_lrs_fy to authenticated;
revoke all on public.latest_run, public.v_brief, public.v_snapshots, public.v_setups, public.v_regimes,
              public.v_mf_metrics, public.v_lrs_fy from anon;

-- ------------------------------------------------------------------ retention (called by the worker's prune step)
create or replace function public.prune(keep_runs int default 90, price_years int default 3,
                                        nav_years int default 6, job_days int default 180)
returns void language plpgsql security definer set search_path = public as $$
begin
  delete from public.compute_runs where as_of not in (
    select as_of from public.compute_runs order by as_of desc limit keep_runs);
  delete from public.prices_daily where d < current_date - make_interval(years => price_years);
  delete from public.mf_nav n where n.d < current_date - make_interval(years => nav_years)
     or not exists (select 1 from public.mf_schemes s where s.code = n.code and s.matched);
  delete from public.job_runs where started_at < now() - make_interval(days => job_days);
end $$;
revoke all on function public.prune(int,int,int,int) from public, anon, authenticated;
