-- 0005: the Journal logs trades the owner placed with their broker, open or closed (plan step 12.2b).
-- swing_positions already has RLS with the owner-only policy (0001: owner_all, is_owner()); this only widens
-- the columns so a trade can be logged before its target or exit is known.

alter table public.swing_positions alter column target drop not null;

alter table public.swing_positions
  add column side       text        not null default 'LONG' check (side in ('LONG', 'SHORT')),
  add column notes      text        not null default '' check (char_length(notes) <= 500),
  add column tags       text[]      not null default '{}' check (cardinality(tags) <= 10),
  add column created_at timestamptz not null default now();

-- An open trade has no exit; a closed one has its price and date.
alter table public.swing_positions
  add constraint swing_positions_exit_matches_status check (
    (status = 'open'   and exit_price is null     and exit_date is null) or
    (status = 'closed' and exit_price is not null and exit_date is not null)
  ),
  add constraint swing_positions_positive check (entry > 0 and stop > 0 and initial_stop > 0 and (target is null or target > 0) and (exit_price is null or exit_price > 0));

create index if not exists swing_positions_entry_date_idx on public.swing_positions (entry_date desc);
