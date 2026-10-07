-- Phase 2 / A3: receiving against the brand owner invoice.
-- Every RPC is security definer with an empty search_path, checks the caller first, is idempotent
-- (docs/STANDARDS.md §5.6, §5.9) and returns jsonb.

-- ---------------------------------------------------------------------------------------------
-- create_inbound_receipt
-- ---------------------------------------------------------------------------------------------
create function public.create_inbound_receipt(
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

-- ---------------------------------------------------------------------------------------------
-- set_receipt_expected: replaces the expected lines (FR-41) while nothing was received yet.
-- Each line: {sku, qty, uom?, lot_no?, expiry_date?}. All or nothing, errors carry row numbers.
-- ---------------------------------------------------------------------------------------------
create function public.set_receipt_expected(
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

    begin
      insert into public.inbound_receipt_expected (receipt_id, product_id, expected_qty, lot_no, expiry_date)
      values (p_receipt_id, v_product.id, v_qty, v_lot, v_expiry);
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
-- receive_stock: one scanned line of a receipt. Quantity in p_uom (CS etc.), stock always in EA.
-- ---------------------------------------------------------------------------------------------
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
  p_generate_serials boolean default false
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
      'note', v_note, 'serials', p_serials, 'generate_serials', coalesce(p_generate_serials, false)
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

  v_movement := private.apply_movement(
    p_product_id, p_location_id, v_lot_id, v_qty_ea, 'receive', v_note,
    'inbound_receipt', p_receipt_id,
    case when v_uom is null or v_uom = upper(v_product.unit) then null else v_uom end,
    case when v_uom is null or v_uom = upper(v_product.unit) then null else p_qty end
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
    'serials', coalesce(to_jsonb(v_serials), '[]'::jsonb)
  );
  perform private.idem_finish(p_idempotency_key, v_result);
  return v_result;
end;
$$;

-- ---------------------------------------------------------------------------------------------
-- Reconciliation: expected lines against what was received, per (product, lot).
-- security invoker: RLS applies to the caller. close_inbound_receipt calls it as the owner.
-- Matching: a received lot matches the expected line with the same lot_no; otherwise the
-- product-level expected line (lot_no null) if there is one; otherwise it is "unexpected".
-- Status: bbd_mismatch (the lot matched but its BBD differs) > ok / short / over by quantity.
-- A receipt without any expected line has nothing to compare: its rows are ok.
-- ---------------------------------------------------------------------------------------------
create function private.receipt_reconciliation(p_receipt_id uuid)
returns table (
  product_id uuid,
  sku text,
  product_name text,
  lot_no text,
  expected_qty integer,
  received_qty integer,
  difference integer,
  expected_expiry date,
  received_expiry date,
  status text
)
language sql
stable
set search_path = ''
as $$
  with exp as (
    select e.id as exp_id, e.product_id, e.lot_no, e.expiry_date, e.expected_qty
      from public.inbound_receipt_expected e
     where e.receipt_id = p_receipt_id
  ),
  rec as (
    select m.product_id, l.lot_no, l.expiry_date, sum(m.qty_change)::integer as qty
      from public.stock_movements m
      left join public.lots l on l.id = m.lot_id
     where m.reference_type = 'inbound_receipt'
       and m.reference_id = p_receipt_id
       and m.movement_type = 'receive'
     group by m.product_id, l.lot_no, l.expiry_date
  ),
  matched as (
    select r.product_id, r.lot_no, r.expiry_date, r.qty,
           (select x.exp_id
              from exp x
             where x.product_id = r.product_id
               and (x.lot_no is not distinct from r.lot_no or x.lot_no is null)
             order by (x.lot_no is not distinct from r.lot_no) desc
             limit 1) as exp_id
      from rec r
  ),
  expected_rows as (
    select x.product_id, x.lot_no, x.expected_qty,
           coalesce(sum(m.qty), 0)::integer as received_qty,
           x.expiry_date as expected_expiry,
           min(m.expiry_date) as received_expiry,
           coalesce(bool_or(x.expiry_date is not null and m.expiry_date is distinct from x.expiry_date), false) as bbd_bad
      from exp x
      left join matched m on m.exp_id = x.exp_id
     group by x.exp_id, x.product_id, x.lot_no, x.expected_qty, x.expiry_date
  ),
  all_rows as (
    select er.product_id, er.lot_no, er.expected_qty, er.received_qty,
           er.received_qty - er.expected_qty as difference,
           er.expected_expiry, er.received_expiry,
           case
             when er.bbd_bad then 'bbd_mismatch'
             when er.received_qty = er.expected_qty then 'ok'
             when er.received_qty < er.expected_qty then 'short'
             else 'over'
           end as status
      from expected_rows er
    union all
    select m.product_id, m.lot_no, null::integer, m.qty, null::integer, null::date, m.expiry_date,
           case when exists (select 1 from exp) then 'unexpected' else 'ok' end
      from matched m
     where m.exp_id is null
  )
  select a.product_id, p.sku, p.name, a.lot_no, a.expected_qty, a.received_qty, a.difference,
         a.expected_expiry, a.received_expiry, a.status
    from all_rows a
    join public.products p on p.id = a.product_id
   order by p.sku, a.lot_no nulls first;
$$;

create function public.get_receipt_reconciliation(p_receipt_id uuid)
returns table (
  product_id uuid,
  sku text,
  product_name text,
  lot_no text,
  expected_qty integer,
  received_qty integer,
  difference integer,
  expected_expiry date,
  received_expiry date,
  status text
)
language plpgsql
stable
security invoker
set search_path = ''
as $$
begin
  if auth.uid() is null or not (select private.is_staff()) then
    perform private.raise_error('FORBIDDEN', 'staff only');
  end if;
  return query select * from private.receipt_reconciliation(p_receipt_id);
end;
$$;

-- ---------------------------------------------------------------------------------------------
-- close_inbound_receipt
-- ---------------------------------------------------------------------------------------------
create function public.close_inbound_receipt(
  p_receipt_id uuid,
  p_discrepancy_note text,
  p_idempotency_key uuid
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_receipt public.inbound_receipts%rowtype;
  v_note text := nullif(btrim(p_discrepancy_note), '');
  v_replay jsonb;
  v_has_expected boolean;
  v_differs boolean;
  v_result jsonb;
begin
  if auth.uid() is null or not (select private.is_staff()) then
    perform private.raise_error('FORBIDDEN', 'staff only');
  end if;

  v_replay := private.idem_begin(
    p_idempotency_key, 'close_inbound_receipt',
    jsonb_build_object('receipt_id', p_receipt_id, 'discrepancy_note', v_note)
  );
  if v_replay is not null then
    return v_replay;
  end if;

  select * into v_receipt from public.inbound_receipts where id = p_receipt_id for update;
  if not found then
    perform private.raise_error('NOT_FOUND', 'receipt');
  end if;
  if v_receipt.status <> 'open' then
    perform private.raise_error('RECEIPT_CLOSED', v_receipt.receipt_no);
  end if;

  if not exists (
    select 1 from public.stock_movements m
     where m.reference_type = 'inbound_receipt' and m.reference_id = p_receipt_id
       and m.movement_type = 'receive'
  ) then
    perform private.raise_error('RECEIPT_EMPTY', v_receipt.receipt_no);
  end if;

  v_has_expected := exists (select 1 from public.inbound_receipt_expected e where e.receipt_id = p_receipt_id);
  v_differs := v_has_expected
    and exists (select 1 from private.receipt_reconciliation(p_receipt_id) r where r.status <> 'ok');

  if v_differs and (v_note is null or char_length(v_note) < 5) then
    perform private.raise_error('DISCREPANCY_NOTE_REQUIRED', v_receipt.receipt_no);
  end if;
  if char_length(v_note) > 1000 then
    perform private.raise_error('VALIDATION_FAILED', 'note is longer than 1000 characters');
  end if;

  update public.inbound_receipts
     set status = 'closed', discrepancy_note = v_note, closed_by = auth.uid(), closed_at = now()
   where id = p_receipt_id;

  v_result := jsonb_build_object('receipt_id', p_receipt_id, 'receipt_no', v_receipt.receipt_no, 'differences', v_differs);
  perform private.idem_finish(p_idempotency_key, v_result);
  return v_result;
end;
$$;

-- ---------------------------------------------------------------------------------------------
-- Grants: authenticated may call the public RPCs; each one re-checks the caller itself.
-- ---------------------------------------------------------------------------------------------
revoke all on function public.create_inbound_receipt(uuid, uuid, text, text, date, text, uuid) from public, anon;
revoke all on function public.set_receipt_expected(uuid, jsonb, uuid) from public, anon;
revoke all on function public.receive_stock(uuid, uuid, uuid, integer, text, text, date, text, uuid, text[], boolean) from public, anon;
revoke all on function public.get_receipt_reconciliation(uuid) from public, anon;
revoke all on function public.close_inbound_receipt(uuid, text, uuid) from public, anon;
grant execute on function public.create_inbound_receipt(uuid, uuid, text, text, date, text, uuid) to authenticated;
grant execute on function public.set_receipt_expected(uuid, jsonb, uuid) to authenticated;
grant execute on function public.receive_stock(uuid, uuid, uuid, integer, text, text, date, text, uuid, text[], boolean) to authenticated;
grant execute on function public.get_receipt_reconciliation(uuid) to authenticated;
grant execute on function public.close_inbound_receipt(uuid, text, uuid) to authenticated;

-- Invoker function called by get_receipt_reconciliation, so the caller needs execute on it.
revoke all on function private.receipt_reconciliation(uuid) from public, anon;
grant execute on function private.receipt_reconciliation(uuid) to authenticated;
