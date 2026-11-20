-- Postgres grants EXECUTE to PUBLIC by default; keep owner helpers off the anon API.
revoke execute on function public.is_owner() from public, anon;
revoke execute on function public.db_size_bytes() from public, anon;
grant execute on function public.is_owner() to authenticated;
grant execute on function public.db_size_bytes() to authenticated;
