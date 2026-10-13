-- quick_receive supports serial products: p_serials (manufacturer numbers) or
-- p_generate_serials (the system makes S-XXXXXXXX numbers), passed to receive_stock, which
-- behaves exactly as on the invoice receipt. The returned jsonb carries 'serials' like
-- receive_stock does. A serial product with neither argument still raises SERIAL_REQUIRED.

drop function public.quick_receive(uuid, uuid, uuid, integer, text, text, date, numeric, uuid, text);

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
  p_cost_uom text default null,
  p_serials text[] default null,
  p_generate_serials boolean default false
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
      'expiry_date', p_expiry_date, 'unit_cost', p_unit_cost, 'cost_uom', upper(nullif(btrim(p_cost_uom), '')),
      'serials', p_serials, 'generate_serials', coalesce(p_generate_serials, false)
    )
  );
  if v_replay is not null then
    return v_replay;
  end if;

  select * into v_product from public.products where id = p_product_id;
  if not found then
    perform private.raise_error('NOT_FOUND', 'product');
  end if;
  -- A serial product needs its serial numbers (or generate_serials); receive_stock checks that
  -- with the same rules as the invoice receipt (SERIAL_REQUIRED, SERIAL_COUNT_MISMATCH,
  -- SERIAL_EXISTS, SERIAL_NOT_ALLOWED for a product that is not serial-tracked).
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
    p_serials, coalesce(p_generate_serials, false), p_unit_cost, p_cost_uom
  );

  insert into public.user_preferences (user_id, last_warehouse_id)
  values (auth.uid(), p_warehouse_id)
  on conflict (user_id) do update set last_warehouse_id = excluded.last_warehouse_id, updated_at = now();

  v_line := v_line || jsonb_build_object('receipt_no', (select r.receipt_no from public.inbound_receipts r where r.id = v_receipt));
  perform private.idem_finish(p_idempotency_key, v_line);
  return v_line;
end;
$$;

revoke all on function public.quick_receive(uuid, uuid, uuid, integer, text, text, date, numeric, uuid, text, text[], boolean) from public, anon;
grant execute on function public.quick_receive(uuid, uuid, uuid, integer, text, text, date, numeric, uuid, text, text[], boolean) to authenticated;


-- undo_quick_receive: refuses a line that created serial numbers (see the comment inside).
create or replace function public.undo_quick_receive(p_movement_id bigint, p_idempotency_key uuid)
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

  -- A serial line cannot be taken back with a plain reversal (the serial numbers would stay
  -- in stock); it needs a stock adjustment that names the serials.
  if exists (select 1 from public.serial_events e where e.movement_id = p_movement_id) then
    perform private.raise_error('UNDO_NOT_ALLOWED', 'serial lines need an adjustment with serial numbers');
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
