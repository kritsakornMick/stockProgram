-- The system must always keep at least one active admin (LAST_ADMIN). The admin server actions
-- check this too, but the rule lives in the database so no code path can break it.
create function private.guard_last_admin()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_other_admins integer;
begin
  if old.role = 'admin' and old.is_active
     and (new.role <> 'admin' or not new.is_active) then
    -- Lock every active admin row so two concurrent demotions cannot both succeed.
    perform 1 from public.profiles p
     where p.role = 'admin' and p.is_active and p.id <> old.id
       for update;
    select count(*) into v_other_admins
      from public.profiles p
     where p.role = 'admin' and p.is_active and p.id <> old.id;
    if v_other_admins = 0 then
      perform private.raise_error('LAST_ADMIN', old.id::text);
    end if;
  end if;
  return new;
end;
$$;

revoke all on function private.guard_last_admin() from public, anon, authenticated;

create trigger profiles_guard_last_admin
  before update on public.profiles
  for each row execute function private.guard_last_admin();
