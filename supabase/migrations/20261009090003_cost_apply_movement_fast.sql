-- Phase 3b / A: speed. apply_movement looks for the cost pool first and only creates it (which
-- adds up the stock that is already there) when it is missing; ensure_cost_pool returns at once if
-- the pool exists. A 5000-row stock import must stay under 6 seconds.

create or replace function private.ensure_cost_pool(p_product_id uuid, p_lot_id uuid, p_delta_applied integer default 0)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if exists (
    select 1 from public.cost_pools cp
     where cp.product_id = p_product_id and cp.lot_id is not distinct from p_lot_id
  ) then
    return;
  end if;
  insert into public.cost_pools (product_id, lot_id, qty)
  select p_product_id, p_lot_id,
         greatest(coalesce(sum(sl.on_hand), 0) - coalesce(p_delta_applied, 0), 0)::integer
    from public.stock_levels sl
   where sl.product_id = p_product_id and sl.lot_id is not distinct from p_lot_id
  on conflict on constraint cost_pools_key do nothing;
end;
$$;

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
  p_entered_qty integer default null,
  p_unit_cost numeric default null,
  p_at_pool_cost boolean default false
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
  v_sellable_delta integer;
  v_after integer;
  v_customer_code text;
  v_pool public.cost_pools%rowtype;
  v_cost numeric;
  v_new_avg numeric;
  v_value numeric;
begin
  if v_actor is null then
    perform private.raise_error('FORBIDDEN', 'authentication required');
  end if;
  if p_qty_change is null or p_qty_change = 0 then
    perform private.raise_error('INVALID_QUANTITY', 'quantity must not be zero');
  end if;
  if p_unit_cost is not null then
    -- A cost is only given when goods come in from outside (receive, import).
    if p_type not in ('receive', 'import') or p_qty_change < 0 then
      perform private.raise_error('VALIDATION_FAILED', 'a unit cost is only allowed on receive and import');
    end if;
    perform private.check_cost(p_unit_cost);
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

  -- Cost (Phase 3b). The stock row is locked above; the cost pool of (product, lot) is locked
  -- here, so the lock order is always stock rows first, then pools (callers that touch several
  -- lots lock all their pools up front with private.lock_cost_pools, null lot first).
  select * into v_pool
    from public.cost_pools cp
   where cp.product_id = p_product_id and cp.lot_id is not distinct from p_lot_id
     for update;
  if not found then
    perform private.ensure_cost_pool(p_product_id, p_lot_id, p_qty_change);
    select * into v_pool
      from public.cost_pools cp
     where cp.product_id = p_product_id and cp.lot_id is not distinct from p_lot_id
       for update;
  end if;

  if p_qty_change > 0 then
    if p_type in ('receive', 'import') then
      -- Goods in: the cost typed, else the standard cost, else unknown.
      v_cost := coalesce(p_unit_cost, v_product.standard_cost);
      if v_pool.qty = 0 then
        v_new_avg := v_cost;
      elsif v_pool.avg_unit_cost is null or v_cost is null then
        v_new_avg := null;
      else
        v_new_avg := round(
          (v_pool.qty::numeric * v_pool.avg_unit_cost + p_qty_change::numeric * v_cost)
            / (v_pool.qty + p_qty_change), 4);
      end if;
    elsif p_type = 'transfer_in' or p_at_pool_cost then
      -- Stock that only changes place stays in the same pool at the same average.
      v_cost := v_pool.avg_unit_cost;
      v_new_avg := v_pool.avg_unit_cost;
    elsif v_pool.qty > 0 and v_pool.avg_unit_cost is not null then
      -- Found stock is valued at the pool average.
      v_cost := v_pool.avg_unit_cost;
      v_new_avg := v_pool.avg_unit_cost;
    elsif v_pool.qty = 0 then
      -- An empty pool has no average: the standard cost (if any) starts it.
      v_cost := v_product.standard_cost;
      v_new_avg := v_cost;
    else
      -- An unknown pool stays unknown until an admin revalues it.
      v_cost := v_product.standard_cost;
      v_new_avg := null;
    end if;
  else
    -- Goods out leave at the pool average, which does not change.
    v_cost := v_pool.avg_unit_cost;
    v_new_avg := v_pool.avg_unit_cost;
  end if;
  v_value := round(p_qty_change::numeric * v_cost, 2);

  update public.cost_pools cp
     set qty = cp.qty + p_qty_change,
         avg_unit_cost = v_new_avg,
         updated_at = now()
   where cp.id = v_pool.id;

  insert into public.stock_movements (
    product_id, location_id, lot_id, movement_type, qty_change, balance_after,
    entered_uom, entered_qty, reason, reference_type, reference_id, actor_id,
    unit_cost, value_change, avg_cost_after
  ) values (
    p_product_id, p_location_id, p_lot_id, p_type, p_qty_change, v_balance,
    p_entered_uom, p_entered_qty, p_reason, p_reference_type, p_reference_id, v_actor,
    v_cost, v_value, v_new_avg
  )
  returning * into v_movement;

  -- Low-stock alert.
  if v_product.reorder_point > 0 and p_type <> 'transfer_out' then
    v_sellable_delta := case when v_location.kind in ('storage', 'receiving') then p_qty_change else 0 end;
    if p_type = 'transfer_in' then
      -- The matching transfer_out of the same transfer (same reference) counts too.
      select v_sellable_delta + coalesce(sum(m.qty_change), 0)::integer into v_sellable_delta
        from public.stock_movements m
        join public.locations l on l.id = m.location_id
       where m.reference_type = 'transfer'
         and m.reference_id = p_reference_id
         and m.product_id = p_product_id
         and m.movement_type = 'transfer_out'
         and l.kind in ('storage', 'receiving');
    end if;

    if v_sellable_delta < 0 then
      select coalesce(sum(sl.on_hand), 0)::integer into v_after
        from public.stock_levels sl
        join public.locations l on l.id = sl.location_id
       where sl.product_id = p_product_id
         and l.kind in ('storage', 'receiving');

      if v_after - v_sellable_delta > v_product.reorder_point and v_after <= v_product.reorder_point then
        select c.code into v_customer_code from public.customers c where c.id = v_product.customer_id;
        insert into public.notifications (audience, customer_id, type, title, body, payload)
        select a.audience,
               case when a.audience = 'customer' then v_product.customer_id end,
               'low_stock',
               'สินค้าใกล้หมด: ' || v_product.sku,
               format('%s (%s) เหลือ %s EA จุดสั่งซื้อ %s EA',
                      v_product.name, v_product.sku, to_char(v_after, 'FM999,999,999'),
                      to_char(v_product.reorder_point, 'FM999,999,999')),
               jsonb_build_object(
                 'product_id', p_product_id,
                 'sku', v_product.sku,
                 'customer_id', v_product.customer_id,
                 'customer_code', v_customer_code,
                 'remaining_ea', v_after,
                 'reorder_point', v_product.reorder_point
               )
          from (values ('staff'), ('customer')) as a (audience);
      end if;
    end if;
  end if;

  return v_movement;
end;
$$;
