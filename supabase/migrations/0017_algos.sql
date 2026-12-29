-- 0017: algos that trade on paper by themselves (plan step 20.3). Simulated only: nothing here is an order, and no order,
-- signal or Journal table refers to any of it. Written by the daily worker job, read by the owner.

-- An algo's rules and its one-year test. A change to an algo is a new version, so earlier ones stay as they were.
create table public.algo_versions (
  id          bigint      generated always as identity primary key,
  key         text        not null check (key ~ '^[a-z][a-z0-9_]{1,39}$'),
  version     int         not null check (version > 0),
  rules       jsonb       not null,          -- name, family, reason and rules (worker/swingt/algos.py)
  test        jsonb       not null,          -- results, checks, trades and daily lines of the one-year test
  created_at  timestamptz not null default now(),
  unique (key, version)
);

-- One pretend account per version that trades on paper. An algo without one was dropped.
create table public.algo_accounts (
  version_id  bigint      primary key references public.algo_versions (id),
  started     date        not null,
  last_day    date        not null check (last_day >= started),
  state       jsonb       not null,          -- cash, holdings and signals, to carry on from
  updated_at  timestamptz not null default now()
);

create table public.algo_trades (
  version_id  bigint           not null references public.algo_accounts (version_id),
  symbol      text             not null,
  name        text             not null,
  sector      text             not null default '',
  entry_day   date             not null,
  entry       double precision not null check (entry > 0),
  qty         double precision not null check (qty > 0),
  stop        double precision not null check (stop > 0),
  target      double precision check (target > entry),
  last        double precision not null check (last > 0),   -- latest close; the selling price once sold
  exit_day    date             check (exit_day >= entry_day),
  exit        double precision check (exit > 0),
  reason      text             not null default '',
  cost        double precision not null check (cost >= 0),
  pnl         double precision,                              -- after costs, before tax
  primary key (version_id, symbol, entry_day),
  constraint algo_trades_exit check ((exit_day is null) = (exit is null) and (exit_day is null) = (pnl is null))
);

-- What each account was worth at each close, beside the same money in all the shares equally and in the Nifty 50.
create table public.algo_days (
  version_id  bigint           not null references public.algo_accounts (version_id),
  d           date             not null,
  worth       double precision not null,
  held        double precision not null,
  nifty       double precision not null,
  primary key (version_id, d)
);

-- History stays as it was recorded.
create function public.algo_keep() returns trigger language plpgsql set search_path = public as $$
begin
  if tg_table_name = 'algo_trades' and tg_op = 'UPDATE' then
    if old.exit_day is null then return new; end if;
  end if;
  raise exception 'the record of an algo cannot be changed' using errcode = '23514';
end $$;
create trigger algo_versions_keep before update or delete on public.algo_versions for each row execute function public.algo_keep();
create trigger algo_trades_keep before update or delete on public.algo_trades for each row execute function public.algo_keep();
create trigger algo_days_keep before update or delete on public.algo_days for each row execute function public.algo_keep();

-- Saves one account's new days in one go, so a run that stops halfway leaves nothing half done. p_before is the day the
-- account stood at when the run read it (null for a new account); if another run moved it on meanwhile, nothing is saved.
create function public.algo_save(p_version bigint, p_before date, p_state jsonb, p_trades jsonb, p_days jsonb)
returns void language plpgsql set search_path = public as $$
declare
  today date := (p_state ->> 'last_day')::date;
begin
  if p_before is null then
    insert into algo_accounts (version_id, started, last_day, state) values (p_version, today, today, p_state);
  else
    update algo_accounts set last_day = today, state = p_state, updated_at = now()
     where version_id = p_version and last_day = p_before and today > p_before;
    if not found then
      raise exception 'this account was already carried on' using errcode = '40001';
    end if;
  end if;
  insert into algo_trades (version_id, symbol, name, sector, entry_day, entry, qty, stop, target, last, exit_day, exit, reason, cost, pnl)
    select p_version, t.symbol, t.name, t.sector, t.entry_day, t.entry, t.qty, t.stop, t.target, t.last, t.exit_day, t.exit, t.reason, t.cost, t.pnl
      from jsonb_populate_recordset(null::algo_trades, p_trades) t
  on conflict (version_id, symbol, entry_day) do update
    set entry = excluded.entry, qty = excluded.qty, stop = excluded.stop, target = excluded.target, last = excluded.last,
        exit_day = excluded.exit_day, exit = excluded.exit, reason = excluded.reason, cost = excluded.cost, pnl = excluded.pnl;
  insert into algo_days (version_id, d, worth, held, nifty)
    select p_version, x.d, x.worth, x.held, x.nifty from jsonb_populate_recordset(null::algo_days, p_days) x;
end $$;

revoke all on function public.algo_keep(), public.algo_save(bigint, date, jsonb, jsonb, jsonb) from public, anon, authenticated;
grant execute on function public.algo_save(bigint, date, jsonb, jsonb, jsonb) to service_role;

-- The owner reads. Only the worker's service key writes. Signed-out visitors get nothing.
do $$
declare t text;
begin
  foreach t in array array['algo_versions', 'algo_accounts', 'algo_trades', 'algo_days'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
    execute format('create policy owner_read on public.%I for select to authenticated using (public.is_owner())', t);
    execute format('grant select on public.%I to authenticated', t);
  end loop;
end $$;
