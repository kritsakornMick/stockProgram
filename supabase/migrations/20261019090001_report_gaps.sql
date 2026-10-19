-- Shipment activity, private delivery proofs, and allocation-level reports.
-- No existing rows or stock ledger entries are modified by this migration.
-- Null activity keeps the old ship_out fingerprint so retries issued before this migration still work.

drop function public.ship_out(uuid, uuid, jsonb, text, text, jsonb, text, uuid);
drop function private.ship_core(uuid, uuid, text, text, text, text, text, text, text, jsonb, uuid);
create function private.ship_core(
  p_customer_id uuid,
  p_warehouse_id uuid,
  p_name text,
  p_phone text,
  p_address text,
  p_postcode text,
  p_carrier text,
  p_tracking text,
  p_note text,
  p_lines jsonb,
  p_key uuid,
  p_activity_ref text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_today date := (now() at time zone 'Asia/Bangkok')::date;
  v_issue_id uuid;
  v_issue_no text;
  v_line record;
  v_done jsonb;
  v_sku text;
  v_lines jsonb := '[]'::jsonb;
begin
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
$$;

create or replace function public.ship_out(
  p_customer_id uuid,
  p_warehouse_id uuid,
  p_recipient jsonb,
  p_carrier text,
  p_tracking text,
  p_lines jsonb,
  p_note text,
  p_idempotency_key uuid,
  p_activity_ref text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  c_uuid constant text := '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$';
  v_name text;
  v_phone text;
  v_address text;
  v_postcode text;
  v_carrier text := nullif(btrim(p_carrier), '');
  v_tracking text := upper(nullif(btrim(p_tracking), ''));
  v_note text := nullif(btrim(p_note), '');
  v_activity text := nullif(btrim(p_activity_ref), '');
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
    ) || case when v_activity is null then '{}'::jsonb else jsonb_build_object('activity_ref', v_activity) end
  );
  if v_replay is not null then
    return v_replay;
  end if;

  if char_length(v_activity) > 200 then
    perform private.raise_error('VALIDATION_FAILED', 'activity_ref');
  end if;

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

  perform private.lock_for_shipping(p_warehouse_id, v_product_ids);

  v_result := private.ship_core(
    p_customer_id, p_warehouse_id, v_name, v_phone, v_address, v_postcode, v_carrier, v_tracking,
    v_note, p_lines, p_idempotency_key, v_activity
  );
  perform private.idem_finish(p_idempotency_key, v_result);
  return v_result;
end;
$$;

create or replace function public.import_shipments(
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
      null, null, left(v_note, 1000), v_lines, private.derived_key(p_idempotency_key, 'group:' || v_i), v_first.activity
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
$$;

create table public.shipment_proofs (
  id uuid primary key default gen_random_uuid(),
  issue_id uuid not null references public.outbound_issues(id),
  customer_id uuid not null references public.customers(id),
  file_key text not null unique check (file_key ~ '^shipments/[0-9a-f-]{36}/[0-9a-f-]{36}\.(webp|jpg|pdf)$'),
  content_type text not null check (content_type in ('image/webp', 'image/jpeg', 'application/pdf')),
  size_bytes integer not null check (size_bytes between 1 and 5242880),
  note text check (char_length(note) <= 200),
  created_at timestamptz not null default now(),
  created_by uuid not null default auth.uid()
);
create index shipment_proofs_issue_idx on public.shipment_proofs(issue_id);
create index shipment_proofs_customer_idx on public.shipment_proofs(customer_id);
alter table public.shipment_proofs enable row level security;
revoke all on public.shipment_proofs from public, anon, authenticated;
grant select on public.shipment_proofs to authenticated;
create policy shipment_proofs_select on public.shipment_proofs for select to authenticated
  using ((select private.is_staff()) or customer_id = (select private.current_customer_id()));
create trigger shipment_proofs_audit after insert or update or delete on public.shipment_proofs
  for each row execute function private.audit_row();

create function public.set_shipment_activity(p_issue_id uuid, p_activity_ref text, p_idempotency_key uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_activity text := nullif(btrim(p_activity_ref), '');
  v_issue public.outbound_issues%rowtype;
  v_result jsonb;
begin
  if auth.uid() is null or not (select private.is_staff()) then
    perform private.raise_error('FORBIDDEN', 'staff only');
  end if;
  v_result := private.idem_begin(p_idempotency_key, 'set_shipment_activity',
    jsonb_build_object('issue_id', p_issue_id, 'activity_ref', v_activity));
  if v_result is not null then return v_result; end if;
  if char_length(v_activity) > 200 then
    perform private.raise_error('VALIDATION_FAILED', 'activity_ref');
  end if;
  select * into v_issue from public.outbound_issues where id = p_issue_id for update;
  if not found or v_issue.recipient_name is null then perform private.raise_error('NOT_FOUND', 'shipment'); end if;
  if v_issue.delivery_status = 'cancelled' then
    perform private.raise_error('SHIPMENT_INVALID_TRANSITION', 'cancelled');
  end if;
  update public.outbound_issues set activity_ref = v_activity where id = p_issue_id;
  v_result := jsonb_build_object('issue_id', p_issue_id, 'issue_no', v_issue.issue_no, 'activity_ref', v_activity);
  perform private.idem_finish(p_idempotency_key, v_result);
  return v_result;
end;
$$;

create function public.add_shipment_proof(
  p_issue_id uuid, p_file_key text, p_content_type text, p_size_bytes integer, p_note text, p_idempotency_key uuid
)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_issue public.outbound_issues%rowtype;
  v_note text := nullif(btrim(p_note), '');
  v_id uuid;
  v_result jsonb;
begin
  if auth.uid() is null or not (select private.is_staff()) then
    perform private.raise_error('FORBIDDEN', 'staff only');
  end if;
  v_result := private.idem_begin(p_idempotency_key, 'add_shipment_proof',
    jsonb_build_object('issue_id', p_issue_id, 'file_key', p_file_key,
      'content_type', p_content_type, 'size_bytes', p_size_bytes, 'note', v_note));
  if v_result is not null then return v_result; end if;
  if p_file_key is null or p_file_key !~ '^shipments/[0-9a-f-]{36}/[0-9a-f-]{36}\.(webp|jpg|pdf)$'
     or split_part(p_file_key, '/', 2) <> p_issue_id::text
     or p_content_type is null or p_content_type not in ('image/webp', 'image/jpeg', 'application/pdf')
     or p_size_bytes is null or p_size_bytes not between 1 and 5242880 or char_length(v_note) > 200
     or split_part(p_file_key, '.', 2) <> (case p_content_type when 'image/webp' then 'webp' when 'image/jpeg' then 'jpg' else 'pdf' end) then
    perform private.raise_error('VALIDATION_FAILED', 'proof');
  end if;
  -- Serialise additions and cancellations on the shipment, so concurrent uploads cannot exceed five.
  select * into v_issue from public.outbound_issues where id = p_issue_id for update;
  if not found or v_issue.recipient_name is null then perform private.raise_error('NOT_FOUND', 'shipment'); end if;
  if v_issue.delivery_status = 'cancelled' then perform private.raise_error('SHIPMENT_INVALID_TRANSITION', 'cancelled'); end if;
  if (select count(*) from public.shipment_proofs where issue_id = p_issue_id) >= 5 then
    perform private.raise_error('PROOF_LIMIT', 'shipment');
  end if;
  insert into public.shipment_proofs(issue_id, customer_id, file_key, content_type, size_bytes, note)
    values(p_issue_id, v_issue.customer_id, p_file_key, p_content_type, p_size_bytes, v_note) returning id into v_id;
  v_result := jsonb_build_object('proof_id', v_id, 'issue_id', p_issue_id, 'file_key', p_file_key);
  perform private.idem_finish(p_idempotency_key, v_result);
  return v_result;
end;
$$;

create function public.remove_shipment_proof(p_proof_id uuid, p_idempotency_key uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_proof public.shipment_proofs%rowtype;
  v_result jsonb;
begin
  if auth.uid() is null or not (select private.is_staff()) then
    perform private.raise_error('FORBIDDEN', 'staff only');
  end if;
  v_result := private.idem_begin(p_idempotency_key, 'remove_shipment_proof', jsonb_build_object('proof_id', p_proof_id));
  if v_result is not null then return v_result; end if;
  select * into v_proof from public.shipment_proofs where id = p_proof_id;
  if not found then perform private.raise_error('NOT_FOUND', 'proof'); end if;
  perform 1 from public.outbound_issues where id = v_proof.issue_id for update;
  delete from public.shipment_proofs where id = p_proof_id;
  if not found then perform private.raise_error('NOT_FOUND', 'proof'); end if;
  v_result := jsonb_build_object('proof_id', p_proof_id, 'file_key', v_proof.file_key);
  perform private.idem_finish(p_idempotency_key, v_result);
  return v_result;
end;
$$;

drop function public.shipments_list(uuid, text, text, text, date, date, text, integer);
drop function public.portal_shipments(date, date, text, text, integer);
drop function private.shipment_rows(uuid, text, text, text, date, date, text, integer);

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
  items jsonb,
  activity_ref text,
  proof_count integer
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
  if v_status is not null and v_status not in ('pending', 'shipped', 'delivered', 'returned', 'cancelled') then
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
         it.items, i.activity_ref,
         (select count(*)::integer from public.shipment_proofs sp where sp.issue_id = i.id)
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
          or i.activity_ref ilike v_pattern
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
  items jsonb,
  activity_ref text,
  proof_count integer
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
         r.items, r.activity_ref, r.proof_count
    from private.shipment_rows(p_customer_id, p_status, p_carrier, p_search, p_from, p_to, p_cursor, p_limit) r
   order by r.sort_key collate "C" desc;
end;
$$;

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
  recipient_phone text,
  recipient_address text,
  recipient_postcode text,
  carrier text,
  carrier_tracking_no text,
  delivery_status text,
  delivered_at timestamptz,
  items jsonb,
  activity_ref text,
  proof_count integer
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
  select r.sort_key, r.issue_no, r.created_at, r.recipient_name, r.recipient_phone, r.recipient_address,
         r.recipient_postcode, r.carrier, r.carrier_tracking_no, r.delivery_status, r.delivered_at, r.items, r.activity_ref, r.proof_count
    from private.shipment_rows(v_customer, null, null, p_search, p_from, p_to, p_cursor, p_limit) r
   order by r.sort_key collate "C" desc;
end;
$$;

-- Indexes support the shipment keyset and the two ledger lookups, including receipt imports.
create index outbound_shipments_created_idx on public.outbound_issues(created_at desc, id desc)
  where recipient_name is not null;
create index outbound_shipments_customer_created_idx on public.outbound_issues(customer_id, created_at desc, id desc)
  where recipient_name is not null;
create index stock_shipment_allocations_idx on public.stock_movements(reference_id, id desc)
  where reference_type = 'outbound_issue' and movement_type = 'issue' and qty_change < 0;
create index stock_receipt_product_lot_idx on public.stock_movements(product_id, lot_id, reference_id)
  where reference_type in ('inbound_receipt', 'stock_import') and movement_type in ('receive', 'import') and qty_change > 0;

create function private.shipment_line_rows(
  p_customer_id uuid, p_from date, p_to date, p_status text, p_search text, p_cursor text, p_limit integer
)
returns table (sort_key text, issue_no text, shipped_date date, delivery_status text, delivered_at timestamptz,
  carrier text, carrier_tracking_no text, delivery_doc_no text, recipient_name text, recipient_phone text,
  recipient_address text, recipient_postcode text, activity_ref text, customer_code text,
  sku text, product_name text, product_description text, lot_no text, expiry_date date, received_date date,
  qty_ea integer, proof_count integer, note text)
language plpgsql stable security definer set search_path = '' as $$
#variable_conflict use_column
declare
  v_status text := lower(nullif(btrim(p_status), ''));
  v_term text := nullif(btrim(p_search), '');
  v_pattern text;
  v_start timestamptz := p_from::timestamp at time zone 'Asia/Bangkok';
  v_end timestamptz := (p_to + 1)::timestamp at time zone 'Asia/Bangkok';
  v_time timestamptz;
  v_issue uuid;
  v_movement bigint;
begin
  if auth.uid() is null or not ((select private.is_staff())
     or (p_customer_id is not null and p_customer_id = (select private.current_customer_id()))) then
    perform private.raise_error('FORBIDDEN', 'staff or own customer');
  end if;
  if p_limit is null or p_limit not between 1 and 200
     or char_length(v_term) > 100
     or (v_status is not null and v_status not in ('pending', 'shipped', 'delivered', 'returned', 'cancelled'))
     or (p_from is not null and p_to is not null and p_from > p_to) then
    perform private.raise_error('VALIDATION_FAILED', 'report filters');
  end if;
  if p_cursor is not null then
    if p_cursor !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}\.[0-9]{6}\|[0-9a-f-]{36}\|[0-9]{20}$' then
      perform private.raise_error('VALIDATION_FAILED', 'cursor');
    end if;
    begin
      v_time := (split_part(p_cursor, '|', 1) || '+00')::timestamptz;
      v_issue := split_part(p_cursor, '|', 2)::uuid;
      v_movement := split_part(p_cursor, '|', 3)::bigint;
    exception when invalid_text_representation or datetime_field_overflow or invalid_datetime_format or numeric_value_out_of_range then
      perform private.raise_error('VALIDATION_FAILED', 'cursor');
    end;
  end if;
  if v_term is not null then
    v_pattern := '%' || replace(replace(replace(v_term, '\', '\\'), '%', '\%'), '_', '\_') || '%';
  end if;
  return query
  select to_char(i.created_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US') || '|' || i.id::text || '|' || lpad(m.id::text, 20, '0'),
         i.issue_no, (i.created_at at time zone 'Asia/Bangkok')::date, i.delivery_status, i.delivered_at,
         i.carrier, i.carrier_tracking_no, i.delivery_doc_no,
         i.recipient_name, i.recipient_phone, i.recipient_address, i.recipient_postcode, i.activity_ref, c.code,
         p.sku, p.name, p.description, l.lot_no, l.expiry_date,
         case when m.lot_id is not null then (
           -- Receipts write receive movements with reference_type inbound_receipt; bulk stock
           -- imports create an inbound_receipts row too, referenced by stock_import movements.
           -- Match BOTH product and lot, across locations, and use the receipt's business date.
           -- This is earliest receipt provenance, not an assertion of per-unit FIFO tracing.
           select min(r.received_date)
             from public.stock_movements rm
             join public.inbound_receipts r on r.id = rm.reference_id
            where rm.product_id = m.product_id and rm.lot_id = m.lot_id
              and rm.reference_type in ('inbound_receipt', 'stock_import')
              and rm.movement_type in ('receive', 'import') and rm.qty_change > 0
         ) end,
         -m.qty_change, (select count(*)::integer from public.shipment_proofs sp where sp.issue_id = i.id), i.note
    from public.outbound_issues i
    join public.customers c on c.id = i.customer_id
    join public.stock_movements m on m.reference_id = i.id and m.reference_type = 'outbound_issue'
                                and m.movement_type = 'issue' and m.qty_change < 0
    join public.products p on p.id = m.product_id
    left join public.lots l on l.id = m.lot_id
   where i.recipient_name is not null
     and (p_customer_id is null or i.customer_id = p_customer_id)
     and ((v_status is null and i.delivery_status <> 'cancelled') or i.delivery_status = v_status)
     and (p_from is null or i.created_at >= v_start)
     and (p_to is null or i.created_at < v_end)
     and (p_cursor is null or (i.created_at, i.id, m.id) < (v_time, v_issue, v_movement))
     and (v_pattern is null or i.issue_no ilike v_pattern or i.activity_ref ilike v_pattern
          or i.recipient_name ilike v_pattern or i.carrier_tracking_no ilike v_pattern
          or p.sku ilike v_pattern or p.name ilike v_pattern or p.description ilike v_pattern or l.lot_no ilike v_pattern)
   order by i.created_at desc, i.id desc, m.id desc
   limit p_limit;
end;
$$;

create function public.report_shipment_lines(p_customer_id uuid default null, p_from date default null, p_to date default null, p_status text default null,
  p_search text default null, p_cursor text default null, p_limit integer default 200)
returns table (sort_key text, issue_no text, shipped_date date, delivery_status text, delivered_at timestamptz,
  carrier text, carrier_tracking_no text, delivery_doc_no text, recipient_name text, recipient_phone text,
  recipient_address text, recipient_postcode text, activity_ref text, customer_code text,
  sku text, product_name text, product_description text, lot_no text, expiry_date date, received_date date,
  qty_ea integer, proof_count integer, note text)
language plpgsql stable security definer set search_path = '' as $$
begin
  if auth.uid() is null or not (select private.is_staff()) then
    perform private.raise_error('FORBIDDEN', 'staff only');
  end if;
  return query select * from private.shipment_line_rows(p_customer_id, p_from, p_to, p_status, p_search, p_cursor, p_limit);
end;
$$;

create function public.portal_shipment_lines(p_from date default null, p_to date default null, p_status text default null,
  p_search text default null, p_cursor text default null, p_limit integer default 200)
returns table (sort_key text, issue_no text, shipped_date date, delivery_status text, delivered_at timestamptz,
  carrier text, carrier_tracking_no text, delivery_doc_no text, recipient_name text, recipient_phone text,
  recipient_address text, recipient_postcode text, activity_ref text,
  sku text, product_name text, product_description text, lot_no text, expiry_date date, received_date date,
  qty_ea integer, proof_count integer, note text)
language plpgsql stable security definer set search_path = '' as $$
declare
  v_customer uuid := private.portal_customer();
begin
  return query select r.sort_key, r.issue_no, r.shipped_date, r.delivery_status, r.delivered_at, r.carrier, r.carrier_tracking_no, r.delivery_doc_no, r.recipient_name, r.recipient_phone, r.recipient_address, r.recipient_postcode, r.activity_ref, r.sku, r.product_name, r.product_description, r.lot_no, r.expiry_date, r.received_date, r.qty_ea, r.proof_count, r.note
    from private.shipment_line_rows(v_customer, p_from, p_to, p_status, p_search, p_cursor, p_limit) r;
end;
$$;

revoke all on function private.ship_core(uuid, uuid, text, text, text, text, text, text, text, jsonb, uuid, text) from public, anon, authenticated;

revoke all on function private.shipment_rows(uuid, text, text, text, date, date, text, integer) from public, anon, authenticated;

revoke all on function private.shipment_line_rows(uuid, date, date, text, text, text, integer) from public, anon, authenticated;

revoke all on function public.ship_out(uuid, uuid, jsonb, text, text, jsonb, text, uuid, text) from public, anon;
grant execute on function public.ship_out(uuid, uuid, jsonb, text, text, jsonb, text, uuid, text) to authenticated;

revoke all on function public.set_shipment_activity(uuid, text, uuid) from public, anon;
grant execute on function public.set_shipment_activity(uuid, text, uuid) to authenticated;

revoke all on function public.add_shipment_proof(uuid, text, text, integer, text, uuid) from public, anon;
grant execute on function public.add_shipment_proof(uuid, text, text, integer, text, uuid) to authenticated;

revoke all on function public.remove_shipment_proof(uuid, uuid) from public, anon;
grant execute on function public.remove_shipment_proof(uuid, uuid) to authenticated;

revoke all on function public.shipments_list(uuid, text, text, text, date, date, text, integer) from public, anon;
grant execute on function public.shipments_list(uuid, text, text, text, date, date, text, integer) to authenticated;

revoke all on function public.portal_shipments(date, date, text, text, integer) from public, anon;
grant execute on function public.portal_shipments(date, date, text, text, integer) to authenticated;

revoke all on function public.report_shipment_lines(uuid, date, date, text, text, text, integer) from public, anon;
grant execute on function public.report_shipment_lines(uuid, date, date, text, text, text, integer) to authenticated;

revoke all on function public.portal_shipment_lines(date, date, text, text, text, integer) from public, anon;
grant execute on function public.portal_shipment_lines(date, date, text, text, text, integer) to authenticated;
