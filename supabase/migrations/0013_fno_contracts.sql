-- 0013: NSE futures and options contracts and their latest prices (plan step 19.2). Written by the worker, read by the
-- owner. Prices are for private use only under Upstox's terms, so signed-out visitors never get either table, even while
-- 0003's temporary public read is still in place. Needs nothing from 0012 and can be applied before it.

create table public.fno_contracts (
  symbol          text             primary key,          -- as Upstox shows it: 'RELIANCE 1240 CE 25 JAN 27'
  instrument_key  text             not null,             -- Upstox's id; the exchange reuses it after expiry
  underlying      text             not null,             -- the app's ticker: RELIANCE.NS, ^NSEI, ^NSEBANK
  underlying_key  text             not null,
  kind            text             not null check (kind in ('FUT', 'CE', 'PE')),
  strike          double precision check (strike > 0),
  expiry          date             not null,
  lot_size        int              not null check (lot_size > 0),
  tick_size       double precision not null check (tick_size > 0),   -- rupees
  weekly          boolean          not null default false,
  margin_per_lot  double precision check (margin_per_lot > 0),       -- futures only; a bought option costs its premium
  margin_at       timestamptz,
  updated_at      timestamptz      not null default now(),
  constraint fno_contracts_strike check ((kind = 'FUT') = (strike is null))
);
create index fno_contracts_underlying_idx on public.fno_contracts (underlying, expiry);

-- One row per contract, overwritten in place, so it never grows past the contract list. Not in Realtime: thousands of
-- rows every 5 minutes would use up the free message allowance (guardrail 5).
create table public.fno_quotes (
  symbol  text             primary key references public.fno_contracts (symbol) on delete cascade,
  ltp     double precision check (ltp > 0),
  bid     double precision check (bid > 0),
  ask     double precision check (ask > 0),
  oi      double precision,
  delta   double precision,
  ts      timestamptz      not null
) with (fillfactor = 80);

alter table public.fno_contracts enable row level security;
alter table public.fno_quotes enable row level security;
revoke all on public.fno_contracts, public.fno_quotes from anon, authenticated;
create policy owner_read on public.fno_contracts for select to authenticated using (public.is_owner());
create policy owner_read on public.fno_quotes for select to authenticated using (public.is_owner());
grant select on public.fno_contracts, public.fno_quotes to authenticated;

-- Retention: the daily job drops expired contracts; this catches them if that job stops. Same body as 0007 plus one line.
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
  delete from public.news_items where published_at < now() - interval '60 days';
  delete from public.fno_contracts where expiry < current_date - 7;
end $$;
revoke all on function public.prune(int,int,int,int) from public, anon, authenticated;
