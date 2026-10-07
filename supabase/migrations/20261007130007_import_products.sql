-- Phase 1 / A6: bulk product import.
--
-- p_rows is a JSON array of {sku, name, description?, unit?, barcode?, reorder_point?,
-- track_lots?, track_expiry?, track_serial?, case_uom?, case_label?, case_qty?}.
-- The whole import is one transaction: either every row is written or none. Omitted track_*
-- values on new products follow the customer/app defaults (private.apply_product_defaults);
-- on updates they keep the existing value. Blank optional values on update keep the existing
-- value too (an import cannot clear a field).

create function public.import_products(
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
             r.track_lots, r.track_expiry, r.track_serial
        from jsonb_to_recordset(p_rows) as r(
          sku text, name text, description text, unit text, barcode text, reorder_point text,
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
           r.track_lots, r.track_expiry, r.track_serial
      from jsonb_to_recordset(p_rows) as r(
        sku text, name text, description text, unit text, barcode text, reorder_point text,
        track_lots boolean, track_expiry boolean, track_serial boolean
      )
  ),
  ins as (
    insert into public.products (
      customer_id, sku, name, description, unit, barcode, reorder_point,
      track_lots, track_expiry, track_serial
    )
    select p_customer_id, r.sku, r.name, r.description, coalesce(r.unit, 'EA'), r.barcode,
           coalesce(r.reorder_point, 0), r.track_lots, r.track_expiry, r.track_serial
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

revoke all on function public.import_products(uuid, jsonb, boolean, uuid) from public, anon;
grant execute on function public.import_products(uuid, jsonb, boolean, uuid) to authenticated;
