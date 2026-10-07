-- Supabase Auth's admin createUser inserts the auth.users row first and writes app_metadata in a
-- second step, so the after-insert trigger from A1 saw no role and created no profile. Run the
-- same logic when raw_app_meta_data is updated too. An existing profile is never changed by this
-- trigger (role changes go through the admin server action), hence "on conflict do nothing".
create or replace function private.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_role text := new.raw_app_meta_data ->> 'role';
  v_customer_id uuid;
begin
  if v_role is null or v_role not in ('admin', 'staff', 'customer') then
    return new;
  end if;

  if v_role = 'customer' then
    v_customer_id := nullif(new.raw_app_meta_data ->> 'customer_id', '')::uuid;
  end if;

  insert into public.profiles (id, role, customer_id, full_name)
  values (
    new.id,
    v_role::public.app_role,
    v_customer_id,
    coalesce(new.raw_app_meta_data ->> 'full_name', '')
  )
  on conflict (id) do nothing;
  return new;
end;
$$;

revoke all on function private.handle_new_user() from public, anon, authenticated;

create trigger on_auth_user_app_metadata_updated
  after update of raw_app_meta_data on auth.users
  for each row
  when (new.raw_app_meta_data is distinct from old.raw_app_meta_data)
  execute function private.handle_new_user();
