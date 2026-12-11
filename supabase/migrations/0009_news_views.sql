-- 0009: the news analyst's views (plan step 18.4, guardrail 10 amendment of 2026-12-11).
-- One analysis per headline (model, tokens, cost, outcome) and its views: a direction, horizon and confidence per
-- linked stock, sector or theme, with a one-line reason. The model never produces a number; every number shown next
-- to a view is measured by the worker. Views are never edited after the fact: updates are blocked for every role.

create table public.news_analyses (
  id            bigint generated always as identity primary key,
  news_id       bigint      not null unique references public.news_items(id) on delete cascade,
  status        text        not null check (status in ('ok', 'refused', 'invalid', 'error')),
  event_type    text        check (event_type in ('results', 'order', 'rating', 'regulation', 'management', 'macro', 'other')),
  model         text        not null check (char_length(model) <= 60),
  prompt_version text       not null check (char_length(prompt_version) <= 20),
  input_tokens  integer     not null default 0 check (input_tokens >= 0),
  output_tokens integer     not null default 0 check (output_tokens >= 0),
  cost_usd      numeric(10, 6) not null default 0 check (cost_usd >= 0),
  note          text        not null default '' check (char_length(note) <= 300),
  created_at    timestamptz not null default now()
);
create index news_analyses_created_idx on public.news_analyses (created_at desc);

create table public.news_views (
  id            bigint generated always as identity primary key,
  analysis_id   bigint      not null references public.news_analyses(id) on delete cascade,
  news_id       bigint      not null references public.news_items(id) on delete cascade,
  kind          text        not null check (kind in ('symbol', 'sector', 'theme')),
  target        text        not null check (char_length(target) between 1 and 40),
  direction     text        not null check (direction in ('up', 'down', 'flat')),
  horizon       smallint    not null check (horizon in (1, 5)),
  confidence    text        not null check (confidence in ('low', 'medium', 'high')),
  reason        text        not null check (char_length(reason) between 1 and 200 and reason !~ '[0-9]'),
  created_at    timestamptz not null default now(),
  unique (news_id, kind, target)
);
create index news_views_target_idx on public.news_views (kind, target);

-- Never edited after the fact (guardrail 10): no role may update a view or an analysis. Deletes happen only through
-- the 60-day news retention cascade.
create function public.forbid_update() returns trigger language plpgsql set search_path = public as $$
begin
  raise exception 'news views and analyses are never edited after the fact';
end $$;
revoke all on function public.forbid_update() from public, anon, authenticated;
create trigger news_views_no_update before update on public.news_views for each row execute function public.forbid_update();
create trigger news_analyses_no_update before update on public.news_analyses for each row execute function public.forbid_update();

-- Owner read; only the service role writes (as for the other worker-written news tables, 0007 and 0008).
do $$
declare t text;
begin
  foreach t in array array['news_analyses', 'news_views'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
    execute format('create policy owner_read on public.%I for select to authenticated using (public.is_owner())', t);
    execute format('grant select on public.%I to authenticated', t);
    -- TEMPORARY public read while sign-in is disabled (AUTH_DISABLED=1), as for 0003, 0004, 0007 and 0008.
    execute format('create policy public_market_read on public.%I for select to anon using (true)', t);
    execute format('grant select on public.%I to anon', t);
  end loop;
end $$;
