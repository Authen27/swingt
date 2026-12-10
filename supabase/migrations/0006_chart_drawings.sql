-- 0006: the owner's chart lines (horizontal, vertical, trend) per symbol, so they follow the owner across devices
-- (plan step 12.3). One row per symbol holds that symbol's lines; the web app validates each line (zod, lib/drawings.ts).

create table public.chart_drawings (
  symbol     text        primary key check (symbol ~ '^[A-Z0-9.&^-]{1,20}$'),
  drawings   jsonb       not null default '[]'::jsonb
               -- CASE so a non-array fails the check instead of erroring inside jsonb_array_length.
               check (case when jsonb_typeof(drawings) = 'array' then jsonb_array_length(drawings) <= 50 else false end),
  updated_at timestamptz not null default now()
);

-- Owner only, like the other owner-edited tables (0001: owner_rw).
alter table public.chart_drawings enable row level security;
revoke all on public.chart_drawings from anon;
create policy owner_all on public.chart_drawings for all to authenticated
  using (public.is_owner()) with check (public.is_owner());
grant select, insert, update, delete on public.chart_drawings to authenticated;
