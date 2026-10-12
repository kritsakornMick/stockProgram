-- Phase 4 / A2: creating orders. create_order and import_orders reserve stock: they fail when a line
-- is more than the available quantity (sellable stock minus the units promised to open orders), so
-- the system can never promise what it does not have. There are no backorders.
-- Reservations are serialised per product by an advisory lock taken in ascending product id order.

-- The carriers an order can ship with (the labels live in src/lib/carriers.ts).
create function private.is_carrier_code(p_code text)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select p_code = any (array['FLASH', 'JT', 'KERRY', 'THAIPOST', 'SPX', 'NINJA', 'BEST', 'LALAMOVE', 'OWN', 'OTHER']);
$$;

-- Trims and checks the recipient of one order. Returns {name, phone, address, postcode}; a blank
-- optional value is null. The error detail names the field, never the value.
create function private.clean_recipient(p_recipient jsonb)
returns jsonb
language plpgsql
immutable
set search_path = ''
as $$
declare
  v_name text;
  v_phone text;
  v_address text;
  v_postcode text;
begin
  if p_recipient is null or jsonb_typeof(p_recipient) <> 'object' then
    perform private.raise_error('VALIDATION_FAILED', 'recipient');
  end if;
  v_name := nullif(btrim(p_recipient ->> 'name'), '');
  v_phone := nullif(btrim(p_recipient ->> 'phone'), '');
  v_address := nullif(btrim(p_recipient ->> 'address'), '');
  v_postcode := nullif(btrim(p_recipient ->> 'postcode'), '');
  if v_name is null or char_length(v_name) > 200 then
    perform private.raise_error('VALIDATION_FAILED', 'recipient name');
  end if;
  if v_address is null or char_length(v_address) > 500 then
    perform private.raise_error('VALIDATION_FAILED', 'recipient address');
  end if;
  if v_phone is not null and (char_length(v_phone) not between 3 and 30 or v_phone !~ '^[0-9+() .-]+$') then
    perform private.raise_error('VALIDATION_FAILED', 'recipient phone');
  end if;
  if v_postcode is not null and v_postcode !~ '^[0-9]{5}$' then
    perform private.raise_error('VALIDATION_FAILED', 'recipient postcode');
  end if;
  return jsonb_build_object('name', v_name, 'phone', v_phone, 'address', v_address, 'postcode', v_postcode);
end;
$$;

-- ---------------------------------------------------------------------------------------------
-- create_order
-- ---------------------------------------------------------------------------------------------
create function public.create_order(
  p_customer_id uuid,
  p_warehouse_id uuid,
  p_order_no text,
  p_recipient jsonb,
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
  v_order_no text := nullif(btrim(p_order_no), '');
  v_note text := nullif(btrim(p_note), '');
  v_replay jsonb;
  v_customer public.customers%rowtype;
  v_warehouse public.warehouses%rowtype;
  v_recipient jsonb;
  v_element jsonb;
  v_index integer;
  v_text text;
  v_product public.products%rowtype;
  v_ids uuid[] := '{}';
  v_shortage jsonb;
  v_order public.orders%rowtype;
  v_work jsonb := '[]'::jsonb;
  v_lines jsonb := '[]'::jsonb;
  v_line record;
  v_result jsonb;
begin
  if auth.uid() is null or not (select private.is_staff()) then
    perform private.raise_error('FORBIDDEN', 'staff only');
  end if;

  v_replay := private.idem_begin(
    p_idempotency_key, 'create_order',
    jsonb_build_object(
      'customer_id', p_customer_id, 'warehouse_id', p_warehouse_id, 'order_no', v_order_no,
      'recipient', p_recipient, 'note', v_note, 'items', p_items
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

  if v_order_no is not null and char_length(v_order_no) > 100 then
    perform private.raise_error('VALIDATION_FAILED', 'order number is longer than 100 characters');
  end if;
  if char_length(v_note) > 1000 then
    perform private.raise_error('VALIDATION_FAILED', 'note is longer than 1000 characters');
  end if;
  v_recipient := private.clean_recipient(p_recipient);

  if p_items is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) not between 1 and 200 then
    perform private.raise_error('VALIDATION_FAILED', 'an order has 1 to 200 lines');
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
    v_text := v_element ->> 'qty';
    if v_text is null or v_text !~ '^[0-9]{1,7}$' or v_text::bigint < 1 then
      perform private.raise_error('VALIDATION_FAILED', 'line ' || v_index || ': qty');
    end if;
    v_text := v_element ->> 'unit_price';
    if v_text is not null and v_text !~ '^[0-9]{1,10}(\.[0-9]{1,2})?$' then
      perform private.raise_error('VALIDATION_FAILED', 'line ' || v_index || ': unit_price');
    end if;
    v_ids := v_ids || (v_element ->> 'product_id')::uuid;
  end loop;

  if cardinality(v_ids) <> (select count(distinct x) from unnest(v_ids) as x) then
    perform private.raise_error('VALIDATION_FAILED', 'a product appears on two lines');
  end if;

  -- One entry per product, in the base unit, with its price.
  for v_element, v_index in
    select e.value, e.ordinality::integer from jsonb_array_elements(p_items) with ordinality as e(value, ordinality)
  loop
    select * into v_product from public.products where id = (v_element ->> 'product_id')::uuid;
    if not found then
      perform private.raise_error('NOT_FOUND', 'product on line ' || v_index);
    end if;
    if v_product.customer_id <> p_customer_id then
      perform private.raise_error('WRONG_CUSTOMER', v_product.sku);
    end if;
    if not v_product.is_active then
      perform private.raise_error('PRODUCT_INACTIVE', v_product.sku);
    end if;
    v_work := v_work || jsonb_build_object(
      'product_id', v_product.id,
      'sku', v_product.sku,
      'qty', private.to_base_qty(v_product.id, nullif(upper(btrim(v_element ->> 'uom')), ''), (v_element ->> 'qty')::integer),
      'unit_price', case
        when v_element ->> 'unit_price' is not null then (v_element ->> 'unit_price')::numeric
        else v_product.selling_price
      end,
      'line_no', v_index
    );
  end loop;

  if exists (
    select 1 from jsonb_to_recordset(v_work) as w(product_id uuid, sku text, qty integer, unit_price numeric, line_no integer)
     where w.qty > 100000
  ) then
    perform private.raise_error('INVALID_QUANTITY', 'a line is more than 100000 in the base unit');
  end if;

  -- Reserve: serialise per product, then compare each line with what is available.
  perform private.reservation_lock(v_ids);
  select jsonb_agg(
           jsonb_build_object('sku', x.sku, 'requested', x.qty, 'available', x.available)
           order by x.line_no)
    into v_shortage
    from (
      select w.sku, w.qty, w.line_no,
             greatest(private.sellable_on_hand(w.product_id, p_warehouse_id)
                      - private.product_reserved(w.product_id, p_warehouse_id), 0) as available
        from jsonb_to_recordset(v_work) as w(product_id uuid, sku text, qty integer, unit_price numeric, line_no integer)
    ) x
   where x.qty > x.available;
  if v_shortage is not null then
    perform private.raise_error('INSUFFICIENT_AVAILABLE', v_shortage::text);
  end if;

  if v_order_no is null then
    v_order_no := private.next_document_no('ORD');
  end if;
  if exists (select 1 from public.orders o where o.customer_id = p_customer_id and o.order_no = v_order_no) then
    perform private.raise_error('DUPLICATE_ORDER_NO', v_order_no);
  end if;

  begin
    insert into public.orders (
      customer_id, warehouse_id, order_no, recipient_name, recipient_phone, recipient_address,
      recipient_postcode, note, sla_due_at, created_by
    ) values (
      p_customer_id, p_warehouse_id, v_order_no,
      v_recipient ->> 'name', v_recipient ->> 'phone', v_recipient ->> 'address', v_recipient ->> 'postcode',
      v_note, private.compute_sla_due(now()), auth.uid()
    )
    returning * into v_order;
  exception when unique_violation then
    perform private.raise_error('DUPLICATE_ORDER_NO', v_order_no);
  end;

  for v_line in
    select w.* from jsonb_to_recordset(v_work) as w(product_id uuid, sku text, qty integer, unit_price numeric, line_no integer)
     order by w.line_no
  loop
    if v_line.unit_price is not null then
      perform private.check_price(v_line.unit_price);
    end if;
    insert into public.order_items (order_id, product_id, qty, unit_price)
    values (v_order.id, v_line.product_id, v_line.qty, v_line.unit_price);
    v_lines := v_lines || jsonb_build_object('product_id', v_line.product_id, 'qty', v_line.qty);
  end loop;

  v_result := jsonb_build_object(
    'id', v_order.id,
    'order_no', v_order.order_no,
    'tracking_code', v_order.tracking_code,
    'qr_code', v_order.qr_code,
    'sla_due_at', v_order.sla_due_at,
    'lines', v_lines
  );
  perform private.idem_finish(p_idempotency_key, v_result);
  return v_result;
end;
$$;

-- ---------------------------------------------------------------------------------------------
-- import_orders: one row per order line, grouped by order_no. All or nothing. Availability is
-- checked across the whole file (two orders for the same SKU must fit together).
-- ---------------------------------------------------------------------------------------------
create function public.import_orders(
  p_customer_id uuid,
  p_warehouse_id uuid,
  p_rows jsonb,
  p_idempotency_key uuid
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_replay jsonb;
  v_customer public.customers%rowtype;
  v_warehouse public.warehouses%rowtype;
  v_bad text;
  v_orders integer;
  v_lines integer;
  v_ids uuid[];
  v_shortage jsonb;
  v_created jsonb;
  v_result jsonb;
begin
  if auth.uid() is null or not (select private.is_staff()) then
    perform private.raise_error('FORBIDDEN', 'staff only');
  end if;

  v_replay := private.idem_begin(
    p_idempotency_key, 'import_orders',
    jsonb_build_object('customer_id', p_customer_id, 'warehouse_id', p_warehouse_id, 'rows', p_rows)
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

  if p_rows is null or jsonb_typeof(p_rows) <> 'array' or jsonb_array_length(p_rows) not between 1 and 10000 then
    perform private.raise_error('VALIDATION_FAILED', 'a file has 1 to 10000 rows');
  end if;
  if exists (select 1 from jsonb_array_elements(p_rows) e where jsonb_typeof(e) <> 'object') then
    perform private.raise_error('VALIDATION_FAILED', 'every row must be an object');
  end if;

  -- The rows as text first: a bad value becomes a row error, never a raw cast error.
  drop table if exists pg_temp.import_raw;
  drop table if exists pg_temp.import_lines;
  create temporary table pg_temp.import_raw on commit drop as
  select r.ordinality::integer as row_no,
         nullif(btrim(r.value ->> 'order_no'), '') as order_no,
         nullif(btrim(r.value ->> 'recipient_name'), '') as recipient_name,
         nullif(btrim(r.value ->> 'recipient_phone'), '') as recipient_phone,
         nullif(btrim(r.value ->> 'recipient_address'), '') as recipient_address,
         nullif(btrim(r.value ->> 'recipient_postcode'), '') as recipient_postcode,
         nullif(btrim(r.value ->> 'note'), '') as note,
         nullif(btrim(r.value ->> 'sku'), '') as sku,
         nullif(btrim(r.value ->> 'qty'), '') as qty_text,
         nullif(upper(btrim(r.value ->> 'uom')), '') as uom,
         nullif(btrim(r.value ->> 'unit_price'), '') as price_text
    from jsonb_array_elements(p_rows) with ordinality as r(value, ordinality);

  select string_agg('row ' || x.row_no || ' ' || x.problem, '; ' order by x.row_no) into v_bad
    from (
      select row_no,
             case
               when order_no is null or char_length(order_no) > 100 then 'order_no'
               when recipient_name is null or char_length(recipient_name) > 200 then 'recipient_name'
               when recipient_address is null or char_length(recipient_address) > 500 then 'recipient_address'
               when recipient_phone is not null
                    and (char_length(recipient_phone) not between 3 and 30 or recipient_phone !~ '^[0-9+() .-]+$') then 'recipient_phone'
               when recipient_postcode is not null and recipient_postcode !~ '^[0-9]{5}$' then 'recipient_postcode'
               when note is not null and char_length(note) > 1000 then 'note'
               when sku is null then 'sku'
               when qty_text is null or qty_text !~ '^[0-9]{1,7}$' or qty_text::bigint < 1 then 'qty'
               when price_text is not null and price_text !~ '^[0-9]{1,10}(\.[0-9]{1,2})?$' then 'unit_price'
             end as problem
        from pg_temp.import_raw
    ) x
   where x.problem is not null
   limit 20;
  if v_bad is not null then
    perform private.raise_error('VALIDATION_FAILED', v_bad);
  end if;

  -- Resolve every SKU inside this customer.
  select string_agg('row ' || r.row_no || ' ' || r.sku, '; ' order by r.row_no) into v_bad
    from (
      select ir.row_no, ir.sku
        from pg_temp.import_raw ir
        left join public.products p on p.customer_id = p_customer_id and p.sku = ir.sku
       where p.id is null
       order by ir.row_no
       limit 20
    ) r;
  if v_bad is not null then
    perform private.raise_error('PRODUCT_NOT_FOUND', v_bad);
  end if;
  select string_agg('row ' || r.row_no || ' ' || r.sku, '; ' order by r.row_no) into v_bad
    from (
      select ir.row_no, ir.sku
        from pg_temp.import_raw ir
        join public.products p on p.customer_id = p_customer_id and p.sku = ir.sku
       where not p.is_active
       order by ir.row_no
       limit 20
    ) r;
  if v_bad is not null then
    perform private.raise_error('PRODUCT_INACTIVE', v_bad);
  end if;

  -- Rows of one order must agree on the recipient, and a product appears once per order.
  select string_agg('row ' || x.row_no || ' ' || x.order_no, '; ' order by x.row_no) into v_bad
    from (
      select ir.row_no, ir.order_no
        from pg_temp.import_raw ir
        join (select distinct on (order_no) * from pg_temp.import_raw order by order_no, row_no) f
          on f.order_no = ir.order_no
       where (ir.recipient_name, ir.recipient_address, ir.recipient_phone, ir.recipient_postcode, ir.note)
             is distinct from (f.recipient_name, f.recipient_address, f.recipient_phone, f.recipient_postcode, f.note)
       order by ir.row_no
       limit 20
    ) x;
  if v_bad is not null then
    perform private.raise_error('VALIDATION_FAILED', v_bad);
  end if;
  select string_agg('row ' || x.row_no || ' ' || x.order_no, '; ' order by x.row_no) into v_bad
    from (
      select ir.row_no, ir.order_no
        from (select ir2.*, count(*) over (partition by ir2.order_no, ir2.sku) as same
                from pg_temp.import_raw ir2) ir
       where ir.same > 1
       order by ir.row_no
       limit 20
    ) x;
  if v_bad is not null then
    perform private.raise_error('DUPLICATE_SKU_IN_FILE', v_bad);
  end if;

  select count(distinct order_no), count(*) into v_orders, v_lines from pg_temp.import_raw;
  if v_orders > 2000 then
    perform private.raise_error('VALIDATION_FAILED', 'a file has at most 2000 orders');
  end if;

  select string_agg(x.order_no, ', ' order by x.order_no) into v_bad
    from (
      select distinct ir.order_no
        from pg_temp.import_raw ir
        join public.orders o on o.customer_id = p_customer_id and o.order_no = ir.order_no
       order by ir.order_no
       limit 20
    ) x;
  if v_bad is not null then
    perform private.raise_error('DUPLICATE_ORDER_NO', v_bad);
  end if;

  -- Lines in the base unit with their prices.
  create temporary table pg_temp.import_lines on commit drop as
  select ir.row_no, ir.order_no, p.id as product_id, p.sku,
         private.to_base_qty(p.id, ir.uom, ir.qty_text::integer) as qty,
         coalesce(ir.price_text::numeric, p.selling_price) as unit_price
    from pg_temp.import_raw ir
    join public.products p on p.customer_id = p_customer_id and p.sku = ir.sku;

  if exists (select 1 from pg_temp.import_lines l where l.qty > 100000) then
    perform private.raise_error('INVALID_QUANTITY', 'a line is more than 100000 in the base unit');
  end if;
  if exists (select 1 from pg_temp.import_lines l where l.unit_price is not null and (l.unit_price < 0 or l.unit_price <> round(l.unit_price, 2))) then
    perform private.raise_error('INVALID_PRICE', 'unit price');
  end if;

  select array_agg(distinct l.product_id) into v_ids from pg_temp.import_lines l;
  perform private.reservation_lock(v_ids);

  select jsonb_agg(
           jsonb_build_object('sku', x.sku, 'requested', x.requested, 'available', x.available)
           order by x.sku)
    into v_shortage
    from (
      select t.sku, t.requested,
             greatest(private.sellable_on_hand(t.product_id, p_warehouse_id)
                      - private.product_reserved(t.product_id, p_warehouse_id), 0) as available
        from (select l.product_id, l.sku, sum(l.qty) as requested
                from pg_temp.import_lines l group by l.product_id, l.sku) t
    ) x
   where x.requested > x.available;
  if v_shortage is not null then
    perform private.raise_error('INSUFFICIENT_AVAILABLE', v_shortage::text);
  end if;

  with firsts as (
    select distinct on (ir.order_no) ir.*
      from pg_temp.import_raw ir
     order by ir.order_no, ir.row_no
  ), made as (
    insert into public.orders (
      customer_id, warehouse_id, order_no, recipient_name, recipient_phone, recipient_address,
      recipient_postcode, note, sla_due_at, created_by
    )
    select p_customer_id, p_warehouse_id, f.order_no, f.recipient_name, f.recipient_phone,
           f.recipient_address, f.recipient_postcode, f.note, private.compute_sla_due(now()), auth.uid()
      from firsts f
     order by f.row_no
    returning id, order_no
  ), added as (
    insert into public.order_items (order_id, product_id, qty, unit_price)
    select m.id, l.product_id, l.qty, l.unit_price
      from pg_temp.import_lines l
      join made m on m.order_no = l.order_no
     order by l.row_no
    returning order_id
  )
  select jsonb_agg(jsonb_build_object('id', m.id, 'order_no', m.order_no) order by m.order_no)
    into v_created
    from made m;

  v_result := jsonb_build_object('orders', v_orders, 'lines', v_lines, 'created', v_created);
  perform private.idem_finish(p_idempotency_key, v_result);
  return v_result;
end;
$$;

-- ---------------------------------------------------------------------------------------------
-- available_for_products: what can still be promised, for the order form (staff)
-- ---------------------------------------------------------------------------------------------
create function public.available_for_products(p_warehouse_id uuid, p_product_ids uuid[])
returns table (product_id uuid, on_hand integer, reserved integer, available integer)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if auth.uid() is null or not (select private.is_staff()) then
    perform private.raise_error('FORBIDDEN', 'staff only');
  end if;
  if p_product_ids is null or cardinality(p_product_ids) > 200 then
    perform private.raise_error('VALIDATION_FAILED', 'at most 200 products');
  end if;
  return query
  select ids.id,
         private.sellable_on_hand(ids.id, p_warehouse_id),
         private.product_reserved(ids.id, p_warehouse_id),
         private.sellable_on_hand(ids.id, p_warehouse_id) - private.product_reserved(ids.id, p_warehouse_id)
    from unnest(p_product_ids) as ids(id)
    join public.products p on p.id = ids.id;
end;
$$;

revoke all on function private.is_carrier_code(text) from public, anon, authenticated;
revoke all on function private.clean_recipient(jsonb) from public, anon, authenticated;

revoke execute on function public.create_order(uuid, uuid, text, jsonb, text, jsonb, uuid) from public, anon;
revoke execute on function public.import_orders(uuid, uuid, jsonb, uuid) from public, anon;
revoke execute on function public.available_for_products(uuid, uuid[]) from public, anon;
grant execute on function public.create_order(uuid, uuid, text, jsonb, text, jsonb, uuid) to authenticated;
grant execute on function public.import_orders(uuid, uuid, jsonb, uuid) to authenticated;
grant execute on function public.available_for_products(uuid, uuid[]) to authenticated;
