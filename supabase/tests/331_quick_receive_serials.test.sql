-- Quick receive of serial products: manufacturer serials, generated serials, and the same errors
-- as the invoice receipt (receive_stock): SERIAL_REQUIRED, SERIAL_COUNT_MISMATCH, SERIAL_EXISTS,
-- SERIAL_DUPLICATE_IN_REQUEST, SERIAL_NOT_ALLOWED.

create function tests.qrs(
  p_product uuid, p_warehouse uuid, p_qty integer, p_serials text[] default null,
  p_generate boolean default false, p_uom text default null, p_key uuid default gen_random_uuid()
)
returns jsonb
language sql
as $$
  select public.quick_receive(p_product, p_warehouse, null, p_qty, p_uom, null, null, null, p_key, null, p_serials, p_generate);
$$;

do $$
declare
  v_c uuid := tests.make_customer();
  v_w uuid := tests.make_warehouse();
  v_recv uuid := tests.special_location(v_w, 'receiving');
  v_ps uuid := tests.make_product(v_c, 'QRS-SER');
  v_pp uuid := tests.make_product(v_c, 'QRS-PLAIN');
  v_staff uuid := tests.create_user('staff');
  v_cust uuid := tests.create_user('customer', v_c);
  v_key uuid := gen_random_uuid();
  v_r1 jsonb;
  v_r2 jsonb;
  v_r3 jsonb;
  v_gen text[];
begin
  update public.app_settings set value = 'true'::jsonb where key = 'feature_serials';
  perform tests.set_tracking(v_ps, false, false, true);
  perform tests.set_tracking(v_pp, false, false, false);
  perform tests.add_pack(v_ps, 'PK', 2);

  perform tests.login_as(v_staff);

  -- manufacturer serials: one per piece, received into RECEIVING on the daily quick receipt
  v_r1 := tests.qrs(v_ps, v_w, 3, array['QRS-A1', 'QRS-A2', 'QRS-A3'], false, null, v_key);
  perform tests.assert_eq((v_r1 ->> 'qty_ea')::integer, 3, '3 pieces received');
  perform tests.assert_eq(v_r1 -> 'serials', '["QRS-A1", "QRS-A2", "QRS-A3"]'::jsonb, 'the response lists the serials');
  perform tests.assert(v_r1 ->> 'receipt_no' is not null, 'the response carries the quick receipt number');
  perform tests.assert_eq(
    (select count(*) from public.serials where product_id = v_ps and source = 'manufacturer' and status = 'in_stock' and location_id = v_recv),
    3::bigint, 'three manufacturer serials are in stock in RECEIVING');
  perform tests.assert_eq((select on_hand from public.stock_levels where product_id = v_ps and location_id = v_recv), 3, 'on hand is 3');
  perform tests.assert_eq(
    (select count(*) from public.inbound_receipts where customer_id = v_c and kind = 'quick'), 1::bigint, 'one quick receipt');

  -- a replay returns the stored answer and changes nothing
  perform tests.assert_eq(tests.qrs(v_ps, v_w, 3, array['QRS-A1', 'QRS-A2', 'QRS-A3'], false, null, v_key), v_r1, 'a replay returns the stored response');
  perform tests.assert_eq((select count(*) from public.serials where product_id = v_ps), 3::bigint, 'the replay created no serials');

  -- generated serials
  v_r2 := tests.qrs(v_ps, v_w, 2, null, true);
  v_gen := array(select jsonb_array_elements_text(v_r2 -> 'serials'));
  perform tests.assert_eq(cardinality(v_gen), 2, 'two serials were generated');
  perform tests.assert((select bool_and(s ~ '^S-[0-9A-HJKMNP-TV-Z]{8}$') from unnest(v_gen) s), 'generated serials have the S-XXXXXXXX shape');
  perform tests.assert_eq(
    (select count(*) from public.serials where product_id = v_ps and source = 'generated' and status = 'in_stock'),
    2::bigint, 'two generated serials are in stock');
  perform tests.assert_eq((select on_hand from public.stock_levels where product_id = v_ps and location_id = v_recv), 5, 'on hand is 5');

  -- a pack: 1 PK = 2 pieces, so two serials
  v_r3 := tests.qrs(v_ps, v_w, 1, array['QRS-P1', 'QRS-P2'], false, 'PK');
  perform tests.assert_eq((v_r3 ->> 'qty_ea')::integer, 2, '1 PK = 2 pieces');

  -- errors: nothing is written when one is raised
  perform tests.assert_throws(format('select tests.qrs(%L, %L, 3, array[''QRS-B1'', ''QRS-B2''])', v_ps, v_w), 'SERIAL_COUNT_MISMATCH');
  perform tests.assert_throws(format('select tests.qrs(%L, %L, 2, array[''QRS-A1'', ''QRS-B2''])', v_ps, v_w), 'SERIAL_EXISTS');
  perform tests.assert_throws(format('select tests.qrs(%L, %L, 2, array[''QRS-C1'', ''QRS-C1''])', v_ps, v_w), 'SERIAL_DUPLICATE_IN_REQUEST');
  perform tests.assert_throws(format('select tests.qrs(%L, %L, 1)', v_ps, v_w), 'SERIAL_REQUIRED');
  perform tests.assert_throws(format('select tests.qrs(%L, %L, 1, array[]::text[])', v_ps, v_w), 'SERIAL_REQUIRED');
  perform tests.assert_throws(format('select tests.qrs(%L, %L, 1, array[''QRS-D1''], true)', v_ps, v_w), 'VALIDATION_FAILED');
  perform tests.assert_throws(format('select tests.qrs(%L, %L, 1, array[''QRS-D1''])', v_pp, v_w), 'SERIAL_NOT_ALLOWED');
  perform tests.assert_throws(format('select tests.qrs(%L, %L, 1, null, true)', v_pp, v_w), 'SERIAL_NOT_ALLOWED');
  perform tests.assert_eq((select on_hand from public.stock_levels where product_id = v_ps and location_id = v_recv), 7, 'failed calls changed nothing');
  perform tests.assert_eq((select count(*) from public.serials where product_id = v_ps), 7::bigint, 'failed calls created no serials');

  -- a plain product is unchanged
  perform tests.assert_eq((tests.qrs(v_pp, v_w, 4) ->> 'qty_ea')::integer, 4, 'a plain product still works without serials');

  -- a serial line cannot be undone with a plain reversal (the serials would stay in stock)
  perform tests.assert_throws(format('select public.undo_quick_receive(%L, gen_random_uuid())', (v_r1 ->> 'movement_id')::bigint), 'UNDO_NOT_ALLOWED');
  perform tests.assert_eq((select on_hand from public.stock_levels where product_id = v_ps and location_id = v_recv), 7, 'the refused undo changed nothing');
  perform tests.logout();

  -- roles
  perform tests.login_as(v_cust);
  perform tests.assert_throws(format('select tests.qrs(%L, %L, 1, null, true)', v_ps, v_w), 'FORBIDDEN');
  perform tests.logout();
  perform tests.login_anon();
  perform tests.assert_throws(format('select tests.qrs(%L, %L, 1, null, true)', v_ps, v_w), 'permission denied for function quick_receive');
  perform tests.logout();

  -- the serial switch
  -- the guard trigger would refuse (serials in stock); this test only needs the switch off
  alter table public.app_settings disable trigger app_settings_guard_features;
  update public.app_settings set value = 'false'::jsonb where key = 'feature_serials';
  perform tests.login_as(v_staff);
  perform tests.assert_throws(format('select tests.qrs(%L, %L, 1, null, true)', v_ps, v_w), 'FEATURE_DISABLED');
  perform tests.logout();

  perform tests.assert_serials_consistent();
  perform tests.assert_ledger_consistent();
end;
$$;
