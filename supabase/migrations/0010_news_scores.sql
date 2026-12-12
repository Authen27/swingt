-- 0010: scoring the news analyst's views and its track record (plan step 18.5).
-- After a view's horizon closes, the worker compares its direction with the measured move of that stock beyond its
-- index, in units of the stock's usual move (news_impacts.z, 18.2). Scores are stored once and never edited. The
-- track record is rebuilt from the scores on every run and feeds back into the analyst's instructions.

create table public.news_view_scores (
  view_id     bigint primary key references public.news_views(id) on delete cascade,
  news_id     bigint      not null references public.news_items(id) on delete cascade,
  measured_z  double precision not null,          -- excess move / usual move over the horizon (from news_impacts)
  excess_pct  double precision not null,          -- the stock's move beyond its index over the horizon
  realised    text        not null check (realised in ('up', 'down', 'flat')),
  outcome     text        not null check (outcome in ('hit', 'miss', 'unclear')),  -- unclear: no move to judge by
  error       double precision not null check (error >= 0),   -- how far the move was from the view, in usual moves
  scored_at   timestamptz not null default now()
);
create trigger news_view_scores_no_update before update on public.news_view_scores
  for each row execute function public.forbid_update();

-- Rebuilt by the worker from the scores (the last 60 days, the news retention window).
create table public.news_track_record (
  grp         text        not null check (grp in ('all', 'confidence', 'event_type', 'source', 'sector', 'theme', 'horizon')),
  value       text        not null check (char_length(value) <= 60),
  views       integer     not null check (views >= 0),
  hits        integer     not null check (hits >= 0),
  misses      integer     not null check (misses >= 0),
  unclear     integer     not null check (unclear >= 0),
  updated_at  timestamptz not null default now(),
  primary key (grp, value)
);

do $$
declare t text;
begin
  foreach t in array array['news_view_scores', 'news_track_record'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
    execute format('create policy owner_read on public.%I for select to authenticated using (public.is_owner())', t);
    execute format('grant select on public.%I to authenticated', t);
    -- TEMPORARY public read while sign-in is disabled (AUTH_DISABLED=1), as for 0003, 0004 and 0007 to 0009.
    execute format('create policy public_market_read on public.%I for select to anon using (true)', t);
    execute format('grant select on public.%I to anon', t);
  end loop;
end $$;
