-- 0014: paper trades and Journal trades can be futures or options (plan step 19.3). Records only: nothing here is ever
-- sent to a broker. `ticker` stays the underlying share or index; `contract` is the name Upstox shows, for example
-- 'RELIANCE 1300 CE 25 JAN 27'. It has no foreign key on purpose: the exchange drops a contract after expiry and the
-- trade must stay. Lots = qty / lot_size.

alter table public.paper_trades
  add column side     text not null default 'LONG' check (side in ('LONG', 'SHORT')),
  add column contract text check (char_length(contract) <= 40 and contract ~ '^[A-Z0-9&-]+ (FUT|[0-9.]+ (CE|PE)) [0-9]{2} [A-Z]{3} [0-9]{2}$'),
  add column lot_size int  check (lot_size > 0);
alter table public.paper_trades alter column stop drop not null;
alter table public.paper_trades drop constraint paper_trades_levels;
alter table public.paper_trades drop constraint paper_trades_exit_price_check;
alter table public.paper_trades
  -- A bought option can run without a stop: its cost is the most it can lose. Everything else needs one. (coalesce,
  -- because a check that comes out as null passes.)
  add constraint paper_trades_levels check (
    (stop is not null or coalesce(contract, '') ~ ' (CE|PE) ') and
    (case side when 'LONG' then (stop is null or stop < entry) and (target is null or target > entry)
               else stop > entry and (target is null or (target > 0 and target < entry)) end)),
  add constraint paper_trades_contract check (
    (contract is null and lot_size is null and side = 'LONG') or
    (contract is not null and lot_size is not null and currency = 'INR' and qty = floor(qty) and mod(qty::bigint, lot_size) = 0
     and (side = 'LONG' or contract ~ ' FUT '))),   -- never an option sold on its own (guardrail 7)
  -- An option can expire worthless.
  add constraint paper_trades_exit_price_check check (exit_price > 0 or (exit_price = 0 and contract is not null));
drop index public.paper_trades_one_open;
create unique index paper_trades_one_open on public.paper_trades (coalesce(contract, ticker)) where exit_at is null;

alter table public.swing_positions
  add column contract text check (char_length(contract) <= 40 and contract ~ '^[A-Z0-9&-]+ (FUT|[0-9.]+ (CE|PE)) [0-9]{2} [A-Z]{3} [0-9]{2}$'),
  add column lot_size int  check (lot_size > 0);
alter table public.swing_positions alter column stop drop not null;
alter table public.swing_positions alter column initial_stop drop not null;
alter table public.swing_positions drop constraint swing_positions_positive;
alter table public.swing_positions
  add constraint swing_positions_positive check (
    entry > 0 and (stop is null or stop > 0) and (initial_stop is null or initial_stop > 0) and (target is null or target > 0)
    and (exit_price is null or exit_price > 0 or (exit_price = 0 and contract is not null))),
  add constraint swing_positions_stop check ((stop is not null and initial_stop is not null) or coalesce(contract, '') ~ ' (CE|PE) '),
  add constraint swing_positions_contract check (
    (contract is null and lot_size is null) or
    (contract is not null and lot_size is not null and market = 'IN' and qty = floor(qty) and mod(qty::bigint, lot_size) = 0
     and (side = 'LONG' or contract ~ ' FUT ')));
