-- Phase 1 / A6: import_products.

create function tests.import(p_customer uuid, p_rows jsonb, p_update boolean default false, p_key uuid default gen_random_uuid())
returns jsonb
language sql
as $$
  select public.import_products(p_customer, p_rows, p_update, p_key);
$$;


-- Success, defaults, pack sizes -------------------------------------------------------------------
do $$
declare
  v_brand uuid;
  v_staff uuid := tests.create_user('staff');
  v_result jsonb;
begin
  insert into public.customers (code, name, default_track_lots, default_track_expiry, default_track_serial)
  values ('BRND-I', 'Brand', true, true, false) returning id into v_brand;

  perform tests.login_as(v_staff);
  v_result := tests.import(v_brand, '[
    {"sku": "10000001", "name": "Cat food", "case_uom": "CS", "case_label": "ลัง", "case_qty": 24},
    {"sku": "10000002", "name": "Dog food", "unit": "EA", "barcode": "8850000000011", "reorder_point": 5, "track_serial": true},
    {"sku": "  10000003  ", "name": "Treat", "description": "", "track_lots": false, "track_expiry": false}
  ]'::jsonb);
  perform tests.logout();

  perform tests.assert_eq(v_result, '{"inserted": 3, "updated": 0}'::jsonb, 'result counts');
  perform tests.assert_eq((select count(*) from public.products where customer_id = v_brand), 3::bigint, 'three products inserted');
  perform tests.assert(
    (select track_lots and track_expiry and not track_serial from public.products where customer_id = v_brand and sku = '10000001'),
    'omitted flags follow the customer defaults');
  perform tests.assert(
    (select track_serial and reorder_point = 5 and barcode = '8850000000011' from public.products where customer_id = v_brand and sku = '10000002'),
    'explicit values are kept');
  perform tests.assert(
    (select not track_lots and not track_expiry from public.products where customer_id = v_brand and sku = '10000003'),
    'explicit false overrides customer defaults; SKU is trimmed');
  perform tests.assert_eq((select unit from public.products where customer_id = v_brand and sku = '10000001'), 'EA'::text, 'unit defaults to EA');
  perform tests.assert(
    exists (select 1 from public.product_uoms u join public.products p on p.id = u.product_id
             where p.customer_id = v_brand and p.sku = '10000001' and u.uom = 'CS' and u.label = 'ลัง' and u.qty_per_unit = 24),
    'case pack size is stored');
  perform tests.assert_eq((select count(*) from public.product_uoms u join public.products p on p.id = u.product_id where p.customer_id = v_brand),
    1::bigint, 'only rows with case_* get a pack size');
  perform tests.assert(
    (select count(*) = 3 from public.audit_log where table_name = 'products' and action = 'INSERT' and actor_id = v_staff
        and (new_data ->> 'customer_id') = v_brand::text),
    'imported products are audited with the importing user');
end;
$$;

-- Update mode ---------------------------------------------------------------------------------
do $$
declare
  v_c uuid := tests.make_customer();
  v_staff uuid := tests.create_user('staff');
  v_p uuid;
  v_result jsonb;
begin
  insert into public.products (customer_id, sku, name, description, barcode, reorder_point, track_lots, track_expiry, track_serial)
  values (v_c, 'U-1', 'Old name', 'Old description', '111', 3, true, true, false) returning id into v_p;
  insert into public.product_uoms (product_id, uom, label, qty_per_unit) values (v_p, 'CS', 'old', 6);

  perform tests.login_as(v_staff);
  v_result := tests.import(v_c, '[
    {"sku": "U-1", "name": "New name", "reorder_point": 9, "case_uom": "CS", "case_label": "ลัง", "case_qty": 12},
    {"sku": "U-2", "name": "Brand new"}
  ]'::jsonb, true);
  perform tests.logout();

  perform tests.assert_eq(v_result, '{"inserted": 1, "updated": 1}'::jsonb, 'update mode result');
  perform tests.assert(
    (select name = 'New name' and reorder_point = 9 and description = 'Old description' and barcode = '111'
            and track_lots and track_expiry and not track_serial
       from public.products where id = v_p),
    'update changes given fields and keeps the rest');
  perform tests.assert(
    (select label = 'ลัง' and qty_per_unit = 12 from public.product_uoms where product_id = v_p and uom = 'CS'),
    'update mode upserts the pack size');
  perform tests.assert_eq((select count(*) from public.product_uoms where product_id = v_p), 1::bigint, 'no duplicate pack size');

  -- Changing track_serial on a product that has serial history is refused.
  insert into public.serials (product_id, serial_no, source, status) values (v_p, 'S-X', 'manufacturer', 'in_stock');
  perform tests.login_as(v_staff);
  perform tests.assert_throws(
    format('select tests.import(%L, ''[{"sku": "U-1", "name": "n", "track_serial": true}]''::jsonb, true)', v_c), 'SERIAL_MODE_LOCKED');
  perform tests.logout();
end;
$$;

-- Errors: duplicate SKUs, existing SKUs ------------------------------------------------------------
do $$
declare
  v_c uuid := tests.make_customer();
  v_staff uuid := tests.create_user('staff');
  v_other uuid := tests.make_customer();
  v_before bigint;
begin
  perform tests.make_product(v_c, 'EXISTING');
  select count(*) into v_before from public.products where customer_id = v_c;

  perform tests.login_as(v_staff);
  perform tests.assert_throws(
    format('select tests.import(%L, ''[{"sku": "D1", "name": "a"}, {"sku": "D2", "name": "b"}, {"sku": "D1", "name": "c"}, {"sku": " D2", "name": "d"}]''::jsonb)', v_c),
    'DUPLICATE_SKU_IN_FILE');
  perform tests.assert_eq(
    tests.error_detail(format('select tests.import(%L, ''[{"sku": "D1", "name": "a"}, {"sku": "D2", "name": "b"}, {"sku": "D1", "name": "c"}, {"sku": " D2", "name": "d"}]''::jsonb)', v_c)),
    'D1, D2'::text, 'duplicate SKUs are listed in the detail');

  perform tests.assert_throws(
    format('select tests.import(%L, ''[{"sku": "NEW1", "name": "a"}, {"sku": "EXISTING", "name": "b"}]''::jsonb)', v_c), 'SKU_EXISTS');
  perform tests.assert_eq(
    tests.error_detail(format('select tests.import(%L, ''[{"sku": "NEW1", "name": "a"}, {"sku": "EXISTING", "name": "b"}]''::jsonb)', v_c)),
    'EXISTING'::text, 'existing SKUs are listed in the detail');
  perform tests.logout();

  perform tests.assert_eq((select count(*) from public.products where customer_id = v_c), v_before, 'failed imports write nothing (all or nothing)');

  -- another customer may use the same SKU
  perform tests.login_as(v_staff);
  perform tests.assert_eq(tests.import(v_other, '[{"sku": "EXISTING", "name": "x"}]'::jsonb), '{"inserted": 1, "updated": 0}'::jsonb,
    'same SKU under another customer is fine');
  perform tests.logout();
end;
$$;

-- Row validation: every rule, with the row number in the detail -----------------------------------
do $$
declare
  v_c uuid := tests.make_customer();
  v_staff uuid := tests.create_user('staff');
  c_cases constant text[][] := array[
    array['[{"sku": "OK", "name": "ok"}, {"name": "no sku"}]', 'row 2: sku'],
    array['[{"sku": "", "name": "x"}]', 'row 1: sku'],
    array['[{"sku": "A", "name": ""}]', 'row 1: name'],
    array['[{"sku": "A"}]', 'row 1: name'],
    array['[{"sku": "A", "name": "x", "unit": "ABCDEFGHIJKLMNOPQRSTU"}]', 'row 1: unit'],
    array['[{"sku": "A", "name": "x", "reorder_point": -1}]', 'row 1: reorder_point'],
    array['[{"sku": "A", "name": "x", "reorder_point": 1.5}]', 'row 1: reorder_point'],
    array['[{"sku": "A", "name": "x", "track_lots": "yes"}]', 'row 1: track_lots'],
    array['[{"sku": "A", "name": "x", "track_expiry": true, "track_lots": false}]', 'row 1: track_expiry needs track_lots'],
    array['[{"sku": "A", "name": "x", "case_uom": "CS"}]', 'row 1: case_uom, case_label and case_qty go together'],
    array['[{"sku": "A", "name": "x", "case_uom": "cs", "case_label": "ลัง", "case_qty": 6}]', 'row 1: case_uom'],
    array['[{"sku": "A", "name": "x", "case_uom": "CS", "case_label": "ลัง", "case_qty": 1}]', 'row 1: case_qty'],
    array['[{"sku": "A", "name": "x", "case_uom": "CS", "case_label": "ลัง", "case_qty": "abc"}]', 'row 1: case_qty'],
    array['[{"sku": "A", "name": "x", "case_uom": "CS", "case_label": "ลัง", "case_qty": 100001}]', 'row 1: case_qty'],
    array['["not an object"]', 'row 1: not an object']
  ];
  v_case text[];
begin
  perform tests.login_as(v_staff);
  foreach v_case slice 1 in array c_cases loop
    perform tests.assert_throws(format('select tests.import(%L, %L::jsonb)', v_c, v_case[1]), 'VALIDATION_FAILED');
    perform tests.assert_eq(tests.error_detail(format('select tests.import(%L, %L::jsonb)', v_c, v_case[1])), v_case[2],
      'detail for ' || v_case[1]);
  end loop;

  perform tests.assert_throws(format('select tests.import(%L, ''{"sku": "A"}''::jsonb)', v_c), 'VALIDATION_FAILED');
  perform tests.assert_throws(format('select tests.import(%L, ''[]''::jsonb)', v_c), 'VALIDATION_FAILED');
  perform tests.assert_throws(format('select tests.import(%L, null)', v_c), 'VALIDATION_FAILED');
  perform tests.logout();
  perform tests.assert_eq((select count(*) from public.products where customer_id = v_c), 0::bigint, 'invalid rows write nothing');
end;
$$;

-- Customer checks and authorization ------------------------------------------------------------------
do $$
declare
  v_c uuid := tests.make_customer();
  v_inactive_c uuid := tests.make_customer();
  v_staff uuid := tests.create_user('staff');
  v_admin uuid := tests.create_user('admin');
  v_cu uuid := tests.create_user('customer', v_c);
  v_inactive_staff uuid := tests.create_user('staff');
  v_nobody uuid := gen_random_uuid();
  c_ok constant text := '[{"sku": "AUTH-1", "name": "x"}]';
begin
  insert into auth.users (id, instance_id, aud, role, email, raw_app_meta_data, raw_user_meta_data)
  values (v_nobody, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
          v_nobody::text || '@test.invalid', '{}'::jsonb, '{}'::jsonb);
  update public.customers set is_active = false where id = v_inactive_c;
  update public.profiles set is_active = false where id = v_inactive_staff;

  perform tests.login_as(v_staff);
  perform tests.assert_throws(format('select tests.import(%L, %L::jsonb)', gen_random_uuid(), c_ok), 'NOT_FOUND');
  perform tests.assert_throws(format('select tests.import(%L, %L::jsonb)', v_inactive_c, c_ok), 'CUSTOMER_INACTIVE');
  perform tests.assert_throws(format('select public.import_products(%L, %L::jsonb, false, null)', v_c, c_ok), 'VALIDATION_FAILED');
  perform tests.logout();

  perform tests.login_as(v_cu);
  perform tests.assert_throws(format('select tests.import(%L, %L::jsonb)', v_c, c_ok), 'FORBIDDEN');
  perform tests.logout();

  perform tests.login_as(v_inactive_staff);
  perform tests.assert_throws(format('select tests.import(%L, %L::jsonb)', v_c, c_ok), 'FORBIDDEN');
  perform tests.logout();

  perform tests.login_as(v_nobody);
  perform tests.assert_throws(format('select tests.import(%L, %L::jsonb)', v_c, c_ok), 'FORBIDDEN');
  perform tests.logout();

  perform tests.login_anon();
  perform tests.assert_throws(format('select public.import_products(%L, %L::jsonb, false, gen_random_uuid())', v_c, c_ok),
    'permission denied for function import_products');
  perform tests.logout();

  -- an admin (even at aal1) is staff-level and may import
  perform tests.login_as(v_admin, 'aal1');
  perform tests.assert_eq(tests.import(v_c, c_ok::jsonb), '{"inserted": 1, "updated": 0}'::jsonb, 'admin aal1 can import');
  perform tests.logout();
end;
$$;

-- Idempotency -----------------------------------------------------------------------------------------
do $$
declare
  v_c uuid := tests.make_customer();
  v_staff uuid := tests.create_user('staff');
  v_key uuid := gen_random_uuid();
  v_rows jsonb := '[{"sku": "IDEM-1", "name": "x"}, {"sku": "IDEM-2", "name": "y"}]';
  v_first jsonb;
begin
  perform tests.login_as(v_staff);
  v_first := tests.import(v_c, v_rows, false, v_key);
  perform tests.assert_eq(v_first, '{"inserted": 2, "updated": 0}'::jsonb, 'first call inserts');

  -- A replay returns the stored response and writes nothing (without the key it would be SKU_EXISTS).
  perform tests.assert_eq(tests.import(v_c, v_rows, false, v_key), v_first, 'replay returns the stored response');
  perform tests.assert_eq((select count(*) from public.products where customer_id = v_c), 2::bigint, 'replay does not duplicate rows');

  -- The same key with different rows is a conflict.
  perform tests.assert_throws(
    format('select tests.import(%L, ''[{"sku": "IDEM-3", "name": "z"}]''::jsonb, false, %L)', v_c, v_key), 'IDEMPOTENCY_CONFLICT');

  perform tests.assert_throws(
    format('select tests.import(%L, ''[{"sku": "IDEM-1", "name": "dup"}]''::jsonb, false, %L)', v_c, gen_random_uuid()), 'SKU_EXISTS');
  perform tests.logout();
end;
$$;

-- Size limits -------------------------------------------------------------------------------------------
do $$
declare
  v_c uuid := tests.make_customer();
  v_staff uuid := tests.create_user('staff');
  v_started timestamptz;
  v_rows jsonb;
  v_res jsonb;
  v_elapsed interval;
  v_too_many text := format('select tests.import(%L, (select jsonb_agg(jsonb_build_object(''sku'', ''B'' || i, ''name'', ''n'')) from generate_series(1, 5001) i))', v_c);
begin
  perform tests.login_as(v_staff);
  perform tests.assert_throws(v_too_many, 'VALIDATION_FAILED');
  perform tests.assert_eq(tests.error_detail(v_too_many), 'at most 5000 rows'::text, '5001 rows are rejected');

  -- Phase 3b review MINOR-1: the clock covers only the import call itself (server time inside the
  -- transaction); building the 5000 rows and the first assertion are outside it. PostgREST gives
  -- authenticated requests 8 seconds, so 8 seconds is the hard limit; slower than 6 seconds is
  -- reported as a TIMING notice (the runner prints it) but is not a failure.
  v_rows := (select jsonb_agg(jsonb_build_object('sku', 'B' || i, 'name', 'n' || i, 'case_uom', 'CS', 'case_label', 'ลัง', 'case_qty', 12)) from generate_series(1, 5000) i);
  v_started := clock_timestamp();
  v_res := tests.import(v_c, v_rows);
  v_elapsed := clock_timestamp() - v_started;
  raise notice 'TIMING 5000-row product import: %', v_elapsed;
  perform tests.assert_eq(v_res, '{"inserted": 5000, "updated": 0}'::jsonb, '5000 rows are accepted');
  perform tests.assert(v_elapsed < interval '8 seconds', '5000-row import stays under the 8 s API limit: ' || v_elapsed::text);
  perform tests.logout();
  perform tests.assert_eq((select count(*) from public.products where customer_id = v_c), 5000::bigint, '5000 products stored');
  perform tests.assert_eq((select count(*) from public.product_uoms u join public.products p on p.id = u.product_id where p.customer_id = v_c), 5000::bigint, '5000 pack sizes stored');
end;
$$;
