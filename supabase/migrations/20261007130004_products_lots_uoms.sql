-- Phase 1 / A4: products, lots and pack sizes (product_uoms).

create extension if not exists pg_trgm with schema extensions;

create table public.products (
  id uuid primary key default gen_random_uuid(),
  customer_id uuid not null references public.customers (id),
  -- UI label: "รหัสสินค้า (Material Code)"
  sku text not null check (char_length(sku) between 1 and 64),
  name text not null check (char_length(name) between 1 and 300),
  description text check (description is null or char_length(description) <= 2000),
  -- Base unit: stock, movements and reports are always in this unit.
  unit text not null default 'EA' check (char_length(unit) between 1 and 20),
  -- Optional EAN/UPC. Not unique: two merchants can sell the same item.
  barcode text check (barcode is null or char_length(barcode) between 1 and 64),
  qr_code text not null unique,
  reorder_point integer not null default 0 check (reorder_point >= 0),
  -- track_lots / track_expiry / track_serial have no real default: when the insert omits them
  -- (they evaluate to null) the before-insert trigger from the next migration fills them from
  -- the customer defaults and the app setting. nullif(true, true) is null; using it as the
  -- column default (instead of no default) keeps the generated insert types optional.
  track_lots boolean not null default nullif(true, true),
  track_expiry boolean not null default nullif(true, true),
  track_serial boolean not null default nullif(true, true),
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (customer_id, sku),
  check (not track_expiry or track_lots)
);

create index products_barcode_idx on public.products (barcode);
create index products_sku_id_idx on public.products (sku, id);
create index products_name_trgm_idx on public.products using gin (name extensions.gin_trgm_ops);
create index products_sku_trgm_idx on public.products using gin (sku extensions.gin_trgm_ops);

create table public.lots (
  id uuid primary key default gen_random_uuid(),
  product_id uuid not null references public.products (id),
  lot_no text not null check (char_length(lot_no) between 1 and 64),
  -- UI label: "BBD / วันหมดอายุ"
  expiry_date date,
  created_at timestamptz not null default now(),
  unique (product_id, lot_no)
);

-- unique (product_id, lot_no) covers product_id lookups; this one serves FEFO ordering later.
create index lots_product_expiry_idx on public.lots (product_id, expiry_date);

-- Pack sizes: "3 ลัง + 5 EA" is converted to base units on entry. Nothing is stored in a pack unit.
create table public.product_uoms (
  id uuid primary key default gen_random_uuid(),
  product_id uuid not null references public.products (id),
  uom text not null check (uom ~ '^[A-Z]{1,10}$'),
  label text not null check (char_length(label) between 1 and 50),
  qty_per_unit integer not null check (qty_per_unit between 2 and 100000),
  barcode text check (barcode is null or char_length(barcode) between 1 and 64),
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (product_id, uom)
);

create index product_uoms_barcode_idx on public.product_uoms (barcode);

-- Triggers
create trigger products_fill_qr_code
  before insert on public.products
  for each row execute function private.fill_qr_code('P');
create trigger products_lock_qr_code
  before update on public.products
  for each row execute function private.lock_qr_code();
create trigger products_touch_updated_at
  before update on public.products
  for each row execute function private.touch_updated_at();
create trigger product_uoms_touch_updated_at
  before update on public.product_uoms
  for each row execute function private.touch_updated_at();

-- Moving a product between merchants would corrupt its history.
create function private.lock_product_customer()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.customer_id is distinct from old.customer_id then
    perform private.raise_error('CUSTOMER_LOCKED', old.id::text);
  end if;
  return new;
end;
$$;

revoke all on function private.lock_product_customer() from public, anon;
grant execute on function private.lock_product_customer() to authenticated;

create trigger products_lock_customer
  before update on public.products
  for each row execute function private.lock_product_customer();

create trigger products_audit
  after insert or update or delete on public.products
  for each row execute function private.audit_row();
create trigger lots_audit
  after insert or update or delete on public.lots
  for each row execute function private.audit_row();
create trigger product_uoms_audit
  after insert or update or delete on public.product_uoms
  for each row execute function private.audit_row();

-- ---------------------------------------------------------------------------------------------
-- RLS (matrix A5; product_uoms follows products)
-- ---------------------------------------------------------------------------------------------
alter table public.products enable row level security;
alter table public.lots enable row level security;
alter table public.product_uoms enable row level security;

revoke all on table public.products from anon, authenticated;
revoke all on table public.lots from anon, authenticated;
revoke all on table public.product_uoms from anon, authenticated;
grant select, insert, update on table public.products to authenticated;
grant select, insert, update on table public.lots to authenticated;
grant select, insert, update on table public.product_uoms to authenticated;

create policy products_select_staff on public.products
  for select to authenticated
  using ((select private.is_staff()));
create policy products_select_customer on public.products
  for select to authenticated
  using (customer_id = (select private.current_customer_id()));
create policy products_insert_staff on public.products
  for insert to authenticated
  with check ((select private.is_staff()));
create policy products_update_staff on public.products
  for update to authenticated
  using ((select private.is_staff()))
  with check ((select private.is_staff()));

create policy lots_select_staff on public.lots
  for select to authenticated
  using ((select private.is_staff()));
create policy lots_select_customer on public.lots
  for select to authenticated
  using (exists (
    select 1 from public.products p
     where p.id = lots.product_id
       and p.customer_id = (select private.current_customer_id())
  ));
create policy lots_insert_staff on public.lots
  for insert to authenticated
  with check ((select private.is_staff()));
create policy lots_update_admin on public.lots
  for update to authenticated
  using ((select private.is_admin()))
  with check ((select private.is_admin()));

create policy product_uoms_select_staff on public.product_uoms
  for select to authenticated
  using ((select private.is_staff()));
create policy product_uoms_select_customer on public.product_uoms
  for select to authenticated
  using (exists (
    select 1 from public.products p
     where p.id = product_uoms.product_id
       and p.customer_id = (select private.current_customer_id())
  ));
create policy product_uoms_insert_staff on public.product_uoms
  for insert to authenticated
  with check ((select private.is_staff()));
create policy product_uoms_update_staff on public.product_uoms
  for update to authenticated
  using ((select private.is_staff()))
  with check ((select private.is_staff()));
