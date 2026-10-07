-- Phase 1 / A4b: serial number tracking (tables, settings, lock rule).
-- Serials change only through the stock RPCs from Phase 2 onward; clients get read access only.

-- Default for new products. A customer's default_track_serial overrides it.
insert into public.app_settings (key, value) values ('serial_default_new_products', 'true'::jsonb);

alter table public.app_settings drop constraint app_settings_value_type;
alter table public.app_settings
  add constraint app_settings_value_type check (
    (key <> 'adjust_admin_threshold' or (jsonb_typeof(value) = 'number' and value::text ~ '^[0-9]{1,9}$'))
    and (key <> 'serial_default_new_products' or jsonb_typeof(value) = 'boolean')
  );

create type public.serial_status as enum ('in_stock', 'picked', 'shipped', 'damaged', 'lost');

create table public.serials (
  id uuid primary key default gen_random_uuid(),
  product_id uuid not null references public.products (id),
  serial_no text not null check (char_length(serial_no) between 1 and 100),
  source text not null check (source in ('manufacturer', 'generated')),
  lot_id uuid references public.lots (id),
  -- current location; null when shipped or lost
  location_id uuid references public.locations (id),
  status public.serial_status not null,
  -- FK to orders is added in Phase 4
  order_id uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (product_id, serial_no)
);

-- Generated serials (S-XXXXXXXX, from private.gen_code('S')) are unique across all products.
create unique index serials_generated_serial_no_idx
  on public.serials (serial_no) where source = 'generated';
create index serials_product_status_location_idx on public.serials (product_id, status, location_id);
create index serials_serial_no_idx on public.serials (serial_no);
create index serials_lot_id_idx on public.serials (lot_id) where lot_id is not null;
create index serials_location_id_idx on public.serials (location_id) where location_id is not null;

create trigger serials_touch_updated_at
  before update on public.serials
  for each row execute function private.touch_updated_at();

create table public.serial_events (
  id bigint generated always as identity primary key,
  serial_id uuid not null references public.serials (id),
  event text not null check (event in (
    'received', 'moved', 'picked', 'unpicked', 'shipped', 'returned',
    'damaged', 'lost', 'found', 'counted'
  )),
  from_location_id uuid references public.locations (id),
  to_location_id uuid references public.locations (id),
  movement_id bigint,
  order_id uuid,
  actor_id uuid not null,
  created_at timestamptz not null default now()
);

create index serial_events_serial_created_idx on public.serial_events (serial_id, created_at);
create index serial_events_from_location_idx on public.serial_events (from_location_id) where from_location_id is not null;
create index serial_events_to_location_idx on public.serial_events (to_location_id) where to_location_id is not null;

create trigger serial_events_immutable
  before update or delete on public.serial_events
  for each row execute function private.prevent_mutation();

-- track_serial can only change while the product has no serial history. Phase 2 extends this
-- check with "and no stock" once stock_levels exists.
create function private.lock_serial_mode()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.track_serial is distinct from old.track_serial
     and exists (select 1 from public.serials s where s.product_id = old.id) then
    perform private.raise_error('SERIAL_MODE_LOCKED', old.id::text);
  end if;
  return new;
end;
$$;

revoke all on function private.lock_serial_mode() from public, anon, authenticated;

create trigger products_lock_serial_mode
  before update on public.products
  for each row execute function private.lock_serial_mode();

-- RLS: staff read everything, a customer reads the serials of their own products.
alter table public.serials enable row level security;
alter table public.serial_events enable row level security;

revoke all on table public.serials from anon, authenticated;
revoke all on table public.serial_events from anon, authenticated;
grant select on table public.serials to authenticated;
grant select on table public.serial_events to authenticated;

create policy serials_select_staff on public.serials
  for select to authenticated
  using ((select private.is_staff()));
create policy serials_select_customer on public.serials
  for select to authenticated
  using (exists (
    select 1 from public.products p
     where p.id = serials.product_id
       and p.customer_id = (select private.current_customer_id())
  ));

create policy serial_events_select_staff on public.serial_events
  for select to authenticated
  using ((select private.is_staff()));
create policy serial_events_select_customer on public.serial_events
  for select to authenticated
  using (exists (
    select 1
      from public.serials s
      join public.products p on p.id = s.product_id
     where s.id = serial_events.serial_id
       and p.customer_id = (select private.current_customer_id())
  ));
