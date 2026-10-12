-- Phase 4 / A2: receiving goods back (refused by the buyer, returned by the carrier, damaged on
-- the way). Good units go to a storage or receiving location of the warehouse (RECEIVING by
-- default), damaged units to its DAMAGED location. The movement 'return' carries the price of the
-- order line, so its revenue is negative and the sales reports stay correct.

create function public.receive_return(
  p_customer_id uuid,
  p_warehouse_id uuid,
  p_order_id uuid,
  p_reason text,
  p_carrier_tracking_no text,
  p_note text,
  p_items jsonb,
  p_idempotency_key uuid
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  c_uuid constant text := '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$';
  v_tracking text := nullif(btrim(p_carrier_tracking_no), '');
  v_note text := nullif(btrim(p_note), '');
  v_replay jsonb;
  v_customer public.customers%rowtype;
  v_warehouse public.warehouses%rowtype;
  v_order public.orders%rowtype;
  v_receiving uuid;
  v_damaged uuid;
  v_return_id uuid := gen_random_uuid();
  v_return_no text;
  v_element jsonb;
  v_index integer;
  v_text text;
  v_work jsonb := '[]'::jsonb;
  v_row record;
  v_product public.products%rowtype;
  v_oitem public.order_items%rowtype;
  v_location public.locations%rowtype;
  v_lot_id uuid;
  v_qty integer;
  v_condition text;
  v_serials text[];
  v_serial_ids uuid[];
  v_serial_lots uuid[];
  v_bad text;
  v_movement public.stock_movements%rowtype;
  v_target uuid;
  v_units integer := 0;
  v_result jsonb;
begin
  if auth.uid() is null or not (select private.is_staff()) then
    perform private.raise_error('FORBIDDEN', 'staff only');
  end if;

  v_replay := private.idem_begin(
    p_idempotency_key, 'receive_return',
    jsonb_build_object(
      'customer_id', p_customer_id, 'warehouse_id', p_warehouse_id, 'order_id', p_order_id,
      'reason', p_reason, 'tracking_no', v_tracking, 'note', v_note, 'items', p_items
    )
  );
  if v_replay is not null then
    return v_replay;
  end if;

  if p_reason is null or p_reason not in ('rts_undeliverable', 'customer_return', 'damaged_in_transit', 'other') then
    perform private.raise_error('VALIDATION_FAILED', 'reason');
  end if;
  if char_length(v_tracking) > 60 or char_length(v_note) > 1000 then
    perform private.raise_error('VALIDATION_FAILED', 'tracking number or note is too long');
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

  select l.id into v_receiving from public.locations l
   where l.warehouse_id = p_warehouse_id and l.kind = 'receiving' and l.is_active;
  select l.id into v_damaged from public.locations l
   where l.warehouse_id = p_warehouse_id and l.kind = 'damaged' and l.is_active;
  if v_receiving is null or v_damaged is null then
    perform private.raise_error('NOT_FOUND', 'receiving or damaged location');
  end if;

  if p_order_id is not null then
    select * into v_order from public.orders where id = p_order_id for update;
    if not found then
      perform private.raise_error('NOT_FOUND', 'order');
    end if;
    if v_order.customer_id <> p_customer_id then
      perform private.raise_error('WRONG_CUSTOMER', v_order.order_no);
    end if;
    if v_order.warehouse_id <> p_warehouse_id then
      perform private.raise_error('WRONG_WAREHOUSE', v_warehouse.code);
    end if;
    if v_order.status <> 'shipped' then
      perform private.raise_error('ORDER_NOT_SHIPPED', v_order.order_no);
    end if;
  end if;

  if p_items is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) not between 1 and 200 then
    perform private.raise_error('VALIDATION_FAILED', 'a return has 1 to 200 lines');
  end if;

  -- Check the shape of every line before using any value (the browser is not trusted).
  for v_element, v_index in
    select e.value, e.ordinality::integer from jsonb_array_elements(p_items) with ordinality as e(value, ordinality)
  loop
    if jsonb_typeof(v_element) <> 'object' then
      perform private.raise_error('VALIDATION_FAILED', 'line ' || v_index || ': not an object');
    end if;
    v_text := v_element ->> 'product_id';
    if v_text is null or v_text !~ c_uuid then
      perform private.raise_error('VALIDATION_FAILED', 'line ' || v_index || ': product_id');
    end if;
    v_text := v_element ->> 'lot_id';
    if v_text is not null and v_text !~ c_uuid then
      perform private.raise_error('VALIDATION_FAILED', 'line ' || v_index || ': lot_id');
    end if;
    v_text := v_element ->> 'location_id';
    if v_text is not null and v_text !~ c_uuid then
      perform private.raise_error('VALIDATION_FAILED', 'line ' || v_index || ': location_id');
    end if;
    if coalesce(v_element ->> 'condition', '') not in ('good', 'damaged') then
      perform private.raise_error('VALIDATION_FAILED', 'line ' || v_index || ': condition');
    end if;
    v_text := v_element ->> 'qty';
    if v_text is not null and (v_text !~ '^[0-9]{1,7}$' or v_text::bigint < 1) then
      perform private.raise_error('VALIDATION_FAILED', 'line ' || v_index || ': qty');
    end if;
    if v_element -> 'serials' is not null and jsonb_typeof(v_element -> 'serials') <> 'array' then
      perform private.raise_error('VALIDATION_FAILED', 'line ' || v_index || ': serials');
    end if;
    -- The work list is sorted so stock rows are always locked in the same order.
    v_work := v_work || jsonb_build_object(
      'index', v_index,
      'product_id', v_element ->> 'product_id',
      'lot_id', v_element ->> 'lot_id',
      'location_id', v_element ->> 'location_id'
    );
  end loop;

  v_return_no := private.next_document_no('RT');
  insert into public.returns (id, return_no, customer_id, warehouse_id, order_id, reason, carrier_tracking_no, note, received_by)
  values (v_return_id, v_return_no, p_customer_id, p_warehouse_id, p_order_id, p_reason, v_tracking, v_note, auth.uid());

  for v_row in
    select (w ->> 'index')::integer as idx,
           (w ->> 'product_id')::uuid as product_id,
           (w ->> 'lot_id')::uuid as lot_id
      from jsonb_array_elements(v_work) as w
     order by (w ->> 'product_id')::uuid, (w ->> 'lot_id')::uuid nulls first, (w ->> 'index')::integer
  loop
    v_element := (p_items -> (v_row.idx - 1));
    v_condition := v_element ->> 'condition';

    select * into v_product from public.products where id = v_row.product_id;
    if not found then
      perform private.raise_error('NOT_FOUND', 'product on line ' || v_row.idx);
    end if;
    if v_product.customer_id <> p_customer_id then
      perform private.raise_error('WRONG_CUSTOMER', v_product.sku);
    end if;

    -- The quantity: the number of serials for a serial product, else the number given (in the
    -- unit given, converted to EA).
    v_serials := null;
    v_serial_ids := null;
    v_lot_id := v_row.lot_id;
    if v_product.track_serial then
      if v_element -> 'serials' is null or jsonb_typeof(v_element -> 'serials') <> 'array' then
        perform private.raise_error('SERIAL_REQUIRED', v_product.sku);
      end if;
      v_serials := private.clean_serials(array(select jsonb_array_elements_text(v_element -> 'serials')));
      if cardinality(v_serials) = 0 then
        perform private.raise_error('SERIAL_REQUIRED', v_product.sku);
      end if;
      v_qty := cardinality(v_serials);
    else
      if v_element -> 'serials' is not null and jsonb_array_length(v_element -> 'serials') > 0 then
        perform private.raise_error('SERIAL_NOT_ALLOWED', v_product.sku);
      end if;
      if v_element ->> 'qty' is null then
        perform private.raise_error('VALIDATION_FAILED', 'line ' || v_row.idx || ': qty');
      end if;
      v_qty := private.to_base_qty(v_product.id, nullif(upper(btrim(v_element ->> 'uom')), ''), (v_element ->> 'qty')::integer);
    end if;

    if p_order_id is not null then
      select * into v_oitem from public.order_items where order_id = p_order_id and product_id = v_product.id for update;
      if not found then
        perform private.raise_error('RETURN_PRODUCT_NOT_IN_ORDER', v_product.sku);
      end if;
      if v_oitem.returned_qty + v_qty > v_oitem.picked_qty then
        perform private.raise_error(
          'RETURN_EXCEEDS_SHIPPED',
          format('%s shipped %s, already returned %s, returning %s', v_product.sku, v_oitem.picked_qty, v_oitem.returned_qty, v_qty)
        );
      end if;
    else
      v_oitem := null;
    end if;

    -- Serial products: every serial must have been shipped (to this order, when one is given), and
    -- they must all come from one lot.
    if v_product.track_serial then
      perform 1 from public.serials s
       where s.product_id = v_product.id and s.serial_no = any (v_serials)
       order by s.id for update;
      select string_agg(x.s, ', ' order by x.s) into v_bad
        from (
          select e.s from unnest(v_serials) as e(s)
           where not exists (
             select 1 from public.serials s
              where s.product_id = v_product.id and s.serial_no = e.s and s.status = 'shipped'
           )
           order by e.s limit 20
        ) x;
      if v_bad is not null then
        perform private.raise_error('SERIAL_NOT_SHIPPED', v_bad);
      end if;
      if p_order_id is not null then
        select string_agg(x.s, ', ' order by x.s) into v_bad
          from (
            select e.s from unnest(v_serials) as e(s)
              join public.serials s on s.product_id = v_product.id and s.serial_no = e.s
             where s.order_id is distinct from p_order_id
             order by e.s limit 20
          ) x;
        if v_bad is not null then
          perform private.raise_error('SERIAL_NOT_IN_ORDER', v_bad);
        end if;
      end if;
      select array_agg(s.id order by s.id), array_agg(distinct s.lot_id)
        into v_serial_ids, v_serial_lots
        from public.serials s where s.product_id = v_product.id and s.serial_no = any (v_serials);
      if cardinality(v_serial_lots) > 1 then
        perform private.raise_error('VALIDATION_FAILED', 'serials of one line must come from one lot');
      end if;
      v_lot_id := v_serial_lots[1];
    end if;

    -- Where it goes.
    if v_condition = 'damaged' then
      v_target := v_damaged;
    elsif v_element ->> 'location_id' is null then
      v_target := v_receiving;
    else
      v_target := (v_element ->> 'location_id')::uuid;
      select * into v_location from public.locations where id = v_target;
      if not found then
        perform private.raise_error('NOT_FOUND', 'location');
      end if;
      if v_location.warehouse_id <> p_warehouse_id then
        perform private.raise_error('WRONG_WAREHOUSE', v_location.code);
      end if;
      if v_location.kind not in ('storage', 'receiving') then
        perform private.raise_error('INVALID_LOCATION_KIND', v_location.code);
      end if;
    end if;

    perform private.lock_stock_levels(v_product.id, v_lot_id, array[v_target]);
    perform private.lock_cost_pools(v_product.id, array[v_lot_id]);
    v_movement := private.apply_movement(
      v_product.id, v_target, v_lot_id, v_qty, 'return', p_reason, 'return', v_return_id,
      p_unit_price => v_oitem.unit_price
    );

    insert into public.return_items (return_id, product_id, lot_id, qty, condition, location_id, movement_id, unit_price)
    values (v_return_id, v_product.id, v_lot_id, v_qty, v_condition, v_target, v_movement.id, v_oitem.unit_price);

    if v_serial_ids is not null then
      -- Back in stock (a damaged unit stays in_stock inside the DAMAGED location, like a damaged
      -- adjustment: the in_stock count of every location equals its on_hand).
      update public.serials
         set status = 'in_stock', location_id = v_target, order_id = null
       where id = any (v_serial_ids);
      insert into public.serial_events (serial_id, event, to_location_id, movement_id, order_id, actor_id)
      select sid, 'returned', v_target, v_movement.id, p_order_id, auth.uid() from unnest(v_serial_ids) as sid;
    end if;

    if p_order_id is not null then
      update public.order_items set returned_qty = returned_qty + v_qty where id = v_oitem.id;
    end if;
    v_units := v_units + v_qty;
  end loop;

  if p_order_id is not null then
    update public.orders set returned_qty = returned_qty + v_units where id = p_order_id;
  end if;

  v_result := jsonb_build_object('id', v_return_id, 'return_no', v_return_no, 'units', v_units);
  perform private.idem_finish(p_idempotency_key, v_result);
  return v_result;
end;
$$;

revoke execute on function public.receive_return(uuid, uuid, uuid, text, text, text, jsonb, uuid) from public, anon;
grant execute on function public.receive_return(uuid, uuid, uuid, text, text, text, jsonb, uuid) to authenticated;
