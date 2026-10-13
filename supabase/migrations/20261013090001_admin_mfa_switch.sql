-- Owner decision 2026-10-13: admin MFA (6-digit TOTP) is optional, behind the switch
-- app_settings.admin_mfa_required. The switch is OFF for now (admins sign in with email and
-- password). Turning it ON restores the earlier rule exactly: an admin counts as admin only on an
-- MFA-verified session (JWT aal = 'aal2'). Nothing changes for staff and customers. All MFA code
-- (enrolment, verification, optional MFA) stays.

-- ---------------------------------------------------------------------------------------------
-- The setting: a boolean, seeded as false
-- ---------------------------------------------------------------------------------------------
alter table public.app_settings drop constraint app_settings_value_type;
alter table public.app_settings
  add constraint app_settings_value_type check (
    (key <> 'adjust_admin_threshold' or (jsonb_typeof(value) = 'number' and value::text ~ '^[0-9]{1,9}$'))
    and (key <> 'serial_default_new_products' or jsonb_typeof(value) = 'boolean')
    and (key not like 'feature\_%' or jsonb_typeof(value) = 'boolean')
    and (key <> 'sla_cutoff_hour' or (jsonb_typeof(value) = 'number' and value::text ~ '^([0-9]|1[0-9]|2[0-3])$'))
    and (key <> 'public_tracking_enabled' or jsonb_typeof(value) = 'boolean')
    -- 0 to 100 with up to two decimals
    and (key <> 'vat_rate' or (jsonb_typeof(value) = 'number' and value::text ~ '^(100|[0-9]{1,2}(\.[0-9]{1,2})?)$'))
    and (key <> 'company_profile' or (jsonb_typeof(value) = 'object' and char_length(value::text) <= 4000))
    and (key <> 'admin_mfa_required' or jsonb_typeof(value) = 'boolean')
  );

insert into public.app_settings (key, value) values ('admin_mfa_required', 'false'::jsonb)
on conflict (key) do nothing;

-- ---------------------------------------------------------------------------------------------
-- Reading the switch. Security definer so it works inside policies for every role. An unreadable
-- or missing setting counts as "required" (fail closed).
-- ---------------------------------------------------------------------------------------------
create function private.admin_mfa_required()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce((select (s.value #>> '{}')::boolean from public.app_settings s where s.key = 'admin_mfa_required'), true);
$$;

revoke all on function private.admin_mfa_required() from public, anon;
grant execute on function private.admin_mfa_required() to authenticated;

-- ---------------------------------------------------------------------------------------------
-- private.is_admin(): an active admin; with the switch ON also an aal2 session
-- ---------------------------------------------------------------------------------------------
create or replace function private.is_admin()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce((select private.current_app_role()) = 'admin', false)
     and (
       not (select private.admin_mfa_required())
       or coalesce((select auth.jwt() ->> 'aal'), '') = 'aal2'
     );
$$;

-- ---------------------------------------------------------------------------------------------
-- Turning the switch ON needs the acting admin to own a verified factor, otherwise they would lock
-- themselves out. Turning it OFF while it is ON needs aal2: the update policy
-- (private.is_admin()) already requires that. A caller without a user id (the secret key, the SQL
-- editor) is trusted and skips the factor check.
-- ---------------------------------------------------------------------------------------------
create function private.guard_admin_mfa_switch()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.key = 'admin_mfa_required'
     and (new.value #>> '{}') = 'true'
     and (old.value #>> '{}') is distinct from 'true'
     and auth.uid() is not null
     and not exists (
       select 1
         from auth.mfa_factors f
        where f.user_id = auth.uid()
          and f.status = 'verified'
          and f.factor_type = 'totp'
     ) then
    perform private.raise_error('MFA_FACTOR_REQUIRED', 'enrol a factor first');
  end if;
  return new;
end;
$$;

revoke all on function private.guard_admin_mfa_switch() from public, anon, authenticated;

create trigger app_settings_guard_admin_mfa
  before update on public.app_settings
  for each row execute function private.guard_admin_mfa_switch();
