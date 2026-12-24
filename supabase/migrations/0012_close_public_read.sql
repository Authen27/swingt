-- Close the site to signed-out visitors (plan step 19.1; guardrails 2 and 3).
-- 0003, 0004 and 0007 to 0010 let anyone read market data and news while sign-in was off. That ends here.
-- Apply only when the owner's account is the one sign-in user and sign-ups are off: that user becomes the owner.

-- Nothing filled app_owner before, so the database recognised no owner at all.
-- Adds nobody when there is no user yet (a fresh database) or more than one.
insert into public.app_owner (email)
select email from auth.users
where email is not null and (select count(*) from auth.users) = 1
on conflict do nothing;

do $$
declare t text;
begin
  for t in select tablename from pg_policies where schemaname = 'public' and policyname = 'public_market_read' loop
    execute format('drop policy public_market_read on public.%I', t);
  end loop;
end $$;

revoke all on all tables in schema public from anon; -- views included

-- Supabase gives signed-out visitors every right on each new table. From here new tables and views start closed.
alter default privileges in schema public revoke all on tables from anon;
