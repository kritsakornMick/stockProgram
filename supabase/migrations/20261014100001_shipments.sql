-- Simple flow, step 1: a shipment is a goods issue with a recipient, a carrier and a delivery status.
--
--   * outbound_issues gets the recipient (name, phone, address, postcode), the carrier, the tracking
--     number and a delivery status (shipped, delivered, returned);
--   * ship_out is ONE call that creates the issue, takes the stock of every line (the same FEFO,
--     expired-lot, reservation, over-stock and override rules as issue_stock, because it calls
--     issue_stock) and closes the issue. All lines in one transaction: all or nothing;
--   * set_shipment_status lets staff mark the delivery;
--   * portal_shipments (the customer's own shipments) and shipments_list (staff) read them.
--
-- A shipment is an outbound_issues row with a recipient. Older issues have no recipient and are not
-- listed as shipments. No money is returned by any function here: a customer never sees money
-- (20261014090001_customers_see_no_money.sql). The customer select policy of outbound_issues and its
-- table-level select grant are unchanged; the new columns hold no money.

-- ---------------------------------------------------------------------------------------------
-- Columns
-- ---------------------------------------------------------------------------------------------

alter table public.outbound_issues
  add column recipient_name text,
  add column recipient_phone text,
  add column recipient_address text,
  add column recipient_postcode text,
  add column carrier text,
  add column carrier_tracking_no text,
  add column delivery_status text not null default 'shipped',
  add column delivered_at timestamptz,
  add column status_note text,
  -- When and by whom the delivery status was last changed away from 'shipped'. Only the same
  -- Bangkok day may undo a change, so the time is needed.
  add column status_changed_at timestamptz,
  add column status_changed_by uuid;

alter table public.outbound_issues
  add constraint outbound_issues_recipient_name_len check (recipient_name is null or char_length(recipient_name) between 1 and 200),
  add constraint outbound_issues_recipient_phone_len check (recipient_phone is null or char_length(recipient_phone) between 1 and 30),
  add constraint outbound_issues_recipient_address_len check (recipient_address is null or char_length(recipient_address) between 1 and 500),
  add constraint outbound_issues_recipient_postcode_len check (recipient_postcode is null or char_length(recipient_postcode) between 1 and 10),
  add constraint outbound_issues_carrier_len check (carrier is null or char_length(carrier) between 1 and 60),
  add constraint outbound_issues_tracking_len check (carrier_tracking_no is null or char_length(carrier_tracking_no) between 3 and 60),
  add constraint outbound_issues_status_note_len check (status_note is null or char_length(status_note) between 1 and 500),
  add constraint outbound_issues_delivery_status_check check (delivery_status in ('shipped', 'delivered', 'returned')),
  -- a recipient always comes with an address, and the other way round
  add constraint outbound_issues_recipient_pair check ((recipient_name is null) = (recipient_address is null)),
  -- 'delivered' has a delivery time, 'shipped' has none; 'returned' keeps the time of an earlier delivery
  add constraint outbound_issues_delivered_at_check check (
    (delivery_status <> 'delivered' or delivered_at is not null)
    and (delivery_status <> 'shipped' or delivered_at is null)
  ),
  add constraint outbound_issues_status_changed_check check (delivery_status = 'shipped' or status_changed_at is not null);

create index outbound_issues_customer_created_idx on public.outbound_issues (customer_id, created_at);
create index outbound_issues_tracking_idx on public.outbound_issues (carrier_tracking_no);
create index outbound_issues_shipment_status_idx on public.outbound_issues (delivery_status, created_at desc)
  where recipient_name is not null;

-- ---------------------------------------------------------------------------------------------
-- A key for one inner call, derived from the key of the outer call. The same outer key always gives
-- the same inner keys; the outer call returns its stored answer on a replay, so the inner calls are
-- never run twice.
-- ---------------------------------------------------------------------------------------------

create function private.derived_key(p_key uuid, p_label text)
returns uuid
language sql
immutable
set search_path = ''
as $$
  select md5(p_key::text || ':' || p_label)::uuid;
$$;

revoke all on function private.derived_key(uuid, text) from public, anon, authenticated;

-- ---------------------------------------------------------------------------------------------
-- ship_out
--   p_recipient  {name, phone?, address, postcode?}   name and address are required
--   p_lines      [{product_id, qty, uom?, allocations?, override_reason?}]   1 to 100 lines
-- Returns {issue_id, issue_no, lines:[{index, product_id, sku, qty_ea, override, allocations}]}.
-- The lines are issued in the order of their product id, so two shipments that share products take
-- the locks in the same order; the lock order inside one product is the one issue_stock uses.
-- ---------------------------------------------------------------------------------------------

create function public.ship_out(
  p_customer_id uuid,
  p_warehouse_id uuid,
  p_recipient jsonb,
  p_carrier text,
  p_tracking text,
  p_lines jsonb,
  p_note text,
  p_idempotency_key uuid
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  c_uuid constant text := '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$';
  v_today date := (now() at time zone 'Asia/Bangkok')::date;
  v_name text;
  v_phone text;
  v_address text;
  v_postcode text;
  v_carrier text := nullif(btrim(p_carrier), '');
  v_tracking text := upper(nullif(btrim(p_tracking), ''));
  v_note text := nullif(btrim(p_note), '');
  v_replay jsonb;
  v_customer public.customers%rowtype;
  v_warehouse public.warehouses%rowtype;
  v_element jsonb;
  v_index integer;
  v_text text;
  v_product_ids uuid[] := '{}';
  v_distinct integer;
  v_found integer;
  v_wrong_sku text;
  v_issue_id uuid;
  v_issue_no text;
  v_line record;
  v_done jsonb;
  v_sku text;
  v_lines jsonb := '[]'::jsonb;
  v_result jsonb;
begin
  if auth.uid() is null or not (select private.is_staff()) then
    perform private.raise_error('FORBIDDEN', 'staff only');
  end if;

  if p_recipient is null or jsonb_typeof(p_recipient) <> 'object' then
    perform private.raise_error('VALIDATION_FAILED', 'recipient');
  end if;
  v_name := nullif(btrim(p_recipient ->> 'name'), '');
  v_phone := nullif(btrim(p_recipient ->> 'phone'), '');
  v_address := nullif(btrim(p_recipient ->> 'address'), '');
  v_postcode := nullif(btrim(p_recipient ->> 'postcode'), '');

  v_replay := private.idem_begin(
    p_idempotency_key, 'ship_out',
    jsonb_build_object(
      'customer_id', p_customer_id, 'warehouse_id', p_warehouse_id,
      'recipient', jsonb_build_object('name', v_name, 'phone', v_phone, 'address', v_address, 'postcode', v_postcode),
      'carrier', v_carrier, 'tracking', v_tracking, 'lines', p_lines, 'note', v_note
    )
  );
  if v_replay is not null then
    return v_replay;
  end if;

  -- Shape of the input
  if v_name is null or char_length(v_name) > 200 then
    perform private.raise_error('VALIDATION_FAILED', 'recipient name is required, at most 200 characters');
  end if;
  if v_address is null or char_length(v_address) > 500 then
    perform private.raise_error('VALIDATION_FAILED', 'recipient address is required, at most 500 characters');
  end if;
  if char_length(v_phone) > 30 then
    perform private.raise_error('VALIDATION_FAILED', 'recipient phone is longer than 30 characters');
  end if;
  if char_length(v_postcode) > 10 then
    perform private.raise_error('VALIDATION_FAILED', 'recipient postcode is longer than 10 characters');
  end if;
  if char_length(v_carrier) > 60 then
    perform private.raise_error('VALIDATION_FAILED', 'carrier is longer than 60 characters');
  end if;
  -- A tracking number is letters, digits and dashes only (it goes into a carrier tracking link).
  if v_tracking is not null and v_tracking !~ '^[A-Z0-9-]{3,40}$' then
    perform private.raise_error('VALIDATION_FAILED', 'tracking number: letters, digits and dashes, 3 to 40 characters');
  end if;
  if char_length(v_note) > 1000 then
    perform private.raise_error('VALIDATION_FAILED', 'note is longer than 1000 characters');
  end if;

  if p_lines is null or jsonb_typeof(p_lines) <> 'array' or jsonb_array_length(p_lines) not between 1 and 100 then
    perform private.raise_error('VALIDATION_FAILED', 'lines must be a list of 1 to 100 items');
  end if;
  for v_element, v_index in
    select e.value, e.ordinality::integer from jsonb_array_elements(p_lines) with ordinality as e(value, ordinality)
  loop
    if jsonb_typeof(v_element) <> 'object' then
      perform private.raise_error('VALIDATION_FAILED', 'line ' || v_index || ': not an object');
    end if;
    v_text := v_element ->> 'product_id';
    if v_text is null or v_text !~ c_uuid then
      perform private.raise_error('VALIDATION_FAILED', 'line ' || v_index || ': product_id');
    end if;
    v_text := v_element ->> 'qty';
    if v_text is null or v_text !~ '^[0-9]{1,9}$' or v_text::bigint < 1 then
      perform private.raise_error('VALIDATION_FAILED', 'line ' || v_index || ': qty');
    end if;
    if jsonb_typeof(v_element -> 'uom') not in ('string', 'null') then
      perform private.raise_error('VALIDATION_FAILED', 'line ' || v_index || ': uom');
    end if;
    if jsonb_typeof(v_element -> 'allocations') not in ('array', 'null') then
      perform private.raise_error('VALIDATION_FAILED', 'line ' || v_index || ': allocations');
    end if;
    if jsonb_typeof(v_element -> 'override_reason') not in ('string', 'null') then
      perform private.raise_error('VALIDATION_FAILED', 'line ' || v_index || ': override_reason');
    end if;
    v_product_ids := v_product_ids || (v_element ->> 'product_id')::uuid;
  end loop;

  -- The customer, the warehouse and the products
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

  select count(distinct x) into v_distinct from unnest(v_product_ids) as x;
  select count(*) into v_found from public.products p where p.id = any (v_product_ids);
  if v_found <> v_distinct then
    perform private.raise_error('NOT_FOUND', 'product');
  end if;
  select p.sku into v_wrong_sku
    from public.products p
   where p.id = any (v_product_ids) and p.customer_id <> p_customer_id
   order by p.sku
   limit 1;
  if found then
    perform private.raise_error('WRONG_CUSTOMER', v_wrong_sku);
  end if;

  -- Locks, in the one global order every stock writer uses: the reservation locks of the products
  -- (by product id), then the stock rows of the products in this warehouse (by product, location,
  -- lot). issue_stock takes the same locks again for each line and finds them already held.
  perform private.reservation_lock(v_product_ids);
  perform 1
     from public.stock_levels sl
     join public.locations loc on loc.id = sl.location_id
    where sl.product_id = any (v_product_ids)
      and loc.warehouse_id = p_warehouse_id
      and sl.on_hand > 0
    order by sl.product_id, sl.location_id, sl.lot_id
      for update of sl;

  -- The issue. ship_to keeps the recipient name for the lists that show a destination.
  v_issue_no := private.next_document_no('GI');
  insert into public.outbound_issues (
    issue_no, customer_id, warehouse_id, ship_to, delivered_date, note, created_by,
    recipient_name, recipient_phone, recipient_address, recipient_postcode, carrier, carrier_tracking_no
  ) values (
    v_issue_no, p_customer_id, p_warehouse_id, v_name, v_today, v_note, auth.uid(),
    v_name, v_phone, v_address, v_postcode, v_carrier, v_tracking
  )
  returning id into v_issue_id;

  -- Every line goes through issue_stock: FEFO, expired lots, reservations, over-stock and the
  -- override rules are its rules. Any error aborts the whole call and rolls everything back.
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
      p_idempotency_key => private.derived_key(p_idempotency_key, 'line:' || v_line.idx)
    );
    select p.sku into v_sku from public.products p where p.id = v_line.product_id;
    -- The answer of issue_stock also carries the price and revenue; the shipment answer does not.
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

  -- Close the issue: delivered today (Bangkok), the delivery document is the tracking number, or
  -- the issue number when there is none.
  perform public.close_outbound_issue(
    v_issue_id, v_today, coalesce(v_tracking, v_issue_no), private.derived_key(p_idempotency_key, 'close')
  );

  v_result := jsonb_build_object(
    'issue_id', v_issue_id,
    'issue_no', v_issue_no,
    'lines', (select coalesce(jsonb_agg(l.value order by (l.value ->> 'index')::integer), '[]'::jsonb)
                from jsonb_array_elements(v_lines) as l(value))
  );
  perform private.idem_finish(p_idempotency_key, v_result);
  return v_result;
end;
$$;

-- ---------------------------------------------------------------------------------------------
-- set_shipment_status
--   shipped -> delivered | returned;  delivered -> returned;
--   delivered | returned -> shipped (undo) only on the Bangkok day the status was set.
-- 'returned' needs a note of at least 5 characters. The change is audited by the audit trigger of
-- outbound_issues (old and new row). The stock is not touched: goods that come back are received
-- with the normal receiving.
-- ---------------------------------------------------------------------------------------------

create function public.set_shipment_status(
  p_issue_id uuid,
  p_status text,
  p_note text,
  p_idempotency_key uuid
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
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

  if v_issue.delivery_status = v_to then
    perform private.raise_error('SHIPMENT_INVALID_TRANSITION', v_issue.delivery_status || ' -> ' || v_to);
  end if;
  if v_to = 'shipped' then
    -- undo: only on the day the status was set
    if (v_issue.status_changed_at at time zone 'Asia/Bangkok')::date <> v_today then
      perform private.raise_error('SHIPMENT_UNDO_EXPIRED', v_issue.issue_no);
    end if;
  elsif v_issue.delivery_status = 'returned' then
    -- returned can only be undone, not moved on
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
$$;

-- ---------------------------------------------------------------------------------------------
-- The reader both lists share. No money: the items are quantities only. Keyset pagination on a
-- sort key (newest first): creation time in UTC to the microsecond, then the issue number.
-- ---------------------------------------------------------------------------------------------

create function private.shipment_rows(
  p_customer_id uuid,
  p_status text,
  p_carrier text,
  p_search text,
  p_from date,
  p_to date,
  p_cursor text,
  p_limit integer
)
returns table (
  sort_key text,
  issue_id uuid,
  issue_no text,
  created_at timestamptz,
  customer_id uuid,
  customer_code text,
  customer_name text,
  recipient_name text,
  recipient_phone text,
  recipient_address text,
  recipient_postcode text,
  carrier text,
  carrier_tracking_no text,
  delivery_status text,
  delivered_at timestamptz,
  status_note text,
  status_changed_at timestamptz,
  items jsonb
)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_limit integer := coalesce(p_limit, 50);
  v_term text := nullif(btrim(p_search), '');
  v_pattern text;
  v_status text := lower(nullif(btrim(p_status), ''));
  v_carrier text := upper(nullif(btrim(p_carrier), ''));
  v_start timestamptz;
  v_end timestamptz;
begin
  if v_limit < 1 or v_limit > 200 then
    perform private.raise_error('VALIDATION_FAILED', 'limit must be between 1 and 200');
  end if;
  if char_length(p_cursor) > 400 then
    perform private.raise_error('VALIDATION_FAILED', 'cursor');
  end if;
  if v_status is not null and v_status not in ('shipped', 'delivered', 'returned') then
    perform private.raise_error('VALIDATION_FAILED', 'status');
  end if;
  if p_from is not null and p_to is not null and p_from > p_to then
    perform private.raise_error('VALIDATION_FAILED', 'from must not be after to');
  end if;
  if char_length(v_term) > 100 or char_length(v_carrier) > 60 then
    perform private.raise_error('VALIDATION_FAILED', 'search');
  end if;
  if v_term is not null then
    v_pattern := '%' || replace(replace(replace(v_term, '\', '\\'), '%', '\%'), '_', '\_') || '%';
  end if;
  v_start := (p_from::timestamp at time zone 'Asia/Bangkok');
  v_end := ((p_to + 1)::timestamp at time zone 'Asia/Bangkok');

  return query
  select to_char(i.created_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US') || chr(31) || i.issue_no,
         i.id, i.issue_no, i.created_at, i.customer_id, c.code, c.name,
         i.recipient_name, i.recipient_phone, i.recipient_address, i.recipient_postcode,
         i.carrier, i.carrier_tracking_no, i.delivery_status, i.delivered_at, i.status_note, i.status_changed_at,
         it.items
    from public.outbound_issues i
    join public.customers c on c.id = i.customer_id
    cross join lateral (
      select coalesce(jsonb_agg(jsonb_build_object('sku', x.sku, 'name', x.name, 'qty_ea', x.qty) order by x.sku), '[]'::jsonb) as items
        from (
          select p.sku, p.name, (-sum(m.qty_change))::integer as qty
            from public.stock_movements m
            join public.products p on p.id = m.product_id
           where m.reference_type = 'outbound_issue' and m.reference_id = i.id and m.movement_type = 'issue'
           group by p.id, p.sku, p.name
        ) x
    ) it
   where i.recipient_name is not null
     and (p_customer_id is null or i.customer_id = p_customer_id)
     and (v_status is null or i.delivery_status = v_status)
     and (v_carrier is null or upper(i.carrier) = v_carrier)
     and (p_from is null or i.created_at >= v_start)
     and (p_to is null or i.created_at < v_end)
     and (v_pattern is null
          or i.issue_no ilike v_pattern
          or i.recipient_name ilike v_pattern
          or i.carrier_tracking_no ilike v_pattern
          or exists (
               select 1
                 from public.stock_movements m
                 join public.products p on p.id = m.product_id
                where m.reference_type = 'outbound_issue' and m.reference_id = i.id and m.movement_type = 'issue'
                  and (p.sku ilike v_pattern or p.name ilike v_pattern)))
     and (p_cursor is null
          or (to_char(i.created_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US') || chr(31) || i.issue_no) collate "C"
             < p_cursor collate "C")
   order by (to_char(i.created_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US') || chr(31) || i.issue_no) collate "C" desc
   limit v_limit;
end;
$$;

revoke all on function private.shipment_rows(uuid, text, text, text, date, date, text, integer) from public, anon, authenticated;

-- ---------------------------------------------------------------------------------------------
-- portal_shipments: the caller's own shipments (customers only). No money, no phone number, no
-- internal id: the issue number identifies a shipment on screen.
-- ---------------------------------------------------------------------------------------------

create function public.portal_shipments(
  p_from date default null,
  p_to date default null,
  p_search text default null,
  p_cursor text default null,
  p_limit integer default 50
)
returns table (
  sort_key text,
  issue_no text,
  created_at timestamptz,
  recipient_name text,
  recipient_address text,
  recipient_postcode text,
  carrier text,
  carrier_tracking_no text,
  delivery_status text,
  delivered_at timestamptz,
  items jsonb
)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_customer uuid := private.portal_customer();
begin
  return query
  select r.sort_key, r.issue_no, r.created_at, r.recipient_name, r.recipient_address, r.recipient_postcode,
         r.carrier, r.carrier_tracking_no, r.delivery_status, r.delivered_at, r.items
    from private.shipment_rows(v_customer, null, null, p_search, p_from, p_to, p_cursor, p_limit) r
   order by r.sort_key collate "C" desc;
end;
$$;

-- ---------------------------------------------------------------------------------------------
-- shipments_list: staff, every customer or one. The portal fields plus the customer, the phone
-- number, the note of the last status change and the issue id (set_shipment_status takes it).
-- ---------------------------------------------------------------------------------------------

create function public.shipments_list(
  p_customer_id uuid default null,
  p_status text default null,
  p_carrier text default null,
  p_search text default null,
  p_from date default null,
  p_to date default null,
  p_cursor text default null,
  p_limit integer default 50
)
returns table (
  sort_key text,
  issue_id uuid,
  issue_no text,
  created_at timestamptz,
  customer_id uuid,
  customer_code text,
  customer_name text,
  recipient_name text,
  recipient_phone text,
  recipient_address text,
  recipient_postcode text,
  carrier text,
  carrier_tracking_no text,
  delivery_status text,
  delivered_at timestamptz,
  status_note text,
  status_changed_at timestamptz,
  items jsonb
)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
begin
  if auth.uid() is null or not (select private.is_staff()) then
    perform private.raise_error('FORBIDDEN', 'staff only');
  end if;
  return query
  select r.sort_key, r.issue_id, r.issue_no, r.created_at, r.customer_id, r.customer_code, r.customer_name,
         r.recipient_name, r.recipient_phone, r.recipient_address, r.recipient_postcode,
         r.carrier, r.carrier_tracking_no, r.delivery_status, r.delivered_at, r.status_note, r.status_changed_at,
         r.items
    from private.shipment_rows(p_customer_id, p_status, p_carrier, p_search, p_from, p_to, p_cursor, p_limit) r
   order by r.sort_key collate "C" desc;
end;
$$;

revoke all on function public.ship_out(uuid, uuid, jsonb, text, text, jsonb, text, uuid) from public, anon;
revoke all on function public.set_shipment_status(uuid, text, text, uuid) from public, anon;
revoke all on function public.portal_shipments(date, date, text, text, integer) from public, anon;
revoke all on function public.shipments_list(uuid, text, text, text, date, date, text, integer) from public, anon;
grant execute on function public.ship_out(uuid, uuid, jsonb, text, text, jsonb, text, uuid) to authenticated;
grant execute on function public.set_shipment_status(uuid, text, text, uuid) to authenticated;
grant execute on function public.portal_shipments(date, date, text, text, integer) to authenticated;
grant execute on function public.shipments_list(uuid, text, text, text, date, date, text, integer) to authenticated;
