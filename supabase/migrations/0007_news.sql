-- 0007: news and exchange filings linked to stocks, sectors and themes, and each linked stock's price at
-- publication (plan step 18.1). Written by the worker and the local bridge with the service key; read by pages.
-- Measurement (18.2) and the analyst's views (18.4) come in later migrations.

create table public.news_items (
  id           bigint generated always as identity primary key,
  url_hash     text        not null unique,                        -- sha1 of the normalised URL: de-duplication
  source       text        not null check (char_length(source) <= 40),   -- finnhub | sec | nse | bse | rss:<feed>
  kind         text        not null check (kind in ('filing', 'news')),
  url          text        not null check (url ~ '^https://' and char_length(url) <= 600),
  headline     text        not null check (char_length(headline) between 1 and 300),
  summary      text        not null default '' check (char_length(summary) <= 600),
  published_at timestamptz not null,
  fetched_at   timestamptz not null default now(),
  symbols      text[]      not null default '{}' check (cardinality(symbols) <= 20),  -- named companies
  sectors      text[]      not null default '{}' check (cardinality(sectors) <= 10),  -- their sectors + theme sectors
  themes       text[]      not null default '{}' check (cardinality(themes) <= 10)    -- e.g. crude-oil, rupee, rates
);
create index news_items_published_idx on public.news_items (published_at desc);
create index news_items_symbols_idx on public.news_items using gin (symbols);

-- Price of each linked symbol and its index when the item arrived, taken from quotes_live only when the quote is
-- within 15 minutes of publication; without it, 18.2 falls back to daily closes.
create table public.news_price_marks (
  news_id      bigint      not null references public.news_items(id) on delete cascade,
  symbol       text        not null,
  ltp          double precision not null check (ltp > 0),
  index_symbol text,
  index_ltp    double precision check (index_ltp is null or index_ltp > 0),
  quote_ts     timestamptz not null,
  primary key (news_id, symbol)
);

-- Owner read; only the service role writes (like the other worker-written market tables, 0001 read_only).
do $$
declare t text;
begin
  foreach t in array array['news_items', 'news_price_marks'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
    execute format('create policy owner_read on public.%I for select to authenticated using (public.is_owner())', t);
    execute format('grant select on public.%I to authenticated', t);
    -- TEMPORARY public read while sign-in is disabled (AUTH_DISABLED=1), as for market data in 0003 and 0004.
    -- Dropped by the migration that restores sign-in.
    execute format('create policy public_market_read on public.%I for select to anon using (true)', t);
    execute format('grant select on public.%I to anon', t);
  end loop;
end $$;

-- Retention: headlines older than 60 days go (their price marks cascade). Same signature as 0001, so existing
-- callers keep working; EXECUTE stays revoked from public, anon and authenticated.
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
end $$;
revoke all on function public.prune(int,int,int,int) from public, anon, authenticated;
