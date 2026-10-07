-- Phase 2 / A3: adjustments, transfers between locations and opening-stock import.

-- ---------------------------------------------------------------------------------------------
-- adjust_stock
-- Reason codes: count_mismatch, damaged, lost, found, other (other needs a note of >= 5 chars).
-- A change above app_settings.adjust_admin_threshold needs an admin with an MFA-verified session.
-- A negative "damaged" adjustment also puts the quantity into the warehouse DAMAGED location in
-- the same transaction. Serial products: p_serials is required (one per unit).
-- ---------------------------------------------------------------------------------------------
create function public.adjust_stock(
  p_product_id uuid,
  p_location_id uuid,
  p_lot_id uuid,
  p_qty_change integer,
  p_reason_code text,
  p_reason_note text,
  p_idempotency_key uuid,
  p_serials text[] default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_note text := nullif(btrim(p_reason_note), '');
  v_replay jsonb;
  v_threshold integer;
  v_product public.products%rowtype;
  v_location public.locations%rowtype;
  v_damaged_location uuid;
  v_reference uuid := gen_random_uuid();
  v_reason text;
  v_first public.stock_movements%rowtype;
  v_second public.stock_movements%rowtype;
  v_serial_ids uuid[];
  v_serial_list text[];
  v_existing text;
  v_result jsonb;
begin
  if auth.uid() is null or not (select private.is_staff()) then
    perform private.raise_error('FORBIDDEN', 'staff only');
  end if;

  v_replay := private.idem_begin(
    p_idempotency_key, 'adjust_stock',
    jsonb_build_object(
      'product_id', p_product_id, 'location_id', p_location_id, 'lot_id', p_lot_id,
      'qty_change', p_qty_change, 'reason_code', p_reason_code, 'reason_note', v_note,
      'serials', p_serials
    )
  );
  if v_replay is not null then
    return v_replay;
  end if;

  if p_reason_code is null or p_reason_code not in ('count_mismatch', 'damaged', 'lost', 'found', 'other') then
    perform private.raise_error('VALIDATION_FAILED', 'reason code');
  end if;
  if p_reason_code = 'other' and (v_note is null or char_length(v_note) < 5) then
    perform private.raise_error('REASON_REQUIRED', 'a note of at least 5 characters is required');
  end if;
  if char_length(v_note) > 500 then
    perform private.raise_error('VALIDATION_FAILED', 'note is longer than 500 characters');
  end if;
  if p_qty_change is null or p_qty_change = 0 or abs(p_qty_change) > 1000000 then
    perform private.raise_error('INVALID_QUANTITY', 'quantity must not be zero and at most 1000000');
  end if;

  select coalesce((select (s.value #>> '{}')::integer from public.app_settings s where s.key = 'adjust_admin_threshold'), 10)
    into v_threshold;
  if abs(p_qty_change) > v_threshold and not (select private.is_admin()) then
    perform private.raise_error('ADJUSTMENT_REQUIRES_ADMIN', format('limit %s', v_threshold));
  end if;

  select * into v_product from public.products where id = p_product_id;
  if not found then
    perform private.raise_error('NOT_FOUND', 'product');
  end if;
  select * into v_location from public.locations where id = p_location_id;
  if not found then
    perform private.raise_error('NOT_FOUND', 'location');
  end if;

  perform private.check_serial_mode(v_product.track_serial, v_product.sku, p_serials, false);
  if v_product.track_serial then
    v_serial_list := private.clean_serials(p_serials);
    if cardinality(v_serial_list) <> abs(p_qty_change) then
      perform private.raise_error('SERIAL_COUNT_MISMATCH', format('quantity %s but %s serial numbers', abs(p_qty_change), cardinality(v_serial_list)));
    end if;
  end if;

  if v_product.track_lots and p_lot_id is null then
    perform private.raise_error('LOT_REQUIRED', v_product.sku);
  elsif not v_product.track_lots and p_lot_id is not null then
    perform private.raise_error('LOT_NOT_ALLOWED', v_product.sku);
  elsif p_lot_id is not null and not exists (
    select 1 from public.lots l where l.id = p_lot_id and l.product_id = p_product_id
  ) then
    perform private.raise_error('LOT_NOT_FOUND', v_product.sku);
  end if;

  v_reason := p_reason_code || coalesce(': ' || v_note, '');

  if p_reason_code = 'damaged' and p_qty_change < 0 then
    if v_location.kind = 'damaged' then
      perform private.raise_error('INVALID_LOCATION_KIND', v_location.code);
    end if;
    select l.id into v_damaged_location
      from public.locations l
     where l.warehouse_id = v_location.warehouse_id and l.kind = 'damaged' and l.is_active;
    if v_damaged_location is null then
      perform private.raise_error('NOT_FOUND', 'damaged location');
    end if;
    perform private.lock_stock_levels(p_product_id, p_lot_id, array[p_location_id, v_damaged_location]);
  end if;

  v_first := private.apply_movement(
    p_product_id, p_location_id, p_lot_id, p_qty_change, 'adjust', v_reason, 'adjustment', v_reference
  );
  if v_damaged_location is not null then
    v_second := private.apply_movement(
      p_product_id, v_damaged_location, p_lot_id, -p_qty_change, 'adjust', v_reason, 'adjustment', v_reference
    );
  end if;

  if v_product.track_serial then
    if p_qty_change < 0 then
      select array_agg(s.id order by s.id) into v_serial_ids
        from private.serials_require_in_stock(p_product_id, v_serial_list, p_location_id, p_lot_id, true) s;
      if v_damaged_location is not null then
        -- Still stock, now in the damaged location: it stays in_stock so the invariant
        -- (in_stock serials = on_hand per location) holds.
        update public.serials set location_id = v_damaged_location where id = any (v_serial_ids);
        insert into public.serial_events (serial_id, event, from_location_id, to_location_id, movement_id, actor_id)
        select sid, 'damaged', p_location_id, v_damaged_location, v_first.id, auth.uid()
          from unnest(v_serial_ids) as sid;
      else
        update public.serials set status = 'lost', location_id = null where id = any (v_serial_ids);
        insert into public.serial_events (serial_id, event, from_location_id, movement_id, actor_id)
        select sid, 'lost', p_location_id, v_first.id, auth.uid()
          from unnest(v_serial_ids) as sid;
      end if;
    else
      -- Found: a lost serial comes back, an unknown serial is created. Anything else exists.
      select string_agg(x.serial_no, ', ' order by x.serial_no) into v_existing
        from (
          select s.serial_no from public.serials s
           where s.product_id = p_product_id and s.serial_no = any (v_serial_list) and s.status <> 'lost'
           order by s.serial_no limit 20
        ) x;
      if v_existing is not null then
        perform private.raise_error('SERIAL_EXISTS', v_existing);
      end if;

      update public.serials s
         set status = 'in_stock', location_id = p_location_id, lot_id = p_lot_id
       where s.product_id = p_product_id and s.serial_no = any (v_serial_list);

      insert into public.serials (product_id, serial_no, source, lot_id, location_id, status)
      select p_product_id, e.s, 'manufacturer', p_lot_id, p_location_id, 'in_stock'
        from unnest(v_serial_list) as e(s)
       where not exists (
         select 1 from public.serials s where s.product_id = p_product_id and s.serial_no = e.s
       );

      insert into public.serial_events (serial_id, event, to_location_id, movement_id, actor_id)
      select s.id, 'found', p_location_id, v_first.id, auth.uid()
        from public.serials s
       where s.product_id = p_product_id and s.serial_no = any (v_serial_list);
    end if;
  end if;

  v_result := jsonb_build_object(
    'movement_id', v_first.id,
    'balance_after', v_first.balance_after,
    'qty_change', p_qty_change,
    'damaged_movement_id', v_second.id,
    'reference_id', v_reference
  );
  perform private.idem_finish(p_idempotency_key, v_result);
  return v_result;
end;
$$;

-- ---------------------------------------------------------------------------------------------
-- transfer_stock: location to location (also across warehouses). Both stock rows are locked in
-- ascending location_id order, then a transfer_out and a transfer_in share one reference_id.
-- ---------------------------------------------------------------------------------------------
create function public.transfer_stock(
  p_product_id uuid,
  p_lot_id uuid,
  p_from_location_id uuid,
  p_to_location_id uuid,
  p_qty integer,
  p_idempotency_key uuid,
  p_serials text[] default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_replay jsonb;
  v_product public.products%rowtype;
  v_from public.locations%rowtype;
  v_to public.locations%rowtype;
  v_reference uuid := gen_random_uuid();
  v_out public.stock_movements%rowtype;
  v_in public.stock_movements%rowtype;
  v_serial_ids uuid[];
  v_result jsonb;
begin
  if auth.uid() is null or not (select private.is_staff()) then
    perform private.raise_error('FORBIDDEN', 'staff only');
  end if;

  v_replay := private.idem_begin(
    p_idempotency_key, 'transfer_stock',
    jsonb_build_object(
      'product_id', p_product_id, 'lot_id', p_lot_id, 'from', p_from_location_id,
      'to', p_to_location_id, 'qty', p_qty, 'serials', p_serials
    )
  );
  if v_replay is not null then
    return v_replay;
  end if;

  if p_qty is null or p_qty < 1 or p_qty > 1000000 then
    perform private.raise_error('INVALID_QUANTITY', 'quantity must be between 1 and 1000000');
  end if;
  if p_from_location_id = p_to_location_id then
    perform private.raise_error('SAME_LOCATION', p_from_location_id::text);
  end if;

  select * into v_product from public.products where id = p_product_id;
  if not found then
    perform private.raise_error('NOT_FOUND', 'product');
  end if;
  select * into v_from from public.locations where id = p_from_location_id;
  if not found then
    perform private.raise_error('NOT_FOUND', 'source location');
  end if;
  select * into v_to from public.locations where id = p_to_location_id;
  if not found then
    perform private.raise_error('NOT_FOUND', 'destination location');
  end if;
  if v_to.kind = 'damaged' then
    perform private.raise_error('INVALID_LOCATION_KIND', v_to.code);
  end if;
  if not v_from.is_active then
    perform private.raise_error('LOCATION_INACTIVE', v_from.code);
  end if;
  if not v_to.is_active then
    perform private.raise_error('LOCATION_INACTIVE', v_to.code);
  end if;

  perform private.check_serial_mode(v_product.track_serial, v_product.sku, p_serials, false);
  if v_product.track_serial and cardinality(private.clean_serials(p_serials)) <> p_qty then
    perform private.raise_error('SERIAL_COUNT_MISMATCH', format('quantity %s', p_qty));
  end if;

  if v_product.track_lots and p_lot_id is null then
    perform private.raise_error('LOT_REQUIRED', v_product.sku);
  elsif not v_product.track_lots and p_lot_id is not null then
    perform private.raise_error('LOT_NOT_ALLOWED', v_product.sku);
  elsif p_lot_id is not null and not exists (
    select 1 from public.lots l where l.id = p_lot_id and l.product_id = p_product_id
  ) then
    perform private.raise_error('LOT_NOT_FOUND', v_product.sku);
  end if;

  perform private.lock_stock_levels(p_product_id, p_lot_id, array[p_from_location_id, p_to_location_id]);

  v_out := private.apply_movement(
    p_product_id, p_from_location_id, p_lot_id, -p_qty, 'transfer_out', null, 'transfer', v_reference
  );
  v_in := private.apply_movement(
    p_product_id, p_to_location_id, p_lot_id, p_qty, 'transfer_in', null, 'transfer', v_reference
  );

  if v_product.track_serial then
    select array_agg(s.id order by s.id) into v_serial_ids
      from private.serials_require_in_stock(p_product_id, p_serials, p_from_location_id, p_lot_id, true) s;
    update public.serials set location_id = p_to_location_id where id = any (v_serial_ids);
    insert into public.serial_events (serial_id, event, from_location_id, to_location_id, movement_id, actor_id)
    select sid, 'moved', p_from_location_id, p_to_location_id, v_in.id, auth.uid()
      from unnest(v_serial_ids) as sid;
  end if;

  v_result := jsonb_build_object(
    'reference_id', v_reference,
    'out_movement_id', v_out.id,
    'in_movement_id', v_in.id,
    'from_balance', v_out.balance_after,
    'to_balance', v_in.balance_after
  );
  perform private.idem_finish(p_idempotency_key, v_result);
  return v_result;
end;
$$;

-- ---------------------------------------------------------------------------------------------
-- import_stock: opening stock or a large receipt from a file (FR-42). Creates a closed receipt
-- and one 'import' movement per row. Row shape: {sku, qty, uom?, lot_no?, expiry_date?,
-- location_code?}; location_code defaults to the RECEIVING location. All or nothing: the first
-- bad row raises its error with the row number in the detail ("row 7: ...").
-- ---------------------------------------------------------------------------------------------
create function public.import_stock(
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
  v_total bigint := 0;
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
    note, status, created_by, closed_by, closed_at
  ) values (
    v_receipt_no, p_customer_id, p_warehouse_id, v_invoice, v_activity, v_date,
    'นำเข้าสต็อกจากไฟล์', 'closed', auth.uid(), auth.uid(), now()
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

      perform private.apply_movement(
        v_product.id, v_location.id, v_lot_id, v_qty_ea, 'import', null,
        'stock_import', v_receipt_id,
        case when v_uom is null or upper(v_uom) = upper(v_product.unit) then null else upper(v_uom) end,
        case when v_uom is null or upper(v_uom) = upper(v_product.unit) then null else v_qty_text::integer end
      );
      v_total := v_total + v_qty_ea;
    end loop;
  exception when sqlstate 'P0001' then
    get stacked diagnostics v_detail = pg_exception_detail;
    perform private.raise_error(sqlerrm, 'row ' || v_row_no || coalesce(': ' || v_detail, ''));
  end;

  v_result := jsonb_build_object(
    'receipt_id', v_receipt_id, 'receipt_no', v_receipt_no,
    'rows', jsonb_array_length(p_rows), 'qty_ea', v_total
  );
  perform private.idem_finish(p_idempotency_key, v_result);
  return v_result;
end;
$$;

revoke all on function public.adjust_stock(uuid, uuid, uuid, integer, text, text, uuid, text[]) from public, anon;
revoke all on function public.transfer_stock(uuid, uuid, uuid, uuid, integer, uuid, text[]) from public, anon;
revoke all on function public.import_stock(uuid, uuid, text, text, date, jsonb, uuid) from public, anon;
grant execute on function public.adjust_stock(uuid, uuid, uuid, integer, text, text, uuid, text[]) to authenticated;
grant execute on function public.transfer_stock(uuid, uuid, uuid, uuid, integer, uuid, text[]) to authenticated;
grant execute on function public.import_stock(uuid, uuid, text, text, date, jsonb, uuid) to authenticated;
