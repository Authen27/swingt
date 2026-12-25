-- 0015: orders the owner asks for on Trade and approves on their phone (plan step 19.4, guardrail 7). The site can only ask.
-- The order service (worker/swingt/orders.py) checks, asks the phone, sends and records the answer under its own database
-- role. This file decides which step may follow which, so a request can be sent at most once whatever the service does.

-- The service signs in as this role. It can't until the owner sets a password themselves:
--   alter role swingt_orders login password '...';
create role swingt_orders nologin noinherit;

create table public.order_requests (
  id              bigint           generated always as identity primary key,
  created_at      timestamptz      not null default now(),
  action          text             not null default 'open' check (action in ('open', 'cancel')),
  cancels         bigint           references public.order_requests (id),
  ticker          text             check (ticker ~ '^[A-Z0-9.&^=-]{1,20}$'),       -- the share, or a contract's underlying
  contract        text             check (char_length(contract) <= 40 and contract ~ '^[A-Z0-9&-]+ (FUT|[0-9.]+ (CE|PE)) [0-9]{2} [A-Z]{3} [0-9]{2}$'),
  side            text             check (side in ('LONG', 'SHORT')),
  qty             int              check (qty > 0),
  lot_size        int              check (lot_size > 0),
  price           double precision check (price > 0),                              -- always a limit order
  stop            double precision check (stop > 0),
  target          double precision check (target > 0),
  -- Below: written by the order service only.
  status          text             not null default 'waiting' check (status in
                    ('waiting', 'asked', 'sending', 'sent', 'cancelled', 'refused', 'rejected', 'lapsed', 'unclear')),
  status_at       timestamptz      not null default now(),
  reason          text             not null default '' check (char_length(reason) <= 600),
  loss            double precision,                                                -- most it can lose, charges included
  tied            double precision,                                                -- cost or margin
  message_id      bigint,                                                          -- the phone message that can approve it
  broker_order_id text             check (char_length(broker_order_id) <= 64),
  constraint order_requests_shape check (case action
    when 'cancel' then cancels is not null and num_nonnulls(ticker, contract, side, qty, lot_size, price, stop, target) = 0
    else cancels is null and num_nulls(ticker, side, qty, price) = 0 end),
  -- NSE shares bought; futures bought or sold short; options bought. Never an option sold on its own.
  constraint order_requests_kind check (action = 'cancel' or
    (contract is null and lot_size is null and side = 'LONG' and ticker like '%.NS') or
    (contract is not null and lot_size is not null and mod(qty, lot_size) = 0 and (side = 'LONG' or contract ~ ' FUT '))),
  constraint order_requests_levels check (action = 'cancel' or (
    (stop is not null or coalesce(contract, '') ~ ' (CE|PE) ') and
    case side when 'LONG' then (stop is null or stop < price) and (target is null or target > price)
              else stop > price and (target is null or target < price) end))
);
-- One request under way per share or contract, and per cancellation: a double press can't ask twice.
create unique index order_requests_one_open on public.order_requests (coalesce(contract, ticker)) where action = 'open' and status in ('waiting', 'asked', 'sending');
create unique index order_requests_one_cancel on public.order_requests (cancels) where action = 'cancel' and status in ('waiting', 'asked', 'sending');
create index order_requests_created_idx on public.order_requests (created_at desc);

create table public.order_events (
  id          bigint      generated always as identity primary key,
  request_id  bigint      references public.order_requests (id),   -- null: about the service itself
  at          timestamptz not null default clock_timestamp(),
  what        text        not null,
  note        text        not null default ''
);
create index order_events_request_idx on public.order_events (request_id, id);

create table public.order_service (
  id          boolean     primary key default true check (id),     -- one row
  last_seen   timestamptz,
  mode        text        not null default 'test' check (mode = 'test'),   -- live orders are step 19.5, with their own migration
  stopped     boolean     not null default false,
  stopped_at  timestamptz,
  limits      jsonb                                                -- a copy of the limits file, to show
);
insert into public.order_service default values;

-- Which step may follow which. It also holds for the table owner, not only for the two roles below.
create function public.order_request_step() returns trigger language plpgsql set search_path = public as $$
declare
  written text[] := array['status', 'status_at', 'reason', 'loss', 'tied', 'message_id', 'broker_order_id'];
  halted boolean;
begin
  if tg_op = 'DELETE' then
    raise exception 'an order request cannot be deleted' using errcode = '23514';
  end if;
  if tg_op = 'INSERT' then
    if new.status <> 'waiting' then
      raise exception 'a request starts by waiting' using errcode = '23514';
    end if;
    if new.action = 'cancel' and not exists (select 1 from order_requests r where r.id = new.cancels and r.action = 'open' and r.status = 'sent') then
      raise exception 'only a sent order can be cancelled' using errcode = '23514';
    end if;
    return new;
  end if;
  if to_jsonb(new) - written is distinct from to_jsonb(old) - written then
    raise exception 'what was asked for cannot be changed' using errcode = '23514';
  end if;
  if not (case old.status
      when 'waiting' then new.status in ('asked', 'refused', 'lapsed')
      when 'asked'   then new.status in ('sending', 'refused', 'rejected', 'lapsed')
      when 'sending' then new.status in ('sent', 'refused', 'unclear')
      when 'sent'    then new.status = 'cancelled' and new.action = 'open'
      else false end) then
    raise exception 'a request cannot go from % to %', old.status, new.status using errcode = '23514';
  end if;
  if new.status = 'sending' then
    if clock_timestamp() > new.created_at + interval '2 minutes' then
      raise exception 'the request has lapsed' using errcode = '23514';
    end if;
    -- The lock makes a stop pressed at the same moment wait its turn: nothing is claimed after a stop is saved.
    select s.stopped into halted from order_service s for share;
    if new.action = 'open' and halted is not false then
      raise exception 'new orders are stopped' using errcode = '23514';
    end if;
  end if;
  new.status_at := clock_timestamp();
  return new;
end $$;
create trigger order_request_step before insert or update or delete on public.order_requests
  for each row execute function public.order_request_step();

-- The history writes itself. Security definer, so that no role needs the right to write it.
create function public.order_request_log() returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into order_events (request_id, what, note) values (new.id, new.status, new.reason);
  return null;
end $$;
create trigger order_request_log after insert or update on public.order_requests
  for each row execute function public.order_request_log();

create function public.order_service_stop() returns trigger language plpgsql security definer set search_path = public as $$
begin
  new.stopped_at := case when new.stopped then clock_timestamp() end;
  insert into order_events (what) values (case when new.stopped then 'orders stopped' else 'orders allowed' end);
  return new;
end $$;
create trigger order_service_stop before update on public.order_service
  for each row when (old.stopped is distinct from new.stopped) execute function public.order_service_stop();

create function public.order_events_keep() returns trigger language plpgsql set search_path = public as $$
begin
  raise exception 'the order history cannot be changed' using errcode = '23514';
end $$;
create trigger order_events_keep before update or delete or truncate on public.order_events
  for each statement execute function public.order_events_keep();

revoke all on function public.order_request_step(), public.order_request_log(), public.order_service_stop(), public.order_events_keep()
  from public, anon, authenticated;

-- Access. Nothing for signed-out visitors, and nothing for the worker's service key: scheduled jobs and the price bridge
-- never create, approve or restart orders.
alter table public.order_requests enable row level security;
alter table public.order_events   enable row level security;
alter table public.order_service  enable row level security;
revoke all on public.order_requests, public.order_events, public.order_service from anon, authenticated, service_role;

grant select on public.order_requests, public.order_events, public.order_service to authenticated;
grant insert (action, cancels, ticker, contract, side, qty, lot_size, price, stop, target) on public.order_requests to authenticated;
grant update (stopped) on public.order_service to authenticated;
create policy owner_read on public.order_requests for select to authenticated using (public.is_owner());
create policy owner_read on public.order_events   for select to authenticated using (public.is_owner());
create policy owner_read on public.order_service  for select to authenticated using (public.is_owner());
create policy owner_ask  on public.order_requests for insert to authenticated with check (public.is_owner());
create policy owner_stop on public.order_service  for update to authenticated using (public.is_owner()) with check (public.is_owner() and stopped);

grant usage on schema public to swingt_orders;
grant select on public.order_requests, public.order_service, public.swing_positions to swingt_orders;
grant update (status, reason, loss, tied, message_id, broker_order_id) on public.order_requests to swingt_orders;
grant update (last_seen, stopped, limits) on public.order_service to swingt_orders;
create policy service_read on public.order_requests  for select to swingt_orders using (true);
create policy service_step on public.order_requests  for update to swingt_orders using (true) with check (true);
create policy service_read on public.order_service   for select to swingt_orders using (true);
create policy service_seen on public.order_service   for update to swingt_orders using (true) with check (true);
create policy service_read on public.swing_positions for select to swingt_orders using (true);
