-- Supabase ships public.rls_auto_enable(), an event-trigger function that enables RLS on new
-- tables. It is security definer and was callable through /rest/v1/rpc by anon and
-- authenticated (security advisor lints 0028 and 0029). Event triggers do not check EXECUTE
-- privileges when they fire, so revoking leaves the trigger working and closes the API route.
-- The function is Supabase-managed and may not exist on every project, so the revoke is
-- conditional (otherwise `db push` would stop here on a project without it).
do $$
begin
  if to_regprocedure('public.rls_auto_enable()') is not null then
    execute 'revoke all on function public.rls_auto_enable() from public, anon, authenticated';
  end if;
end;
$$;
