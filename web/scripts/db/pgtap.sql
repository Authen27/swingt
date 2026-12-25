-- The few pgTAP functions rls.test.sql uses, for a database without the pgTAP extension. For tests only.
create schema tap; grant usage on schema tap to public; create table tap.r (n serial, pass boolean, name text); grant all on tap.r to public; grant all on sequence tap.r_n_seq to public;
create function tap.plan(n int) returns text language sql as $$ select 'plan ' || n $$;
create function tap.ok(p boolean, d text) returns void language sql as $$ insert into tap.r (pass, name) values (coalesce(p, false), d) $$;
create function tap."is"(a anyelement, b anyelement, d text) returns void language sql as $$ insert into tap.r (pass, name) values (a is not distinct from b, d || case when a is distinct from b then ' [got ' || coalesce(a::text, 'null') || ', want ' || coalesce(b::text, 'null') || ']' else '' end) $$;
create function tap.has_table(s name, t name, d text) returns void language sql as $$ select tap.ok(to_regclass(quote_ident(s) || '.' || quote_ident(t)) is not null, d) $$;
create function tap.has_trigger(s name, t name, g name, d text) returns void language sql as $$ select tap.ok(exists (select 1 from pg_trigger where tgname = g and tgrelid = to_regclass(quote_ident(s) || '.' || quote_ident(t))), d) $$;
create function tap.lives_ok(q text, d text) returns void language plpgsql as $$ begin begin execute q; exception when others then perform tap.ok(false, d || ' [' || sqlstate || ' ' || sqlerrm || ']'); return; end; perform tap.ok(true, d); end $$;
create function tap.throws_ok(q text, c text, m text, d text) returns void language plpgsql as $$ begin begin execute q; exception when others then perform tap.ok(sqlstate = c, d || case when sqlstate <> c then ' [' || sqlstate || ' ' || sqlerrm || ']' else '' end); return; end; perform tap.ok(false, d || ' [nothing was refused]'); end $$;
create function tap.finish() returns text language sql as $$ select 'done' $$;
