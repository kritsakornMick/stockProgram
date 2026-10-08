-- Phase 3b / A: the RPCs learn about costs.
--  * Receiving, stock import and the expected list take a unit cost (per EA, or per pack with
--    cost_uom). Cost on the expected line prefills the receipt line; the product's standard cost
--    is the last fallback (inside apply_movement); no cost at all never blocks receiving.
--  * revalue_cost_pool: an admin with an MFA-verified session corrects a pool average, with a
--    reason. It is an append-only record (cost_revaluations).
--  * issue_stock, transfer_stock and the damaged adjustment lock every cost pool they touch up
--    front, after their stock rows and ordered by lot_id with the null lot first.

alter table public.inbound_receipt_expected
  add column unit_cost numeric(14,4) check (unit_cost is null or unit_cost >= 0);


-- ---------------------------------------------------------------------------------------------
-- set_receipt_expected: lines may carry unit_cost (and cost_uom)
-- ---------------------------------------------------------------------------------------------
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
-- ---------------------------------------------------------------------------------------------
-- receive_stock: p_unit_cost / p_cost_uom (new signature)
-- ---------------------------------------------------------------------------------------------
drop function public.receive_stock(uuid, uuid, uuid, integer, text, text, date, text, uuid, text[], boolean);

create function public.receive_stock(
  p_receipt_id uuid,
  p_product_id uuid,
  p_location_id uuid,
  p_qty integer,
  p_uom text,
  p_lot_no text,
  p_expiry_date date,
  p_note text,
  p_idempotency_key uuid,
  p_serials text[] default null,
  p_generate_serials boolean default false,
  p_unit_cost numeric default null,
  p_cost_uom text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_replay jsonb;
  v_receipt public.inbound_receipts%rowtype;
  v_product public.products%rowtype;
  v_location public.locations%rowtype;
  v_qty_ea integer;
  v_uom text := upper(nullif(btrim(p_uom), ''));
  v_note text := nullif(btrim(p_note), '');
  v_lot_id uuid;
  v_movement public.stock_movements%rowtype;
  v_serials text[];
  v_cost numeric;
  v_result jsonb;
begin
  if auth.uid() is null or not (select private.is_staff()) then
    perform private.raise_error('FORBIDDEN', 'staff only');
  end if;

  v_replay := private.idem_begin(
    p_idempotency_key, 'receive_stock',
    jsonb_build_object(
      'receipt_id', p_receipt_id, 'product_id', p_product_id, 'location_id', p_location_id,
      'qty', p_qty, 'uom', v_uom, 'lot_no', nullif(btrim(p_lot_no), ''), 'expiry_date', p_expiry_date,
      'note', v_note, 'serials', p_serials, 'generate_serials', coalesce(p_generate_serials, false),
      'unit_cost', p_unit_cost, 'cost_uom', nullif(upper(btrim(p_cost_uom)), '')
    )
  );
  if v_replay is not null then
    return v_replay;
  end if;

  -- A shared lock: receipts are scanned in parallel, but close_inbound_receipt (for update)
  -- must wait for the lines in flight and then refuse new ones.
  select * into v_receipt from public.inbound_receipts where id = p_receipt_id for share;
  if not found then
    perform private.raise_error('NOT_FOUND', 'receipt');
  end if;
  if v_receipt.status <> 'open' then
    perform private.raise_error('RECEIPT_CLOSED', v_receipt.receipt_no);
  end if;

  select * into v_product from public.products where id = p_product_id;
  if not found then
    perform private.raise_error('NOT_FOUND', 'product');
  end if;
  if v_product.customer_id <> v_receipt.customer_id then
    perform private.raise_error('WRONG_CUSTOMER', v_product.sku);
  end if;

  select * into v_location from public.locations where id = p_location_id;
  if not found then
    perform private.raise_error('NOT_FOUND', 'location');
  end if;
  if v_location.warehouse_id <> v_receipt.warehouse_id then
    perform private.raise_error('WRONG_WAREHOUSE', v_location.code);
  end if;
  if v_location.kind not in ('storage', 'receiving') then
    perform private.raise_error('INVALID_LOCATION_KIND', v_location.code);
  end if;

  perform private.check_serial_mode(v_product.track_serial, v_product.sku, p_serials, p_generate_serials);

  v_qty_ea := private.to_base_qty(p_product_id, v_uom, p_qty);
  v_lot_id := private.resolve_lot(p_product_id, p_lot_no, p_expiry_date);

  -- The cost per EA: the one typed (per EA, or per pack when p_cost_uom is given), else the cost
  -- on the expected line of this receipt, else (inside apply_movement) the standard cost.
  if p_unit_cost is not null then
    v_cost := private.cost_per_base(p_product_id, p_unit_cost, p_cost_uom);
  else
    select e.unit_cost into v_cost
      from public.inbound_receipt_expected e
     where e.receipt_id = p_receipt_id and e.product_id = p_product_id
       and (e.lot_no is not distinct from nullif(btrim(p_lot_no), '') or e.lot_no is null)
     order by (e.lot_no is not distinct from nullif(btrim(p_lot_no), '')) desc
     limit 1;
  end if;

  v_movement := private.apply_movement(
    p_product_id, p_location_id, v_lot_id, v_qty_ea, 'receive', v_note,
    'inbound_receipt', p_receipt_id,
    case when v_uom is null or v_uom = upper(v_product.unit) then null else v_uom end,
    case when v_uom is null or v_uom = upper(v_product.unit) then null else p_qty end,
    v_cost
  );

  if v_product.track_serial then
    v_serials := private.serials_receive(
      p_product_id, v_lot_id, p_location_id, v_qty_ea, p_serials, p_generate_serials, v_movement.id
    );
  end if;

  v_result := jsonb_build_object(
    'movement_id', v_movement.id,
    'receipt_id', p_receipt_id,
    'product_id', p_product_id,
    'location_id', p_location_id,
    'lot_id', v_lot_id,
    'qty_ea', v_qty_ea,
    'balance_after', v_movement.balance_after,
    'unit_cost', v_movement.unit_cost,
    'value_change', v_movement.value_change,
    'serials', coalesce(to_jsonb(v_serials), '[]'::jsonb)
  );
  perform private.idem_finish(p_idempotency_key, v_result);
  return v_result;
end;
$$;
-- ---------------------------------------------------------------------------------------------
-- import_stock: rows may carry unit_cost (and cost_uom)
-- ---------------------------------------------------------------------------------------------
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
-- ---------------------------------------------------------------------------------------------
-- import_products: standard_cost
-- ---------------------------------------------------------------------------------------------
create or replace function public.import_products(
  p_customer_id uuid,
  p_rows jsonb,
  p_update_existing boolean,
  p_idempotency_key uuid
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  c_max_rows constant integer := 5000;
  v_update boolean := coalesce(p_update_existing, false);
  v_customer public.customers%rowtype;
  v_replay jsonb;
  v_row jsonb;
  v_index integer;
  v_text text;
  v_lots jsonb;
  v_expiry jsonb;
  v_case_present integer;
  v_dupes text;
  v_existing text;
  v_inserted integer := 0;
  v_updated integer := 0;
  v_result jsonb;
begin
  if auth.uid() is null or not (select private.is_staff()) then
    perform private.raise_error('FORBIDDEN', 'staff only');
  end if;

  if p_rows is null or jsonb_typeof(p_rows) <> 'array' then
    perform private.raise_error('VALIDATION_FAILED', 'rows must be an array');
  end if;
  if jsonb_array_length(p_rows) = 0 then
    perform private.raise_error('VALIDATION_FAILED', 'no rows');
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

  v_replay := private.idem_begin(
    p_idempotency_key,
    'import_products',
    jsonb_build_object('customer_id', p_customer_id, 'rows', p_rows, 'update_existing', v_update)
  );
  if v_replay is not null then
    return v_replay;
  end if;

  -- Row validation: the same rules as the table constraints, with a row number in the detail.
  for v_row, v_index in
    select e.value, e.ordinality::integer from jsonb_array_elements(p_rows) with ordinality as e(value, ordinality)
  loop
    if jsonb_typeof(v_row) <> 'object' then
      perform private.raise_error('VALIDATION_FAILED', 'row ' || v_index || ': not an object');
    end if;

    v_text := nullif(btrim(v_row ->> 'sku'), '');
    if v_text is null or char_length(v_text) > 64 then
      perform private.raise_error('VALIDATION_FAILED', 'row ' || v_index || ': sku');
    end if;

    v_text := nullif(btrim(v_row ->> 'name'), '');
    if v_text is null or char_length(v_text) > 300 then
      perform private.raise_error('VALIDATION_FAILED', 'row ' || v_index || ': name');
    end if;

    v_text := nullif(btrim(v_row ->> 'description'), '');
    if char_length(v_text) > 2000 then
      perform private.raise_error('VALIDATION_FAILED', 'row ' || v_index || ': description');
    end if;

    v_text := nullif(btrim(v_row ->> 'unit'), '');
    if char_length(v_text) > 20 then
      perform private.raise_error('VALIDATION_FAILED', 'row ' || v_index || ': unit');
    end if;

    v_text := nullif(btrim(v_row ->> 'barcode'), '');
    if char_length(v_text) > 64 then
      perform private.raise_error('VALIDATION_FAILED', 'row ' || v_index || ': barcode');
    end if;

    v_text := nullif(btrim(v_row ->> 'reorder_point'), '');
    if v_text is not null and v_text !~ '^[0-9]{1,9}$' then
      perform private.raise_error('VALIDATION_FAILED', 'row ' || v_index || ': reorder_point');
    end if;

    v_text := nullif(btrim(v_row ->> 'standard_cost'), '');
    if v_text is not null and v_text !~ '^[0-9]{1,10}(\.[0-9]{1,4})?$' then
      perform private.raise_error('VALIDATION_FAILED', 'row ' || v_index || ': standard_cost');
    end if;

    -- Flags must be true, false or blank.
    v_lots := v_row -> 'track_lots';
    v_expiry := v_row -> 'track_expiry';
    if coalesce(jsonb_typeof(v_lots), 'null') not in ('boolean', 'null') then
      perform private.raise_error('VALIDATION_FAILED', 'row ' || v_index || ': track_lots');
    end if;
    if coalesce(jsonb_typeof(v_expiry), 'null') not in ('boolean', 'null') then
      perform private.raise_error('VALIDATION_FAILED', 'row ' || v_index || ': track_expiry');
    end if;
    if coalesce(jsonb_typeof(v_row -> 'track_serial'), 'null') not in ('boolean', 'null') then
      perform private.raise_error('VALIDATION_FAILED', 'row ' || v_index || ': track_serial');
    end if;
    if v_expiry = 'true'::jsonb and v_lots = 'false'::jsonb then
      perform private.raise_error('VALIDATION_FAILED', 'row ' || v_index || ': track_expiry needs track_lots');
    end if;

    -- Pack size: all three columns or none.
    v_case_present :=
      (nullif(btrim(v_row ->> 'case_uom'), '') is not null)::integer
      + (nullif(btrim(v_row ->> 'case_label'), '') is not null)::integer
      + (nullif(btrim(v_row ->> 'case_qty'), '') is not null)::integer;
    if v_case_present not in (0, 3) then
      perform private.raise_error('VALIDATION_FAILED', 'row ' || v_index || ': case_uom, case_label and case_qty go together');
    end if;
    if v_case_present = 3 then
      if btrim(v_row ->> 'case_uom') !~ '^[A-Z]{1,10}$' then
        perform private.raise_error('VALIDATION_FAILED', 'row ' || v_index || ': case_uom');
      end if;
      if char_length(btrim(v_row ->> 'case_label')) > 50 then
        perform private.raise_error('VALIDATION_FAILED', 'row ' || v_index || ': case_label');
      end if;
      v_text := btrim(v_row ->> 'case_qty');
      if v_text !~ '^[0-9]{1,6}$' then
        perform private.raise_error('VALIDATION_FAILED', 'row ' || v_index || ': case_qty');
      end if;
      if v_text::integer not between 2 and 100000 then
        perform private.raise_error('VALIDATION_FAILED', 'row ' || v_index || ': case_qty');
      end if;
    end if;
  end loop;

  select string_agg(sku, ', ' order by sku) into v_dupes
    from (
      select btrim(e ->> 'sku') as sku
        from jsonb_array_elements(p_rows) as e
       group by btrim(e ->> 'sku')
      having count(*) > 1
       limit 50
    ) d;
  if v_dupes is not null then
    perform private.raise_error('DUPLICATE_SKU_IN_FILE', v_dupes);
  end if;

  if not v_update then
    select string_agg(x.sku, ', ' order by x.sku) into v_existing
      from (
        select p.sku
          from public.products p
         where p.customer_id = p_customer_id
           and p.sku in (select btrim(e ->> 'sku') from jsonb_array_elements(p_rows) as e)
         limit 50
      ) x;
    if v_existing is not null then
      perform private.raise_error('SKU_EXISTS', v_existing);
    end if;
  end if;

  -- Existing products first, so the insert below does not touch them and the counts stay exact.
  -- (Only reached when p_update_existing is true, otherwise SKU_EXISTS was raised above.)
  if v_update then
    with parsed as (
      select btrim(r.sku) as sku,
             btrim(r.name) as name,
             nullif(btrim(r.description), '') as description,
             nullif(btrim(r.unit), '') as unit,
             nullif(btrim(r.barcode), '') as barcode,
             nullif(btrim(r.reorder_point), '')::integer as reorder_point,
             nullif(btrim(r.standard_cost), '')::numeric as standard_cost,
             r.track_lots, r.track_expiry, r.track_serial
        from jsonb_to_recordset(p_rows) as r(
          sku text, name text, description text, unit text, barcode text, reorder_point text, standard_cost text,
          track_lots boolean, track_expiry boolean, track_serial boolean
        )
    ),
    upd as (
      update public.products p
         set name = r.name,
             description = coalesce(r.description, p.description),
             unit = coalesce(r.unit, p.unit),
             barcode = coalesce(r.barcode, p.barcode),
             reorder_point = coalesce(r.reorder_point, p.reorder_point),
             standard_cost = coalesce(r.standard_cost, p.standard_cost),
             track_lots = coalesce(r.track_lots, p.track_lots or coalesce(r.track_expiry, false)),
             track_expiry = coalesce(
               r.track_expiry,
               p.track_expiry and coalesce(r.track_lots, p.track_lots or coalesce(r.track_expiry, false))
             ),
             track_serial = coalesce(r.track_serial, p.track_serial)
        from parsed r
       where p.customer_id = p_customer_id
         and p.sku = r.sku
      returning 1
    )
    select count(*) into v_updated from upd;
  end if;

  -- New products. Null flags fall through to the defaults trigger.
  with parsed as (
    select btrim(r.sku) as sku,
           btrim(r.name) as name,
           nullif(btrim(r.description), '') as description,
           nullif(btrim(r.unit), '') as unit,
           nullif(btrim(r.barcode), '') as barcode,
           nullif(btrim(r.reorder_point), '')::integer as reorder_point,
             nullif(btrim(r.standard_cost), '')::numeric as standard_cost,
           r.track_lots, r.track_expiry, r.track_serial
      from jsonb_to_recordset(p_rows) as r(
        sku text, name text, description text, unit text, barcode text, reorder_point text, standard_cost text,
        track_lots boolean, track_expiry boolean, track_serial boolean
      )
  ),
  ins as (
    insert into public.products (
      customer_id, sku, name, description, unit, barcode, reorder_point, standard_cost,
      track_lots, track_expiry, track_serial
    )
    select p_customer_id, r.sku, r.name, r.description, coalesce(r.unit, 'EA'), r.barcode,
           coalesce(r.reorder_point, 0), r.standard_cost, r.track_lots, r.track_expiry, r.track_serial
      from parsed r
     where not exists (
       select 1 from public.products x where x.customer_id = p_customer_id and x.sku = r.sku
     )
    returning 1
  )
  select count(*) into v_inserted from ins;

  -- Pack sizes: upsert by (product, uom).
  insert into public.product_uoms (product_id, uom, label, qty_per_unit, barcode)
  select p.id, btrim(r.case_uom), btrim(r.case_label), btrim(r.case_qty)::integer, null
    from jsonb_to_recordset(p_rows) as r(sku text, case_uom text, case_label text, case_qty text)
    join public.products p on p.customer_id = p_customer_id and p.sku = btrim(r.sku)
   where nullif(btrim(r.case_uom), '') is not null
  on conflict (product_id, uom) do update
     set label = excluded.label,
         qty_per_unit = excluded.qty_per_unit,
         is_active = true;

  v_result := jsonb_build_object('inserted', v_inserted, 'updated', v_updated);
  perform private.idem_finish(p_idempotency_key, v_result);
  return v_result;
end;
$$;
-- ---------------------------------------------------------------------------------------------
-- Multi-lot paths lock their cost pools up front (issue_stock, transfer_stock, adjust_stock)
-- ---------------------------------------------------------------------------------------------
create or replace function public.issue_stock(
  p_issue_id uuid,
  p_product_id uuid,
  p_qty integer,
  p_uom text,
  p_allocations jsonb,
  p_override_reason text,
  p_idempotency_key uuid,
  p_serials text[] default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  c_uuid constant text := '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$';
  v_today date := (now() at time zone 'Asia/Bangkok')::date;
  v_reason text := nullif(btrim(p_override_reason), '');
  v_uom text := upper(nullif(btrim(p_uom), ''));
  v_replay jsonb;
  v_issue public.outbound_issues%rowtype;
  v_product public.products%rowtype;
  v_qty_ea integer;
  v_factor integer;
  v_fefo jsonb;
  v_fefo_total integer;
  v_alloc jsonb;
  v_element jsonb;
  v_index integer;
  v_text text;
  v_sum bigint := 0;
  v_differs boolean;
  v_has_expired boolean;
  v_expired_lot text;
  v_row record;
  v_movement public.stock_movements%rowtype;
  v_entered_qty integer;
  v_override boolean := false;
  v_lines jsonb := '[]'::jsonb;
  v_serial_ids uuid[];
  v_result jsonb;
begin
  if auth.uid() is null or not (select private.is_staff()) then
    perform private.raise_error('FORBIDDEN', 'staff only');
  end if;

  v_replay := private.idem_begin(
    p_idempotency_key, 'issue_stock',
    jsonb_build_object(
      'issue_id', p_issue_id, 'product_id', p_product_id, 'qty', p_qty, 'uom', v_uom,
      'allocations', p_allocations, 'override_reason', v_reason, 'serials', p_serials
    )
  );
  if v_replay is not null then
    return v_replay;
  end if;

  -- Shared lock: lines are issued in parallel, close_outbound_issue waits for them.
  select * into v_issue from public.outbound_issues where id = p_issue_id for share;
  if not found then
    perform private.raise_error('NOT_FOUND', 'issue');
  end if;
  if v_issue.status <> 'open' then
    perform private.raise_error('ISSUE_CLOSED', v_issue.issue_no);
  end if;

  select * into v_product from public.products where id = p_product_id;
  if not found then
    perform private.raise_error('NOT_FOUND', 'product');
  end if;
  if v_product.customer_id <> v_issue.customer_id then
    perform private.raise_error('WRONG_CUSTOMER', v_product.sku);
  end if;

  perform private.check_serial_mode(v_product.track_serial, v_product.sku, p_serials, false);

  v_qty_ea := private.to_base_qty(p_product_id, v_uom, p_qty);
  v_factor := v_qty_ea / p_qty;

  if v_product.track_serial and cardinality(private.clean_serials(p_serials)) <> v_qty_ea then
    perform private.raise_error('SERIAL_COUNT_MISMATCH', format('quantity %s', v_qty_ea));
  end if;

  -- Lock every stock row of this product in the warehouse in one fixed order. All code paths
  -- that lock several rows of a product use (location_id, lot_id), so none can wait in a circle.
  perform 1
     from public.stock_levels sl
     join public.locations loc on loc.id = sl.location_id
    where sl.product_id = p_product_id
      and loc.warehouse_id = v_issue.warehouse_id
      and sl.on_hand > 0
    order by sl.location_id, sl.lot_id
      for update of sl;

  select coalesce(jsonb_agg(
           jsonb_build_object('location_id', a.location_id, 'lot_id', a.lot_id, 'qty', a.qty)
           order by a.ord), '[]'::jsonb),
         coalesce(sum(a.qty), 0)
    into v_fefo, v_fefo_total
    from (
      select f.location_id, f.lot_id, f.qty, row_number() over () as ord
        from private.fefo_allocate(v_issue.warehouse_id, p_product_id, v_qty_ea) f
    ) a;

  if v_product.track_serial then
    if p_allocations is not null then
      perform private.raise_error('VALIDATION_FAILED', 'allocations come from the serial numbers');
    end if;
    -- The allocations are the serials grouped by their current location and lot.
    select coalesce(jsonb_agg(jsonb_build_object('location_id', g.location_id, 'lot_id', g.lot_id, 'qty', g.n)
                              order by g.location_id, g.lot_id), '[]'::jsonb)
      into v_alloc
      from (
        select s.location_id, s.lot_id, count(*)::integer as n
          from private.serials_require_in_stock(p_product_id, p_serials) s
         group by s.location_id, s.lot_id
      ) g;
  elsif p_allocations is null then
    if v_fefo_total < v_qty_ea then
      perform private.raise_error(
        'INSUFFICIENT_STOCK',
        jsonb_build_object('product_id', p_product_id, 'requested', v_qty_ea, 'on_hand', v_fefo_total)::text
      );
    end if;
    v_alloc := v_fefo;
  else
    if jsonb_typeof(p_allocations) <> 'array' or jsonb_array_length(p_allocations) = 0
       or jsonb_array_length(p_allocations) > 200 then
      perform private.raise_error('VALIDATION_FAILED', 'allocations must be a list of 1 to 200 items');
    end if;
    for v_element, v_index in
      select e.value, e.ordinality::integer from jsonb_array_elements(p_allocations) with ordinality as e(value, ordinality)
    loop
      if jsonb_typeof(v_element) <> 'object' then
        perform private.raise_error('VALIDATION_FAILED', 'allocation ' || v_index || ': not an object');
      end if;
      v_text := v_element ->> 'location_id';
      if v_text is null or v_text !~ c_uuid then
        perform private.raise_error('VALIDATION_FAILED', 'allocation ' || v_index || ': location_id');
      end if;
      v_text := v_element ->> 'lot_id';
      if v_text is not null and v_text !~ c_uuid then
        perform private.raise_error('VALIDATION_FAILED', 'allocation ' || v_index || ': lot_id');
      end if;
      v_text := v_element ->> 'qty';
      if v_text is null or v_text !~ '^[0-9]{1,9}$' or v_text::bigint < 1 then
        perform private.raise_error('VALIDATION_FAILED', 'allocation ' || v_index || ': qty');
      end if;
      v_sum := v_sum + v_text::bigint;
    end loop;

    if exists (
      select 1 from jsonb_to_recordset(p_allocations) as a(location_id uuid, lot_id uuid, qty integer)
       group by a.location_id, a.lot_id having count(*) > 1
    ) then
      perform private.raise_error('VALIDATION_FAILED', 'the same location and lot appear twice');
    end if;
    if v_sum <> v_qty_ea then
      perform private.raise_error('ALLOCATION_MISMATCH', format('quantity %s, allocated %s', v_qty_ea, v_sum));
    end if;

    -- Normalise (qty as a number) so it compares with the FEFO suggestion.
    select jsonb_agg(jsonb_build_object('location_id', a.location_id, 'lot_id', a.lot_id, 'qty', a.qty))
      into v_alloc
      from jsonb_to_recordset(p_allocations) as a(location_id uuid, lot_id uuid, qty integer);
  end if;

  -- Every allocation must sit in the issue warehouse and outside the damaged location.
  for v_row in
    select a.location_id, loc.warehouse_id, loc.kind, loc.code
      from jsonb_to_recordset(v_alloc) as a(location_id uuid, lot_id uuid, qty integer)
      left join public.locations loc on loc.id = a.location_id
  loop
    if v_row.warehouse_id is null then
      perform private.raise_error('NOT_FOUND', 'location');
    end if;
    if v_row.warehouse_id <> v_issue.warehouse_id then
      perform private.raise_error('WRONG_WAREHOUSE', v_row.code);
    end if;
    if v_row.kind = 'damaged' then
      perform private.raise_error('INVALID_LOCATION_KIND', v_row.code);
    end if;
  end loop;

  select l.lot_no into v_expired_lot
    from jsonb_to_recordset(v_alloc) as a(location_id uuid, lot_id uuid, qty integer)
    join public.lots l on l.id = a.lot_id
   where l.expiry_date < v_today
   limit 1;
  v_has_expired := v_expired_lot is not null;

  if v_has_expired
     and not (coalesce((select private.is_admin()), false) and coalesce(char_length(v_reason), 0) >= 5) then
    perform private.raise_error('LOT_EXPIRED', v_expired_lot);
  end if;

  -- FEFO is about lots: taking the same lots in the same quantities from other locations is not
  -- a deviation, taking a different lot is. Compare the quantity per lot.
  v_differs :=
    (select coalesce(jsonb_agg(jsonb_build_object('lot_id', x.lot_id, 'qty', x.qty) order by x.lot_id), '[]'::jsonb)
       from (select a.lot_id, sum(a.qty)::integer as qty
               from jsonb_to_recordset(v_alloc) as a(location_id uuid, lot_id uuid, qty integer)
              group by a.lot_id) x)
    is distinct from
    (select coalesce(jsonb_agg(jsonb_build_object('lot_id', y.lot_id, 'qty', y.qty) order by y.lot_id), '[]'::jsonb)
       from (select f.lot_id, sum(f.qty)::integer as qty
               from jsonb_to_recordset(v_fefo) as f(location_id uuid, lot_id uuid, qty integer)
              group by f.lot_id) y);

  if v_differs and (v_reason is null or char_length(v_reason) < 5) then
    perform private.raise_error('FEFO_OVERRIDE_REASON_REQUIRED', v_product.sku);
  end if;
  v_override := v_differs or v_has_expired;
  if char_length(v_reason) > 500 then
    perform private.raise_error('VALIDATION_FAILED', 'reason is longer than 500 characters');
  end if;

  -- Lock the cost pool of every lot taken, up front and in the fixed order (null lot first),
  -- before the first movement: two issues over the same lots can never wait in a circle.
  perform private.lock_cost_pools(
    p_product_id,
    array(select distinct a.lot_id
            from jsonb_to_recordset(v_alloc) as a(location_id uuid, lot_id uuid, qty integer))
  );

  for v_row in
    select a.location_id, a.lot_id, a.qty
      from jsonb_array_elements(v_alloc) with ordinality as e(value, ord)
      cross join lateral jsonb_to_record(e.value) as a(location_id uuid, lot_id uuid, qty integer)
     order by e.ord
  loop
    v_entered_qty := case when v_factor > 1 and v_row.qty % v_factor = 0 then v_row.qty / v_factor end;
    v_movement := private.apply_movement(
      p_product_id, v_row.location_id, v_row.lot_id, -v_row.qty, 'issue',
      case when v_override then v_reason end,
      'outbound_issue', p_issue_id,
      case when v_entered_qty is not null then v_uom end,
      v_entered_qty
    );

    if v_product.track_serial then
      select array_agg(s.id order by s.id) into v_serial_ids
        from public.serials s
       where s.product_id = p_product_id
         and s.serial_no = any (private.clean_serials(p_serials))
         and s.status = 'in_stock'
         and s.location_id = v_row.location_id
         and s.lot_id is not distinct from v_row.lot_id;
      update public.serials s
         set status = 'shipped', location_id = null
       where s.id = any (v_serial_ids);
      insert into public.serial_events (serial_id, event, from_location_id, movement_id, actor_id)
      select sid, 'shipped', v_row.location_id, v_movement.id, auth.uid()
        from unnest(v_serial_ids) as sid;
    end if;

    v_lines := v_lines || jsonb_build_object(
      'movement_id', v_movement.id, 'location_id', v_row.location_id, 'lot_id', v_row.lot_id,
      'qty', v_row.qty, 'balance_after', v_movement.balance_after
    );
  end loop;

  v_result := jsonb_build_object(
    'issue_id', p_issue_id, 'product_id', p_product_id, 'qty_ea', v_qty_ea,
    'override', v_override, 'allocations', v_lines
  );
  perform private.idem_finish(p_idempotency_key, v_result);
  return v_result;
end;
$$;
create or replace function public.transfer_stock(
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
  perform private.lock_cost_pools(p_product_id, array[p_lot_id]);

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
create or replace function public.adjust_stock(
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
    perform private.lock_cost_pools(p_product_id, array[p_lot_id]);
  end if;

  v_first := private.apply_movement(
    p_product_id, p_location_id, p_lot_id, p_qty_change, 'adjust', v_reason, 'adjustment', v_reference
  );
  if v_damaged_location is not null then
    v_second := private.apply_movement(
      p_product_id, v_damaged_location, p_lot_id, -p_qty_change, 'adjust', v_reason, 'adjustment', v_reference,
      p_at_pool_cost => true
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
-- revalue_cost_pool (admin with aal2 only)
-- value_change = qty * (new - old) when the old average was known. When the pool was unknown the
-- old value is whatever the ledger holds for the pool, so the ledger still adds up to qty * avg.
-- ---------------------------------------------------------------------------------------------
create function public.revalue_cost_pool(
  p_product_id uuid,
  p_lot_id uuid,
  p_new_avg numeric,
  p_reason text,
  p_idempotency_key uuid
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_reason text := nullif(btrim(p_reason), '');
  v_replay jsonb;
  v_product public.products%rowtype;
  v_pool public.cost_pools%rowtype;
  v_ledger numeric;
  v_value numeric;
  v_id uuid;
  v_result jsonb;
begin
  if auth.uid() is null or not (select private.is_admin()) then
    perform private.raise_error('FORBIDDEN', 'admin with MFA only');
  end if;

  v_replay := private.idem_begin(
    p_idempotency_key, 'revalue_cost_pool',
    jsonb_build_object('product_id', p_product_id, 'lot_id', p_lot_id, 'new_avg', p_new_avg, 'reason', v_reason)
  );
  if v_replay is not null then
    return v_replay;
  end if;

  if v_reason is null or char_length(v_reason) < 5 then
    perform private.raise_error('REASON_REQUIRED', 'a reason of at least 5 characters is required');
  end if;
  if char_length(v_reason) > 500 then
    perform private.raise_error('VALIDATION_FAILED', 'reason is longer than 500 characters');
  end if;
  perform private.check_cost(p_new_avg);

  select * into v_product from public.products where id = p_product_id;
  if not found then
    perform private.raise_error('NOT_FOUND', 'product');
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

  perform private.ensure_cost_pool(p_product_id, p_lot_id, 0);
  select * into v_pool
    from public.cost_pools cp
   where cp.product_id = p_product_id and cp.lot_id is not distinct from p_lot_id
     for update;

  if v_pool.avg_unit_cost is not null then
    v_value := round(v_pool.qty::numeric * (p_new_avg - v_pool.avg_unit_cost), 2);
  else
    select coalesce(sum(m.value_change), 0)
           + coalesce((select sum(r.value_change) from public.cost_revaluations r
                        where r.product_id = p_product_id and r.lot_id is not distinct from p_lot_id), 0)
      into v_ledger
      from public.stock_movements m
     where m.product_id = p_product_id and m.lot_id is not distinct from p_lot_id;
    v_value := round(v_pool.qty::numeric * p_new_avg, 2) - v_ledger;
  end if;

  insert into public.cost_revaluations (
    product_id, lot_id, old_avg, new_avg, qty_at_time, value_change, reason, actor_id
  ) values (
    p_product_id, p_lot_id, v_pool.avg_unit_cost, p_new_avg, v_pool.qty, v_value, v_reason, auth.uid()
  )
  returning id into v_id;

  update public.cost_pools cp
     set avg_unit_cost = p_new_avg, updated_at = now()
   where cp.id = v_pool.id;

  v_result := jsonb_build_object(
    'revaluation_id', v_id, 'product_id', p_product_id, 'lot_id', p_lot_id,
    'old_avg', v_pool.avg_unit_cost, 'new_avg', p_new_avg,
    'qty', v_pool.qty, 'value_change', v_value
  );
  perform private.idem_finish(p_idempotency_key, v_result);
  return v_result;
end;
$$;

-- ---------------------------------------------------------------------------------------------
-- Grants
-- ---------------------------------------------------------------------------------------------
revoke all on function public.receive_stock(uuid, uuid, uuid, integer, text, text, date, text, uuid, text[], boolean, numeric, text) from public, anon;
grant execute on function public.receive_stock(uuid, uuid, uuid, integer, text, text, date, text, uuid, text[], boolean, numeric, text) to authenticated;
revoke all on function public.revalue_cost_pool(uuid, uuid, numeric, text, uuid) from public, anon;
grant execute on function public.revalue_cost_pool(uuid, uuid, numeric, text, uuid) to authenticated;
