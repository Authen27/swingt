-- RLS tests (pgTAP). Run: supabase test db
-- Every table must have RLS enabled; anon may read market data only while sign-in is disabled;
-- nobody but the service role may write quotes_live.
begin;
select plan(8);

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

select * from finish();
rollback;
