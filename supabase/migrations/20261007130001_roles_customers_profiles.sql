-- Phase 1 / A1: roles, customers, profiles, app settings and the RLS helper functions.
-- Rules: docs/STANDARDS.md §5 (RLS on every table, policies per command and role, helpers in
-- schema private, security definer functions with an empty search_path).

create type public.app_role as enum ('admin', 'staff', 'customer');

-- Generic trigger function: keeps updated_at current on every update.
create function private.touch_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

revoke all on function private.touch_updated_at() from public, anon;
grant execute on function private.touch_updated_at() to authenticated;

-- ---------------------------------------------------------------------------------------------
-- customers (merchants)
-- ---------------------------------------------------------------------------------------------
create table public.customers (
  id uuid primary key default gen_random_uuid(),
  code text not null unique check (code ~ '^[A-Z0-9-]{2,20}$'),
  name text not null check (char_length(name) between 1 and 200),
  contact_name text,
  phone text,
  email text,
  address text,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create trigger customers_touch_updated_at
  before update on public.customers
  for each row execute function private.touch_updated_at();

-- ---------------------------------------------------------------------------------------------
-- profiles (one row per auth user that may use the app)
-- ---------------------------------------------------------------------------------------------
create table public.profiles (
  id uuid primary key references auth.users (id) on delete restrict,
  role public.app_role not null,
  customer_id uuid references public.customers (id),
  full_name text not null default '',
  is_active boolean not null default true,
  must_change_password boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint customer_link check ((role = 'customer') = (customer_id is not null))
);

create index profiles_customer_id_idx on public.profiles (customer_id);
create index profiles_role_idx on public.profiles (role);

create trigger profiles_touch_updated_at
  before update on public.profiles
  for each row execute function private.touch_updated_at();

-- ---------------------------------------------------------------------------------------------
-- app_settings
-- ---------------------------------------------------------------------------------------------
create table public.app_settings (
  key text primary key,
  value jsonb not null,
  updated_by uuid,
  updated_at timestamptz not null default now(),
  -- Known keys must hold the right JSON type, because the app reads them without re-validating.
  constraint app_settings_value_type check (
    (key <> 'adjust_admin_threshold' or (jsonb_typeof(value) = 'number' and value::text ~ '^[0-9]{1,9}$'))
  )
);

create function private.set_settings_audit_fields()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at := now();
  new.updated_by := auth.uid();
  return new;
end;
$$;

revoke all on function private.set_settings_audit_fields() from public, anon;
grant execute on function private.set_settings_audit_fields() to authenticated;

create trigger app_settings_set_audit_fields
  before insert or update on public.app_settings
  for each row execute function private.set_settings_audit_fields();

insert into public.app_settings (key, value) values ('adjust_admin_threshold', '10'::jsonb);

-- ---------------------------------------------------------------------------------------------
-- Profile trigger: a user gets a profile only when an admin put the role into raw_app_meta_data
-- (users cannot edit app metadata). A user without a profile has zero access. raw_user_meta_data
-- is never read because users can change it themselves.
-- ---------------------------------------------------------------------------------------------
create function private.handle_new_user()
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
  );
  return new;
end;
$$;

revoke all on function private.handle_new_user() from public, anon, authenticated;

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function private.handle_new_user();

-- ---------------------------------------------------------------------------------------------
-- Policy helpers (docs/STANDARDS.md §5.5). Inactive users and users without a profile get
-- null/false from every helper, which means no access anywhere.
-- ---------------------------------------------------------------------------------------------
create function private.current_app_role()
returns public.app_role
language sql
stable
security definer
set search_path = ''
as $$
  select p.role
    from public.profiles p
   where p.id = (select auth.uid())
     and p.is_active;
$$;

create function private.is_staff()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce((select private.current_app_role()) in ('admin', 'staff'), false);
$$;

-- Admin rights need an MFA-verified session (aal2). An admin at aal1 is only staff-level.
create function private.is_admin()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce((select private.current_app_role()) = 'admin', false)
     and coalesce((select auth.jwt() ->> 'aal'), '') = 'aal2';
$$;

create function private.current_customer_id()
returns uuid
language sql
stable
security definer
set search_path = ''
as $$
  select p.customer_id
    from public.profiles p
   where p.id = (select auth.uid())
     and p.is_active
     and p.role = 'customer';
$$;

revoke all on function private.current_app_role() from public, anon;
revoke all on function private.is_staff() from public, anon;
revoke all on function private.is_admin() from public, anon;
revoke all on function private.current_customer_id() from public, anon;
grant execute on function private.current_app_role() to authenticated;
grant execute on function private.is_staff() to authenticated;
grant execute on function private.is_admin() to authenticated;
grant execute on function private.current_customer_id() to authenticated;

-- ---------------------------------------------------------------------------------------------
-- RLS (matrix A5). No delete policies anywhere; anon has no access.
-- ---------------------------------------------------------------------------------------------
alter table public.customers enable row level security;
alter table public.profiles enable row level security;
alter table public.app_settings enable row level security;

revoke all on table public.customers from anon, authenticated;
revoke all on table public.profiles from anon, authenticated;
revoke all on table public.app_settings from anon, authenticated;

grant select, insert, update on table public.customers to authenticated;
-- Profile writes go through server actions that use the secret-key client.
grant select on table public.profiles to authenticated;
grant select, update on table public.app_settings to authenticated;

create policy customers_select_staff on public.customers
  for select to authenticated
  using ((select private.is_staff()));
create policy customers_select_own on public.customers
  for select to authenticated
  using (id = (select private.current_customer_id()));
create policy customers_insert_admin on public.customers
  for insert to authenticated
  with check ((select private.is_admin()));
create policy customers_update_admin on public.customers
  for update to authenticated
  using ((select private.is_admin()))
  with check ((select private.is_admin()));

create policy profiles_select_staff on public.profiles
  for select to authenticated
  using ((select private.is_staff()));
create policy profiles_select_own on public.profiles
  for select to authenticated
  using (id = (select auth.uid()) and (select private.current_app_role()) is not null);

create policy app_settings_select_staff on public.app_settings
  for select to authenticated
  using ((select private.is_staff()));
create policy app_settings_update_admin on public.app_settings
  for update to authenticated
  using ((select private.is_admin()))
  with check ((select private.is_admin()));
