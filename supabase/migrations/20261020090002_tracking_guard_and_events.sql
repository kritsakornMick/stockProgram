-- A tracking number belongs to one live shipment, and the shipment functions write events.
--
--   * TRACKING_ALREADY_USED (detail = the other issue number) from set_shipment_tracking and from
--     ship_out / import_shipments when a tracking number is given. The check is race-free: it takes an
--     advisory lock on the tracking number first. A partial index makes it fast.
--   * ship_out, import_shipments, set_shipment_tracking, set_shipment_status and cancel_shipment write
--     shipment_events. Their signatures, answers and behaviour are otherwise unchanged.
--   * private.ship_core gets a source argument ('staff' or 'import') for the event it writes.

create index outbound_issues_live_tracking_idx
  on public.outbound_issues (carrier_tracking_no)
  where carrier_tracking_no is not null and delivery_status <> 'cancelled' and recipient_name is not null;

-- Raises TRACKING_ALREADY_USED (detail = the issue number that has it) when another live shipment
-- already carries this tracking number. p_except_issue is the shipment being changed.
create function private.assert_tracking_free(p_tracking text, p_except_issue uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_other text;
begin
  -- two staff members saving the same number at the same moment: one waits for the other
  perform pg_advisory_xact_lock(hashtextextended('shipment-tracking:' || p_tracking, 0));
  select i.issue_no into v_other
    from public.outbound_issues i
   where i.carrier_tracking_no = p_tracking
     and i.delivery_status <> 'cancelled'
     and i.recipient_name is not null
     and (p_except_issue is null or i.id <> p_except_issue)
   order by i.created_at
   limit 1;
  if found then
    perform private.raise_error('TRACKING_ALREADY_USED', v_other);
  end if;
end;
$$;
revoke all on function private.assert_tracking_free(text, uuid) from public, anon, authenticated;

drop function private.ship_core(uuid, uuid, text, text, text, text, text, text, text, jsonb, uuid, text);
CREATE OR REPLACE FUNCTION private.ship_core(p_customer_id uuid, p_warehouse_id uuid, p_name text, p_phone text, p_address text, p_postcode text, p_carrier text, p_tracking text, p_note text, p_lines jsonb, p_key uuid, p_activity_ref text DEFAULT NULL::text, p_source text DEFAULT 'staff'::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_today date := (now() at time zone 'Asia/Bangkok')::date;
  v_issue_id uuid;
  v_issue_no text;
  v_line record;
  v_done jsonb;
  v_sku text;
  v_lines jsonb := '[]'::jsonb;
begin
  if auth.uid() is null or not (select private.is_staff()) then
    perform private.raise_error('FORBIDDEN', 'staff only');
  end if;
  -- a tracking number belongs to one live shipment
  if p_tracking is not null then
    perform private.assert_tracking_free(p_tracking, null);
  end if;
  v_issue_no := private.next_document_no('GI');
  insert into public.outbound_issues (
    issue_no, customer_id, warehouse_id, ship_to, delivered_date, note, created_by,
    recipient_name, recipient_phone, recipient_address, recipient_postcode, carrier, carrier_tracking_no,
    delivery_status, activity_ref
  ) values (
    v_issue_no, p_customer_id, p_warehouse_id, p_name, v_today, p_note, auth.uid(),
    p_name, p_phone, p_address, p_postcode, p_carrier, p_tracking,
    case when p_carrier is not null and p_tracking is not null then 'shipped' else 'pending' end, p_activity_ref
  )
  returning id into v_issue_id;

  perform private.add_shipment_event(v_issue_id, 'created', p_source, null, 'สร้างรายการส่ง');
  if p_carrier is not null and p_tracking is not null then
    perform private.add_shipment_event(v_issue_id, 'shipped', p_source, p_carrier, 'ส่งให้ขนส่งแล้ว');
  end if;

  for v_line in
    select e.ordinality::integer as idx,
           (e.value ->> 'product_id')::uuid as product_id,
           (e.value ->> 'qty')::integer as qty,
           nullif(btrim(e.value ->> 'uom'), '') as uom,
           nullif(e.value -> 'allocations', 'null'::jsonb) as allocations,
           e.value ->> 'override_reason' as override_reason
      from jsonb_array_elements(p_lines) with ordinality as e(value, ordinality)
     order by (e.value ->> 'product_id')::uuid, e.ordinality
  loop
    v_done := public.issue_stock(
      p_issue_id => v_issue_id,
      p_product_id => v_line.product_id,
      p_qty => v_line.qty,
      p_uom => v_line.uom,
      p_allocations => v_line.allocations,
      p_override_reason => v_line.override_reason,
      p_idempotency_key => private.derived_key(p_key, 'line:' || v_line.idx)
    );
    select p.sku into v_sku from public.products p where p.id = v_line.product_id;
    v_lines := v_lines || jsonb_build_object(
      'index', v_line.idx,
      'product_id', v_line.product_id,
      'sku', v_sku,
      'qty_ea', v_done -> 'qty_ea',
      'override', v_done -> 'override',
      'allocations', (
        select coalesce(jsonb_agg(a.value - 'revenue' order by a.ordinality), '[]'::jsonb)
          from jsonb_array_elements(v_done -> 'allocations') with ordinality as a(value, ordinality)
      )
    );
  end loop;

  perform public.close_outbound_issue(
    v_issue_id, v_today, coalesce(p_tracking, v_issue_no), private.derived_key(p_key, 'close')
  );

  return jsonb_build_object(
    'issue_id', v_issue_id,
    'issue_no', v_issue_no,
    'lines', (select coalesce(jsonb_agg(l.value order by (l.value ->> 'index')::integer), '[]'::jsonb)
                from jsonb_array_elements(v_lines) as l(value))
  );
end;
$function$;
revoke all on function private.ship_core(uuid, uuid, text, text, text, text, text, text, text, jsonb, uuid, text, text)
  from public, anon, authenticated;

CREATE OR REPLACE FUNCTION public.set_shipment_tracking(p_issue_id uuid, p_carrier text, p_tracking text, p_idempotency_key uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_carrier text := nullif(btrim(p_carrier), '');
  v_tracking text := upper(nullif(btrim(p_tracking), ''));
  v_replay jsonb;
  v_issue public.outbound_issues%rowtype;
  v_result jsonb;
begin
  if auth.uid() is null or not (select private.is_staff()) then
    perform private.raise_error('FORBIDDEN', 'staff only');
  end if;

  v_replay := private.idem_begin(
    p_idempotency_key, 'set_shipment_tracking',
    jsonb_build_object('issue_id', p_issue_id, 'carrier', v_carrier, 'tracking', v_tracking)
  );
  if v_replay is not null then
    return v_replay;
  end if;

  if v_carrier is null or char_length(v_carrier) > 60 then
    perform private.raise_error('VALIDATION_FAILED', 'carrier is required, at most 60 characters');
  end if;
  if v_tracking is null or v_tracking !~ '^[A-Z0-9-]{3,40}$' then
    perform private.raise_error('VALIDATION_FAILED', 'tracking number: letters, digits and dashes, 3 to 40 characters');
  end if;

  select * into v_issue from public.outbound_issues where id = p_issue_id for update;
  if not found or v_issue.recipient_name is null then
    perform private.raise_error('NOT_FOUND', 'shipment');
  end if;
  if v_issue.delivery_status not in ('pending', 'shipped') then
    perform private.raise_error('SHIPMENT_INVALID_TRANSITION', v_issue.delivery_status || ' -> shipped');
  end if;

  perform private.assert_tracking_free(v_tracking, p_issue_id);

  update public.outbound_issues
     set delivery_status = 'shipped', carrier = v_carrier, carrier_tracking_no = v_tracking,
         delivery_doc_no = v_tracking
   where id = p_issue_id;

  if v_issue.delivery_status = 'pending' then
    perform private.add_shipment_event(p_issue_id, 'shipped', 'staff', v_carrier, 'ส่งให้ขนส่งแล้ว');
  elsif v_issue.carrier is distinct from v_carrier or v_issue.carrier_tracking_no is distinct from v_tracking then
    perform private.add_shipment_event(p_issue_id, 'note', 'staff', v_carrier, 'แก้เลขพัสดุ');
  end if;

  v_result := jsonb_build_object(
    'issue_id', p_issue_id, 'issue_no', v_issue.issue_no, 'delivery_status', 'shipped',
    'carrier', v_carrier, 'carrier_tracking_no', v_tracking
  );
  perform private.idem_finish(p_idempotency_key, v_result);
  return v_result;
end;
$function$;

CREATE OR REPLACE FUNCTION public.set_shipment_status(p_issue_id uuid, p_status text, p_note text, p_idempotency_key uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_to text := lower(nullif(btrim(p_status), ''));
  v_note text := nullif(btrim(p_note), '');
  v_today date := (now() at time zone 'Asia/Bangkok')::date;
  v_replay jsonb;
  v_issue public.outbound_issues%rowtype;
  v_result jsonb;
begin
  if auth.uid() is null or not (select private.is_staff()) then
    perform private.raise_error('FORBIDDEN', 'staff only');
  end if;

  v_replay := private.idem_begin(
    p_idempotency_key, 'set_shipment_status',
    jsonb_build_object('issue_id', p_issue_id, 'status', v_to, 'note', v_note)
  );
  if v_replay is not null then
    return v_replay;
  end if;

  if v_to is null or v_to not in ('shipped', 'delivered', 'returned') then
    perform private.raise_error('VALIDATION_FAILED', 'status must be shipped, delivered or returned');
  end if;
  if char_length(v_note) > 500 then
    perform private.raise_error('VALIDATION_FAILED', 'note is longer than 500 characters');
  end if;

  select * into v_issue from public.outbound_issues where id = p_issue_id for update;
  if not found or v_issue.recipient_name is null then
    perform private.raise_error('NOT_FOUND', 'shipment');
  end if;

  if v_issue.delivery_status in ('pending', 'cancelled') or v_issue.delivery_status = v_to then
    perform private.raise_error('SHIPMENT_INVALID_TRANSITION', v_issue.delivery_status || ' -> ' || v_to);
  end if;
  if v_to = 'shipped' then
    if (v_issue.status_changed_at at time zone 'Asia/Bangkok')::date <> v_today then
      perform private.raise_error('SHIPMENT_UNDO_EXPIRED', v_issue.issue_no);
    end if;
  elsif v_issue.delivery_status = 'returned' then
    perform private.raise_error('SHIPMENT_INVALID_TRANSITION', v_issue.delivery_status || ' -> ' || v_to);
  end if;
  if v_to = 'returned' and coalesce(char_length(v_note), 0) < 5 then
    perform private.raise_error('REASON_REQUIRED', 'a note of at least 5 characters is required');
  end if;

  update public.outbound_issues
     set delivery_status = v_to,
         delivered_at = case v_to when 'delivered' then now() when 'shipped' then null else delivered_at end,
         status_note = v_note,
         status_changed_at = case when v_to = 'shipped' then null else now() end,
         status_changed_by = auth.uid()
   where id = p_issue_id;

  select * into v_issue from public.outbound_issues where id = p_issue_id;
  perform private.add_shipment_event(
    p_issue_id,
    case v_to when 'delivered' then 'delivered' when 'returned' then 'returned' else 'note' end,
    'staff', v_issue.carrier,
    case v_to when 'delivered' then 'ถึงผู้รับแล้ว' when 'returned' then 'พัสดุถูกส่งกลับ' else 'ย้อนสถานะกลับเป็น ส่งแล้ว' end
  );
  v_result := jsonb_build_object(
    'issue_id', v_issue.id,
    'issue_no', v_issue.issue_no,
    'delivery_status', v_issue.delivery_status,
    'delivered_at', v_issue.delivered_at,
    'status_note', v_issue.status_note
  );
  perform private.idem_finish(p_idempotency_key, v_result);
  return v_result;
end;
$function$;

CREATE OR REPLACE FUNCTION public.cancel_shipment(p_issue_id uuid, p_reason text, p_idempotency_key uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_reason text := nullif(btrim(p_reason), '');
  v_replay jsonb;
  v_issue public.outbound_issues%rowtype;
  v_mv record;
  v_back integer := 0;
  v_product_ids uuid[];
  v_pid uuid;
  v_result jsonb;
begin
  if auth.uid() is null or not (select private.is_staff()) then
    perform private.raise_error('FORBIDDEN', 'staff only');
  end if;

  v_replay := private.idem_begin(
    p_idempotency_key, 'cancel_shipment', jsonb_build_object('issue_id', p_issue_id, 'reason', v_reason)
  );
  if v_replay is not null then
    return v_replay;
  end if;

  if coalesce(char_length(v_reason), 0) < 5 then
    perform private.raise_error('REASON_REQUIRED', 'a reason of at least 5 characters is required');
  end if;
  if char_length(v_reason) > 500 then
    perform private.raise_error('VALIDATION_FAILED', 'reason is longer than 500 characters');
  end if;

  select * into v_issue from public.outbound_issues where id = p_issue_id for update;
  if not found or v_issue.recipient_name is null then
    perform private.raise_error('NOT_FOUND', 'shipment');
  end if;
  if v_issue.delivery_status <> 'pending' then
    perform private.raise_error('SHIPMENT_NOT_PENDING', v_issue.delivery_status);
  end if;

  select array_agg(distinct m.product_id) into v_product_ids
    from public.stock_movements m
   where m.reference_type = 'outbound_issue' and m.reference_id = p_issue_id and m.movement_type = 'issue';

  -- same lock order as the shipping calls: reservations, then the stock rows, then the cost pools
  perform private.reservation_lock(v_product_ids);
  perform 1
     from public.stock_levels sl
    where sl.product_id = any (v_product_ids)
    order by sl.product_id, sl.location_id, sl.lot_id
      for update of sl;
  foreach v_pid in array v_product_ids loop
    perform private.lock_cost_pools(
      v_pid,
      array(select distinct m.lot_id from public.stock_movements m
             where m.reference_type = 'outbound_issue' and m.reference_id = p_issue_id
               and m.movement_type = 'issue' and m.product_id = v_pid)
    );
  end loop;

  for v_mv in
    select m.product_id, m.location_id, m.lot_id, -m.qty_change as qty, m.unit_price
      from public.stock_movements m
     where m.reference_type = 'outbound_issue' and m.reference_id = p_issue_id and m.movement_type = 'issue'
     order by m.product_id, m.location_id, m.lot_id, m.id
  loop
    perform private.apply_movement(
      v_mv.product_id, v_mv.location_id, v_mv.lot_id, v_mv.qty, 'unpick', v_reason,
      'outbound_issue', p_issue_id, p_unit_price => v_mv.unit_price
    );
    v_back := v_back + v_mv.qty;
  end loop;

  update public.outbound_issues
     set delivery_status = 'cancelled', status_note = v_reason,
         status_changed_at = now(), status_changed_by = auth.uid()
   where id = p_issue_id;
  perform private.add_shipment_event(p_issue_id, 'cancelled', 'staff', null, 'ยกเลิกรายการส่ง');

  v_result := jsonb_build_object(
    'issue_id', p_issue_id, 'issue_no', v_issue.issue_no, 'delivery_status', 'cancelled', 'qty_returned_ea', v_back
  );
  perform private.idem_finish(p_idempotency_key, v_result);
  return v_result;
end;
$function$;

CREATE OR REPLACE FUNCTION public.import_shipments(p_customer_id uuid, p_warehouse_id uuid, p_rows jsonb, p_idempotency_key uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_replay jsonb;
  v_customer public.customers%rowtype;
  v_warehouse public.warehouses%rowtype;
  v_row jsonb;
  v_n integer;
  v_text text;
  v_product_ids uuid[];
  v_grp record;
  v_first record;
  v_short record;
  v_note text;
  v_lines jsonb;
  v_done jsonb;
  v_out jsonb := '[]'::jsonb;
  v_i integer := 0;
  v_result jsonb;
begin
  if auth.uid() is null or not (select private.is_staff()) then
    perform private.raise_error('FORBIDDEN', 'staff only');
  end if;

  v_replay := private.idem_begin(
    p_idempotency_key, 'import_shipments',
    jsonb_build_object('customer_id', p_customer_id, 'warehouse_id', p_warehouse_id, 'rows', p_rows)
  );
  if v_replay is not null then
    return v_replay;
  end if;

  if p_rows is null or jsonb_typeof(p_rows) <> 'array' or jsonb_array_length(p_rows) not between 1 and 2000 then
    perform private.raise_error('VALIDATION_FAILED', 'rows must be a list of 1 to 2000 items');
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

  -- 1. the shape of every row
  for v_row, v_n in
    select e.value, e.ordinality::integer from jsonb_array_elements(p_rows) with ordinality as e(value, ordinality)
  loop
    if jsonb_typeof(v_row) <> 'object' then
      perform private.raise_error('VALIDATION_FAILED', 'row ' || v_n || ': not an object');
    end if;
    v_text := nullif(btrim(v_row ->> 'ref'), '');
    if char_length(v_text) > 60 then
      perform private.raise_error('VALIDATION_FAILED', 'row ' || v_n || ': ref is longer than 60 characters');
    end if;
    v_text := nullif(btrim(v_row ->> 'name'), '');
    if v_text is null or char_length(v_text) > 200 then
      perform private.raise_error('VALIDATION_FAILED', 'row ' || v_n || ': name is required, at most 200 characters');
    end if;
    v_text := nullif(btrim(v_row ->> 'address'), '');
    if v_text is null or char_length(v_text) > 500 then
      perform private.raise_error('VALIDATION_FAILED', 'row ' || v_n || ': address is required, at most 500 characters');
    end if;
    if char_length(nullif(btrim(v_row ->> 'phone'), '')) > 30 then
      perform private.raise_error('VALIDATION_FAILED', 'row ' || v_n || ': phone is longer than 30 characters');
    end if;
    if char_length(nullif(btrim(v_row ->> 'postcode'), '')) > 10 then
      perform private.raise_error('VALIDATION_FAILED', 'row ' || v_n || ': postcode is longer than 10 characters');
    end if;
    if char_length(nullif(btrim(v_row ->> 'note'), '')) > 500 then
      perform private.raise_error('VALIDATION_FAILED', 'row ' || v_n || ': note is longer than 500 characters');
    end if;
    if char_length(nullif(btrim(v_row ->> 'activity'), '')) > 200
       or jsonb_typeof(v_row -> 'activity') not in ('string', 'null') then
      perform private.raise_error('VALIDATION_FAILED', 'row ' || v_n || ': activity');
    end if;
    v_text := nullif(btrim(v_row ->> 'sku'), '');
    if v_text is null or char_length(v_text) > 64 then
      perform private.raise_error('VALIDATION_FAILED', 'row ' || v_n || ': sku is required');
    end if;
    v_text := v_row ->> 'qty';
    if v_text is null or btrim(v_text) !~ '^[0-9]{1,9}$' or btrim(v_text)::bigint < 1 then
      perform private.raise_error('VALIDATION_FAILED', 'row ' || v_n || ': qty must be a whole number of at least 1');
    end if;
  end loop;

  -- 2. the rows as a table: normalised values, the product, the group
  create temporary table if not exists shipment_import_rows_v2 (
    n integer primary key, ref text, name text, phone text, address text, postcode text,
    activity text, note text, sku text, qty integer, product_id uuid, grp text, grp_no integer
  ) on commit drop;
  truncate pg_temp.shipment_import_rows_v2;

  insert into pg_temp.shipment_import_rows_v2 (n, ref, name, phone, address, postcode, activity, note, sku, qty, product_id, grp)
  select e.ordinality::integer,
         nullif(btrim(e.value ->> 'ref'), ''),
         btrim(e.value ->> 'name'),
         nullif(btrim(e.value ->> 'phone'), ''),
         btrim(e.value ->> 'address'),
         nullif(btrim(e.value ->> 'postcode'), ''),
         nullif(btrim(e.value ->> 'activity'), ''),
         nullif(btrim(e.value ->> 'note'), ''),
         btrim(e.value ->> 'sku'),
         btrim(e.value ->> 'qty')::integer,
         p.id,
         case when nullif(btrim(e.value ->> 'ref'), '') is not null
              then 'ref:' || btrim(e.value ->> 'ref')
              else 'to:' || jsonb_build_array(btrim(e.value ->> 'name'), btrim(e.value ->> 'address'), nullif(btrim(e.value ->> 'activity'), ''))::text end
    from jsonb_array_elements(p_rows) with ordinality as e(value, ordinality)
    left join public.products p
           on p.customer_id = p_customer_id and p.sku = btrim(e.value ->> 'sku');

  select r.n, r.sku into v_short from pg_temp.shipment_import_rows_v2 r where r.product_id is null order by r.n limit 1;
  if found then
    perform private.raise_error('SKU_NOT_FOUND', 'row ' || v_short.n || ': ' || v_short.sku);
  end if;

  -- rows of one ref must name the same recipient
  select r.n, r.ref into v_short
    from pg_temp.shipment_import_rows_v2 r
    join lateral (
      select f.name, f.phone, f.address, f.postcode
        from pg_temp.shipment_import_rows_v2 f where f.grp = r.grp order by f.n limit 1
    ) f on true
   where r.ref is not null
     and (r.name, r.address, coalesce(r.phone, ''), coalesce(r.postcode, ''))
         is distinct from (f.name, f.address, coalesce(f.phone, ''), coalesce(f.postcode, ''))
   order by r.n
   limit 1;
  if found then
    perform private.raise_error('VALIDATION_FAILED', 'row ' || v_short.n || ': a different recipient than the first row of ref ' || v_short.ref);
  end if;

  select r.n, r.ref into v_short
    from pg_temp.shipment_import_rows_v2 r
    join lateral (select f.activity from pg_temp.shipment_import_rows_v2 f where f.grp = r.grp order by f.n limit 1) f on true
   where r.ref is not null and r.activity is distinct from f.activity
   order by r.n limit 1;
  if found then
    perform private.raise_error('VALIDATION_FAILED', 'row ' || v_short.n || ': ref ' || v_short.ref || ' has two different activities');
  end if;

  update pg_temp.shipment_import_rows_v2 r set grp_no = g.no
    from (select x.grp, row_number() over (order by min(x.n)) as no from pg_temp.shipment_import_rows_v2 x group by x.grp) g
   where g.grp = r.grp;

  select array_agg(distinct r.product_id) into v_product_ids from pg_temp.shipment_import_rows_v2 r;

  -- 3. locks, then the stock check across the whole file (first row that runs the stock out)
  perform private.lock_for_shipping(p_warehouse_id, v_product_ids);

  select c.n, c.sku, c.need, h.have into v_short
    from (
      select r.n, r.sku, r.product_id, sum(r.qty) over (partition by r.product_id order by r.n) as need
        from pg_temp.shipment_import_rows_v2 r
    ) c
    join lateral (
      select coalesce(sum(f.qty), 0) as have
        from private.fefo_allocate(p_warehouse_id, c.product_id, 2000000000) f
    ) h on true
   where c.need > h.have
   order by c.n
   limit 1;
  if found then
    perform private.raise_error(
      'INSUFFICIENT_STOCK', 'row ' || v_short.n || ': ' || v_short.sku || ' needs ' || v_short.need || ', in stock ' || v_short.have
    );
  end if;

  -- 4. one pending shipment per group, in the order of the first row
  for v_grp in
    select r.grp_no, min(r.n) as first_n
      from pg_temp.shipment_import_rows_v2 r group by r.grp_no order by r.grp_no
  loop
    v_i := v_i + 1;
    select * into v_first from pg_temp.shipment_import_rows_v2 r where r.grp_no = v_grp.grp_no order by r.n limit 1;
    select nullif(concat_ws('; ',
             case when v_first.ref is not null then 'ref: ' || v_first.ref end,
             (select string_agg(distinct r.note, '; ') from pg_temp.shipment_import_rows_v2 r where r.grp_no = v_grp.grp_no and r.note is not null)
           ), '') into v_note;
    select jsonb_agg(jsonb_build_object('product_id', r.product_id, 'qty', r.qty) order by r.n) into v_lines
      from pg_temp.shipment_import_rows_v2 r where r.grp_no = v_grp.grp_no;
    v_done := private.ship_core(
      p_customer_id, p_warehouse_id, v_first.name, v_first.phone, v_first.address, v_first.postcode,
      null, null, left(v_note, 1000), v_lines, private.derived_key(p_idempotency_key, 'group:' || v_i), v_first.activity, 'import'
    );
    v_out := v_out || jsonb_build_object(
      'ref', v_first.ref,
      'issue_id', v_done -> 'issue_id',
      'issue_no', v_done -> 'issue_no',
      'rows', (select jsonb_agg(r.n order by r.n) from pg_temp.shipment_import_rows_v2 r where r.grp_no = v_grp.grp_no)
    );
  end loop;

  v_result := jsonb_build_object('count', jsonb_array_length(v_out), 'shipments', v_out);
  perform private.idem_finish(p_idempotency_key, v_result);
  return v_result;
end;
$function$;
