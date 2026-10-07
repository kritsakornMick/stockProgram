-- Phase 2 review MINOR-1: stock must not get trapped when a product or a location is deactivated.
-- Decreasing movements (issue, adjust down, transfer out, damaged move-out) are allowed on an
-- inactive product or location. Increasing movements are still blocked.

create or replace function private.apply_movement(
  p_product_id uuid,
  p_location_id uuid,
  p_lot_id uuid,
  p_qty_change integer,
  p_type public.movement_type,
  p_reason text,
  p_reference_type text,
  p_reference_id uuid,
  p_entered_uom text default null,
  p_entered_qty integer default null
)
returns public.stock_movements
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := auth.uid();
  v_product public.products%rowtype;
  v_location public.locations%rowtype;
  v_lot_product uuid;
  v_balance integer;
  v_on_hand integer;
  v_movement public.stock_movements%rowtype;
begin
  if v_actor is null then
    perform private.raise_error('FORBIDDEN', 'authentication required');
  end if;
  if p_qty_change is null or p_qty_change = 0 then
    perform private.raise_error('INVALID_QUANTITY', 'quantity must not be zero');
  end if;

  select * into v_product from public.products where id = p_product_id;
  if not found then
    perform private.raise_error('NOT_FOUND', 'product');
  end if;
  if not v_product.is_active and p_qty_change > 0 then
    perform private.raise_error('PRODUCT_INACTIVE', v_product.sku);
  end if;

  select * into v_location from public.locations where id = p_location_id;
  if not found then
    perform private.raise_error('NOT_FOUND', 'location');
  end if;
  if not v_location.is_active and p_qty_change > 0 then
    perform private.raise_error('LOCATION_INACTIVE', v_location.code);
  end if;

  if v_product.track_lots then
    if p_lot_id is null then
      perform private.raise_error('LOT_REQUIRED', v_product.sku);
    end if;
    select l.product_id into v_lot_product from public.lots l where l.id = p_lot_id;
    if not found or v_lot_product <> p_product_id then
      perform private.raise_error('LOT_NOT_FOUND', v_product.sku);
    end if;
  elsif p_lot_id is not null then
    perform private.raise_error('LOT_NOT_ALLOWED', v_product.sku);
  end if;

  insert into public.stock_levels (product_id, location_id, lot_id)
  values (p_product_id, p_location_id, p_lot_id)
  on conflict on constraint stock_levels_key do nothing;

  update public.stock_levels sl
     set on_hand = sl.on_hand + p_qty_change,
         updated_at = now()
   where sl.product_id = p_product_id
     and sl.location_id = p_location_id
     and sl.lot_id is not distinct from p_lot_id
     and sl.on_hand + p_qty_change >= 0
  returning sl.on_hand into v_balance;

  if not found then
    select sl.on_hand into v_on_hand
      from public.stock_levels sl
     where sl.product_id = p_product_id
       and sl.location_id = p_location_id
       and sl.lot_id is not distinct from p_lot_id;
    perform private.raise_error(
      'INSUFFICIENT_STOCK',
      jsonb_build_object(
        'product_id', p_product_id,
        'location_id', p_location_id,
        'lot_id', p_lot_id,
        'requested', -p_qty_change,
        'on_hand', coalesce(v_on_hand, 0)
      )::text
    );
  end if;

  insert into public.stock_movements (
    product_id, location_id, lot_id, movement_type, qty_change, balance_after,
    entered_uom, entered_qty, reason, reference_type, reference_id, actor_id
  ) values (
    p_product_id, p_location_id, p_lot_id, p_type, p_qty_change, v_balance,
    p_entered_uom, p_entered_qty, p_reason, p_reference_type, p_reference_id, v_actor
  )
  returning * into v_movement;

  return v_movement;
end;
$$;

create or replace function private.fefo_allocate(p_warehouse_id uuid, p_product_id uuid, p_qty integer)
returns table (
  location_id uuid,
  location_code text,
  lot_id uuid,
  lot_no text,
  expiry_date date,
  qty integer
)
language sql
stable
set search_path = ''
as $$
  with cand as (
    select sl.location_id, loc.code as location_code, sl.lot_id, l.lot_no, l.expiry_date, sl.on_hand
      from public.stock_levels sl
      join public.locations loc on loc.id = sl.location_id
      left join public.lots l on l.id = sl.lot_id
     where sl.product_id = p_product_id
       and sl.on_hand > 0
       and loc.warehouse_id = p_warehouse_id
       and loc.kind <> 'damaged'
       and (l.expiry_date is null or l.expiry_date >= (now() at time zone 'Asia/Bangkok')::date)
  ),
  ordered as (
    select c.*,
           coalesce(
             sum(c.on_hand) over (
               order by c.expiry_date asc nulls last, c.lot_no, c.location_code, c.lot_id, c.location_id
               rows between unbounded preceding and 1 preceding
             ), 0
           ) as before_qty
      from cand c
  )
  select o.location_id, o.location_code, o.lot_id, o.lot_no, o.expiry_date,
         least(o.on_hand, p_qty - o.before_qty)::integer
    from ordered o
   where o.before_qty < p_qty
   order by o.expiry_date asc nulls last, o.lot_no, o.location_code, o.lot_id, o.location_id;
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
