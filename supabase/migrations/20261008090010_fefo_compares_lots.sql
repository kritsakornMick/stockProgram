-- Phase 2: the FEFO check compares lots, not locations. Issuing the FEFO lots from other
-- locations (or choosing which serial numbers of the right lot to take) is not an override.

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
