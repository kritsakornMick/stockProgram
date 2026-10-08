-- Phase 3b / F10: feature switches (app_settings feature_lots, feature_serials,
-- feature_invoice_receiving, feature_portal; boolean, true by default so the demo shows
-- everything). An admin with an MFA-verified session edits them. When a feature is off:
--  * the screens hide its menu items, fields, columns and KPI cards (the app reads app_features());
--  * the database functions that need it raise FEATURE_DISABLED;
--  * existing data is kept, never deleted.
-- Turning lots (or serials) off is refused while a product that tracks them still has stock
-- (FEATURE_IN_USE, the detail is the number of products).

alter table public.app_settings drop constraint app_settings_value_type;
alter table public.app_settings
  add constraint app_settings_value_type check (
    (key <> 'adjust_admin_threshold' or (jsonb_typeof(value) = 'number' and value::text ~ '^[0-9]{1,9}$'))
    and (key not like 'feature\_%' or jsonb_typeof(value) = 'boolean')
  );

insert into public.app_settings (key, value) values
  ('feature_lots', 'true'::jsonb),
  ('feature_serials', 'true'::jsonb),
  ('feature_invoice_receiving', 'true'::jsonb),
  ('feature_portal', 'true'::jsonb)
on conflict (key) do nothing;

-- A feature is on unless its setting says false (a missing setting means on).
create function private.feature_enabled(p_key text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce((select (s.value #>> '{}')::boolean from public.app_settings s where s.key = p_key), true);
$$;

create function private.require_feature(p_key text)
returns void
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not private.feature_enabled(p_key) then
    perform private.raise_error('FEATURE_DISABLED', p_key);
  end if;
end;
$$;

revoke all on function private.feature_enabled(text) from public, anon;
revoke all on function private.require_feature(text) from public, anon;
grant execute on function private.feature_enabled(text) to authenticated;
grant execute on function private.require_feature(text) to authenticated;

-- The switches for the app, read once per request. Any signed-in user (also a brand owner).
create function public.app_features()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if auth.uid() is null then
    perform private.raise_error('FORBIDDEN', 'sign in first');
  end if;
  return jsonb_build_object(
    'lots', private.feature_enabled('feature_lots'),
    'serials', private.feature_enabled('feature_serials'),
    'invoice_receiving', private.feature_enabled('feature_invoice_receiving'),
    'portal', private.feature_enabled('feature_portal')
  );
end;
$$;

revoke all on function public.app_features() from public, anon;
grant execute on function public.app_features() to authenticated;

-- Turning lots or serials off while products that track them still have stock is refused.
create function private.guard_feature_switch()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_count bigint;
begin
  if new.key not in ('feature_lots', 'feature_serials') then
    return new;
  end if;
  if (old.value #>> '{}') = 'true' and (new.value #>> '{}') = 'false' then
    select count(*) into v_count
      from public.products p
     where case when new.key = 'feature_lots' then p.track_lots else p.track_serial end
       and exists (select 1 from public.stock_levels sl where sl.product_id = p.id and sl.on_hand > 0);
    if v_count > 0 then
      perform private.raise_error('FEATURE_IN_USE', v_count::text);
    end if;
  end if;
  return new;
end;
$$;

revoke all on function private.guard_feature_switch() from public, anon, authenticated;

create trigger app_settings_guard_features
  before update on public.app_settings
  for each row execute function private.guard_feature_switch();

-- New products follow the switches: with lots (or serials) off a new product does not track them,
-- and an existing product cannot start tracking them.
create function private.enforce_product_features()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    if not private.feature_enabled('feature_lots') then
      new.track_lots := false;
      new.track_expiry := false;
    end if;
    if not private.feature_enabled('feature_serials') then
      new.track_serial := false;
    end if;
  else
    if (new.track_lots and not old.track_lots) or (new.track_expiry and not old.track_expiry) then
      perform private.require_feature('feature_lots');
    end if;
    if new.track_serial and not old.track_serial then
      perform private.require_feature('feature_serials');
    end if;
  end if;
  return new;
end;
$$;

revoke all on function private.enforce_product_features() from public, anon, authenticated;

create trigger products_enforce_features
  before insert or update on public.products
  for each row execute function private.enforce_product_features();


-- The functions that need a feature check it first.

create or replace function private.check_serial_mode(
  p_track_serial boolean,
  p_sku text,
  p_serials text[],
  p_generate boolean default false
)
returns void
language plpgsql
set search_path = ''
as $$
declare
  v_given boolean := p_serials is not null and cardinality(p_serials) > 0;
begin
  if p_track_serial then
    perform private.require_feature('feature_serials');
    if not v_given and not coalesce(p_generate, false) then
      perform private.raise_error('SERIAL_REQUIRED', p_sku);
    end if;
  elsif v_given or coalesce(p_generate, false) then
    perform private.raise_error('SERIAL_NOT_ALLOWED', p_sku);
  end if;
end;
$$;

create or replace function private.resolve_lot(p_product_id uuid, p_lot_no text, p_expiry_date date)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_product public.products%rowtype;
  v_lot_no text := nullif(btrim(p_lot_no), '');
  v_lot public.lots%rowtype;
begin
  select * into v_product from public.products where id = p_product_id;
  if not found then
    perform private.raise_error('NOT_FOUND', 'product');
  end if;

  if v_product.track_lots then
    perform private.require_feature('feature_lots');
  end if;

  if not v_product.track_lots then
    if v_lot_no is not null or p_expiry_date is not null then
      perform private.raise_error('LOT_NOT_ALLOWED', v_product.sku);
    end if;
    return null;
  end if;

  if v_lot_no is null then
    perform private.raise_error('LOT_REQUIRED', v_product.sku);
  end if;
  if char_length(v_lot_no) > 64 then
    perform private.raise_error('VALIDATION_FAILED', 'lot number is longer than 64 characters');
  end if;
  if v_product.track_expiry and p_expiry_date is null then
    perform private.raise_error('EXPIRY_REQUIRED', v_product.sku);
  end if;

  -- do nothing on conflict: a parallel receipt of the same new lot waits for the first insert
  -- to commit, then both read the same row.
  insert into public.lots (product_id, lot_no, expiry_date)
  values (p_product_id, v_lot_no, p_expiry_date)
  on conflict (product_id, lot_no) do nothing;

  select * into v_lot from public.lots where product_id = p_product_id and lot_no = v_lot_no;

  if p_expiry_date is not null and v_lot.expiry_date is distinct from p_expiry_date then
    perform private.raise_error('LOT_EXPIRY_MISMATCH', v_lot_no);
  end if;
  return v_lot.id;
end;
$$;

create or replace function private.portal_customer()
returns uuid
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_customer uuid;
begin
  if auth.uid() is null or (select private.current_app_role()) is distinct from 'customer'::public.app_role then
    perform private.raise_error('FORBIDDEN', 'customers only');
  end if;
  perform private.require_feature('feature_portal');
  v_customer := (select private.current_customer_id());
  if v_customer is null then
    perform private.raise_error('FORBIDDEN', 'no active customer');
  end if;
  return v_customer;
end;
$$;

create or replace function public.create_inbound_receipt(
  p_customer_id uuid,
  p_warehouse_id uuid,
  p_supplier_invoice_no text,
  p_activity_ref text,
  p_received_date date,
  p_note text,
  p_idempotency_key uuid
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_today date := (now() at time zone 'Asia/Bangkok')::date;
  v_invoice text := nullif(btrim(p_supplier_invoice_no), '');
  v_activity text := nullif(btrim(p_activity_ref), '');
  v_note text := nullif(btrim(p_note), '');
  v_date date := coalesce(p_received_date, v_today);
  v_replay jsonb;
  v_customer public.customers%rowtype;
  v_warehouse public.warehouses%rowtype;
  v_id uuid;
  v_no text;
  v_result jsonb;
begin
  if auth.uid() is null or not (select private.is_staff()) then
    perform private.raise_error('FORBIDDEN', 'staff only');
  end if;
  perform private.require_feature('feature_invoice_receiving');

  v_replay := private.idem_begin(
    p_idempotency_key,
    'create_inbound_receipt',
    jsonb_build_object(
      'customer_id', p_customer_id, 'warehouse_id', p_warehouse_id,
      'supplier_invoice_no', v_invoice, 'activity_ref', v_activity,
      'received_date', p_received_date, 'note', v_note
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
  if char_length(v_invoice) > 100 then
    perform private.raise_error('VALIDATION_FAILED', 'invoice number is longer than 100 characters');
  end if;
  if char_length(v_activity) > 200 then
    perform private.raise_error('VALIDATION_FAILED', 'activity is longer than 200 characters');
  end if;
  if char_length(v_note) > 1000 then
    perform private.raise_error('VALIDATION_FAILED', 'note is longer than 1000 characters');
  end if;

  v_no := private.next_document_no('GR');
  insert into public.inbound_receipts (
    receipt_no, customer_id, warehouse_id, supplier_invoice_no, activity_ref, received_date, note, created_by
  ) values (
    v_no, p_customer_id, p_warehouse_id, v_invoice, v_activity, v_date, v_note, auth.uid()
  )
  returning id into v_id;

  v_result := jsonb_build_object('id', v_id, 'receipt_no', v_no);
  perform private.idem_finish(p_idempotency_key, v_result);
  return v_result;
end;
$$;

create or replace function public.set_receipt_expected(
  p_receipt_id uuid,
  p_lines jsonb,
  p_idempotency_key uuid
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  c_max_lines constant integer := 2000;
  v_receipt public.inbound_receipts%rowtype;
  v_replay jsonb;
  v_line jsonb;
  v_index integer;
  v_sku text;
  v_qty_text text;
  v_lot text;
  v_expiry_text text;
  v_expiry date;
  v_cost_text text;
  v_cost numeric;
  v_product public.products%rowtype;
  v_qty integer;
  v_detail text;
  v_dupes text;
  v_result jsonb;
begin
  if auth.uid() is null or not (select private.is_staff()) then
    perform private.raise_error('FORBIDDEN', 'staff only');
  end if;
  perform private.require_feature('feature_invoice_receiving');

  v_replay := private.idem_begin(
    p_idempotency_key, 'set_receipt_expected',
    jsonb_build_object('receipt_id', p_receipt_id, 'lines', p_lines)
  );
  if v_replay is not null then
    return v_replay;
  end if;

  if p_lines is null or jsonb_typeof(p_lines) <> 'array' then
    perform private.raise_error('VALIDATION_FAILED', 'lines must be an array');
  end if;
  if jsonb_array_length(p_lines) > c_max_lines then
    perform private.raise_error('VALIDATION_FAILED', 'at most ' || c_max_lines || ' lines');
  end if;

  select * into v_receipt from public.inbound_receipts where id = p_receipt_id for update;
  if not found then
    perform private.raise_error('NOT_FOUND', 'receipt');
  end if;
  if v_receipt.status <> 'open' then
    perform private.raise_error('RECEIPT_CLOSED', v_receipt.receipt_no);
  end if;
  if exists (
    select 1 from public.stock_movements m
     where m.reference_type = 'inbound_receipt' and m.reference_id = p_receipt_id
  ) then
    perform private.raise_error('RECEIPT_STARTED', v_receipt.receipt_no);
  end if;

  delete from public.inbound_receipt_expected where receipt_id = p_receipt_id;

  for v_line, v_index in
    select e.value, e.ordinality::integer from jsonb_array_elements(p_lines) with ordinality as e(value, ordinality)
  loop
    if jsonb_typeof(v_line) <> 'object' then
      perform private.raise_error('VALIDATION_FAILED', 'row ' || v_index || ': not an object');
    end if;

    v_sku := nullif(btrim(v_line ->> 'sku'), '');
    if v_sku is null then
      perform private.raise_error('VALIDATION_FAILED', 'row ' || v_index || ': sku');
    end if;
    v_qty_text := nullif(btrim(v_line ->> 'qty'), '');
    if v_qty_text is null or v_qty_text !~ '^[0-9]{1,9}$' then
      perform private.raise_error('VALIDATION_FAILED', 'row ' || v_index || ': qty');
    end if;
    v_lot := nullif(btrim(v_line ->> 'lot_no'), '');
    if char_length(v_lot) > 64 then
      perform private.raise_error('VALIDATION_FAILED', 'row ' || v_index || ': lot_no');
    end if;
    v_expiry_text := nullif(btrim(v_line ->> 'expiry_date'), '');
    v_expiry := null;
    if v_expiry_text is not null then
      if v_expiry_text !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' then
        perform private.raise_error('VALIDATION_FAILED', 'row ' || v_index || ': expiry_date');
      end if;
      begin
        v_expiry := v_expiry_text::date;
      exception when others then
        perform private.raise_error('VALIDATION_FAILED', 'row ' || v_index || ': expiry_date');
      end;
    end if;

    v_cost := null;
    v_cost_text := nullif(btrim(v_line ->> 'unit_cost'), '');
    if v_cost_text is not null then
      if v_cost_text !~ '^[0-9]{1,10}(\.[0-9]{1,4})?$' then
        perform private.raise_error('INVALID_COST', 'row ' || v_index || ': unit_cost');
      end if;
      v_cost := v_cost_text::numeric;
    end if;

    select * into v_product from public.products p
     where p.customer_id = v_receipt.customer_id and p.sku = v_sku;
    if not found then
      perform private.raise_error('PRODUCT_NOT_FOUND', 'row ' || v_index || ': ' || v_sku);
    end if;
    if v_lot is not null and not v_product.track_lots then
      perform private.raise_error('LOT_NOT_ALLOWED', 'row ' || v_index || ': ' || v_sku);
    end if;
    if v_expiry is not null and not v_product.track_lots then
      perform private.raise_error('LOT_NOT_ALLOWED', 'row ' || v_index || ': ' || v_sku);
    end if;

    begin
      v_qty := private.to_base_qty(v_product.id, v_line ->> 'uom', v_qty_text::integer);
    exception when others then
      get stacked diagnostics v_detail = pg_exception_detail;
      perform private.raise_error(sqlerrm, 'row ' || v_index || ': ' || coalesce(v_detail, v_sku));
    end;

    if v_cost is not null then
      -- A cost typed per pack (cost_uom, for example CS) is stored per base unit (EA).
      begin
        v_cost := private.cost_per_base(v_product.id, v_cost, v_line ->> 'cost_uom');
      exception when others then
        get stacked diagnostics v_detail = pg_exception_detail;
        perform private.raise_error(sqlerrm, 'row ' || v_index || ': ' || coalesce(v_detail, v_sku));
      end;
    end if;

    begin
      insert into public.inbound_receipt_expected (receipt_id, product_id, expected_qty, lot_no, expiry_date, unit_cost)
      values (p_receipt_id, v_product.id, v_qty, v_lot, v_expiry, v_cost);
    exception when unique_violation then
      perform private.raise_error('VALIDATION_FAILED', 'row ' || v_index || ': duplicate sku and lot ' || v_sku);
    end;
  end loop;

  v_result := jsonb_build_object('receipt_id', p_receipt_id, 'lines', jsonb_array_length(p_lines));
  perform private.idem_finish(p_idempotency_key, v_result);
  return v_result;
end;
$$;

create or replace function public.serial_lookup(p_serial_no text)
returns table (
  serial_id uuid,
  product_id uuid,
  sku text,
  product_name text,
  customer_code text,
  serial_no text,
  source text,
  status public.serial_status,
  location_code text,
  lot_no text,
  expiry_date date,
  history jsonb
)
language plpgsql
stable
security invoker
set search_path = ''
as $$
#variable_conflict use_column
begin
  if auth.uid() is null or not (select private.is_staff()) then
    perform private.raise_error('FORBIDDEN', 'staff only');
  end if;
  perform private.require_feature('feature_serials');
  if p_serial_no is null or char_length(btrim(p_serial_no)) not between 1 and 100 then
    perform private.raise_error('VALIDATION_FAILED', 'serial number');
  end if;

  return query
  select s.id, p.id, p.sku, p.name, c.code, s.serial_no, s.source, s.status, loc.code, l.lot_no, l.expiry_date,
         coalesce((
           select jsonb_agg(
                    jsonb_build_object(
                      'event', e.event,
                      'at', e.created_at,
                      'from_location', fl.code,
                      'to_location', tl.code,
                      'movement_id', e.movement_id,
                      'actor_name', pr.full_name
                    ) order by e.created_at, e.id)
             from public.serial_events e
             left join public.locations fl on fl.id = e.from_location_id
             left join public.locations tl on tl.id = e.to_location_id
             left join public.profiles pr on pr.id = e.actor_id
            where e.serial_id = s.id
         ), '[]'::jsonb)
    from public.serials s
    join public.products p on p.id = s.product_id
    join public.customers c on c.id = p.customer_id
    left join public.locations loc on loc.id = s.location_id
    left join public.lots l on l.id = s.lot_id
   where s.serial_no = btrim(p_serial_no)
   order by p.sku;
end;
$$;