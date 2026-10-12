-- Phase 4 / A1: orders, order lines, picks, returns, the helpers they need and their RLS.
-- Every change to these tables goes through the RPCs of the next migration: authenticated has
-- select only (docs/STANDARDS.md §5.8). Orders are not written to audit_log on purpose: they hold
-- the recipient's personal data and audit_log is immutable, so the data could never be erased.

create type public.order_status as enum ('pending', 'picking', 'packed', 'shipped', 'cancelled');

-- ---------------------------------------------------------------------------------------------
-- Settings: the SLA cutoff (Bangkok hour) and the public tracking switch
-- ---------------------------------------------------------------------------------------------
alter table public.app_settings drop constraint app_settings_value_type;
alter table public.app_settings
  add constraint app_settings_value_type check (
    (key <> 'adjust_admin_threshold' or (jsonb_typeof(value) = 'number' and value::text ~ '^[0-9]{1,9}$'))
    and (key <> 'serial_default_new_products' or jsonb_typeof(value) = 'boolean')
    and (key not like 'feature\_%' or jsonb_typeof(value) = 'boolean')
    and (key <> 'sla_cutoff_hour' or (jsonb_typeof(value) = 'number' and value::text ~ '^([0-9]|1[0-9]|2[0-3])$'))
    and (key <> 'public_tracking_enabled' or jsonb_typeof(value) = 'boolean')
  );

insert into public.app_settings (key, value) values
  ('sla_cutoff_hour', '14'::jsonb),
  ('public_tracking_enabled', 'true'::jsonb)
on conflict (key) do nothing;

-- ---------------------------------------------------------------------------------------------
-- Helpers
-- ---------------------------------------------------------------------------------------------

-- A random token of Crockford base32 characters (no I, L, O, U), for public tracking codes.
-- Never sequential: it comes from the random bytes of pgcrypto.
create function private.gen_token(p_len integer)
returns text
language plpgsql
set search_path = ''
as $$
declare
  c_alphabet constant text := '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
  v_bytes bytea;
  v_token text := '';
  i integer;
begin
  if p_len is null or p_len < 1 or p_len > 64 then
    perform private.raise_error('VALIDATION_FAILED', 'token length');
  end if;
  v_bytes := extensions.gen_random_bytes(p_len);
  for i in 0..p_len - 1 loop
    v_token := v_token || substr(c_alphabet, (get_byte(v_bytes, i) & 31) + 1, 1);
  end loop;
  return v_token;
end;
$$;

create function private.sla_cutoff_hour()
returns integer
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce((select (s.value #>> '{}')::integer from public.app_settings s where s.key = 'sla_cutoff_hour'), 14);
$$;

-- When an order is due: created before the cutoff hour (14:00 Bangkok) it is due at the end of the
-- same Bangkok day, otherwise at the end of the next day. "The end of the day" is 23:59:59.
create function private.compute_sla_due(p_created_at timestamptz)
returns timestamptz
language sql
stable
set search_path = ''
as $$
  select (
    ((p_created_at at time zone 'Asia/Bangkok')::date
      + case when extract(hour from (p_created_at at time zone 'Asia/Bangkok')) < private.sla_cutoff_hour() then 1 else 2 end
    )::timestamp at time zone 'Asia/Bangkok'
  ) - interval '1 second';
$$;

-- The one list of allowed status changes. Every RPC that changes an order status calls it.
create function private.assert_transition(p_from public.order_status, p_to public.order_status)
returns void
language plpgsql
immutable
set search_path = ''
as $$
begin
  if (p_from::text || '>' || p_to::text) <> all (array[
    'pending>picking', 'pending>cancelled',
    'picking>pending', 'picking>packed', 'picking>cancelled',
    'packed>shipped'
  ]) then
    perform private.raise_error('INVALID_STATUS_TRANSITION', p_from::text || ' to ' || p_to::text);
  end if;
end;
$$;

-- Reservations are serialised per product: whoever reserves or checks stock against reservations
-- (create_order, import_orders, issue_stock) takes these locks first, always in ascending id order.
create function private.reservation_lock(p_product_ids uuid[])
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id uuid;
begin
  for v_id in select distinct x from unnest(p_product_ids) as x order by x loop
    perform pg_advisory_xact_lock(hashtextextended('reserve:' || v_id::text, 0));
  end loop;
end;
$$;

-- Stock that can be sold: storage and receiving locations (never DAMAGED), lots not past their
-- best-before date. One warehouse, or all of them.
create function private.sellable_on_hand(p_product_id uuid, p_warehouse_id uuid default null)
returns integer
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(sum(sl.on_hand), 0)::integer
    from public.stock_levels sl
    join public.locations loc on loc.id = sl.location_id
    left join public.lots l on l.id = sl.lot_id
   where sl.product_id = p_product_id
     and loc.kind in ('storage', 'receiving')
     and (p_warehouse_id is null or loc.warehouse_id = p_warehouse_id)
     and (l.expiry_date is null or l.expiry_date >= (now() at time zone 'Asia/Bangkok')::date);
$$;

-- Units promised to open orders and not picked yet.
create function private.product_reserved(p_product_id uuid, p_warehouse_id uuid default null)
returns integer
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  return (
    select coalesce(sum(oi.qty - oi.picked_qty), 0)::integer
      from public.order_items oi
      join public.orders o on o.id = oi.order_id
     where oi.product_id = p_product_id
       and o.status in ('pending', 'picking')
       and (p_warehouse_id is null or o.warehouse_id = p_warehouse_id)
  );
end;
$$;

-- ---------------------------------------------------------------------------------------------
-- orders
-- ---------------------------------------------------------------------------------------------
create table public.orders (
  id uuid primary key default gen_random_uuid(),
  customer_id uuid not null references public.customers (id),
  warehouse_id uuid not null references public.warehouses (id),
  -- UI label: "เลขที่ออเดอร์ของร้าน" (the merchant's reference)
  order_no text not null check (char_length(order_no) between 1 and 100),
  qr_code text not null default nullif('O', 'O'),
  -- Public tracking code: 12 random characters, never sequential.
  tracking_code text not null default private.gen_token(12) check (tracking_code ~ '^[0-9A-HJKMNP-TV-Z]{12}$'),
  status public.order_status not null default 'pending',
  recipient_name text not null check (char_length(recipient_name) between 1 and 200),
  recipient_phone text check (recipient_phone is null or char_length(recipient_phone) between 3 and 30),
  recipient_address text not null check (char_length(recipient_address) between 1 and 500),
  recipient_postcode text check (recipient_postcode is null or recipient_postcode ~ '^[0-9]{5}$'),
  carrier text check (carrier is null or carrier ~ '^[A-Z_]{2,20}$'),
  carrier_other text check (carrier_other is null or char_length(carrier_other) between 1 and 100),
  carrier_tracking_no text check (carrier_tracking_no is null or char_length(carrier_tracking_no) between 3 and 60),
  note text check (note is null or char_length(note) <= 1000),
  sla_due_at timestamptz not null,
  -- Units returned so far (receive_return keeps it up to date).
  returned_qty integer not null default 0 check (returned_qty >= 0),
  created_by uuid not null,
  created_at timestamptz not null default now(),
  picking_started_at timestamptz,
  packed_at timestamptz,
  packed_by uuid,
  shipped_at timestamptz,
  shipped_by uuid,
  cancelled_at timestamptz,
  cancelled_by uuid,
  cancel_reason text check (cancel_reason is null or char_length(cancel_reason) between 5 and 500),
  updated_at timestamptz not null default now(),
  constraint orders_qr_code_key unique (qr_code),
  constraint orders_tracking_code_key unique (tracking_code),
  constraint orders_customer_order_no_key unique (customer_id, order_no),
  constraint orders_packed_has_time check (status not in ('packed', 'shipped') or packed_at is not null),
  constraint orders_shipped_has_carrier check (
    status <> 'shipped'
    or (shipped_at is not null and carrier is not null and (carrier_tracking_no is not null or carrier = 'OWN'))
  ),
  constraint orders_cancelled_has_time check (status <> 'cancelled' or (cancelled_at is not null and cancel_reason is not null))
);

create index orders_customer_created_idx on public.orders (customer_id, created_at desc);
create index orders_status_sla_idx on public.orders (status, sla_due_at);
create index orders_warehouse_idx on public.orders (warehouse_id);
create index orders_created_idx on public.orders (created_at desc);
create index orders_shipped_at_idx on public.orders (shipped_at) where shipped_at is not null;

create trigger orders_fill_qr_code
  before insert on public.orders
  for each row execute function private.fill_qr_code('O');
create trigger orders_lock_qr_code
  before update on public.orders
  for each row execute function private.lock_qr_code();
create trigger orders_touch_updated_at
  before update on public.orders
  for each row execute function private.touch_updated_at();

-- ---------------------------------------------------------------------------------------------
-- order_items: qty is always in the base unit (EA); unit_price is the THB price per EA taken when
-- the order was created (the product's selling price unless one was typed; 0 is a price).
-- ---------------------------------------------------------------------------------------------
create table public.order_items (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.orders (id),
  product_id uuid not null references public.products (id),
  qty integer not null check (qty > 0),
  picked_qty integer not null default 0,
  returned_qty integer not null default 0,
  unit_price numeric(12, 2) check (unit_price is null or unit_price >= 0),
  constraint order_items_order_product_key unique (order_id, product_id),
  constraint order_items_picked_range check (picked_qty between 0 and qty),
  constraint order_items_returned_range check (returned_qty between 0 and qty)
);

create index order_items_product_idx on public.order_items (product_id);

-- ---------------------------------------------------------------------------------------------
-- order_picks: one row per scan that took units from a location and lot.
-- ---------------------------------------------------------------------------------------------
create table public.order_picks (
  id uuid primary key default gen_random_uuid(),
  order_item_id uuid not null references public.order_items (id),
  location_id uuid not null references public.locations (id),
  lot_id uuid references public.lots (id),
  qty integer not null check (qty > 0),
  movement_id bigint not null references public.stock_movements (id),
  picked_by uuid not null,
  picked_at timestamptz not null default now(),
  -- The reason typed when the lot was not the first by best-before date (FEFO).
  override_reason text check (override_reason is null or char_length(override_reason) between 5 and 500),
  reversed boolean not null default false,
  reversed_at timestamptz,
  reversed_by uuid,
  unpick_movement_id bigint references public.stock_movements (id),
  constraint order_picks_reversed_has_time check (reversed = (reversed_at is not null))
);

create index order_picks_item_idx on public.order_picks (order_item_id);
create index order_picks_location_idx on public.order_picks (location_id);
create index order_picks_lot_idx on public.order_picks (lot_id) where lot_id is not null;
create index order_picks_movement_idx on public.order_picks (movement_id);
create index order_picks_unpick_movement_idx on public.order_picks (unpick_movement_id) where unpick_movement_id is not null;

create table public.order_pick_serials (
  order_pick_id uuid not null references public.order_picks (id),
  serial_id uuid not null references public.serials (id),
  primary key (order_pick_id, serial_id)
);

create index order_pick_serials_serial_idx on public.order_pick_serials (serial_id);

-- A serial that is picked or shipped belongs to an order.
alter table public.serials
  add constraint serials_order_id_fkey foreign key (order_id) references public.orders (id);
alter table public.serial_events
  add constraint serial_events_order_id_fkey foreign key (order_id) references public.orders (id);
create index serials_order_idx on public.serials (order_id) where order_id is not null;
create index serial_events_order_idx on public.serial_events (order_id) where order_id is not null;

-- ---------------------------------------------------------------------------------------------
-- returns: goods coming back (refused by the buyer, returned by the carrier, damaged on the way)
-- ---------------------------------------------------------------------------------------------
create table public.returns (
  id uuid primary key default gen_random_uuid(),
  return_no text not null unique,
  customer_id uuid not null references public.customers (id),
  warehouse_id uuid not null references public.warehouses (id),
  order_id uuid references public.orders (id),
  reason text not null check (reason in ('rts_undeliverable', 'customer_return', 'damaged_in_transit', 'other')),
  carrier_tracking_no text check (carrier_tracking_no is null or char_length(carrier_tracking_no) between 1 and 60),
  note text check (note is null or char_length(note) <= 1000),
  received_by uuid not null,
  received_at timestamptz not null default now()
);

create index returns_customer_received_idx on public.returns (customer_id, received_at desc);
create index returns_warehouse_idx on public.returns (warehouse_id);
create index returns_order_idx on public.returns (order_id) where order_id is not null;
create index returns_received_idx on public.returns (received_at desc);

create table public.return_items (
  id uuid primary key default gen_random_uuid(),
  return_id uuid not null references public.returns (id),
  product_id uuid not null references public.products (id),
  lot_id uuid references public.lots (id),
  qty integer not null check (qty > 0),
  condition text not null check (condition in ('good', 'damaged')),
  location_id uuid not null references public.locations (id),
  movement_id bigint not null references public.stock_movements (id),
  -- THB per EA that was reversed from the sales of the order line; null when there is no order.
  unit_price numeric(12, 2)
);

create index return_items_return_idx on public.return_items (return_id);
create index return_items_product_idx on public.return_items (product_id);
create index return_items_lot_idx on public.return_items (lot_id) where lot_id is not null;
create index return_items_location_idx on public.return_items (location_id);
create index return_items_movement_idx on public.return_items (movement_id);

create trigger returns_immutable
  before update or delete on public.returns
  for each row execute function private.prevent_mutation();
create trigger return_items_immutable
  before update or delete on public.return_items
  for each row execute function private.prevent_mutation();

-- ---------------------------------------------------------------------------------------------
-- rate_limits: counters for the public tracking page (no policies: service role only)
-- ---------------------------------------------------------------------------------------------
create table public.rate_limits (
  bucket text not null,
  window_start timestamptz not null,
  count integer not null default 0,
  primary key (bucket, window_start)
);

create index rate_limits_window_idx on public.rate_limits (window_start);

-- ---------------------------------------------------------------------------------------------
-- RLS: staff read everything; a customer reads its own orders, lines, returns and return lines.
-- The picks (they name warehouse locations) are for staff only. Nobody writes directly.
-- ---------------------------------------------------------------------------------------------
alter table public.orders enable row level security;
alter table public.order_items enable row level security;
alter table public.order_picks enable row level security;
alter table public.order_pick_serials enable row level security;
alter table public.returns enable row level security;
alter table public.return_items enable row level security;
alter table public.rate_limits enable row level security;

revoke all on table public.orders from anon, authenticated;
revoke all on table public.order_items from anon, authenticated;
revoke all on table public.order_picks from anon, authenticated;
revoke all on table public.order_pick_serials from anon, authenticated;
revoke all on table public.returns from anon, authenticated;
revoke all on table public.return_items from anon, authenticated;
revoke all on table public.rate_limits from anon, authenticated;

grant select on table public.orders to authenticated;
grant select on table public.order_items to authenticated;
grant select on table public.order_picks to authenticated;
grant select on table public.order_pick_serials to authenticated;
grant select on table public.returns to authenticated;
grant select on table public.return_items to authenticated;

create policy orders_select on public.orders
  for select to authenticated
  using ((select private.is_staff()) or customer_id = (select private.current_customer_id()));

create policy order_items_select on public.order_items
  for select to authenticated
  using (
    (select private.is_staff())
    or exists (
      select 1 from public.orders o
       where o.id = order_items.order_id
         and o.customer_id = (select private.current_customer_id())
    )
  );

create policy order_picks_select_staff on public.order_picks
  for select to authenticated
  using ((select private.is_staff()));

create policy order_pick_serials_select_staff on public.order_pick_serials
  for select to authenticated
  using ((select private.is_staff()));

create policy returns_select on public.returns
  for select to authenticated
  using ((select private.is_staff()) or customer_id = (select private.current_customer_id()));

create policy return_items_select on public.return_items
  for select to authenticated
  using (
    (select private.is_staff())
    or exists (
      select 1 from public.returns r
       where r.id = return_items.return_id
         and r.customer_id = (select private.current_customer_id())
    )
  );

-- ---------------------------------------------------------------------------------------------
-- Realtime: the order lists and the order page follow the database (RLS filters the events)
-- ---------------------------------------------------------------------------------------------
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
     and not exists (
       select 1 from pg_publication_tables
        where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'orders'
     ) then
    alter publication supabase_realtime add table public.orders;
  end if;
end;
$$;

-- ---------------------------------------------------------------------------------------------
-- Ledger references and the stock summary view
-- ---------------------------------------------------------------------------------------------
alter table public.stock_movements drop constraint stock_movements_reference_type_check;
alter table public.stock_movements
  add constraint stock_movements_reference_type_check check (
    reference_type in (
      'inbound_receipt', 'outbound_issue', 'adjustment', 'transfer', 'stock_import', 'order', 'return'
    )
  );

-- reserved and available are real now: available = sellable stock (storage and receiving, lots
-- not past their best-before date) minus the units promised to open orders.
create or replace view public.v_product_stock_summary
with (security_invoker = true) as
with sellable as (
  select sl.product_id, sum(sl.on_hand)::integer as qty
    from public.stock_levels sl
    join public.locations loc on loc.id = sl.location_id
    left join public.lots l on l.id = sl.lot_id
   where loc.kind in ('storage', 'receiving')
     and (l.expiry_date is null or l.expiry_date >= (now() at time zone 'Asia/Bangkok')::date)
   group by sl.product_id
), reserved as (
  select oi.product_id, sum(oi.qty - oi.picked_qty)::integer as qty
    from public.order_items oi
    join public.orders o on o.id = oi.order_id
   where o.status in ('pending', 'picking')
   group by oi.product_id
)
select p.id as product_id,
       p.sku,
       p.name as product_name,
       p.unit,
       p.reorder_point,
       p.customer_id,
       c.code as customer_code,
       (coalesce(sum(sl.on_hand) filter (where loc.kind <> 'damaged'), 0))::integer as on_hand_storage,
       (coalesce(sum(sl.on_hand) filter (where loc.kind = 'damaged'), 0))::integer as on_hand_damaged,
       coalesce(max(r.qty), 0)::integer as reserved,
       (coalesce(max(s.qty), 0) - coalesce(max(r.qty), 0))::integer as available,
       min(l.expiry_date) filter (where sl.on_hand > 0 and loc.kind <> 'damaged') as nearest_expiry
  from public.products p
  join public.customers c on c.id = p.customer_id
  left join public.stock_levels sl on sl.product_id = p.id
  left join public.locations loc on loc.id = sl.location_id
  left join public.lots l on l.id = sl.lot_id
  left join sellable s on s.product_id = p.id
  left join reserved r on r.product_id = p.id
 group by p.id, c.code;

grant select on public.v_product_stock_summary to authenticated;

-- ---------------------------------------------------------------------------------------------
-- Not callable by clients (the RPCs run as the table owner)
-- ---------------------------------------------------------------------------------------------
revoke all on function private.gen_token(integer) from public, anon, authenticated;
revoke all on function private.sla_cutoff_hour() from public, anon, authenticated;
revoke all on function private.compute_sla_due(timestamptz) from public, anon, authenticated;
revoke all on function private.assert_transition(public.order_status, public.order_status) from public, anon, authenticated;
revoke all on function private.reservation_lock(uuid[]) from public, anon, authenticated;
revoke all on function private.sellable_on_hand(uuid, uuid) from public, anon, authenticated;
revoke all on function private.product_reserved(uuid, uuid) from public, anon, authenticated;
