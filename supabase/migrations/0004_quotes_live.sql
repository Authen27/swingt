-- Live last-price snapshots written by the local bridge (worker/swingt/live.py).
-- One row per symbol, overwritten in place, so the table never grows past the subscribed set (~100 rows).
-- The bridge throttles writes (default: a changed price at most every 30 s, a heartbeat every 120 s) to keep
-- Realtime messages inside the free tier. Broker tokens never touch the database (guardrail 8).

create table public.quotes_live (
  ticker      text primary key,
  market      text not null,
  ltp         double precision not null check (ltp > 0),
  prev_close  double precision,
  chg_pct     double precision,
  volume      double precision,
  source      text not null,                 -- upstox | finnhub | binance
  ts          timestamptz not null,          -- exchange / feed time of the last tick
  updated_at  timestamptz not null default now()
);

alter table public.quotes_live enable row level security;
revoke all on public.quotes_live from anon, authenticated;
create policy owner_read on public.quotes_live for select to authenticated using (public.is_owner());
grant select on public.quotes_live to authenticated;

-- TEMPORARY public read while sign-in is disabled (AUTH_DISABLED=1), same as the market tables in 0003.
-- Dropped by the migration that restores sign-in.
create policy public_market_read on public.quotes_live for select to anon using (true);
grant select on public.quotes_live to anon;

-- Realtime: the web subscribes to row changes. Realtime applies the same RLS to subscribers.
alter publication supabase_realtime add table public.quotes_live;
