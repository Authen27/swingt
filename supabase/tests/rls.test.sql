-- RLS tests (pgTAP). Run: supabase test db
-- Every table must have RLS enabled; anon may read market data only while sign-in is disabled;
-- nobody but the service role may write quotes_live.
begin;
select plan(119);

-- RLS is on for every table in public.
select is(
  (select count(*)::int from pg_tables t join pg_class c on c.relname = t.tablename
     join pg_namespace n on n.oid = c.relnamespace and n.nspname = 'public'
   where t.schemaname = 'public' and not c.relrowsecurity),
  0, 'every public table has RLS enabled');

-- quotes_live
select has_table('public', 'quotes_live', 'quotes_live exists');
select ok((select relrowsecurity from pg_class where oid = 'public.quotes_live'::regclass), 'quotes_live has RLS');
select ok(exists(select 1 from pg_publication_tables where pubname = 'supabase_realtime'
                 and schemaname = 'public' and tablename = 'quotes_live'), 'quotes_live is in the Realtime publication');

insert into public.quotes_live (ticker, market, ltp, source, ts) values ('TEST.NS', 'IN', 100, 'test', now());

set local role anon;
select is((select count(*)::int from public.quotes_live where ticker = 'TEST.NS'), 1, 'anon can read quotes (temporary, sign-in disabled)');
select throws_ok($$ insert into public.quotes_live (ticker, market, ltp, source, ts) values ('X', 'IN', 1, 't', now()) $$,
                 '42501', null, 'anon cannot insert quotes');
select throws_ok($$ update public.quotes_live set ltp = 1 $$, '42501', null, 'anon cannot update quotes');
reset role;

set local role authenticated;
select throws_ok($$ delete from public.quotes_live $$, '42501', null, 'authenticated cannot delete quotes');
reset role;

-- swing_positions: the Journal's trades (0005). Owner only; nobody else can read or log one.
set local role anon;
select throws_ok($$ select 1 from public.swing_positions $$, '42501', null, 'anon cannot read trades');
reset role;
set local role authenticated;
select set_config('request.jwt.claims', '{"email":"intruder@example.com"}', true);
select is((select count(*)::int from public.swing_positions), 0, 'a non-owner sees no trades');
select throws_ok($$ insert into public.swing_positions (ticker, market, setup, entry_date, entry, qty, stop, initial_stop)
                   values ('X.NS', 'IN', 'test', current_date, 100, 1, 90, 90) $$, '42501', null, 'a non-owner cannot log a trade');
reset role;
select throws_ok($$ insert into public.swing_positions (ticker, market, setup, entry_date, entry, qty, stop, initial_stop, status)
                   values ('X.NS', 'IN', 'test', current_date, 100, 1, 90, 90, 'closed') $$, '23514', null, 'a closed trade needs its exit');
select throws_ok($$ insert into public.swing_positions (ticker, market, setup, entry_date, entry, qty, stop, initial_stop, side)
                   values ('X.NS', 'IN', 'test', current_date, 100, 1, 90, 90, 'CALL') $$, '23514', null, 'side is only LONG or SHORT');

-- chart_drawings (0006): the owner's chart lines. Owner only.
select ok((select relrowsecurity from pg_class where oid = 'public.chart_drawings'::regclass), 'chart_drawings has RLS');
set local role anon;
select throws_ok($$ select 1 from public.chart_drawings $$, '42501', null, 'anon cannot read chart lines');
reset role;
set local role authenticated;
select set_config('request.jwt.claims', '{"email":"intruder@example.com"}', true);
select is((select count(*)::int from public.chart_drawings), 0, 'a non-owner sees no chart lines');
select throws_ok($$ insert into public.chart_drawings (symbol, drawings) values ('TCS', '[]') $$, '42501', null, 'a non-owner cannot save chart lines');
reset role;
select throws_ok($$ insert into public.chart_drawings (symbol, drawings) values ('TCS', '{}') $$, '23514', null, 'drawings must be a list');

-- paper_trades (0011): the owner's simulated trades. Owner only.
select ok((select relrowsecurity from pg_class where oid = 'public.paper_trades'::regclass), 'paper_trades has RLS');
set local role anon;
select throws_ok($$ select 1 from public.paper_trades $$, '42501', null, 'anon cannot read paper trades');
reset role;
set local role authenticated;
select set_config('request.jwt.claims', '{"email":"intruder@example.com"}', true);
select is((select count(*)::int from public.paper_trades), 0, 'a non-owner sees no paper trades');
select throws_ok($$ insert into public.paper_trades (ticker, currency, source, entry, qty, stop) values ('X.NS', 'INR', 'Manual', 100, 1, 90) $$, '42501', null, 'a non-owner cannot open a paper trade');
reset role;
insert into public.app_owner (email) values ('rls-owner@example.com') on conflict do nothing;
set local role authenticated;
select set_config('request.jwt.claims', '{"email":"rls-owner@example.com"}', true);
select lives_ok($$ insert into public.paper_trades (ticker, currency, source, entry, qty, stop) values ('RLSTEST.NS', 'INR', 'Manual', 100, 1, 90) $$, 'the owner can open a paper trade');
select throws_ok($$ insert into public.paper_trades (ticker, currency, source, entry, qty, stop) values ('RLSTEST.NS', 'INR', 'Manual', 100, 1, 90) $$, '23505', null, 'only one open paper trade per symbol');
select lives_ok($$ update public.paper_trades set exit_at = now(), exit_price = 110, exit_fx = 1 where ticker = 'RLSTEST.NS' $$, 'the owner can exit it');
reset role;
select throws_ok($$ insert into public.paper_trades (ticker, currency, source, entry, qty, stop, exit_price) values ('Y.NS', 'INR', 'Manual', 100, 1, 90, 110) $$, '23514', null, 'an exit needs its price, time and rate together');
select throws_ok($$ insert into public.paper_trades (ticker, currency, source, entry, qty, stop) values ('Y.NS', 'INR', 'Manual', 100, 1, 101) $$, '23514', null, 'the stop must be below the entry');

-- news_items, news_price_marks (0007): worker-written; owner reads; nobody but the service role writes.
select ok((select relrowsecurity from pg_class where oid = 'public.news_items'::regclass), 'news_items has RLS');
set local role authenticated;
select set_config('request.jwt.claims', '{"email":"intruder@example.com"}', true);
select is((select count(*)::int from public.news_items), 0, 'a non-owner sees no news');
select throws_ok($$ insert into public.news_items (url_hash, source, kind, url, headline, published_at) values ('x', 'rss', 'news', 'https://e.x', 'h', now()) $$, '42501', null, 'signed-in users cannot write news');
reset role;
select throws_ok($$ insert into public.news_items (url_hash, source, kind, url, headline, published_at) values ('y', 'rss', 'news', 'http://e.x', 'h', now()) $$, '23514', null, 'news links must be https');

-- news_impacts (0008): worker-written measurements; signed-in users cannot write them.
select ok((select relrowsecurity from pg_class where oid = 'public.news_impacts'::regclass), 'news_impacts has RLS');
set local role authenticated;
select throws_ok($$ insert into public.news_impacts (news_id, symbol, horizon, base_source, base_price, price, ret_pct, excess_pct, typical_pct, z, label, direction) values (1, 'X', 'now', 'close', 1, 1, 0, 0, 1, 0, 'usual', 'flat') $$, '42501', null, 'signed-in users cannot write impacts');
reset role;

-- news_analyses and news_views (0009): worker-written, never edited.
select ok((select relrowsecurity from pg_class where oid = 'public.news_views'::regclass), 'news_views has RLS');
select ok((select relrowsecurity from pg_class where oid = 'public.news_analyses'::regclass), 'news_analyses has RLS');
set local role authenticated;
select throws_ok($$ insert into public.news_views (analysis_id, news_id, kind, target, direction, horizon, confidence, reason) values (1, 1, 'symbol', 'X', 'up', 1, 'low', 'r') $$, '42501', null, 'signed-in users cannot write views');
reset role;
select has_trigger('public', 'news_views', 'news_views_no_update', 'views cannot be updated');

-- news_view_scores and news_track_record (0010): worker-written; scores never edited.
select ok((select relrowsecurity from pg_class where oid = 'public.news_view_scores'::regclass), 'news_view_scores has RLS');
select ok((select relrowsecurity from pg_class where oid = 'public.news_track_record'::regclass), 'news_track_record has RLS');
select has_trigger('public', 'news_view_scores', 'news_view_scores_no_update', 'scores cannot be updated');
set local role authenticated;
select throws_ok($$ insert into public.news_track_record (grp, value, views, hits, misses, unclear) values ('all', 'all', 1, 1, 0, 0) $$, '42501', null, 'signed-in users cannot write the track record');
reset role;

-- fno_contracts and fno_quotes (0013): worker-written; the owner reads; signed-out visitors never do.
select ok((select relrowsecurity from pg_class where oid = 'public.fno_contracts'::regclass), 'fno_contracts has RLS');
select ok((select relrowsecurity from pg_class where oid = 'public.fno_quotes'::regclass), 'fno_quotes has RLS');
insert into public.fno_contracts (symbol, instrument_key, underlying, underlying_key, kind, strike, expiry, lot_size, tick_size)
  values ('RLSTEST 100 CE', 'T|1', 'RLSTEST.NS', 'T|0', 'CE', 100, current_date, 50, 0.05),
         ('RLSTEST OLD FUT', 'T|2', 'RLSTEST.NS', 'T|0', 'FUT', null, current_date - 8, 50, 0.05);
insert into public.fno_quotes (symbol, ltp, ts) values ('RLSTEST 100 CE', 5, now()), ('RLSTEST OLD FUT', 5, now());
set local role anon;
select throws_ok($$ select 1 from public.fno_contracts $$, '42501', null, 'anon cannot read contracts');
select throws_ok($$ select 1 from public.fno_quotes $$, '42501', null, 'anon cannot read contract prices');
reset role;
set local role authenticated;
select set_config('request.jwt.claims', '{"email":"intruder@example.com"}', true);
select is((select count(*)::int from public.fno_quotes), 0, 'a non-owner sees no contract prices');
select set_config('request.jwt.claims', '{"email":"rls-owner@example.com"}', true);
select is((select count(*)::int from public.fno_contracts where symbol = 'RLSTEST 100 CE'), 1, 'the owner sees contracts');
select throws_ok($$ update public.fno_quotes set ltp = 1 $$, '42501', null, 'signed-in users cannot write contract prices');
reset role;
select throws_ok($$ insert into public.fno_contracts (symbol, instrument_key, underlying, underlying_key, kind, expiry, lot_size, tick_size)
                   values ('X', 'T|3', 'X.NS', 'T|0', 'CE', current_date, 50, 0.05) $$, '23514', null, 'an option needs a strike');
select public.prune();
select is((select count(*)::int from public.fno_quotes where symbol like 'RLSTEST%'), 1, 'clean-up drops an expired contract with its price');

-- F&O trades (0014): same tables and the same owner-only access; these check the new rules.
set local role authenticated;
select set_config('request.jwt.claims', '{"email":"intruder@example.com"}', true);
select throws_ok($$ insert into public.paper_trades (ticker, currency, source, entry, qty, stop, contract, lot_size) values ('RLSTEST.NS', 'INR', 'Manual', 30, 500, null, 'RLSTEST 1300 CE 25 JAN 27', 500) $$, '42501', null, 'a non-owner cannot open an option paper trade');
select set_config('request.jwt.claims', '{"email":"rls-owner@example.com"}', true);
select lives_ok($$ insert into public.paper_trades (ticker, currency, source, entry, qty, stop, contract, lot_size) values
  ('RLSTEST.NS', 'INR', 'Manual', 30, 500, null, 'RLSTEST 1300 CE 25 JAN 27', 500) $$, 'a bought option needs no stop');
select lives_ok($$ insert into public.paper_trades (ticker, currency, source, side, entry, qty, stop, contract, lot_size) values
  ('RLSTEST.NS', 'INR', 'Manual', 'SHORT', 1234, 500, 1258, 'RLSTEST FUT 25 JAN 27', 500) $$, 'a second contract on the same share is allowed, and a future can be sold short');
select throws_ok($$ insert into public.paper_trades (ticker, currency, source, entry, qty, stop, contract, lot_size) values
  ('RLSTEST.NS', 'INR', 'Manual', 31, 500, null, 'RLSTEST 1300 CE 25 JAN 27', 500) $$, '23505', null, 'only one open paper trade per contract');
select lives_ok($$ update public.paper_trades set exit_at = now(), exit_price = 0, exit_fx = 1 where contract = 'RLSTEST 1300 CE 25 JAN 27' $$, 'an option can expire worthless');
select throws_ok($$ insert into public.paper_trades (ticker, currency, source, side, entry, qty, stop, contract, lot_size) values
  ('RLSTEST.NS', 'INR', 'Manual', 'SHORT', 30, 500, 40, 'RLSTEST 1310 CE 25 JAN 27', 500) $$, '23514', null, 'an option cannot be sold on its own');
select throws_ok($$ insert into public.paper_trades (ticker, currency, source, entry, qty, stop, contract, lot_size) values
  ('RLSTEST.NS', 'INR', 'Manual', 1234, 500, null, 'RLSTEST FUT 23 FEB 27', 500) $$, '23514', null, 'a future needs a stop');
select throws_ok($$ insert into public.paper_trades (ticker, currency, source, entry, qty, stop, contract, lot_size) values
  ('RLSTEST.NS', 'INR', 'Manual', 30, 750, null, 'RLSTEST 1320 CE 25 JAN 27', 500) $$, '23514', null, 'contracts trade in whole lots');
select throws_ok($$ insert into public.paper_trades (ticker, currency, source, entry, qty, stop) values ('RLSTEST2.NS', 'INR', 'Manual', 100, 1, null) $$, '23514', null, 'a share still needs a stop');
select lives_ok($$ insert into public.swing_positions (ticker, market, setup, entry_date, entry, qty, contract, lot_size, status, exit_date, exit_price)
  values ('RLSTEST.NS', 'IN', 'test', current_date, 30, 500, 'RLSTEST 1300 CE 25 JAN 27', 500, 'closed', current_date, 0) $$, 'the Journal takes an option that expired worthless');
select throws_ok($$ insert into public.swing_positions (ticker, market, setup, entry_date, entry, qty) values ('RLSTEST.NS', 'IN', 'test', current_date, 100, 1) $$, '23514', null, 'a share in the Journal still needs a stop');
select throws_ok($$ insert into public.swing_positions (ticker, market, setup, side, entry_date, entry, qty, stop, initial_stop, contract, lot_size)
  values ('RLSTEST.NS', 'IN', 'test', 'SHORT', current_date, 30, 500, 40, 40, 'RLSTEST 1300 PE 25 JAN 27', 500) $$, '23514', null, 'nor an option sold on its own in the Journal');
reset role;

-- Orders the owner approves (0015): who may write what, which status may follow which, and a history nobody can change.
grant swingt_orders to current_user;  -- so these tests can act as the service; undone by the rollback
select ok(not (select rolcanlogin or rolsuper or rolbypassrls from pg_roles where rolname = 'swingt_orders'), 'the order service role cannot sign in until the owner gives it a password');
select ok(not has_table_privilege('service_role', 'public.order_requests', 'insert') and not has_table_privilege('service_role', 'public.order_requests', 'update')
          and not has_table_privilege('service_role', 'public.order_service', 'update'), 'the worker key cannot ask for, approve or restart orders');
set local role anon;
select throws_ok($$ select 1 from public.order_requests $$, '42501', null, 'anon cannot read orders');
select throws_ok($$ select 1 from public.order_events $$, '42501', null, 'anon cannot read the order history');
select throws_ok($$ select 1 from public.order_service $$, '42501', null, 'anon cannot read the order service');
reset role;
set local role authenticated;
select set_config('request.jwt.claims', '{"email":"intruder@example.com"}', true);
select throws_ok($$ insert into public.order_requests (ticker, side, qty, price, stop) values ('RLSTEST.NS', 'LONG', 1, 290, 280) $$, '42501', null, 'a non-owner cannot ask for an order');
select is((select count(*)::int from public.order_service), 0, 'a non-owner sees nothing of the order service');
select set_config('request.jwt.claims', '{"email":"rls-owner@example.com"}', true);
select lives_ok($$ insert into public.order_requests (ticker, side, qty, price, stop) values ('RLSTEST.NS', 'LONG', 1, 290, 280) $$, 'the owner can ask for an order');
select throws_ok($$ insert into public.order_requests (ticker, side, qty, price, stop) values ('RLSTEST.NS', 'LONG', 1, 290, 280) $$, '23505', null, 'a second press does not ask twice');
select throws_ok($$ insert into public.order_requests (ticker, side, qty, price, stop, status) values ('RLSTEST3.NS', 'LONG', 1, 290, 280, 'sending') $$, '42501', null, 'the site cannot choose a status');
select throws_ok($$ update public.order_requests set status = 'asked' $$, '42501', null, 'the site cannot change a request');
select throws_ok($$ insert into public.order_requests (ticker, contract, side, qty, lot_size, price) values ('RLSTEST.NS', 'RLSTEST 1300 CE 25 JAN 27', 'SHORT', 500, 500, 30) $$, '23514', null, 'an option cannot be sold on its own');
select throws_ok($$ insert into public.order_requests (ticker, contract, side, qty, lot_size, price) values ('RLSTEST.NS', 'RLSTEST FUT 25 JAN 27', 'LONG', 500, 500, 1234) $$, '23514', null, 'a future order needs a stop');
select throws_ok($$ insert into public.order_requests (ticker, side, qty, price, stop) values ('RLSTEST2.NS', 'SHORT', 1, 290, 300) $$, '23514', null, 'a share cannot be sold short');
select throws_ok($$ insert into public.order_requests (ticker, side, qty, price, stop) values ('AAPL', 'LONG', 1, 290, 280) $$, '23514', null, 'only NSE shares');
select throws_ok($$ insert into public.order_requests (action, cancels) select 'cancel', id from public.order_requests where ticker = 'RLSTEST.NS' $$, '23514', null, 'only a sent order can be cancelled');
select throws_ok($$ insert into public.order_events (what) values ('x') $$, '42501', null, 'the owner cannot write the history');
select throws_ok($$ update public.order_service set last_seen = now() $$, '42501', null, 'the site cannot pretend the service is running');
select lives_ok($$ update public.order_service set stopped = true $$, 'the owner can stop new orders from the site');
select throws_ok($$ update public.order_service set stopped = false $$, '42501', null, 'the site cannot allow them again');
reset role;
set local role swingt_orders;
select is((select count(*)::int from public.order_requests where ticker = 'RLSTEST.NS'), 1, 'the service sees requests');
select throws_ok($$ insert into public.order_requests (ticker, side, qty, price, stop) values ('RLSTEST4.NS', 'LONG', 1, 290, 280) $$, '42501', null, 'the service cannot ask for an order itself');
select throws_ok($$ update public.order_requests set qty = 2 $$, '42501', null, 'the service cannot change what was asked');
select throws_ok($$ update public.order_requests set status = 'sending' where ticker = 'RLSTEST.NS' $$, '23514', null, 'nothing is sent before the phone was asked');
select lives_ok($$ update public.order_requests set status = 'asked', message_id = 1 where ticker = 'RLSTEST.NS' $$, 'the service can ask the phone');
select throws_ok($$ update public.order_requests set status = 'sending' where ticker = 'RLSTEST.NS' $$, '23514', null, 'nothing new is sent while orders are stopped');
select lives_ok($$ update public.order_service set stopped = false, last_seen = now() $$, 'the service can allow orders again');
select lives_ok($$ update public.order_requests set status = 'sending' where ticker = 'RLSTEST.NS' $$, 'an approved request can be claimed');
select throws_ok($$ update public.order_requests set status = 'sending' where ticker = 'RLSTEST.NS' $$, '23514', null, 'and only once');
select throws_ok($$ update public.order_requests set status = 'asked' where ticker = 'RLSTEST.NS' $$, '23514', null, 'a claimed request cannot go back');
select lives_ok($$ update public.order_requests set status = 'sent', broker_order_id = 'T1' where ticker = 'RLSTEST.NS' $$, 'its answer is recorded');
select throws_ok($$ delete from public.order_requests $$, '42501', null, 'the service cannot delete a request');
select throws_ok($$ insert into public.order_events (what) values ('x') $$, '42501', null, 'nor write the history itself');
select throws_ok($$ select 1 from public.paper_trades $$, '42501', null, 'the service cannot read paper trades');
select throws_ok($$ update public.swing_positions set stop = 1 $$, '42501', null, 'nor change the Journal');
reset role;
set local role authenticated;
select lives_ok($$ insert into public.order_requests (action, cancels) select 'cancel', id from public.order_requests where ticker = 'RLSTEST.NS' $$, 'the owner can ask to cancel a sent order');
select is((select string_agg(what, ',' order by id) from public.order_events where request_id = (select id from public.order_requests where ticker = 'RLSTEST.NS')), 'waiting,asked,sending,sent', 'every step is in the history');
select is((select string_agg(what, ',' order by id) from public.order_events where request_id is null), 'orders stopped,orders allowed', 'so are stopping and allowing');
reset role;
select throws_ok($$ update public.order_events set what = 'x' $$, '23514', null, 'nobody can change the history');
select throws_ok($$ delete from public.order_events $$, '23514', null, 'or delete it');
insert into public.order_requests (ticker, side, qty, price, stop) values ('RLSOLD.NS', 'LONG', 1, 290, 280);
select throws_ok($$ update public.order_requests set created_at = now() - interval '3 minutes' where ticker = 'RLSOLD.NS' $$, '23514', null, 'nobody can move the time of a request');

-- Algos on paper (0017): the worker's key saves, the owner reads, and history stays as recorded.
set local role anon;
select throws_ok($$ select 1 from public.algo_versions $$, '42501', null, 'anon cannot read algos');
select throws_ok($$ select 1 from public.algo_trades $$, '42501', null, 'anon cannot read what they bought');
reset role;
set local role service_role;
insert into public.algo_versions (key, version, rules, test) values ('rls_test', 1, '{"name":"T"}', '{}');
select lives_ok($$ select public.algo_save((select id from public.algo_versions where key = 'rls_test'), null, '{"last_day":"2026-12-28"}', '[]',
  '[{"d":"2026-12-28","worth":500000,"held":500000,"nifty":500000}]') $$, 'the worker can open an account');
select lives_ok($$ select public.algo_save((select id from public.algo_versions where key = 'rls_test'), '2026-12-28', '{"last_day":"2026-12-29"}',
  '[{"symbol":"RLSTEST.NS","name":"T","sector":"","entry_day":"2026-12-29","entry":100,"qty":10,"stop":95,"last":101,"reason":"","cost":2}]',
  '[{"d":"2026-12-29","worth":500008,"held":500000,"nifty":500000}]') $$, 'and carry it on');
select throws_ok($$ select public.algo_save((select id from public.algo_versions where key = 'rls_test'), '2026-12-28', '{"last_day":"2026-12-30"}', '[]', '[]') $$, '40001', null, 'a second run cannot do the same day again');
select throws_ok($$ select public.algo_save((select id from public.algo_versions where key = 'rls_test'), '2026-12-29', '{"last_day":"2026-12-30"}', '[]',
  '[{"d":"2026-12-28","worth":1,"held":1,"nifty":1}]') $$, '23505', null, 'an earlier day cannot be written again');
select is((select last_day::text from public.algo_accounts), '2026-12-29', 'and a save that fails halfway leaves the account as it was');
select lives_ok($$ select public.algo_save((select id from public.algo_versions where key = 'rls_test'), '2026-12-29', '{"last_day":"2026-12-30"}',
  '[{"symbol":"RLSTEST.NS","name":"T","sector":"","entry_day":"2026-12-29","entry":100,"qty":10,"stop":95,"last":110,"exit_day":"2026-12-30","exit":110,"reason":"target","cost":4,"pnl":96}]', '[]') $$, 'an open trade can be sold');
select throws_ok($$ update public.algo_trades set pnl = 999 $$, '23514', null, 'a finished trade cannot be changed');
select throws_ok($$ delete from public.algo_trades $$, '23514', null, 'or deleted');
select throws_ok($$ update public.algo_days set worth = 1 $$, '23514', null, 'nor a past day');
select throws_ok($$ update public.algo_versions set rules = '{}' $$, '23514', null, 'nor the rules of a version');
reset role;
set local role authenticated;
select set_config('request.jwt.claims', '{"email":"intruder@example.com"}', true);
select is((select count(*)::int from public.algo_versions) + (select count(*)::int from public.algo_accounts) + (select count(*)::int from public.algo_trades) + (select count(*)::int from public.algo_days), 0, 'a non-owner sees nothing of the algos');
select set_config('request.jwt.claims', '{"email":"rls-owner@example.com"}', true);
select is((select count(*)::int from public.algo_days), 2, 'the owner sees them');
select throws_ok($$ insert into public.algo_versions (key, version, rules, test) values ('x_y', 1, '{}', '{}') $$, '42501', null, 'the site cannot add an algo');
select throws_ok($$ select public.algo_save(1, null, '{"last_day":"2026-12-28"}', '[]', '[]') $$, '42501', null, 'or save an account');
reset role;

select * from finish();
rollback;
