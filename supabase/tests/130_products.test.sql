-- Phase 1 / A4 + A4c: products, lots, pack sizes, defaults, QR codes and the RLS matrix.

-- Constraints, QR codes, CUSTOMER_LOCKED ---------------------------------------------------------
do $$
declare
  v_a uuid := tests.make_customer();
  v_b uuid := tests.make_customer();
  v_p uuid;
begin
  v_p := tests.make_product(v_a, 'SKU-DUP');
  perform tests.assert((select qr_code ~ '^P-[0-9A-HJKMNP-TV-Z]{8}$' from public.products where id = v_p), 'product gets a P- QR code');
  perform tests.assert_eq((select unit from public.products where id = v_p), 'EA'::text, 'base unit defaults to EA');
  perform tests.assert_eq((select reorder_point from public.products where id = v_p), 0, 'reorder point defaults to 0');

  perform tests.assert_throws(format('update public.products set qr_code = ''P-00000000'' where id = %L', v_p), 'IMMUTABLE_RECORD');
  perform tests.assert_throws(
    format('insert into public.products (customer_id, sku, name, qr_code) values (%L, ''X1'', ''n'', (select qr_code from public.products where id = %L))', v_b, v_p),
    'duplicate key value violates unique constraint "products_qr_code_key"');

  -- SKU is unique per customer, not globally; barcode is not unique at all.
  perform tests.make_product(v_b, 'SKU-DUP');
  perform tests.assert_throws(format('insert into public.products (customer_id, sku, name) values (%L, ''SKU-DUP'', ''again'')', v_a),
    'duplicate key value violates unique constraint "products_customer_id_sku_key"');
  update public.products set barcode = '4006381333931' where customer_id in (v_a, v_b);
  perform tests.assert_eq((select count(*) from public.products where barcode = '4006381333931' and customer_id in (v_a, v_b)), 2::bigint,
    'two merchants can share a barcode');

  -- A product cannot move to another merchant.
  perform tests.assert_throws(format('update public.products set customer_id = %L where id = %L', v_b, v_p), 'CUSTOMER_LOCKED');

  -- Column rules
  perform tests.assert_throws(format('insert into public.products (customer_id, sku, name, reorder_point) values (%L, ''N1'', ''n'', -1)', v_a),
    'new row for relation "products" violates check constraint "products_reorder_point_check"');
  perform tests.assert_throws(format('insert into public.products (customer_id, sku, name) values (%L, '''', ''n'')', v_a),
    'new row for relation "products" violates check constraint "products_sku_check"');
  perform tests.assert_throws(format('insert into public.products (customer_id, sku, name, track_lots, track_expiry) values (%L, ''N2'', ''n'', false, true)', v_a),
    'new row for relation "products" violates check constraint "products_check"');
  perform tests.assert_throws(format('update public.products set track_lots = false, track_expiry = true where id = %L', v_p),
    'new row for relation "products" violates check constraint "products_check"');
end;
$$;

-- Per-customer defaults (A4c) ------------------------------------------------------------------
do $$
declare
  v_brand uuid;
  v_plain uuid := tests.make_customer();
  v_p uuid;
begin
  insert into public.customers (code, name, default_track_lots, default_track_expiry, default_track_serial)
  values ('BRND-T', 'Brand', true, true, false) returning id into v_brand;

  -- app setting says serial = true, the customer default (false) wins
  perform tests.assert_eq((select value from public.app_settings where key = 'serial_default_new_products'), 'true'::jsonb, 'precondition: setting is true');
  v_p := tests.make_product(v_brand);
  perform tests.assert(
    (select track_lots and track_expiry and not track_serial from public.products where id = v_p),
    'brand owner product: lots + expiry on, serial off');

  -- explicit values always win
  insert into public.products (customer_id, sku, name, track_lots, track_expiry, track_serial)
  values (v_brand, 'EXPL-1', 'n', false, false, true) returning id into v_p;
  perform tests.assert(
    (select not track_lots and not track_expiry and track_serial from public.products where id = v_p),
    'explicit flags override the customer defaults');

  -- explicit lots=false with the customer default expiry=true: expiry cannot stay on
  insert into public.products (customer_id, sku, name, track_lots) values (v_brand, 'EXPL-2', 'n', false) returning id into v_p;
  perform tests.assert((select not track_lots and not track_expiry from public.products where id = v_p),
    'expiry default is dropped when lots is explicitly off');

  -- explicit expiry=true implies lots
  insert into public.products (customer_id, sku, name, track_expiry) values (v_plain, 'EXPL-3', 'n', true) returning id into v_p;
  perform tests.assert((select track_lots and track_expiry from public.products where id = v_p), 'explicit expiry implies lots');

  -- a customer without defaults: lots/expiry off, serial from the app setting
  v_p := tests.make_product(v_plain);
  perform tests.assert((select not track_lots and not track_expiry and track_serial from public.products where id = v_p),
    'plain customer: lots/expiry off, serial from the setting (true)');
  update public.app_settings set value = 'false' where key = 'serial_default_new_products';
  v_p := tests.make_product(v_plain);
  perform tests.assert((select not track_serial from public.products where id = v_p), 'serial follows the app setting when it changes');

  -- customer default serial = true overrides a false setting
  update public.customers set default_track_serial = true where id = v_plain;
  v_p := tests.make_product(v_plain);
  perform tests.assert((select track_serial from public.products where id = v_p), 'customer serial default beats the setting');

  -- missing setting falls back to false
  delete from public.app_settings where key = 'serial_default_new_products';
  update public.customers set default_track_serial = null where id = v_plain;
  v_p := tests.make_product(v_plain);
  perform tests.assert((select not track_serial from public.products where id = v_p), 'no customer default, no setting -> false');
end;
$$;

-- Pack sizes -----------------------------------------------------------------------------------
do $$
declare
  v_p uuid := tests.make_product(tests.make_customer());
begin
  insert into public.product_uoms (product_id, uom, label, qty_per_unit) values (v_p, 'CS', 'ลัง', 24);
  perform tests.assert_throws(format('insert into public.product_uoms (product_id, uom, label, qty_per_unit) values (%L, ''CS'', ''x'', 12)', v_p),
    'duplicate key value violates unique constraint "product_uoms_product_id_uom_key"');
  perform tests.assert_throws(format('insert into public.product_uoms (product_id, uom, label, qty_per_unit) values (%L, ''PK'', ''x'', 1)', v_p),
    'new row for relation "product_uoms" violates check constraint "product_uoms_qty_per_unit_check"');
  perform tests.assert_throws(format('insert into public.product_uoms (product_id, uom, label, qty_per_unit) values (%L, ''PK'', ''x'', 100001)', v_p),
    'new row for relation "product_uoms" violates check constraint "product_uoms_qty_per_unit_check"');
  perform tests.assert_throws(format('insert into public.product_uoms (product_id, uom, label, qty_per_unit) values (%L, ''pk'', ''x'', 6)', v_p),
    'new row for relation "product_uoms" violates check constraint "product_uoms_uom_check"');
end;
$$;

-- RLS matrix: products, lots, product_uoms ------------------------------------------------------
do $$
declare
  v_a uuid := tests.make_customer();
  v_b uuid := tests.make_customer();
  v_ua uuid := tests.create_user('customer', v_a);
  v_staff uuid := tests.create_user('staff');
  v_admin uuid := tests.create_user('admin');
  v_pa uuid := tests.make_product(v_a);
  v_pb uuid := tests.make_product(v_b);
  v_ids text := format('(%L, %L)', v_pa, v_pb);
  v_lot_a uuid;
  v_lot_b uuid;
begin
  insert into public.lots (product_id, lot_no) values (v_pa, 'LOT-A') returning id into v_lot_a;
  insert into public.lots (product_id, lot_no) values (v_pb, 'LOT-B') returning id into v_lot_b;
  insert into public.product_uoms (product_id, uom, label, qty_per_unit) values (v_pa, 'CS', 'ลัง', 12);
  insert into public.product_uoms (product_id, uom, label, qty_per_unit) values (v_pb, 'CS', 'ลัง', 12);

  -- anon: nothing
  perform tests.login_anon();
  perform tests.assert_throws('select * from public.products', 'permission denied for table products');
  perform tests.assert_throws('select * from public.lots', 'permission denied for table lots');
  perform tests.assert_throws('select * from public.product_uoms', 'permission denied for table product_uoms');
  perform tests.assert_throws($q$insert into public.products (customer_id, sku, name) values (gen_random_uuid(), 'x', 'x')$q$, 'permission denied for table products');
  perform tests.logout();

  -- customer A: reads own rows only, writes nothing
  perform tests.login_as(v_ua);
  perform tests.assert_eq(tests.visible('select 1 from public.products where id in ' || v_ids), 1::bigint, 'customer A sees only own products');
  perform tests.assert_eq(tests.visible(format('select 1 from public.products where id = %L', v_pb)), 0::bigint, 'customer A cannot see B products');
  perform tests.assert_eq(tests.visible(format('select 1 from public.lots where id in (%L, %L)', v_lot_a, v_lot_b)), 1::bigint, 'customer A sees only own lots');
  perform tests.assert_eq(tests.visible(format('select 1 from public.product_uoms where product_id in %s', v_ids)), 1::bigint, 'customer A sees only own pack sizes');
  perform tests.assert_write_blocked(format('insert into public.products (customer_id, sku, name) values (%L, ''HACK'', ''x'')', v_a), 'customer cannot insert products (own customer)');
  perform tests.assert_write_blocked(format('insert into public.products (customer_id, sku, name) values (%L, ''HACK'', ''x'')', v_b), 'customer cannot insert products (other customer)');
  perform tests.assert_write_blocked(format('update public.products set name = ''hack'' where id = %L', v_pa), 'customer cannot update own product');
  perform tests.assert_write_blocked(format('update public.products set name = ''hack'' where id = %L', v_pb), 'customer cannot update B product');
  perform tests.assert_write_blocked(format('insert into public.lots (product_id, lot_no) values (%L, ''HACK'')', v_pa), 'customer cannot insert lots');
  perform tests.assert_write_blocked(format('update public.lots set lot_no = ''X'' where id = %L', v_lot_a), 'customer cannot update lots');
  perform tests.assert_write_blocked(format('insert into public.product_uoms (product_id, uom, label, qty_per_unit) values (%L, ''PK'', ''x'', 6)', v_pa), 'customer cannot insert pack sizes');
  perform tests.assert_write_blocked(format('update public.product_uoms set label = ''x'' where product_id = %L', v_pa), 'customer cannot update pack sizes');
  perform tests.assert_throws('delete from public.products', 'permission denied for table products');
  perform tests.assert_throws('delete from public.lots', 'permission denied for table lots');
  perform tests.assert_throws('delete from public.product_uoms', 'permission denied for table product_uoms');
  perform tests.logout();

  -- staff: select all; insert/update products and pack sizes; insert (not update) lots; no delete
  perform tests.login_as(v_staff);
  perform tests.assert_eq(tests.visible('select 1 from public.products where id in ' || v_ids), 2::bigint, 'staff sees all products');
  perform tests.assert_eq(tests.visible(format('select 1 from public.lots where id in (%L, %L)', v_lot_a, v_lot_b)), 2::bigint, 'staff sees all lots');
  perform tests.assert_write_allowed(format('insert into public.products (customer_id, sku, name) values (%L, ''STAFF-1'', ''x'')', v_a), 'staff can insert products');
  perform tests.assert_write_allowed(format('update public.products set name = ''renamed'' where id = %L', v_pa), 'staff can update products');
  perform tests.assert_write_allowed(format('insert into public.lots (product_id, lot_no, expiry_date) values (%L, ''LOT-NEW'', ''2027-01-31'')', v_pa), 'staff can insert lots');
  perform tests.assert_write_blocked(format('update public.lots set lot_no = ''X'' where id = %L', v_lot_a), 'staff cannot update lots');
  perform tests.assert_write_allowed(format('insert into public.product_uoms (product_id, uom, label, qty_per_unit) values (%L, ''PK'', ''แพ็ก'', 6)', v_pa), 'staff can insert pack sizes');
  perform tests.assert_write_allowed(format('update public.product_uoms set label = ''ลังใหญ่'' where product_id = %L and uom = ''CS''', v_pa), 'staff can update pack sizes');
  perform tests.assert_throws('delete from public.products', 'permission denied for table products');
  perform tests.assert_throws('delete from public.lots', 'permission denied for table lots');
  perform tests.assert_throws('delete from public.product_uoms', 'permission denied for table product_uoms');
  perform tests.logout();

  -- admin aal1: staff-level (no lot updates)
  perform tests.login_as(v_admin, 'aal1');
  perform tests.assert_write_allowed(format('update public.products set name = ''by admin'' where id = %L', v_pa), 'admin aal1 can update products (staff level)');
  perform tests.assert_write_blocked(format('update public.lots set lot_no = ''X'' where id = %L', v_lot_a), 'admin aal1 cannot update lots');
  perform tests.logout();

  -- admin aal2: everything except delete
  perform tests.login_as(v_admin, 'aal2');
  perform tests.assert_write_allowed(format('update public.lots set expiry_date = ''2028-01-01'' where id = %L', v_lot_a), 'admin aal2 can update lots');
  perform tests.assert_write_allowed(format('insert into public.lots (product_id, lot_no) values (%L, ''LOT-ADM'')', v_pb), 'admin aal2 can insert lots');
  perform tests.assert_throws('delete from public.lots', 'permission denied for table lots');
  perform tests.logout();

  -- lots: unique per product, same lot number allowed on another product
  perform tests.assert_throws(format('insert into public.lots (product_id, lot_no) values (%L, ''LOT-A'')', v_pa),
    'duplicate key value violates unique constraint "lots_product_id_lot_no_key"');
  insert into public.lots (product_id, lot_no) values (v_pb, 'LOT-A');
end;
$$;
