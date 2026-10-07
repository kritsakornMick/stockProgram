-- Phase 2 / A3: goods issue against a delivery document, with FEFO (first expiry, first out).

-- ---------------------------------------------------------------------------------------------
-- create_outbound_issue
-- ---------------------------------------------------------------------------------------------
create function public.create_outbound_issue(
  p_customer_id uuid,
  p_warehouse_id uuid,
  p_delivery_doc_no text,
  p_activity_ref text,
  p_ship_to text,
  p_delivered_date date,
  p_note text,
  p_idempotency_key uuid
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_doc text := nullif(btrim(p_delivery_doc_no), '');
  v_activity text := nullif(btrim(p_activity_ref), '');
  v_ship_to text := nullif(btrim(p_ship_to), '');
  v_note text := nullif(btrim(p_note), '');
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
    p_idempotency_key, 'create_outbound_issue',
    jsonb_build_object(
      'customer_id', p_customer_id, 'warehouse_id', p_warehouse_id, 'delivery_doc_no', v_doc,
      'activity_ref', v_activity, 'ship_to', v_ship_to, 'delivered_date', p_delivered_date, 'note', v_note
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

  if char_length(v_doc) > 100 then
    perform private.raise_error('VALIDATION_FAILED', 'delivery document number is longer than 100 characters');
  end if;
  if char_length(v_activity) > 200 or char_length(v_ship_to) > 200 then
    perform private.raise_error('VALIDATION_FAILED', 'activity or ship-to is longer than 200 characters');
  end if;
  if char_length(v_note) > 1000 then
    perform private.raise_error('VALIDATION_FAILED', 'note is longer than 1000 characters');
  end if;

  v_no := private.next_document_no('GI');
  insert into public.outbound_issues (
    issue_no, customer_id, warehouse_id, delivery_doc_no, activity_ref, ship_to, delivered_date, note, created_by
  ) values (
    v_no, p_customer_id, p_warehouse_id, v_doc, v_activity, v_ship_to, p_delivered_date, v_note, auth.uid()
  )
  returning id into v_id;

  v_result := jsonb_build_object('id', v_id, 'issue_no', v_no);
  perform private.idem_finish(p_idempotency_key, v_result);
  return v_result;
end;
$$;

-- ---------------------------------------------------------------------------------------------
-- FEFO allocation: covers p_qty from non-damaged, active locations of the warehouse and from
-- non-expired lots (expiry >= today, Bangkok), ordered by expiry_date asc nulls last, lot_no,
-- location_code. Returns only what exists when the stock is short. security invoker.
-- ---------------------------------------------------------------------------------------------
create function private.fefo_allocate(p_warehouse_id uuid, p_product_id uuid, p_qty integer)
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
       and loc.is_active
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

revoke all on function private.fefo_allocate(uuid, uuid, integer) from public, anon;
grant execute on function private.fefo_allocate(uuid, uuid, integer) to authenticated;

-- ---------------------------------------------------------------------------------------------
-- suggest_fefo: the allocation rows plus the shortfall. When nothing at all can be allocated
-- one row with a null location and the whole quantity as shortfall is returned.
-- ---------------------------------------------------------------------------------------------
create function public.suggest_fefo(p_issue_id uuid, p_product_id uuid, p_qty_ea integer)
returns table (
  location_id uuid,
  location_code text,
  lot_id uuid,
  lot_no text,
  expiry_date date,
  qty integer,
  shortfall integer
)
language plpgsql
stable
security invoker
set search_path = ''
as $$
declare
  v_issue public.outbound_issues%rowtype;
  v_customer uuid;
  v_total integer;
begin
  if auth.uid() is null or not (select private.is_staff()) then
    perform private.raise_error('FORBIDDEN', 'staff only');
  end if;
  if p_qty_ea is null or p_qty_ea < 1 or p_qty_ea > 1000000 then
    perform private.raise_error('INVALID_QUANTITY', 'quantity must be between 1 and 1000000');
  end if;

  select * into v_issue from public.outbound_issues where id = p_issue_id;
  if not found then
    perform private.raise_error('NOT_FOUND', 'issue');
  end if;
  select p.customer_id into v_customer from public.products p where p.id = p_product_id;
  if not found then
    perform private.raise_error('NOT_FOUND', 'product');
  end if;
  if v_customer <> v_issue.customer_id then
    perform private.raise_error('WRONG_CUSTOMER', p_product_id::text);
  end if;

  select coalesce(sum(a.qty), 0) into v_total
    from private.fefo_allocate(v_issue.warehouse_id, p_product_id, p_qty_ea) a;

  if v_total = 0 then
    return query select null::uuid, null::text, null::uuid, null::text, null::date, 0, p_qty_ea;
    return;
  end if;

  return query
    select a.location_id, a.location_code, a.lot_id, a.lot_no, a.expiry_date, a.qty,
           greatest(p_qty_ea - v_total, 0)
      from private.fefo_allocate(v_issue.warehouse_id, p_product_id, p_qty_ea) a;
end;
$$;

-- ---------------------------------------------------------------------------------------------
-- issue_stock: one line of a goods issue.
--  * p_allocations null: the server allocates by FEFO inside the transaction, after locking the
--    candidate stock rows in a fixed order (location_id, lot_id).
--  * p_allocations given ([{location_id, lot_id, qty}]): a choice that differs from FEFO needs
--    p_override_reason (>= 5 characters). An expired lot is refused unless the caller is an admin
--    with an MFA-verified session and gave a reason.
-- Serial products: p_serials is required and the allocations come from the serials themselves.
-- ---------------------------------------------------------------------------------------------
create function public.issue_stock(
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

  if v_has_expired and not ((select private.is_admin()) and char_length(v_reason) >= 5) then
    perform private.raise_error('LOT_EXPIRED', v_expired_lot);
  end if;

  v_differs :=
    (select coalesce(jsonb_agg(to_jsonb(x) order by x.location_id, x.lot_id), '[]'::jsonb)
       from jsonb_to_recordset(v_alloc) as x(location_id uuid, lot_id uuid, qty integer))
    is distinct from
    (select coalesce(jsonb_agg(to_jsonb(y) order by y.location_id, y.lot_id), '[]'::jsonb)
       from jsonb_to_recordset(v_fefo) as y(location_id uuid, lot_id uuid, qty integer));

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
        from private.serials_require_in_stock(p_product_id, p_serials, v_row.location_id, v_row.lot_id, true) s;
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

-- ---------------------------------------------------------------------------------------------
-- close_outbound_issue
-- ---------------------------------------------------------------------------------------------
create function public.close_outbound_issue(
  p_issue_id uuid,
  p_delivered_date date,
  p_delivery_doc_no text,
  p_idempotency_key uuid
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_issue public.outbound_issues%rowtype;
  v_doc text := nullif(btrim(p_delivery_doc_no), '');
  v_replay jsonb;
  v_result jsonb;
begin
  if auth.uid() is null or not (select private.is_staff()) then
    perform private.raise_error('FORBIDDEN', 'staff only');
  end if;

  v_replay := private.idem_begin(
    p_idempotency_key, 'close_outbound_issue',
    jsonb_build_object('issue_id', p_issue_id, 'delivered_date', p_delivered_date, 'delivery_doc_no', v_doc)
  );
  if v_replay is not null then
    return v_replay;
  end if;

  select * into v_issue from public.outbound_issues where id = p_issue_id for update;
  if not found then
    perform private.raise_error('NOT_FOUND', 'issue');
  end if;
  if v_issue.status <> 'open' then
    perform private.raise_error('ISSUE_CLOSED', v_issue.issue_no);
  end if;

  if not exists (
    select 1 from public.stock_movements m
     where m.reference_type = 'outbound_issue' and m.reference_id = p_issue_id
  ) then
    perform private.raise_error('ISSUE_EMPTY', v_issue.issue_no);
  end if;

  if char_length(v_doc) > 100 then
    perform private.raise_error('VALIDATION_FAILED', 'delivery document number is longer than 100 characters');
  end if;
  if coalesce(p_delivered_date, v_issue.delivered_date) is null
     or coalesce(v_doc, v_issue.delivery_doc_no) is null then
    perform private.raise_error('DELIVERY_INFO_REQUIRED', v_issue.issue_no);
  end if;

  update public.outbound_issues
     set status = 'closed',
         delivered_date = coalesce(p_delivered_date, delivered_date),
         delivery_doc_no = coalesce(v_doc, delivery_doc_no),
         closed_by = auth.uid(),
         closed_at = now()
   where id = p_issue_id;

  v_result := jsonb_build_object('issue_id', p_issue_id, 'issue_no', v_issue.issue_no);
  perform private.idem_finish(p_idempotency_key, v_result);
  return v_result;
end;
$$;

revoke all on function public.create_outbound_issue(uuid, uuid, text, text, text, date, text, uuid) from public, anon;
revoke all on function public.suggest_fefo(uuid, uuid, integer) from public, anon;
revoke all on function public.issue_stock(uuid, uuid, integer, text, jsonb, text, uuid, text[]) from public, anon;
revoke all on function public.close_outbound_issue(uuid, date, text, uuid) from public, anon;
grant execute on function public.create_outbound_issue(uuid, uuid, text, text, text, date, text, uuid) to authenticated;
grant execute on function public.suggest_fefo(uuid, uuid, integer) to authenticated;
grant execute on function public.issue_stock(uuid, uuid, integer, text, jsonb, text, uuid, text[]) to authenticated;
grant execute on function public.close_outbound_issue(uuid, date, text, uuid) to authenticated;
