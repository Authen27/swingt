-- 0011: paper trades the owner opens and exits on the Paper Loop page (plan step 12.4). Simulated only: nothing here
-- is ever sent to a broker. Kept apart from swing_positions so paper results never mix with real trades.

create table public.paper_trades (
  id          bigint           generated always as identity primary key,
  ticker      text             not null check (ticker ~ '^[A-Z0-9.&^=-]{1,20}$'),
  name        text             not null default '' check (char_length(name) <= 120),
  currency    text             not null check (currency in ('INR', 'USD')),
  source      text             not null check (source in ('Intraday scan', 'BTST scan', 'Swing scan', 'Manual')),
  entry_at    timestamptz      not null default now(),
  entry       double precision not null check (entry > 0),
  qty         double precision not null check (qty > 0),
  stop        double precision not null check (stop > 0),
  target      double precision,
  exit_at     timestamptz,
  exit_price  double precision check (exit_price > 0),
  exit_reason text             not null default '' check (char_length(exit_reason) <= 120),
  -- Rupees per unit of `currency` when the trade was exited, so its result never changes afterwards.
  exit_fx     double precision check (exit_fx > 0),
  -- Paper buys only (long): the stop sits below the entry and the target above it.
  constraint paper_trades_levels check (stop < entry and (target is null or target > entry)),
  -- An open trade has no exit; an exited one has all of it.
  constraint paper_trades_exit check (
    (exit_at is null and exit_price is null and exit_fx is null) or
    (exit_at is not null and exit_price is not null and exit_fx is not null and exit_at >= entry_at)
  )
);

-- One open paper position per symbol: a double click can't buy twice.
create unique index paper_trades_one_open on public.paper_trades (ticker) where exit_at is null;
create index paper_trades_exit_at_idx on public.paper_trades (exit_at desc);

-- Owner only, like the other owner-edited tables (0001: owner_rw).
alter table public.paper_trades enable row level security;
revoke all on public.paper_trades from anon;
create policy owner_all on public.paper_trades for all to authenticated
  using (public.is_owner()) with check (public.is_owner());
grant select, insert, update, delete on public.paper_trades to authenticated;
