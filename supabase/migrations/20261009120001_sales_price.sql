-- Phase 3b / E: selling price and sales.
-- A "sale" is goods leaving by a goods issue. products.selling_price (THB per base unit) is the
-- default price; an issue can carry its own price (per EA or per pack). The price is a snapshot on
-- the issue movement (unit_price, revenue = qty x price rounded to 2 decimals), so a later price
-- change never rewrites history. 0 is a price (samples, promotion goods); null means no price.
-- Gross profit = revenue - cost, where the cost is what the issue took out of the cost pool.
-- Phase 4 orders will reuse the same price logic.

-- A price must be 0 or more with at most 2 decimals.
create function private.check_price(p_price numeric)
returns void
language plpgsql
immutable
set search_path = ''
as $$
begin
  if p_price is null or p_price < 0 or p_price > 999999999999.99 or scale(p_price) > 2 then
    perform private.raise_error('INVALID_PRICE', 'a price must be 0 or more with at most 2 decimals');
  end if;
end;
$$;

-- A price typed per pack (for example per CS) becomes a price per base unit (EA), rounded to 2
-- decimals (the price column has 2 decimals).
create function private.price_per_base(p_product_id uuid, p_price numeric, p_price_uom text)
returns numeric
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_unit text;
  v_uom text := upper(nullif(btrim(p_price_uom), ''));
  v_factor integer;
begin
  perform private.check_price(p_price);
  select p.unit into v_unit from public.products p where p.id = p_product_id;
  if not found then
    perform private.raise_error('NOT_FOUND', 'product');
  end if;
  if v_uom is null or v_uom = upper(v_unit) then
    return p_price;
  end if;
  select u.qty_per_unit into v_factor
    from public.product_uoms u
   where u.product_id = p_product_id and u.uom = v_uom and u.is_active;
  if not found then
    perform private.raise_error('UOM_NOT_FOUND', v_uom);
  end if;
  return round(p_price / v_factor, 2);
end;
$$;

revoke all on function private.check_price(numeric) from public, anon, authenticated;
revoke all on function private.price_per_base(uuid, numeric, text) from public, anon, authenticated;



drop function private.apply_movement(uuid, uuid, uuid, integer, public.movement_type, text, text, uuid, text, integer, numeric, boolean);
drop function public.issue_stock(uuid, uuid, integer, text, jsonb, text, uuid, text[]);
drop function public.dashboard_stock_kpis(uuid);
drop function public.portal_kpis();


create function private.apply_movement(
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
  p_at_pool_cost boolean default false,
  p_unit_price numeric default null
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
  v_std numeric;
  v_in_cost numeric;
  v_pool_qty integer;
  v_attempt integer;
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
  if p_unit_price is not null then
    -- A price is a snapshot on goods leaving by a goods issue (0 = free: samples, promotions).
    if p_type <> 'issue' or p_qty_change > 0 then
      perform private.raise_error('VALIDATION_FAILED', 'a unit price is only allowed on issue');
    end if;
    perform private.check_price(p_unit_price);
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

  -- Cost (Phase 3b). One UPDATE both locks the cost pool of (product, lot) and changes it (the
  -- stock row was locked above, so the order is stock rows first, then pools; callers that touch
  -- several lots lock all their pools up front with private.lock_cost_pools, null lot first). The
  -- new average is computed from the locked row; the cost of this movement is derived from the
  -- result (a repeated single UPDATE per movement keeps a 5000-row import fast).
  v_std := v_product.standard_cost;
  v_in_cost := coalesce(p_unit_cost, v_std);
  for v_attempt in 1..2 loop
    update public.cost_pools cp
       set qty = cp.qty + p_qty_change,
           avg_unit_cost = case
             when p_qty_change < 0 then cp.avg_unit_cost
             when p_type in ('receive', 'import') then
               -- goods in: weighted average; an empty pool takes the incoming cost; an unknown
               -- old or incoming cost makes the pool unknown
               case
                 when cp.qty = 0 then v_in_cost
                 when cp.avg_unit_cost is null or v_in_cost is null then null
                 else round(
                   (cp.qty::numeric * cp.avg_unit_cost + p_qty_change::numeric * v_in_cost)
                     / (cp.qty + p_qty_change), 4)
               end
             -- stock that only changes place stays in the same pool at the same average
             when p_type = 'transfer_in' or p_at_pool_cost then cp.avg_unit_cost
             -- found stock is valued at the pool average
             when cp.qty > 0 and cp.avg_unit_cost is not null then cp.avg_unit_cost
             -- an empty pool is started by the standard cost (if any)
             when cp.qty = 0 then v_std
             -- an unknown pool stays unknown until an admin revalues it
             else null
           end,
           updated_at = now()
     where cp.product_id = p_product_id and cp.lot_id is not distinct from p_lot_id
    returning cp.qty, cp.avg_unit_cost into v_pool_qty, v_new_avg;
    exit when found;
    -- First movement of this (product, lot) without a pool row: create it, then update.
    perform private.ensure_cost_pool(p_product_id, p_lot_id, p_qty_change);
  end loop;
  if v_pool_qty is null then
    perform private.raise_error('NOT_FOUND', 'cost pool');
  end if;

  -- The cost of this movement: goods in at the incoming cost; goods out and found/moved stock at
  -- the pool average; an unknown pool still records the standard cost for found stock.
  v_cost := case
    when p_qty_change < 0 then v_new_avg
    when p_type in ('receive', 'import') then v_in_cost
    when p_type = 'transfer_in' or p_at_pool_cost then v_new_avg
    else coalesce(v_new_avg, v_std)
  end;
  v_value := round(p_qty_change::numeric * v_cost, 2);

  insert into public.stock_movements (
    product_id, location_id, lot_id, movement_type, qty_change, balance_after,
    entered_uom, entered_qty, reason, reference_type, reference_id, actor_id,
    unit_cost, value_change, avg_cost_after, unit_price, revenue
  ) values (
    p_product_id, p_location_id, p_lot_id, p_type, p_qty_change, v_balance,
    p_entered_uom, p_entered_qty, p_reason, p_reference_type, p_reference_id, v_actor,
    v_cost, v_value, v_new_avg,
    p_unit_price, round(-p_qty_change::numeric * p_unit_price, 2)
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

create function public.issue_stock(
  p_issue_id uuid,
  p_product_id uuid,
  p_qty integer,
  p_uom text,
  p_allocations jsonb,
  p_override_reason text,
  p_idempotency_key uuid,
  p_serials text[] default null,
  p_unit_price numeric default null,
  p_price_uom text default null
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
  v_price numeric;
  v_revenue numeric := 0;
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
      'allocations', p_allocations, 'override_reason', v_reason, 'serials', p_serials,
      'unit_price', p_unit_price, 'price_uom', nullif(upper(btrim(p_price_uom)), '')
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

  -- The price per EA of this issue: the one typed (per EA, or per pack when p_price_uom is
  -- given), else the product's selling price, else none. 0 is a price (free goods).
  if p_unit_price is not null then
    v_price := private.price_per_base(p_product_id, p_unit_price, p_price_uom);
  else
    v_price := v_product.selling_price;
  end if;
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
      v_entered_qty,
      p_unit_price => v_price
    );
    v_revenue := v_revenue + coalesce(v_movement.revenue, 0);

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
      'qty', v_row.qty, 'balance_after', v_movement.balance_after,
      'revenue', v_movement.revenue
    );
  end loop;

  v_result := jsonb_build_object(
    'issue_id', p_issue_id, 'product_id', p_product_id, 'qty_ea', v_qty_ea,
    'override', v_override, 'allocations', v_lines,
    'unit_price', v_price,
    'revenue', case when v_price is null then null else v_revenue end
  );
  perform private.idem_finish(p_idempotency_key, v_result);
  return v_result;
end;
$$;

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

    v_text := nullif(btrim(v_row ->> 'selling_price'), '');
    if v_text is not null and v_text !~ '^[0-9]{1,12}(\.[0-9]{1,2})?$' then
      perform private.raise_error('VALIDATION_FAILED', 'row ' || v_index || ': selling_price');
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
             nullif(btrim(r.selling_price), '')::numeric as selling_price,
             r.track_lots, r.track_expiry, r.track_serial
        from jsonb_to_recordset(p_rows) as r(
          sku text, name text, description text, unit text, barcode text, reorder_point text, standard_cost text, selling_price text,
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
             selling_price = coalesce(r.selling_price, p.selling_price),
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
             nullif(btrim(r.selling_price), '')::numeric as selling_price,
           r.track_lots, r.track_expiry, r.track_serial
      from jsonb_to_recordset(p_rows) as r(
        sku text, name text, description text, unit text, barcode text, reorder_point text, standard_cost text, selling_price text,
        track_lots boolean, track_expiry boolean, track_serial boolean
      )
  ),
  ins as (
    insert into public.products (
      customer_id, sku, name, description, unit, barcode, reorder_point, standard_cost, selling_price,
      track_lots, track_expiry, track_serial
    )
    select p_customer_id, r.sku, r.name, r.description, coalesce(r.unit, 'EA'), r.barcode,
           coalesce(r.reorder_point, 0), r.standard_cost, r.selling_price, r.track_lots, r.track_expiry, r.track_serial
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

create function public.dashboard_stock_kpis(p_warehouse_id uuid default null)
returns table (
  active_skus_with_stock bigint,
  total_units_ea bigint,
  low_stock_count bigint,
  near_expiry_lots bigint,
  expired_lots_on_hand bigint,
  receipts_today bigint,
  units_received_today bigint,
  units_issued_today bigint,
  open_receipts_with_discrepancy bigint,
  open_issues_missing_delivery_info bigint,
  stock_value_thb numeric,
  lots_without_cost bigint,
  sales_month_thb numeric,
  gross_profit_month_thb numeric
)
language plpgsql
stable
security invoker
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_today date := (now() at time zone 'Asia/Bangkok')::date;
  v_start timestamptz := (v_today::timestamp at time zone 'Asia/Bangkok');
  v_end timestamptz := ((v_today + 1)::timestamp at time zone 'Asia/Bangkok');
begin
  if auth.uid() is null or not (select private.is_staff()) then
    perform private.raise_error('FORBIDDEN', 'staff only');
  end if;

  return query
  select
    (select count(distinct sl.product_id)
       from public.stock_levels sl
       join public.products p on p.id = sl.product_id and p.is_active
       join public.locations loc on loc.id = sl.location_id
      where sl.on_hand > 0 and (p_warehouse_id is null or loc.warehouse_id = p_warehouse_id)),
    (select coalesce(sum(sl.on_hand), 0)
       from public.stock_levels sl
       join public.locations loc on loc.id = sl.location_id
      where sl.on_hand > 0 and (p_warehouse_id is null or loc.warehouse_id = p_warehouse_id)),
    (select count(*)
       from public.products p
      where p.is_active and p.reorder_point > 0
        and coalesce((
          select sum(sl.on_hand)
            from public.stock_levels sl
            join public.locations loc on loc.id = sl.location_id
           where sl.product_id = p.id and loc.kind in ('storage', 'receiving')
        ), 0) <= p.reorder_point),
    (select count(distinct sl.lot_id)
       from public.stock_levels sl
       join public.lots l on l.id = sl.lot_id
       join public.locations loc on loc.id = sl.location_id
      where sl.on_hand > 0 and l.expiry_date between v_today and v_today + 30
        and (p_warehouse_id is null or loc.warehouse_id = p_warehouse_id)),
    (select count(distinct sl.lot_id)
       from public.stock_levels sl
       join public.lots l on l.id = sl.lot_id
       join public.locations loc on loc.id = sl.location_id
      where sl.on_hand > 0 and l.expiry_date < v_today
        and (p_warehouse_id is null or loc.warehouse_id = p_warehouse_id)),
    (select count(*)
       from public.inbound_receipts r
      where r.received_date = v_today and (p_warehouse_id is null or r.warehouse_id = p_warehouse_id)),
    (select coalesce(sum(m.qty_change), 0)
       from public.stock_movements m
       join public.locations loc on loc.id = m.location_id
      where m.movement_type = 'receive' and m.created_at >= v_start and m.created_at < v_end
        and (p_warehouse_id is null or loc.warehouse_id = p_warehouse_id)),
    (select coalesce(-sum(m.qty_change), 0)
       from public.stock_movements m
       join public.locations loc on loc.id = m.location_id
      where m.movement_type = 'issue' and m.created_at >= v_start and m.created_at < v_end
        and (p_warehouse_id is null or loc.warehouse_id = p_warehouse_id)),
    -- An open receipt that has an invoice list, has received something, and does not match yet.
    (select count(*)
       from public.inbound_receipts r
      where r.status = 'open' and (p_warehouse_id is null or r.warehouse_id = p_warehouse_id)
        and exists (select 1 from public.inbound_receipt_expected e where e.receipt_id = r.id)
        and exists (
          select 1 from public.stock_movements m
           where m.reference_type = 'inbound_receipt' and m.reference_id = r.id and m.movement_type = 'receive'
        )
        and exists (select 1 from private.receipt_reconciliation(r.id) x where x.status <> 'ok')),
    (select count(*)
       from public.outbound_issues i
      where i.status = 'open' and (p_warehouse_id is null or i.warehouse_id = p_warehouse_id)
        and (i.delivery_doc_no is null or i.delivered_date is null)),
    -- the value of all the stock (every location) at the pool averages; pools without an average
    -- are not in the value and are counted in lots_without_cost
    (select coalesce(sum(round(x.qty * x.avg, 2)), 0)
       from (
         select cp.avg_unit_cost as avg, sum(sl.on_hand) as qty
           from public.stock_levels sl
           join public.locations loc on loc.id = sl.location_id
           join public.cost_pools cp on cp.product_id = sl.product_id and cp.lot_id is not distinct from sl.lot_id
          where sl.on_hand > 0 and cp.avg_unit_cost is not null
            and (p_warehouse_id is null or loc.warehouse_id = p_warehouse_id)
          group by cp.id, cp.avg_unit_cost
       ) x),
    (select count(*)
       from (
         select cp.id
           from public.stock_levels sl
           join public.locations loc on loc.id = sl.location_id
           join public.cost_pools cp on cp.product_id = sl.product_id and cp.lot_id is not distinct from sl.lot_id
          where sl.on_hand > 0 and cp.avg_unit_cost is null
            and (p_warehouse_id is null or loc.warehouse_id = p_warehouse_id)
          group by cp.id
       ) y),
    -- sales and gross profit (revenue minus cost) of the goods issues of this month (Bangkok)
    (select coalesce(sum(m.revenue), 0)
       from public.stock_movements m
       join public.outbound_issues i on i.id = m.reference_id and m.reference_type = 'outbound_issue'
      where m.movement_type = 'issue'
        and (p_warehouse_id is null or exists (select 1 from public.locations lw where lw.id = m.location_id and lw.warehouse_id = p_warehouse_id))
        and coalesce(i.delivered_date, (m.created_at at time zone 'Asia/Bangkok')::date)
            between date_trunc('month', v_today::timestamp)::date and v_today),
    (select coalesce(sum(coalesce(m.revenue, 0) + coalesce(m.value_change, 0)), 0)
       from public.stock_movements m
       join public.outbound_issues i on i.id = m.reference_id and m.reference_type = 'outbound_issue'
      where m.movement_type = 'issue'
        and (p_warehouse_id is null or exists (select 1 from public.locations lw where lw.id = m.location_id and lw.warehouse_id = p_warehouse_id))
        and coalesce(i.delivered_date, (m.created_at at time zone 'Asia/Bangkok')::date)
            between date_trunc('month', v_today::timestamp)::date and v_today);
end;
$$;

create function public.portal_kpis()
returns table (
  total_ea_on_hand bigint,
  skus_with_stock bigint,
  lots_near_bbd bigint,
  expired_lots bigint,
  received_week_ea bigint,
  issued_week_ea bigint,
  open_documents bigint,
  stock_value_thb numeric,
  lots_without_cost bigint,
  sales_month_thb numeric,
  gross_profit_month_thb numeric
)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_customer uuid := private.portal_customer();
  v_today date := (now() at time zone 'Asia/Bangkok')::date;
  v_week_from timestamptz := ((v_today - (extract(isodow from v_today)::integer - 1))::timestamp at time zone 'Asia/Bangkok');
  v_end timestamptz := ((v_today + 1)::timestamp at time zone 'Asia/Bangkok');
begin
  return query
  select
    (select coalesce(sum(sl.on_hand), 0)
       from public.stock_levels sl
       join public.products p on p.id = sl.product_id and p.customer_id = v_customer
       join public.locations loc on loc.id = sl.location_id and loc.kind <> 'damaged'),
    (select count(distinct sl.product_id)
       from public.stock_levels sl
       join public.products p on p.id = sl.product_id and p.customer_id = v_customer
       join public.locations loc on loc.id = sl.location_id and loc.kind <> 'damaged'
      where sl.on_hand > 0),
    (select count(distinct sl.lot_id)
       from public.stock_levels sl
       join public.products p on p.id = sl.product_id and p.customer_id = v_customer
       join public.locations loc on loc.id = sl.location_id and loc.kind <> 'damaged'
       join public.lots l on l.id = sl.lot_id
      where sl.on_hand > 0 and l.expiry_date between v_today and v_today + 30),
    (select count(distinct sl.lot_id)
       from public.stock_levels sl
       join public.products p on p.id = sl.product_id and p.customer_id = v_customer
       join public.locations loc on loc.id = sl.location_id and loc.kind <> 'damaged'
       join public.lots l on l.id = sl.lot_id
      where sl.on_hand > 0 and l.expiry_date < v_today),
    (select coalesce(sum(m.qty_change), 0)
       from public.stock_movements m
       join public.products p on p.id = m.product_id and p.customer_id = v_customer
      where m.movement_type in ('receive', 'import') and m.created_at >= v_week_from and m.created_at < v_end),
    (select coalesce(-sum(m.qty_change), 0)
       from public.stock_movements m
       join public.products p on p.id = m.product_id and p.customer_id = v_customer
      where m.movement_type = 'issue' and m.created_at >= v_week_from and m.created_at < v_end),
    (select count(*) from public.inbound_receipts r where r.customer_id = v_customer and r.status = 'open')
    + (select count(*) from public.outbound_issues i where i.customer_id = v_customer and i.status = 'open'),
    -- the value of the sellable stock (without the DAMAGED location) at the pool averages
    (select coalesce(sum(round(x.qty * x.avg, 2)), 0)
       from (
         select cp.avg_unit_cost as avg, sum(sl.on_hand) as qty
           from public.stock_levels sl
           join public.products p on p.id = sl.product_id and p.customer_id = v_customer
           join public.locations loc on loc.id = sl.location_id and loc.kind <> 'damaged'
           join public.cost_pools cp on cp.product_id = sl.product_id and cp.lot_id is not distinct from sl.lot_id
          where sl.on_hand > 0 and cp.avg_unit_cost is not null
          group by cp.id, cp.avg_unit_cost
       ) x),
    (select count(*)
       from (
         select cp.id
           from public.stock_levels sl
           join public.products p on p.id = sl.product_id and p.customer_id = v_customer
           join public.locations loc on loc.id = sl.location_id and loc.kind <> 'damaged'
           join public.cost_pools cp on cp.product_id = sl.product_id and cp.lot_id is not distinct from sl.lot_id
          where sl.on_hand > 0 and cp.avg_unit_cost is null
          group by cp.id
       ) y),
    -- sales and gross profit of this month's goods issues of the caller's own products
    (select coalesce(sum(m.revenue), 0)
       from public.stock_movements m
       join public.outbound_issues i on i.id = m.reference_id and m.reference_type = 'outbound_issue'
      where m.movement_type = 'issue'
        and exists (select 1 from public.products p where p.id = m.product_id and p.customer_id = v_customer)
        and coalesce(i.delivered_date, (m.created_at at time zone 'Asia/Bangkok')::date)
            between date_trunc('month', v_today::timestamp)::date and v_today),
    (select coalesce(sum(coalesce(m.revenue, 0) + coalesce(m.value_change, 0)), 0)
       from public.stock_movements m
       join public.outbound_issues i on i.id = m.reference_id and m.reference_type = 'outbound_issue'
      where m.movement_type = 'issue'
        and exists (select 1 from public.products p where p.id = m.product_id and p.customer_id = v_customer)
        and coalesce(i.delivered_date, (m.created_at at time zone 'Asia/Bangkok')::date)
            between date_trunc('month', v_today::timestamp)::date and v_today);
end;
$$;

revoke all on function private.apply_movement(uuid, uuid, uuid, integer, public.movement_type, text, text, uuid, text, integer, numeric, boolean, numeric) from public, anon, authenticated;
revoke all on function public.issue_stock(uuid, uuid, integer, text, jsonb, text, uuid, text[], numeric, text) from public, anon;
grant execute on function public.issue_stock(uuid, uuid, integer, text, jsonb, text, uuid, text[], numeric, text) to authenticated;
revoke all on function public.dashboard_stock_kpis(uuid) from public, anon;
grant execute on function public.dashboard_stock_kpis(uuid) to authenticated;
revoke all on function public.portal_kpis() from public, anon;
grant execute on function public.portal_kpis() to authenticated;

-- ---------------------------------------------------------------------------------------------
-- Sales by product: per product EA sold, revenue, cost (from the cost pool), gross profit and
-- margin %, with flags for rows that had no price or no cost, and a total row. The margin is null
-- when the revenue is 0. Dates are the delivery date, or the Bangkok day of the issue while there
-- is none. security invoker: staff through RLS; the portal function runs it as the owner for the
-- caller's own customer.
-- ---------------------------------------------------------------------------------------------
create function private.sales_by_product(
  p_customer_id uuid,
  p_from date,
  p_to date,
  p_activity_ref text default null
)
returns table (
  row_kind text,
  product_id uuid,
  sku text,
  product_name text,
  unit text,
  qty_ea bigint,
  revenue_thb numeric,
  cost_thb numeric,
  gross_profit_thb numeric,
  margin_pct numeric,
  rows_without_price bigint,
  rows_without_cost bigint
)
language plpgsql
stable
security invoker
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_activity text := nullif(btrim(p_activity_ref), '');
begin
  if p_customer_id is null or p_from is null or p_to is null or p_from > p_to then
    perform private.raise_error('VALIDATION_FAILED', 'customer, from and to are required, from <= to');
  end if;
  if p_to - p_from > 365 then
    perform private.raise_error('RANGE_TOO_LARGE', 'at most 366 days');
  end if;

  return query
  select case when grouping(s.product_id) = 1 then 'total' else 'row' end,
         s.product_id, s.sku, s.product_name, s.unit,
         coalesce(sum(s.qty), 0)::bigint,
         coalesce(sum(s.revenue), 0),
         coalesce(sum(s.cost), 0),
         coalesce(sum(s.revenue), 0) - coalesce(sum(s.cost), 0),
         case when coalesce(sum(s.revenue), 0) = 0 then null
              else round((coalesce(sum(s.revenue), 0) - coalesce(sum(s.cost), 0)) * 100 / sum(s.revenue), 1) end,
         count(*) filter (where s.unit_price is null)::bigint,
         count(*) filter (where s.cost is null)::bigint
    from (
      select p.id as product_id, p.sku, p.name as product_name, p.unit,
             -m.qty_change as qty, m.revenue, -m.value_change as cost, m.unit_price
        from public.stock_movements m
        join public.outbound_issues i on i.id = m.reference_id and m.reference_type = 'outbound_issue'
        join public.products p on p.id = m.product_id
       where m.movement_type = 'issue'
         and i.customer_id = p_customer_id
         and coalesce(i.delivered_date, (m.created_at at time zone 'Asia/Bangkok')::date) between p_from and p_to
         and (v_activity is null or i.activity_ref ilike '%' || replace(replace(replace(v_activity, '\', '\\'), '%', '\%'), '_', '\_') || '%')
    ) s
   group by grouping sets ((s.product_id, s.sku, s.product_name, s.unit), ())
   order by grouping(s.product_id), 7 desc, s.sku;
end;
$$;

create function public.report_sales_by_product(
  p_customer_id uuid,
  p_from date,
  p_to date,
  p_activity_ref text default null
)
returns table (
  row_kind text,
  product_id uuid,
  sku text,
  product_name text,
  unit text,
  qty_ea bigint,
  revenue_thb numeric,
  cost_thb numeric,
  gross_profit_thb numeric,
  margin_pct numeric,
  rows_without_price bigint,
  rows_without_cost bigint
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
  return query select * from private.sales_by_product(p_customer_id, p_from, p_to, p_activity_ref);
end;
$$;

create function public.portal_sales_by_product(p_from date, p_to date)
returns table (
  row_kind text,
  product_id uuid,
  sku text,
  product_name text,
  unit text,
  qty_ea bigint,
  revenue_thb numeric,
  cost_thb numeric,
  gross_profit_thb numeric,
  margin_pct numeric,
  rows_without_price bigint,
  rows_without_cost bigint
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_customer uuid := private.portal_customer();
begin
  return query select * from private.sales_by_product(v_customer, p_from, p_to, null);
end;
$$;

-- Revenue, cost and gross profit per Bangkok day, every day of the range (zero days included),
-- for the chart.
create function public.report_sales_daily(p_customer_id uuid, p_from date, p_to date)
returns table (
  day date,
  revenue_thb numeric,
  cost_thb numeric,
  gross_profit_thb numeric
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
  if p_customer_id is null or p_from is null or p_to is null or p_from > p_to then
    perform private.raise_error('VALIDATION_FAILED', 'customer, from and to are required, from <= to');
  end if;
  if p_to - p_from > 365 then
    perform private.raise_error('RANGE_TOO_LARGE', 'at most 366 days');
  end if;

  return query
  select d.day::date,
         coalesce(sum(s.revenue), 0),
         coalesce(sum(s.cost), 0),
         coalesce(sum(s.revenue), 0) - coalesce(sum(s.cost), 0)
    from generate_series(p_from::timestamp, p_to::timestamp, interval '1 day') as d(day)
    left join (
      select coalesce(i.delivered_date, (m.created_at at time zone 'Asia/Bangkok')::date) as eff_day,
             m.revenue, -m.value_change as cost
        from public.stock_movements m
        join public.outbound_issues i on i.id = m.reference_id and m.reference_type = 'outbound_issue'
       where m.movement_type = 'issue' and i.customer_id = p_customer_id
         and coalesce(i.delivered_date, (m.created_at at time zone 'Asia/Bangkok')::date) between p_from and p_to
    ) s on s.eff_day = d.day::date
   group by d.day
   order by d.day;
end;
$$;

revoke all on function private.sales_by_product(uuid, date, date, text) from public, anon;
grant execute on function private.sales_by_product(uuid, date, date, text) to authenticated;
revoke all on function public.report_sales_by_product(uuid, date, date, text) from public, anon;
revoke all on function public.portal_sales_by_product(date, date) from public, anon;
revoke all on function public.report_sales_daily(uuid, date, date) from public, anon;
grant execute on function public.report_sales_by_product(uuid, date, date, text) to authenticated;
grant execute on function public.portal_sales_by_product(date, date) to authenticated;
grant execute on function public.report_sales_daily(uuid, date, date) to authenticated;
