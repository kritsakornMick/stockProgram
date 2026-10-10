-- Phase 4 / Task 0: the database size meter on /admin/settings (portability pack). Admin with a
-- verified second step only. It returns the size in bytes; the 500 MB free-tier limit lives in the
-- app (src/lib/db-size.ts), so a plan change does not need a migration.

create function public.admin_db_size()
returns bigint
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if auth.uid() is null or not (select private.is_admin()) then
    perform private.raise_error('FORBIDDEN', 'admin with a verified second step only');
  end if;
  return pg_database_size(current_database());
end;
$$;

revoke execute on function public.admin_db_size() from public, anon;
grant execute on function public.admin_db_size() to authenticated;
