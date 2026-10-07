-- Phase 1 / A3: warehouses and locations, plus the QR code generator shared with products.

-- Returns prefix || '-' || 8 random Crockford base32 characters. 256 is a multiple of 32, so
-- masking each random byte with 31 picks every character with equal probability.
create function private.gen_code(p_prefix text)
returns text
language plpgsql
volatile
set search_path = ''
as $$
declare
  c_alphabet constant text := '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
  v_bytes bytea := extensions.gen_random_bytes(8);
  v_code text := '';
  i integer;
begin
  for i in 0..7 loop
    v_code := v_code || substr(c_alphabet, (get_byte(v_bytes, i) & 31) + 1, 1);
  end loop;
  return p_prefix || '-' || v_code;
end;
$$;

revoke all on function private.gen_code(text) from public, anon;
grant execute on function private.gen_code(text) to authenticated;

-- Before-insert trigger: fills qr_code when it is null. The argument is the prefix. It loops
-- until the value is unused. security definer so RLS cannot hide taken codes from the check;
-- the unique constraint remains the final guard.
create function private.fill_qr_code()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_code text;
  v_taken boolean;
begin
  if new.qr_code is not null then
    return new;
  end if;
  loop
    v_code := private.gen_code(tg_argv[0]);
    execute format('select exists (select 1 from %I.%I where qr_code = $1)', tg_table_schema, tg_table_name)
      into v_taken using v_code;
    exit when not v_taken;
  end loop;
  new.qr_code := v_code;
  return new;
end;
$$;

-- qr_code is printed on labels, so it can never change.
create function private.lock_qr_code()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.qr_code is distinct from old.qr_code then
    perform private.raise_error('IMMUTABLE_RECORD', 'qr_code');
  end if;
  return new;
end;
$$;

revoke all on function private.fill_qr_code() from public, anon, authenticated;
revoke all on function private.lock_qr_code() from public, anon;
grant execute on function private.lock_qr_code() to authenticated;

-- ---------------------------------------------------------------------------------------------
create type public.location_kind as enum ('storage', 'receiving', 'damaged', 'shipping');

create table public.warehouses (
  id uuid primary key default gen_random_uuid(),
  code text not null unique check (code ~ '^[A-Z0-9-]{2,20}$'),
  name text not null check (char_length(name) between 1 and 200),
  address text,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create trigger warehouses_touch_updated_at
  before update on public.warehouses
  for each row execute function private.touch_updated_at();

create table public.locations (
  id uuid primary key default gen_random_uuid(),
  warehouse_id uuid not null references public.warehouses (id),
  code text not null check (code ~ '^[A-Z0-9-]{1,30}$'),
  kind public.location_kind not null default 'storage',
  qr_code text not null unique,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (warehouse_id, code)
);

create index locations_warehouse_kind_idx on public.locations (warehouse_id, kind);

-- A warehouse has exactly one active receiving and one active damaged location.
create unique index locations_one_active_receiving_idx
  on public.locations (warehouse_id) where kind = 'receiving' and is_active;
create unique index locations_one_active_damaged_idx
  on public.locations (warehouse_id) where kind = 'damaged' and is_active;

create trigger locations_fill_qr_code
  before insert on public.locations
  for each row execute function private.fill_qr_code('L');
create trigger locations_lock_qr_code
  before update on public.locations
  for each row execute function private.lock_qr_code();
create trigger locations_touch_updated_at
  before update on public.locations
  for each row execute function private.touch_updated_at();

-- The receiving and damaged locations must stay: no deactivating them and no changing
-- their kind or warehouse (otherwise the "exactly one" rule above could be sidestepped).
create function private.protect_special_locations()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if old.kind in ('receiving', 'damaged')
     and (new.is_active is distinct from old.is_active
          or new.kind is distinct from old.kind
          or new.warehouse_id is distinct from old.warehouse_id) then
    perform private.raise_error('LOCATION_PROTECTED', old.code);
  end if;
  return new;
end;
$$;

revoke all on function private.protect_special_locations() from public, anon;
grant execute on function private.protect_special_locations() to authenticated;

create trigger locations_protect_special
  before update on public.locations
  for each row execute function private.protect_special_locations();

-- Every new warehouse gets its RECEIVING and DAMAGED locations. security definer so the
-- locations are created even if the caller's policies would not allow it.
create function private.create_default_locations()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.locations (warehouse_id, code, kind)
  values (new.id, 'RECEIVING', 'receiving'), (new.id, 'DAMAGED', 'damaged');
  return new;
end;
$$;

revoke all on function private.create_default_locations() from public, anon, authenticated;

create trigger warehouses_create_default_locations
  after insert on public.warehouses
  for each row execute function private.create_default_locations();

create trigger warehouses_audit
  after insert or update or delete on public.warehouses
  for each row execute function private.audit_row();
create trigger locations_audit
  after insert or update or delete on public.locations
  for each row execute function private.audit_row();

-- ---------------------------------------------------------------------------------------------
-- RLS (matrix A5)
-- ---------------------------------------------------------------------------------------------
alter table public.warehouses enable row level security;
alter table public.locations enable row level security;

revoke all on table public.warehouses from anon, authenticated;
revoke all on table public.locations from anon, authenticated;
grant select, insert, update on table public.warehouses to authenticated;
grant select, insert, update on table public.locations to authenticated;

create policy warehouses_select_staff on public.warehouses
  for select to authenticated
  using ((select private.is_staff()));
create policy warehouses_select_customer on public.warehouses
  for select to authenticated
  using (is_active and (select private.current_customer_id()) is not null);
create policy warehouses_insert_admin on public.warehouses
  for insert to authenticated
  with check ((select private.is_admin()));
create policy warehouses_update_admin on public.warehouses
  for update to authenticated
  using ((select private.is_admin()))
  with check ((select private.is_admin()));

create policy locations_select_staff on public.locations
  for select to authenticated
  using ((select private.is_staff()));
create policy locations_insert_admin on public.locations
  for insert to authenticated
  with check ((select private.is_admin()));
create policy locations_update_admin on public.locations
  for update to authenticated
  using ((select private.is_admin()))
  with check ((select private.is_admin()));
