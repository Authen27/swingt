-- 0008: the measured move of each stock linked to a news item (plan step 18.2). Computed by the worker from stored
-- prices; nothing here is a forecast. One row per item, symbol and horizon, recomputed until the horizon has closed.

create table public.news_impacts (
  news_id       bigint      not null references public.news_items(id) on delete cascade,
  symbol        text        not null,
  horizon       text        not null check (horizon in ('now', '1d', '5d')),
  base_source   text        not null check (base_source in ('mark', 'close')),  -- price at publication, or last close before it
  base_price    double precision not null check (base_price > 0),
  price         double precision not null check (price > 0),
  ret_pct       double precision not null,           -- the stock's move since publication
  index_ret_pct double precision,                    -- its index over the same span
  excess_pct    double precision not null,           -- move beyond the index
  typical_pct   double precision not null check (typical_pct > 0),  -- usual move over this many sessions (60-session)
  z             double precision not null,           -- excess / typical
  pre_move_pct  double precision,                    -- move beyond the index from the last close to publication
  label         text        not null check (label in ('large_after', 'large_around', 'before', 'usual')),
  direction     text        not null check (direction in ('up', 'down', 'flat')),
  final         boolean     not null default false,  -- the horizon has closed; the row no longer changes
  measured_at   timestamptz not null default now(),
  primary key (news_id, symbol, horizon)
);
create index news_impacts_symbol_idx on public.news_impacts (symbol);

alter table public.news_impacts enable row level security;
revoke all on public.news_impacts from anon, authenticated;
create policy owner_read on public.news_impacts for select to authenticated using (public.is_owner());
grant select on public.news_impacts to authenticated;
-- TEMPORARY public read while sign-in is disabled (AUTH_DISABLED=1), as for 0003, 0004 and 0007.
create policy public_market_read on public.news_impacts for select to anon using (true);
grant select on public.news_impacts to anon;
-- Retention follows news_items (60 days) through the cascade.
