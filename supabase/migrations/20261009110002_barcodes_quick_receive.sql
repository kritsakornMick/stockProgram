-- Phase 3b / D: barcodes linked at receiving, products created on the spot, scan lookup data and
-- the quick receive (a daily receipt per customer, warehouse and day).

-- ---------------------------------------------------------------------------------------------
-- D1. Barcode uniqueness per customer. A product barcode and a pack barcode share one space per
-- customer (a scan must find exactly one thing); two customers may use the same barcode.
-- ---------------------------------------------------------------------------------------------
create unique index products_customer_barcode_key
  on public.products (customer_id, barcode)
  where barcode is not null;

-- The pack barcode is looked up with the customer of its product.
create index product_uoms_barcode_product_idx
  on public.product_uoms (barcode, product_id)
  where barcode is not null;

-- Raises BARCODE_TAKEN (detail = the material code that has it) when the barcode is already used
-- by another product or another pack of the same customer. Serialised per (customer, barcode), so
-- two parallel links of one barcode cannot both pass.
create function private.assert_barcode_free(
  p_customer_id uuid,
  p_barcode text,
  p_product_id uuid,
  p_uom_id uuid
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_sku text;
begin
  if p_barcode is null then
    return;
  end if;
  perform pg_advisory_xact_lock(hashtextextended(p_customer_id::text || ':' || p_barcode, 0));

  select p.sku into v_sku
    from public.products p
   where p.customer_id = p_customer_id and p.barcode = p_barcode
     and not (p.id = p_product_id and p_uom_id is null)
   limit 1;
  if v_sku is null then
    select p.sku into v_sku
      from public.product_uoms u
      join public.products p on p.id = u.product_id
     where p.customer_id = p_customer_id and u.barcode = p_barcode
       and u.id is distinct from p_uom_id
     limit 1;
  end if;
  if v_sku is not null then
    perform private.raise_error('BARCODE_TAKEN', v_sku);
  end if;
end;
$$;

create function private.check_product_barcode()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.barcode is not null
     and (tg_op = 'INSERT' or new.barcode is distinct from old.barcode) then
    perform private.assert_barcode_free(new.customer_id, new.barcode, new.id, null);
  end if;
  return new;
end;
$$;

create function private.check_uom_barcode()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_customer uuid;
begin
  if new.barcode is not null
     and (tg_op = 'INSERT' or new.barcode is distinct from old.barcode) then
    select p.customer_id into v_customer from public.products p where p.id = new.product_id;
    perform private.assert_barcode_free(v_customer, new.barcode, new.product_id, new.id);
  end if;
  return new;
end;
$$;

create trigger products_check_barcode
  before insert or update of barcode on public.products
  for each row execute function private.check_product_barcode();
create trigger product_uoms_check_barcode
  before insert or update of barcode on public.product_uoms
  for each row execute function private.check_uom_barcode();

revoke all on function private.assert_barcode_free(uuid, text, uuid, uuid) from public, anon, authenticated;
revoke all on function private.check_product_barcode() from public, anon, authenticated;
revoke all on function private.check_uom_barcode() from public, anon, authenticated;

-- A barcode typed or scanned for linking: 4 to 64 printable characters, no spaces.
create function private.check_barcode_text(p_barcode text)
returns text
language plpgsql
immutable
set search_path = ''
as $$
declare
  v_code text := btrim(p_barcode);
begin
  if v_code is null or v_code !~ '^[^[:space:][:cntrl:]]{4,64}$' then
    perform private.raise_error('VALIDATION_FAILED', 'barcode: 4 to 64 printable characters without spaces');
  end if;
  return v_code;
end;
$$;

revoke all on function private.check_barcode_text(text) from public, anon, authenticated;

-- ---------------------------------------------------------------------------------------------
-- D2. link_barcode: remembers a real barcode on a product (p_uom null) or on a pack size.
-- Staff may set a barcode that is empty; replacing a different barcode needs an admin with an
-- MFA-verified session. The change is audited (products / product_uoms audit triggers).
-- ---------------------------------------------------------------------------------------------
create function public.link_barcode(
  p_product_id uuid,
  p_barcode text,
  p_uom text,
  p_idempotency_key uuid
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_replay jsonb;
  v_code text;
  v_uom text := upper(nullif(btrim(p_uom), ''));
  v_product public.products%rowtype;
  v_pack public.product_uoms%rowtype;
  v_current text;
  v_result jsonb;
begin
  if auth.uid() is null or not (select private.is_staff()) then
    perform private.raise_error('FORBIDDEN', 'staff only');
  end if;
  v_code := private.check_barcode_text(p_barcode);

  v_replay := private.idem_begin(
    p_idempotency_key, 'link_barcode',
    jsonb_build_object('product_id', p_product_id, 'barcode', v_code, 'uom', v_uom)
  );
  if v_replay is not null then
    return v_replay;
  end if;

  select * into v_product from public.products where id = p_product_id for update;
  if not found then
    perform private.raise_error('NOT_FOUND', 'product');
  end if;

  if v_uom is null or v_uom = upper(v_product.unit) then
    v_current := v_product.barcode;
  else
    select * into v_pack from public.product_uoms u
     where u.product_id = p_product_id and u.uom = v_uom and u.is_active
       for update;
    if not found then
      perform private.raise_error('UOM_NOT_FOUND', v_uom);
    end if;
    v_current := v_pack.barcode;
  end if;

  if v_current is not null and v_current <> v_code and not (select private.is_admin()) then
    perform private.raise_error('BARCODE_ALREADY_SET', v_product.sku);
  end if;

  if v_current is distinct from v_code then
    if v_pack.id is null then
      update public.products set barcode = v_code where id = p_product_id;
    else
      update public.product_uoms set barcode = v_code where id = v_pack.id;
    end if;
  end if;

  v_result := jsonb_build_object(
    'product_id', p_product_id, 'sku', v_product.sku,
    'uom', coalesce(v_pack.uom, v_product.unit), 'barcode', v_code
  );
  perform private.idem_finish(p_idempotency_key, v_result);
  return v_result;
end;
$$;

-- ---------------------------------------------------------------------------------------------
-- D3. quick_create_product: the minimum fields to start receiving a product that is not in the
-- system yet. The tracking flags follow the customer defaults. Same validation as import_products.
-- ---------------------------------------------------------------------------------------------
create function public.quick_create_product(
  p_customer_id uuid,
  p_sku text,
  p_name text,
  p_unit text,
  p_barcode text,
  p_case_uom text,
  p_case_qty integer,
  p_case_barcode text,
  p_standard_cost numeric,
  p_selling_price numeric,
  p_idempotency_key uuid
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_sku text := nullif(btrim(p_sku), '');
  v_name text := nullif(btrim(p_name), '');
  v_unit text := coalesce(nullif(btrim(p_unit), ''), 'EA');
  v_barcode text;
  v_case_uom text := upper(nullif(btrim(p_case_uom), ''));
  v_case_barcode text;
  v_replay jsonb;
  v_customer public.customers%rowtype;
  v_id uuid;
  v_result jsonb;
begin
  if auth.uid() is null or not (select private.is_staff()) then
    perform private.raise_error('FORBIDDEN', 'staff only');
  end if;

  v_replay := private.idem_begin(
    p_idempotency_key, 'quick_create_product',
    jsonb_build_object(
      'customer_id', p_customer_id, 'sku', v_sku, 'name', v_name, 'unit', v_unit,
      'barcode', p_barcode, 'case_uom', v_case_uom, 'case_qty', p_case_qty,
      'case_barcode', p_case_barcode, 'standard_cost', p_standard_cost, 'selling_price', p_selling_price
    )
  );
  if v_replay is not null then
    return v_replay;
  end if;

  select * into v_customer from public.customers where id = p_customer_id;
  if not found then
    perform private.raise_error('NOT_FOUND', 'customer');
  end if;
  if not v_customer.is_active then
    perform private.raise_error('CUSTOMER_INACTIVE', v_customer.code);
  end if;

  if v_sku is null or char_length(v_sku) > 64 then
    perform private.raise_error('VALIDATION_FAILED', 'sku');
  end if;
  if v_name is null or char_length(v_name) > 300 then
    perform private.raise_error('VALIDATION_FAILED', 'name');
  end if;
  if char_length(v_unit) > 20 then
    perform private.raise_error('VALIDATION_FAILED', 'unit');
  end if;
  if nullif(btrim(p_barcode), '') is not null then
    v_barcode := private.check_barcode_text(p_barcode);
  end if;
  if p_standard_cost is not null then
    perform private.check_cost(p_standard_cost);
  end if;
  if p_selling_price is not null
     and (p_selling_price < 0 or p_selling_price > 999999999999.99 or scale(p_selling_price) > 2) then
    perform private.raise_error('INVALID_PRICE', 'a price must be 0 or more with at most 2 decimals');
  end if;

  -- A pack size: code and quantity together (the barcode of the pack is optional).
  if (v_case_uom is null) <> (p_case_qty is null) then
    perform private.raise_error('VALIDATION_FAILED', 'case_uom and case_qty go together');
  end if;
  if v_case_uom is not null then
    if v_case_uom !~ '^[A-Z]{1,10}$' or p_case_qty not between 2 and 100000 then
      perform private.raise_error('VALIDATION_FAILED', 'case_uom / case_qty');
    end if;
    if nullif(btrim(p_case_barcode), '') is not null then
      v_case_barcode := private.check_barcode_text(p_case_barcode);
    end if;
  elsif nullif(btrim(p_case_barcode), '') is not null then
    perform private.raise_error('VALIDATION_FAILED', 'a case barcode needs a case size');
  end if;

  if exists (select 1 from public.products p where p.customer_id = p_customer_id and p.sku = v_sku) then
    perform private.raise_error('SKU_EXISTS', v_sku);
  end if;

  insert into public.products (customer_id, sku, name, unit, barcode, standard_cost, selling_price)
  values (p_customer_id, v_sku, v_name, v_unit, v_barcode, p_standard_cost, p_selling_price)
  returning id into v_id;

  if v_case_uom is not null then
    insert into public.product_uoms (product_id, uom, label, qty_per_unit, barcode)
    values (v_id, v_case_uom, v_case_uom, p_case_qty, v_case_barcode);
  end if;

  v_result := jsonb_build_object('id', v_id, 'sku', v_sku);
  perform private.idem_finish(p_idempotency_key, v_result);
  return v_result;
end;
$$;

-- ---------------------------------------------------------------------------------------------
-- D8. Quick receive.
-- ---------------------------------------------------------------------------------------------
alter table public.inbound_receipts
  add column kind text not null default 'standard'
    check (kind in ('standard', 'quick', 'import'));

-- Receipts made by the stock import before this column existed.
update public.inbound_receipts set kind = 'import' where note = 'นำเข้าสต็อกจากไฟล์';

-- One open quick receipt per customer, warehouse and day: parallel first scans create exactly one.
create unique index inbound_receipts_quick_open_key
  on public.inbound_receipts (customer_id, warehouse_id, received_date)
  where kind = 'quick' and status = 'open';

-- The warehouse a user used last, so the next quick receive starts there.
create table public.user_preferences (
  user_id uuid primary key references auth.users (id) on delete cascade,
  last_warehouse_id uuid references public.warehouses (id),
  updated_at timestamptz not null default now()
);

create index user_preferences_warehouse_idx on public.user_preferences (last_warehouse_id);

alter table public.user_preferences enable row level security;
revoke all on table public.user_preferences from anon, authenticated;
grant select, insert, update on table public.user_preferences to authenticated;

create policy user_preferences_select on public.user_preferences
  for select to authenticated
  using (user_id = (select auth.uid()));
create policy user_preferences_insert on public.user_preferences
  for insert to authenticated
  with check (user_id = (select auth.uid()) and (select private.is_staff()));
create policy user_preferences_update on public.user_preferences
  for update to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()) and (select private.is_staff()));

-- Closes the quick receipts of earlier days that are still open (called when a quick-receive
-- session starts). Receipts of today stay open. Returns how many were closed.
create function public.close_stale_quick_receipts()
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_today date := (now() at time zone 'Asia/Bangkok')::date;
  v_count integer;
begin
  if auth.uid() is null or not (select private.is_staff()) then
    perform private.raise_error('FORBIDDEN', 'staff only');
  end if;
  with closed as (
    update public.inbound_receipts r
       set status = 'closed', closed_by = auth.uid(), closed_at = now()
     where r.kind = 'quick' and r.status = 'open' and r.received_date < v_today
    returning 1
  )
  select count(*) into v_count from closed;
  return v_count;
end;
$$;

-- quick_receive: goods in without creating a receipt first. The product tells the customer; the
-- line goes to the open quick receipt of (customer, warehouse, today), which is created on first
-- use. It then does exactly what receive_stock does (this calls it).
create function public.quick_receive(
  p_product_id uuid,
  p_warehouse_id uuid,
  p_location_id uuid,
  p_qty integer,
  p_uom text,
  p_lot_no text,
  p_expiry_date date,
  p_unit_cost numeric,
  p_idempotency_key uuid,
  p_cost_uom text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_today date := (now() at time zone 'Asia/Bangkok')::date;
  v_replay jsonb;
  v_product public.products%rowtype;
  v_warehouse public.warehouses%rowtype;
  v_location uuid := p_location_id;
  v_receipt uuid;
  v_no text;
  v_line jsonb;
begin
  if auth.uid() is null or not (select private.is_staff()) then
    perform private.raise_error('FORBIDDEN', 'staff only');
  end if;

  v_replay := private.idem_begin(
    p_idempotency_key, 'quick_receive',
    jsonb_build_object(
      'product_id', p_product_id, 'warehouse_id', p_warehouse_id, 'location_id', p_location_id,
      'qty', p_qty, 'uom', upper(nullif(btrim(p_uom), '')), 'lot_no', nullif(btrim(p_lot_no), ''),
      'expiry_date', p_expiry_date, 'unit_cost', p_unit_cost, 'cost_uom', upper(nullif(btrim(p_cost_uom), ''))
    )
  );
  if v_replay is not null then
    return v_replay;
  end if;

  select * into v_product from public.products where id = p_product_id;
  if not found then
    perform private.raise_error('NOT_FOUND', 'product');
  end if;
  if v_product.track_serial then
    -- Serial numbers are scanned one by one: that is the receipt screen.
    perform private.raise_error('SERIAL_REQUIRED', v_product.sku);
  end if;
  select * into v_warehouse from public.warehouses where id = p_warehouse_id;
  if not found then
    perform private.raise_error('NOT_FOUND', 'warehouse');
  end if;
  if not v_warehouse.is_active then
    perform private.raise_error('WAREHOUSE_INACTIVE', v_warehouse.code);
  end if;
  if v_location is null then
    select l.id into v_location
      from public.locations l
     where l.warehouse_id = p_warehouse_id and l.kind = 'receiving' and l.is_active;
    if v_location is null then
      perform private.raise_error('LOCATION_NOT_FOUND', 'RECEIVING');
    end if;
  end if;

  select r.id into v_receipt
    from public.inbound_receipts r
   where r.customer_id = v_product.customer_id and r.warehouse_id = p_warehouse_id
     and r.kind = 'quick' and r.status = 'open' and r.received_date = v_today;
  if v_receipt is null then
    if not exists (select 1 from public.customers c where c.id = v_product.customer_id and c.is_active) then
      perform private.raise_error('CUSTOMER_INACTIVE', v_product.sku);
    end if;
    v_no := private.next_document_no('GR');
    insert into public.inbound_receipts (
      receipt_no, customer_id, warehouse_id, received_date, note, kind, created_by
    ) values (
      v_no, v_product.customer_id, p_warehouse_id, v_today, 'รับสินค้าด่วน', 'quick', auth.uid()
    )
    on conflict (customer_id, warehouse_id, received_date) where kind = 'quick' and status = 'open'
    do nothing
    returning id into v_receipt;
    if v_receipt is null then
      -- Another scan created it a moment ago.
      select r.id into v_receipt
        from public.inbound_receipts r
       where r.customer_id = v_product.customer_id and r.warehouse_id = p_warehouse_id
         and r.kind = 'quick' and r.status = 'open' and r.received_date = v_today;
    end if;
  end if;

  v_line := public.receive_stock(
    v_receipt, p_product_id, v_location, p_qty, p_uom, p_lot_no, p_expiry_date, null,
    (md5(p_idempotency_key::text || ':receive'))::uuid,
    null, false, p_unit_cost, p_cost_uom
  );

  insert into public.user_preferences (user_id, last_warehouse_id)
  values (auth.uid(), p_warehouse_id)
  on conflict (user_id) do update set last_warehouse_id = excluded.last_warehouse_id, updated_at = now();

  v_line := v_line || jsonb_build_object('receipt_no', (select r.receipt_no from public.inbound_receipts r where r.id = v_receipt));
  perform private.idem_finish(p_idempotency_key, v_line);
  return v_line;
end;
$$;

-- undo_quick_receive: within 10 minutes, by the same user, a line of a quick receipt can be taken
-- back. It writes a reversing "adjust" with the reason "ยกเลิกการรับ" (the ledger is never edited).
-- Older lines need a normal adjustment.
create function public.undo_quick_receive(p_movement_id bigint, p_idempotency_key uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_replay jsonb;
  v_move public.stock_movements%rowtype;
  v_receipt public.inbound_receipts%rowtype;
  v_reversal public.stock_movements%rowtype;
  v_tag text := 'ยกเลิกการรับ #' || p_movement_id::text;
  v_result jsonb;
begin
  if auth.uid() is null or not (select private.is_staff()) then
    perform private.raise_error('FORBIDDEN', 'staff only');
  end if;

  v_replay := private.idem_begin(
    p_idempotency_key, 'undo_quick_receive',
    jsonb_build_object('movement_id', p_movement_id)
  );
  if v_replay is not null then
    return v_replay;
  end if;

  select * into v_move from public.stock_movements where id = p_movement_id;
  if not found or v_move.movement_type <> 'receive' or v_move.reference_type <> 'inbound_receipt' then
    perform private.raise_error('NOT_FOUND', 'movement');
  end if;
  select * into v_receipt from public.inbound_receipts where id = v_move.reference_id for update;
  if v_receipt.kind <> 'quick' then
    perform private.raise_error('UNDO_NOT_ALLOWED', 'only lines of a quick receipt');
  end if;
  if v_move.actor_id <> auth.uid() then
    perform private.raise_error('UNDO_NOT_ALLOWED', 'only the user who received it');
  end if;
  if now() - v_move.created_at > interval '10 minutes' then
    perform private.raise_error('UNDO_EXPIRED', 'more than 10 minutes ago');
  end if;
  if exists (
    select 1 from public.stock_movements m
     where m.reference_type = 'inbound_receipt' and m.reference_id = v_move.reference_id
       and m.movement_type = 'adjust' and m.reason = v_tag
  ) then
    perform private.raise_error('UNDO_NOT_ALLOWED', 'already cancelled');
  end if;

  perform private.lock_stock_levels(v_move.product_id, v_move.lot_id, array[v_move.location_id]);
  v_reversal := private.apply_movement(
    v_move.product_id, v_move.location_id, v_move.lot_id, -v_move.qty_change, 'adjust', v_tag,
    'inbound_receipt', v_move.reference_id, v_move.entered_uom, v_move.entered_qty
  );

  v_result := jsonb_build_object(
    'movement_id', v_reversal.id, 'undone_movement_id', p_movement_id,
    'qty_ea', -v_move.qty_change, 'balance_after', v_reversal.balance_after
  );
  perform private.idem_finish(p_idempotency_key, v_result);
  return v_result;
end;
$$;

-- ---------------------------------------------------------------------------------------------
-- Grants
-- ---------------------------------------------------------------------------------------------
revoke all on function public.link_barcode(uuid, text, text, uuid) from public, anon;
revoke all on function public.quick_create_product(uuid, text, text, text, text, text, integer, text, numeric, numeric, uuid) from public, anon;
revoke all on function public.close_stale_quick_receipts() from public, anon;
revoke all on function public.quick_receive(uuid, uuid, uuid, integer, text, text, date, numeric, uuid, text) from public, anon;
revoke all on function public.undo_quick_receive(bigint, uuid) from public, anon;
grant execute on function public.link_barcode(uuid, text, text, uuid) to authenticated;
grant execute on function public.quick_create_product(uuid, text, text, text, text, text, integer, text, numeric, numeric, uuid) to authenticated;
grant execute on function public.close_stale_quick_receipts() to authenticated;
grant execute on function public.quick_receive(uuid, uuid, uuid, integer, text, text, date, numeric, uuid, text) to authenticated;
grant execute on function public.undo_quick_receive(bigint, uuid) to authenticated;

-- The stock import marks its receipts as kind 'import'.
create or replace function public.import_stock(
  p_customer_id uuid,
  p_warehouse_id uuid,
  p_supplier_invoice_no text,
  p_activity_ref text,
  p_received_date date,
  p_rows jsonb,
  p_idempotency_key uuid
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  c_max_rows constant integer := 5000;
  v_today date := (now() at time zone 'Asia/Bangkok')::date;
  v_invoice text := nullif(btrim(p_supplier_invoice_no), '');
  v_activity text := nullif(btrim(p_activity_ref), '');
  v_date date := coalesce(p_received_date, v_today);
  v_replay jsonb;
  v_customer public.customers%rowtype;
  v_warehouse public.warehouses%rowtype;
  v_receiving uuid;
  v_receipt_id uuid;
  v_receipt_no text;
  v_row jsonb;
  v_index integer;
  v_row_no integer := 0;
  v_sku text;
  v_qty_text text;
  v_uom text;
  v_expiry_text text;
  v_expiry date;
  v_code text;
  v_product public.products%rowtype;
  v_location public.locations%rowtype;
  v_qty_ea integer;
  v_lot_id uuid;
  v_cost_text text;
  v_cost numeric;
  v_movement public.stock_movements%rowtype;
  v_total bigint := 0;
  v_total_value numeric := 0;
  v_detail text;
  v_result jsonb;
begin
  if auth.uid() is null or not (select private.is_staff()) then
    perform private.raise_error('FORBIDDEN', 'staff only');
  end if;

  v_replay := private.idem_begin(
    p_idempotency_key, 'import_stock',
    jsonb_build_object(
      'customer_id', p_customer_id, 'warehouse_id', p_warehouse_id, 'supplier_invoice_no', v_invoice,
      'activity_ref', v_activity, 'received_date', p_received_date, 'rows', p_rows
    )
  );
  if v_replay is not null then
    return v_replay;
  end if;

  if p_rows is null or jsonb_typeof(p_rows) <> 'array' or jsonb_array_length(p_rows) = 0 then
    perform private.raise_error('VALIDATION_FAILED', 'rows must be a non-empty array');
  end if;
  if jsonb_array_length(p_rows) > c_max_rows then
    perform private.raise_error('VALIDATION_FAILED', 'at most ' || c_max_rows || ' rows');
  end if;

  select * into v_customer from public.customers where id = p_customer_id;
  if not found then
    perform private.raise_error('NOT_FOUND', 'customer');
  end if;
  if not v_customer.is_active then
    perform private.raise_error('CUSTOMER_INACTIVE', v_customer.code);
  end if;
  select * into v_warehouse from public.warehouses where id = p_warehouse_id;
  if not found then
    perform private.raise_error('NOT_FOUND', 'warehouse');
  end if;
  if not v_warehouse.is_active then
    perform private.raise_error('WAREHOUSE_INACTIVE', v_warehouse.code);
  end if;
  if v_date > v_today then
    perform private.raise_error('INVALID_DATE', 'received date is in the future');
  end if;
  if char_length(v_invoice) > 100 or char_length(v_activity) > 200 then
    perform private.raise_error('VALIDATION_FAILED', 'invoice number or activity is too long');
  end if;

  select l.id into v_receiving
    from public.locations l
   where l.warehouse_id = p_warehouse_id and l.kind = 'receiving' and l.is_active;

  v_receipt_no := private.next_document_no('GR');
  insert into public.inbound_receipts (
    receipt_no, customer_id, warehouse_id, supplier_invoice_no, activity_ref, received_date,
    note, status, kind, created_by, closed_by, closed_at
  ) values (
    v_receipt_no, p_customer_id, p_warehouse_id, v_invoice, v_activity, v_date,
    'นำเข้าสต็อกจากไฟล์', 'closed', 'import', auth.uid(), auth.uid(), now()
  )
  returning id into v_receipt_id;

  -- One handler for the whole loop: any application error raised on a row is re-raised with
  -- the row number (a handler per row would open 5000 subtransactions).
  begin
    for v_row, v_index in
      select e.value, e.ordinality::integer from jsonb_array_elements(p_rows) with ordinality as e(value, ordinality)
    loop
      v_row_no := v_index;
      if jsonb_typeof(v_row) <> 'object' then
        perform private.raise_error('VALIDATION_FAILED', 'not an object');
      end if;

      v_sku := nullif(btrim(v_row ->> 'sku'), '');
      if v_sku is null then
        perform private.raise_error('VALIDATION_FAILED', 'sku');
      end if;
      v_qty_text := nullif(btrim(v_row ->> 'qty'), '');
      if v_qty_text is null or v_qty_text !~ '^[0-9]{1,9}$' then
        perform private.raise_error('VALIDATION_FAILED', 'qty');
      end if;
      v_uom := nullif(btrim(v_row ->> 'uom'), '');
      v_expiry_text := nullif(btrim(v_row ->> 'expiry_date'), '');
      v_expiry := null;
      if v_expiry_text is not null then
        if v_expiry_text !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' then
          perform private.raise_error('VALIDATION_FAILED', 'expiry_date');
        end if;
        v_expiry := v_expiry_text::date;
      end if;

      v_cost := null;
      v_cost_text := nullif(btrim(v_row ->> 'unit_cost'), '');
      if v_cost_text is not null then
        if v_cost_text !~ '^[0-9]{1,10}(\.[0-9]{1,4})?$' then
          perform private.raise_error('INVALID_COST', 'unit_cost');
        end if;
        v_cost := v_cost_text::numeric;
      end if;

      select * into v_product from public.products p
       where p.customer_id = p_customer_id and p.sku = v_sku;
      if not found then
        perform private.raise_error('PRODUCT_NOT_FOUND', v_sku);
      end if;
      if v_product.track_serial then
        perform private.raise_error('SERIAL_REQUIRED', v_sku);
      end if;

      v_code := upper(nullif(btrim(v_row ->> 'location_code'), ''));
      if v_code is null then
        if v_receiving is null then
          perform private.raise_error('LOCATION_NOT_FOUND', 'RECEIVING');
        end if;
        select * into v_location from public.locations where id = v_receiving;
      else
        select * into v_location from public.locations l
         where l.warehouse_id = p_warehouse_id and l.code = v_code;
        if not found then
          perform private.raise_error('LOCATION_NOT_FOUND', v_code);
        end if;
      end if;
      if v_location.kind not in ('storage', 'receiving') then
        perform private.raise_error('INVALID_LOCATION_KIND', v_location.code);
      end if;

      v_qty_ea := private.to_base_qty(v_product.id, v_uom, v_qty_text::integer);
      v_lot_id := private.resolve_lot(v_product.id, v_row ->> 'lot_no', v_expiry);

      if v_cost is not null then
        -- a cost per pack (cost_uom, for example CS) becomes a cost per EA
        v_cost := private.cost_per_base(v_product.id, v_cost, v_row ->> 'cost_uom');
      end if;

      v_movement := private.apply_movement(
        v_product.id, v_location.id, v_lot_id, v_qty_ea, 'import', null,
        'stock_import', v_receipt_id,
        case when v_uom is null or upper(v_uom) = upper(v_product.unit) then null else upper(v_uom) end,
        case when v_uom is null or upper(v_uom) = upper(v_product.unit) then null else v_qty_text::integer end,
        v_cost
      );
      v_total := v_total + v_qty_ea;
      v_total_value := v_total_value + coalesce(v_movement.value_change, 0);
    end loop;
  exception when sqlstate 'P0001' then
    get stacked diagnostics v_detail = pg_exception_detail;
    perform private.raise_error(sqlerrm, 'row ' || v_row_no || coalesce(': ' || v_detail, ''));
  end;

  v_result := jsonb_build_object(
    'receipt_id', v_receipt_id, 'receipt_no', v_receipt_no,
    'rows', jsonb_array_length(p_rows), 'qty_ea', v_total,
    'value_thb', v_total_value
  );
  perform private.idem_finish(p_idempotency_key, v_result);
  return v_result;
end;
$$;
