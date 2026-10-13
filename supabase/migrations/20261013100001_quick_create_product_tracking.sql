-- quick_create_product (unknown barcode panel): optional explicit tracking flags.
-- Null (the default) means "not chosen": the insert passes null, so the trigger
-- private.apply_product_defaults fills the flag from the customer's defaults, then the app
-- setting serial_default_new_products (serials only). Everything else is unchanged.

drop function public.quick_create_product(uuid, text, text, text, text, text, integer, text, numeric, numeric, uuid);

create function public.quick_create_product(
  p_customer_id uuid,
  p_sku text,
  p_name text,
  p_unit text,
  p_barcode text,
  p_case_uom text,
  p_case_qty integer,
  p_case_barcode text,
  p_standard_cost numeric,
  p_selling_price numeric,
  p_idempotency_key uuid,
  p_track_lots boolean default null,
  p_track_expiry boolean default null,
  p_track_serial boolean default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_sku text := nullif(btrim(p_sku), '');
  v_name text := nullif(btrim(p_name), '');
  v_unit text := coalesce(nullif(btrim(p_unit), ''), 'EA');
  v_barcode text;
  v_case_uom text := upper(nullif(btrim(p_case_uom), ''));
  v_case_barcode text;
  v_replay jsonb;
  v_customer public.customers%rowtype;
  v_id uuid;
  v_result jsonb;
begin
  if auth.uid() is null or not (select private.is_staff()) then
    perform private.raise_error('FORBIDDEN', 'staff only');
  end if;

  v_replay := private.idem_begin(
    p_idempotency_key, 'quick_create_product',
    jsonb_build_object(
      'customer_id', p_customer_id, 'sku', v_sku, 'name', v_name, 'unit', v_unit,
      'barcode', p_barcode, 'case_uom', v_case_uom, 'case_qty', p_case_qty,
      'case_barcode', p_case_barcode, 'standard_cost', p_standard_cost, 'selling_price', p_selling_price,
      'track_lots', p_track_lots, 'track_expiry', p_track_expiry, 'track_serial', p_track_serial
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

  if v_sku is null or char_length(v_sku) > 64 then
    perform private.raise_error('VALIDATION_FAILED', 'sku');
  end if;
  if v_name is null or char_length(v_name) > 300 then
    perform private.raise_error('VALIDATION_FAILED', 'name');
  end if;
  if char_length(v_unit) > 20 then
    perform private.raise_error('VALIDATION_FAILED', 'unit');
  end if;
  if nullif(btrim(p_barcode), '') is not null then
    v_barcode := private.check_barcode_text(p_barcode);
  end if;
  if p_standard_cost is not null then
    perform private.check_cost(p_standard_cost);
  end if;
  if p_selling_price is not null
     and (p_selling_price < 0 or p_selling_price > 999999999999.99 or scale(p_selling_price) > 2) then
    perform private.raise_error('INVALID_PRICE', 'a price must be 0 or more with at most 2 decimals');
  end if;

  -- A pack size: code and quantity together (the barcode of the pack is optional).
  if (v_case_uom is null) <> (p_case_qty is null) then
    perform private.raise_error('VALIDATION_FAILED', 'case_uom and case_qty go together');
  end if;
  if v_case_uom is not null then
    if v_case_uom !~ '^[A-Z]{1,10}$' or p_case_qty not between 2 and 100000 then
      perform private.raise_error('VALIDATION_FAILED', 'case_uom / case_qty');
    end if;
    if nullif(btrim(p_case_barcode), '') is not null then
      v_case_barcode := private.check_barcode_text(p_case_barcode);
    end if;
  elsif nullif(btrim(p_case_barcode), '') is not null then
    perform private.raise_error('VALIDATION_FAILED', 'a case barcode needs a case size');
  end if;

  if p_track_expiry is true and p_track_lots is false then
    perform private.raise_error('VALIDATION_FAILED', 'track_expiry needs track_lots');
  end if;

  if exists (select 1 from public.products p where p.customer_id = p_customer_id and p.sku = v_sku) then
    perform private.raise_error('SKU_EXISTS', v_sku);
  end if;

  -- A null tracking flag is left out of the insert's values on purpose: private.apply_product_defaults
  -- then fills it from the customer's defaults (and the app setting for serials).
  insert into public.products (
    customer_id, sku, name, unit, barcode, standard_cost, selling_price,
    track_lots, track_expiry, track_serial
  )
  values (
    p_customer_id, v_sku, v_name, v_unit, v_barcode, p_standard_cost, p_selling_price,
    p_track_lots, p_track_expiry, p_track_serial
  )
  returning id into v_id;

  if v_case_uom is not null then
    insert into public.product_uoms (product_id, uom, label, qty_per_unit, barcode)
    values (v_id, v_case_uom, v_case_uom, p_case_qty, v_case_barcode);
  end if;

  v_result := jsonb_build_object('id', v_id, 'sku', v_sku);
  perform private.idem_finish(p_idempotency_key, v_result);
  return v_result;
end;
$$;

revoke all on function public.quick_create_product(uuid, text, text, text, text, text, integer, text, numeric, numeric, uuid, boolean, boolean, boolean) from public, anon;
grant execute on function public.quick_create_product(uuid, text, text, text, text, text, integer, text, numeric, numeric, uuid, boolean, boolean, boolean) to authenticated;
