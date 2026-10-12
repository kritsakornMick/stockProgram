-- Phase 4 / A2: picking, packing, shipping and cancelling. Status changes happen only here, and
-- every one goes through private.assert_transition. Stock leaves the shelf at pick time from the
-- exact location and lot that was scanned (movement 'pick', carrying the order line price).

-- ---------------------------------------------------------------------------------------------
-- pick_item
-- ---------------------------------------------------------------------------------------------
create function public.pick_item(
  p_order_item_id uuid,
  p_location_id uuid,
  p_lot_id uuid,
  p_qty integer,
  p_idempotency_key uuid,
  p_override_reason text default null,
  p_serials text[] default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_today date := (now() at time zone 'Asia/Bangkok')::date;
  v_reason text := nullif(btrim(p_override_reason), '');
  v_replay jsonb;
  v_item public.order_items%rowtype;
  v_order public.orders%rowtype;
  v_product public.products%rowtype;
  v_location public.locations%rowtype;
  v_lot public.lots%rowtype;
  v_first_lot uuid;
  v_expired boolean := false;
  v_differs boolean := false;
  v_override boolean;
  v_serials text[];
  v_serial_ids uuid[];
  v_movement public.stock_movements%rowtype;
  v_pick_id uuid;
  v_picked integer;
  v_result jsonb;
begin
  if auth.uid() is null or not (select private.is_staff()) then
    perform private.raise_error('FORBIDDEN', 'staff only');
  end if;

  v_replay := private.idem_begin(
    p_idempotency_key, 'pick_item',
    jsonb_build_object(
      'order_item_id', p_order_item_id, 'location_id', p_location_id, 'lot_id', p_lot_id,
      'qty', p_qty, 'override_reason', v_reason, 'serials', p_serials
    )
  );
  if v_replay is not null then
    return v_replay;
  end if;

  select oi.* into v_item from public.order_items oi where oi.id = p_order_item_id;
  if not found then
    perform private.raise_error('NOT_FOUND', 'order line');
  end if;
  -- The order row serialises everything that happens to one order (pick, pack, cancel).
  select * into v_order from public.orders where id = v_item.order_id for update;
  select oi.* into v_item from public.order_items oi where oi.id = p_order_item_id for update;
  if v_order.status not in ('pending', 'picking') then
    perform private.raise_error('INVALID_STATUS_TRANSITION', v_order.status::text || ' to picking');
  end if;

  if p_qty is null or p_qty < 1 or p_qty > 1000000 then
    perform private.raise_error('INVALID_QUANTITY', 'quantity must be between 1 and 1000000');
  end if;
  if char_length(v_reason) > 500 then
    perform private.raise_error('VALIDATION_FAILED', 'reason is longer than 500 characters');
  end if;
  if p_qty > v_item.qty - v_item.picked_qty then
    perform private.raise_error('OVER_PICK', format('remaining %s, picking %s', v_item.qty - v_item.picked_qty, p_qty));
  end if;

  select * into v_product from public.products where id = v_item.product_id;
  if v_product.track_lots and p_lot_id is null then
    perform private.raise_error('LOT_REQUIRED', v_product.sku);
  elsif not v_product.track_lots and p_lot_id is not null then
    perform private.raise_error('LOT_NOT_ALLOWED', v_product.sku);
  end if;
  perform private.check_serial_mode(v_product.track_serial, v_product.sku, p_serials, false);
  if v_product.track_serial then
    v_serials := private.clean_serials(p_serials);
    if cardinality(v_serials) <> p_qty then
      perform private.raise_error('SERIAL_COUNT_MISMATCH', format('quantity %s but %s serial numbers', p_qty, cardinality(v_serials)));
    end if;
  end if;

  select * into v_location from public.locations where id = p_location_id;
  if not found then
    perform private.raise_error('NOT_FOUND', 'location');
  end if;
  if v_location.warehouse_id <> v_order.warehouse_id then
    perform private.raise_error('WRONG_WAREHOUSE', v_location.code);
  end if;
  if v_location.kind not in ('storage', 'receiving') then
    perform private.raise_error('INVALID_LOCATION_KIND', v_location.code);
  end if;

  if p_lot_id is not null then
    select * into v_lot from public.lots where id = p_lot_id and product_id = v_item.product_id;
    if not found then
      perform private.raise_error('LOT_NOT_FOUND', v_product.sku);
    end if;
    v_expired := v_lot.expiry_date is not null and v_lot.expiry_date < v_today;
  end if;

  -- An expired lot is never picked, except by an admin with a verified second step and a reason.
  if v_expired and not (coalesce((select private.is_admin()), false) and coalesce(char_length(v_reason), 0) >= 5) then
    perform private.raise_error('LOT_EXPIRED', v_lot.lot_no);
  end if;

  -- FEFO: the lot with the nearest best-before date that still has stock in this warehouse. Any
  -- other lot needs a reason.
  if v_product.track_lots then
    select sl.lot_id into v_first_lot
      from public.stock_levels sl
      join public.locations loc on loc.id = sl.location_id
      join public.lots l on l.id = sl.lot_id
     where sl.product_id = v_item.product_id
       and sl.on_hand > 0
       and loc.warehouse_id = v_order.warehouse_id
       and loc.kind in ('storage', 'receiving')
       and (l.expiry_date is null or l.expiry_date >= v_today)
     order by l.expiry_date asc nulls last, l.lot_no, sl.lot_id
     limit 1;
    v_differs := p_lot_id is distinct from v_first_lot;
  end if;
  if v_differs and (v_reason is null or char_length(v_reason) < 5) then
    perform private.raise_error('FEFO_OVERRIDE_REASON_REQUIRED', v_product.sku);
  end if;
  v_override := v_differs or v_expired;

  if v_product.track_serial then
    select array_agg(s.id order by s.id) into v_serial_ids
      from private.serials_require_in_stock(v_item.product_id, v_serials, p_location_id, p_lot_id, true) s;
  end if;

  v_movement := private.apply_movement(
    v_item.product_id, p_location_id, p_lot_id, -p_qty, 'pick',
    case when v_override then v_reason end,
    'order', v_order.id,
    p_unit_price => v_item.unit_price
  );

  insert into public.order_picks (order_item_id, location_id, lot_id, qty, movement_id, picked_by, override_reason)
  values (v_item.id, p_location_id, p_lot_id, p_qty, v_movement.id, auth.uid(), case when v_override then v_reason end)
  returning id into v_pick_id;

  update public.order_items set picked_qty = picked_qty + p_qty where id = v_item.id
  returning picked_qty into v_picked;

  if v_order.status = 'pending' then
    perform private.assert_transition(v_order.status, 'picking');
    update public.orders set status = 'picking', picking_started_at = now() where id = v_order.id;
  end if;

  if v_product.track_serial then
    update public.serials set status = 'picked', location_id = null, order_id = v_order.id where id = any (v_serial_ids);
    insert into public.order_pick_serials (order_pick_id, serial_id)
    select v_pick_id, sid from unnest(v_serial_ids) as sid;
    insert into public.serial_events (serial_id, event, from_location_id, movement_id, order_id, actor_id)
    select sid, 'picked', p_location_id, v_movement.id, v_order.id, auth.uid() from unnest(v_serial_ids) as sid;
  end if;

  v_result := jsonb_build_object(
    'pick_id', v_pick_id,
    'order_id', v_order.id,
    'movement_id', v_movement.id,
    'balance_after', v_movement.balance_after,
    'picked_qty', v_picked,
    'remaining', v_item.qty - v_picked,
    'override', v_override,
    'revenue', v_movement.revenue
  );
  perform private.idem_finish(p_idempotency_key, v_result);
  return v_result;
end;
$$;

-- ---------------------------------------------------------------------------------------------
-- unpick_item: puts one pick back at its ORIGINAL location (only while the order is picking)
-- ---------------------------------------------------------------------------------------------
create function public.unpick_item(p_pick_id uuid, p_idempotency_key uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_replay jsonb;
  v_pick public.order_picks%rowtype;
  v_item public.order_items%rowtype;
  v_order public.orders%rowtype;
  v_movement public.stock_movements%rowtype;
  v_serial_ids uuid[];
  v_picked_total integer;
  v_result jsonb;
begin
  if auth.uid() is null or not (select private.is_staff()) then
    perform private.raise_error('FORBIDDEN', 'staff only');
  end if;

  v_replay := private.idem_begin(p_idempotency_key, 'unpick_item', jsonb_build_object('pick_id', p_pick_id));
  if v_replay is not null then
    return v_replay;
  end if;

  select * into v_pick from public.order_picks where id = p_pick_id;
  if not found then
    perform private.raise_error('NOT_FOUND', 'pick');
  end if;
  select oi.* into v_item from public.order_items oi where oi.id = v_pick.order_item_id;
  select * into v_order from public.orders where id = v_item.order_id for update;
  select * into v_pick from public.order_picks where id = p_pick_id for update;
  select oi.* into v_item from public.order_items oi where oi.id = v_pick.order_item_id for update;

  if v_order.status <> 'picking' then
    perform private.raise_error('INVALID_STATUS_TRANSITION', v_order.status::text || ' to picking');
  end if;
  if v_pick.reversed then
    perform private.raise_error('PICK_ALREADY_REVERSED', p_pick_id::text);
  end if;

  v_movement := private.apply_movement(
    v_item.product_id, v_pick.location_id, v_pick.lot_id, v_pick.qty, 'unpick',
    'unpick', 'order', v_order.id,
    p_unit_price => v_item.unit_price
  );

  update public.order_picks
     set reversed = true, reversed_at = now(), reversed_by = auth.uid(), unpick_movement_id = v_movement.id
   where id = v_pick.id;
  update public.order_items set picked_qty = picked_qty - v_pick.qty where id = v_item.id;

  select array_agg(ops.serial_id order by ops.serial_id) into v_serial_ids
    from public.order_pick_serials ops where ops.order_pick_id = v_pick.id;
  if v_serial_ids is not null then
    update public.serials
       set status = 'in_stock', location_id = v_pick.location_id, order_id = null
     where id = any (v_serial_ids);
    insert into public.serial_events (serial_id, event, to_location_id, movement_id, order_id, actor_id)
    select sid, 'unpicked', v_pick.location_id, v_movement.id, v_order.id, auth.uid() from unnest(v_serial_ids) as sid;
  end if;

  -- Nothing picked any more: the order waits to be picked again.
  select coalesce(sum(oi.picked_qty), 0) into v_picked_total from public.order_items oi where oi.order_id = v_order.id;
  if v_picked_total = 0 then
    perform private.assert_transition(v_order.status, 'pending');
    update public.orders set status = 'pending', picking_started_at = null where id = v_order.id;
  end if;

  v_result := jsonb_build_object(
    'pick_id', v_pick.id,
    'order_id', v_order.id,
    'movement_id', v_movement.id,
    'balance_after', v_movement.balance_after,
    'order_status', case when v_picked_total = 0 then 'pending' else 'picking' end
  );
  perform private.idem_finish(p_idempotency_key, v_result);
  return v_result;
end;
$$;

-- ---------------------------------------------------------------------------------------------
-- mark_packed: every line fully picked
-- ---------------------------------------------------------------------------------------------
create function public.mark_packed(p_order_id uuid, p_idempotency_key uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_replay jsonb;
  v_order public.orders%rowtype;
  v_missing text;
  v_result jsonb;
begin
  if auth.uid() is null or not (select private.is_staff()) then
    perform private.raise_error('FORBIDDEN', 'staff only');
  end if;

  v_replay := private.idem_begin(p_idempotency_key, 'mark_packed', jsonb_build_object('order_id', p_order_id));
  if v_replay is not null then
    return v_replay;
  end if;

  select * into v_order from public.orders where id = p_order_id for update;
  if not found then
    perform private.raise_error('NOT_FOUND', 'order');
  end if;
  perform private.assert_transition(v_order.status, 'packed');

  select string_agg(p.sku || ' ' || (oi.qty - oi.picked_qty), ', ' order by p.sku) into v_missing
    from public.order_items oi
    join public.products p on p.id = oi.product_id
   where oi.order_id = p_order_id and oi.picked_qty < oi.qty;
  if v_missing is not null then
    perform private.raise_error('PICK_INCOMPLETE', v_missing);
  end if;

  update public.orders
     set status = 'packed', packed_at = now(), packed_by = auth.uid()
   where id = p_order_id;

  v_result := jsonb_build_object('order_id', p_order_id, 'status', 'packed');
  perform private.idem_finish(p_idempotency_key, v_result);
  return v_result;
end;
$$;

-- ---------------------------------------------------------------------------------------------
-- mark_shipped: carrier and tracking number; the picked serials become shipped
-- ---------------------------------------------------------------------------------------------
create function public.mark_shipped(
  p_order_id uuid,
  p_carrier text,
  p_carrier_other text,
  p_carrier_tracking_no text,
  p_idempotency_key uuid
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_carrier text := upper(nullif(btrim(p_carrier), ''));
  v_other text := nullif(btrim(p_carrier_other), '');
  v_tracking text := upper(nullif(btrim(p_carrier_tracking_no), ''));
  v_replay jsonb;
  v_order public.orders%rowtype;
  v_result jsonb;
begin
  if auth.uid() is null or not (select private.is_staff()) then
    perform private.raise_error('FORBIDDEN', 'staff only');
  end if;

  v_replay := private.idem_begin(
    p_idempotency_key, 'mark_shipped',
    jsonb_build_object('order_id', p_order_id, 'carrier', v_carrier, 'carrier_other', v_other, 'tracking_no', v_tracking)
  );
  if v_replay is not null then
    return v_replay;
  end if;

  if v_carrier is null or not private.is_carrier_code(v_carrier) then
    perform private.raise_error('CARRIER_REQUIRED', 'carrier');
  end if;
  if v_carrier = 'OTHER' and (v_other is null or char_length(v_other) > 100) then
    perform private.raise_error('CARRIER_REQUIRED', 'carrier name');
  end if;
  if v_carrier <> 'OTHER' then
    v_other := null;
  end if;
  -- A tracking number is letters, digits and dashes only: it goes into a carrier's tracking link.
  if v_tracking is null then
    if v_carrier <> 'OWN' then
      perform private.raise_error('CARRIER_REQUIRED', 'tracking number');
    end if;
  elsif v_tracking !~ '^[A-Z0-9-]{3,40}$' then
    perform private.raise_error('CARRIER_REQUIRED', 'tracking number');
  end if;

  select * into v_order from public.orders where id = p_order_id for update;
  if not found then
    perform private.raise_error('NOT_FOUND', 'order');
  end if;
  perform private.assert_transition(v_order.status, 'shipped');

  update public.orders
     set status = 'shipped', shipped_at = now(), shipped_by = auth.uid(),
         carrier = v_carrier, carrier_other = v_other, carrier_tracking_no = v_tracking
   where id = p_order_id;

  -- The serials that were picked for this order leave with it.
  with leaving as (
    select ops.serial_id, op.movement_id
      from public.order_pick_serials ops
      join public.order_picks op on op.id = ops.order_pick_id
      join public.order_items oi on oi.id = op.order_item_id
     where oi.order_id = p_order_id and not op.reversed
  ), moved as (
    update public.serials s set status = 'shipped'
      from leaving l
     where s.id = l.serial_id
    returning s.id
  )
  insert into public.serial_events (serial_id, event, movement_id, order_id, actor_id)
  select l.serial_id, 'shipped', l.movement_id, p_order_id, auth.uid()
    from leaving l
    join moved m on m.id = l.serial_id;

  v_result := jsonb_build_object('order_id', p_order_id, 'status', 'shipped', 'carrier', v_carrier, 'carrier_tracking_no', v_tracking);
  perform private.idem_finish(p_idempotency_key, v_result);
  return v_result;
end;
$$;

-- ---------------------------------------------------------------------------------------------
-- cancel_order: from pending (releases the reservation) or picking (the picked units go back into
-- the RECEIVING location of the warehouse, to be put away later with a move)
-- ---------------------------------------------------------------------------------------------
create function public.cancel_order(p_order_id uuid, p_reason text, p_idempotency_key uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_reason text := nullif(btrim(p_reason), '');
  v_replay jsonb;
  v_order public.orders%rowtype;
  v_receiving uuid;
  v_pick record;
  v_movement public.stock_movements%rowtype;
  v_serial_ids uuid[];
  v_returned integer := 0;
  v_result jsonb;
begin
  if auth.uid() is null or not (select private.is_staff()) then
    perform private.raise_error('FORBIDDEN', 'staff only');
  end if;

  v_replay := private.idem_begin(
    p_idempotency_key, 'cancel_order', jsonb_build_object('order_id', p_order_id, 'reason', v_reason)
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

  select * into v_order from public.orders where id = p_order_id for update;
  if not found then
    perform private.raise_error('NOT_FOUND', 'order');
  end if;
  perform private.assert_transition(v_order.status, 'cancelled');

  if v_order.status = 'picking' then
    select l.id into v_receiving
      from public.locations l
     where l.warehouse_id = v_order.warehouse_id and l.kind = 'receiving' and l.is_active;
    if v_receiving is null then
      perform private.raise_error('NOT_FOUND', 'receiving location');
    end if;

    -- Lock the stock rows of the receiving location and the cost pools first, in one fixed order
    -- (product, then lot), so two cancellations can never wait on each other in a circle.
    for v_pick in
      select oi.product_id, op.lot_id
        from public.order_picks op
        join public.order_items oi on oi.id = op.order_item_id
       where oi.order_id = p_order_id and not op.reversed
       group by oi.product_id, op.lot_id
       order by oi.product_id, op.lot_id nulls first
    loop
      perform private.lock_stock_levels(v_pick.product_id, v_pick.lot_id, array[v_receiving]);
      perform private.lock_cost_pools(v_pick.product_id, array[v_pick.lot_id]);
    end loop;

    for v_pick in
      select op.id as pick_id, op.qty, op.lot_id, op.movement_id, oi.id as item_id, oi.product_id, oi.unit_price
        from public.order_picks op
        join public.order_items oi on oi.id = op.order_item_id
       where oi.order_id = p_order_id and not op.reversed
       order by oi.product_id, op.lot_id nulls first, op.id
    loop
      v_movement := private.apply_movement(
        v_pick.product_id, v_receiving, v_pick.lot_id, v_pick.qty, 'unpick',
        'cancelled: ' || v_reason, 'order', p_order_id,
        p_unit_price => v_pick.unit_price
      );
      update public.order_picks
         set reversed = true, reversed_at = now(), reversed_by = auth.uid(), unpick_movement_id = v_movement.id
       where id = v_pick.pick_id;
      v_returned := v_returned + v_pick.qty;

      select array_agg(ops.serial_id order by ops.serial_id) into v_serial_ids
        from public.order_pick_serials ops where ops.order_pick_id = v_pick.pick_id;
      if v_serial_ids is not null then
        update public.serials
           set status = 'in_stock', location_id = v_receiving, order_id = null
         where id = any (v_serial_ids);
        insert into public.serial_events (serial_id, event, to_location_id, movement_id, order_id, actor_id)
        select sid, 'unpicked', v_receiving, v_movement.id, p_order_id, auth.uid() from unnest(v_serial_ids) as sid;
      end if;
    end loop;
    update public.order_items set picked_qty = 0 where order_id = p_order_id;
  end if;

  update public.orders
     set status = 'cancelled', cancelled_at = now(), cancelled_by = auth.uid(), cancel_reason = v_reason
   where id = p_order_id;

  v_result := jsonb_build_object('order_id', p_order_id, 'status', 'cancelled', 'units_returned_to_receiving', v_returned);
  perform private.idem_finish(p_idempotency_key, v_result);
  return v_result;
end;
$$;

-- ---------------------------------------------------------------------------------------------
-- order_pick_suggestions: where to pick each remaining line, in FEFO order (nearest best-before
-- date first, then location code). Expired lots, the DAMAGED location and empty rows are left out.
-- ---------------------------------------------------------------------------------------------
create function public.order_pick_suggestions(p_order_id uuid)
returns table (
  order_item_id uuid,
  product_id uuid,
  location_id uuid,
  location_code text,
  lot_id uuid,
  lot_no text,
  expiry_date date,
  on_hand integer,
  rank integer
)
language plpgsql
stable
set search_path = ''
as $$
declare
  v_order public.orders%rowtype;
begin
  if auth.uid() is null or not (select private.is_staff()) then
    perform private.raise_error('FORBIDDEN', 'staff only');
  end if;
  select * into v_order from public.orders where id = p_order_id;
  if not found then
    perform private.raise_error('NOT_FOUND', 'order');
  end if;

  return query
  select r.order_item_id, r.product_id, r.location_id, r.location_code, r.lot_id, r.lot_no, r.expiry_date, r.on_hand, r.rank
    from (
      select oi.id as order_item_id, oi.product_id, sl.location_id, loc.code as location_code,
             sl.lot_id, l.lot_no, l.expiry_date, sl.on_hand,
             (row_number() over (
                partition by oi.id
                order by l.expiry_date asc nulls last, l.lot_no, loc.code, sl.lot_id, sl.location_id
              ))::integer as rank
        from public.order_items oi
        join public.stock_levels sl on sl.product_id = oi.product_id
        join public.locations loc on loc.id = sl.location_id
        left join public.lots l on l.id = sl.lot_id
       where oi.order_id = p_order_id
         and oi.picked_qty < oi.qty
         and sl.on_hand > 0
         and loc.warehouse_id = v_order.warehouse_id
         and loc.kind in ('storage', 'receiving')
         and (l.expiry_date is null or l.expiry_date >= (now() at time zone 'Asia/Bangkok')::date)
    ) r
   where r.rank <= 8
   order by r.order_item_id, r.rank;
end;
$$;

revoke execute on function public.pick_item(uuid, uuid, uuid, integer, uuid, text, text[]) from public, anon;
revoke execute on function public.unpick_item(uuid, uuid) from public, anon;
revoke execute on function public.mark_packed(uuid, uuid) from public, anon;
revoke execute on function public.mark_shipped(uuid, text, text, text, uuid) from public, anon;
revoke execute on function public.cancel_order(uuid, text, uuid) from public, anon;
revoke execute on function public.order_pick_suggestions(uuid) from public, anon;
grant execute on function public.pick_item(uuid, uuid, uuid, integer, uuid, text, text[]) to authenticated;
grant execute on function public.unpick_item(uuid, uuid) to authenticated;
grant execute on function public.mark_packed(uuid, uuid) to authenticated;
grant execute on function public.mark_shipped(uuid, text, text, text, uuid) to authenticated;
grant execute on function public.cancel_order(uuid, text, uuid) to authenticated;
grant execute on function public.order_pick_suggestions(uuid) to authenticated;
