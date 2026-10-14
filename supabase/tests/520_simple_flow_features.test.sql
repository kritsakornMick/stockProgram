-- Simple flow: the switches feature_orders, feature_counts, feature_billing and feature_pack_sizes.
-- Off: the functions of the feature raise FEATURE_DISABLED. On: they work as before (the other test
-- files run with all four on, see the end of _helpers.sql).

do $$
declare
  v_today date := (now() at time zone 'Asia/Bangkok')::date;
  v_c uuid := tests.make_customer();
  v_w uuid := tests.make_warehouse();
  v_s1 uuid := tests.make_location(v_w, 'FS-S1');
  v_p uuid := tests.make_product(v_c, 'FS-1');
  v_staff uuid := tests.create_user('staff');
  v_admin uuid := tests.create_user('admin');
  v_cust uuid := tests.create_user('customer', v_c);
  v_rec jsonb := '{"name": "N", "address": "A"}';
  v_row record;
  v_sql text;
  v_u uuid := gen_random_uuid();
begin
  perform tests.set_tracking(v_p, false, false, false);
  perform tests.seed_movement(v_p, v_s1, null, 20);

  -- the settings exist and the switches are readable
  perform tests.assert_eq(
    (select count(*) from public.app_settings where key in ('feature_orders', 'feature_counts', 'feature_billing', 'feature_pack_sizes')),
    4::bigint, 'the four settings exist');

  -- orders ------------------------------------------------------------------------------------------------
  update public.app_settings set value = 'false'::jsonb where key = 'feature_orders';
  perform tests.login_as(v_staff);
  perform tests.assert_eq((public.app_features() ->> 'orders')::boolean, false, 'app_features shows orders off');
  perform tests.assert_eq((public.app_features() ->> 'counts')::boolean, true, 'and the others on');
  foreach v_sql in array array[
    format($q$select public.create_order(%L, %L, 'O1', %L, null, '[]'::jsonb, gen_random_uuid())$q$, v_c, v_w, v_rec),
    format($q$select public.import_orders(%L, %L, '[]'::jsonb, gen_random_uuid())$q$, v_c, v_w),
    format($q$select public.pick_item(%L, %L, null, 1, gen_random_uuid(), null, null)$q$, v_u, v_s1),
    format($q$select public.unpick_item(%L, gen_random_uuid())$q$, v_u),
    format($q$select public.mark_packed(%L, gen_random_uuid())$q$, v_u),
    format($q$select public.mark_shipped(%L, 'FLASH', null, 'TH123', gen_random_uuid())$q$, v_u),
    format($q$select public.cancel_order(%L, 'not needed', gen_random_uuid())$q$, v_u)
  ] loop
    perform tests.assert_throws(v_sql, 'FEATURE_DISABLED');
  end loop;
  -- shipments do not depend on orders
  perform public.ship_out(v_c, v_w, v_rec, null, null, tests.lines(v_p::text, '1'), null, gen_random_uuid());
  perform tests.logout();
  update public.app_settings set value = 'true'::jsonb where key = 'feature_orders';
  perform tests.login_as(v_staff);
  perform tests.assert(tests.new_order(v_c, v_w, jsonb_build_array(jsonb_build_object('product_id', v_p, 'qty', 1))) is not null, 'orders work again when on');
  perform tests.logout();

  -- counts ------------------------------------------------------------------------------------------------
  update public.app_settings set value = 'false'::jsonb where key = 'feature_counts';
  perform tests.login_as(v_admin, 'aal2');
  perform tests.assert_eq((public.app_features() ->> 'counts')::boolean, false, 'app_features shows counts off');
  foreach v_sql in array array[
    format($q$select public.create_stock_count(%L, '{}'::jsonb, false, null, gen_random_uuid())$q$, v_w),
    format($q$select public.submit_count_line(%L, %L, %L, null, 1, gen_random_uuid())$q$, v_u, v_p, v_s1),
    format($q$select public.submit_stock_count(%L, gen_random_uuid(), false)$q$, v_u),
    format($q$select public.approve_stock_count(%L, gen_random_uuid())$q$, v_u)
  ] loop
    perform tests.assert_throws(v_sql, 'FEATURE_DISABLED');
  end loop;
  perform tests.logout();
  update public.app_settings set value = 'true'::jsonb where key = 'feature_counts';
  perform tests.login_as(v_admin, 'aal2');
  perform tests.assert(public.create_stock_count(v_w, '{"type":"all"}'::jsonb, false, null, gen_random_uuid()) is not null, 'counts work again when on');
  perform tests.logout();

  -- billing -----------------------------------------------------------------------------------------------
  update public.app_settings set value = 'false'::jsonb where key = 'feature_billing';
  perform tests.login_as(v_admin, 'aal2');
  perform tests.assert_eq((public.app_features() ->> 'billing')::boolean, false, 'app_features shows billing off');
  foreach v_sql in array array[
    format($q$select public.generate_invoice_draft(%L, %L, gen_random_uuid())$q$, v_c, date_trunc('month', v_today - 40)::date),
    format($q$select public.finalize_invoice(%L, gen_random_uuid())$q$, v_u),
    format($q$select public.void_invoice(%L, 'a reason', gen_random_uuid())$q$, v_u),
    format($q$select public.add_invoice_adjustment(%L, 'x', 1, 1, 'a reason', gen_random_uuid())$q$, v_u),
    format($q$select public.remove_invoice_adjustment(%L, gen_random_uuid())$q$, v_u),
    format($q$select public.save_rate_card(%L, %L, '[]'::jsonb, null, gen_random_uuid())$q$, v_c, v_today)
  ] loop
    perform tests.assert_throws(v_sql, 'FEATURE_DISABLED');
  end loop;
  perform tests.logout();
  update public.app_settings set value = 'true'::jsonb where key = 'feature_billing';
  perform tests.login_as(v_admin, 'aal2');
  perform tests.assert_throws(format($q$select public.finalize_invoice(%L, gen_random_uuid())$q$, v_u), 'NOT_FOUND');
  perform tests.logout();

  -- pack sizes --------------------------------------------------------------------------------------------
  perform tests.add_pack(v_p, 'CS', 6);
  update public.app_settings set value = 'false'::jsonb where key = 'feature_pack_sizes';
  perform tests.assert_eq((select (value #>> '{}')::boolean from public.app_settings where key = 'feature_pack_sizes'), false, 'pack sizes off');
  perform tests.assert_throws($q$insert into public.product_uoms (product_id, uom, label, qty_per_unit) select id, 'BX', 'BX', 12 from public.products where sku = 'FS-1' limit 1$q$, 'FEATURE_DISABLED');
  perform tests.login_as(v_staff);
  perform tests.assert_eq((public.app_features() ->> 'pack_sizes')::boolean, false, 'app_features shows pack sizes off');
  perform tests.assert_throws(format($q$select public.ship_out(%L, %L, %L, null, null, %L, null, gen_random_uuid())$q$, v_c, v_w, v_rec,
    jsonb_build_array(jsonb_build_object('product_id', v_p, 'qty', 1, 'uom', 'CS'))), 'FEATURE_DISABLED');
  perform tests.assert_throws(format($q$select public.quick_receive(%L, %L, %L, 1, 'CS', null, null, null, gen_random_uuid())$q$, v_p, v_w, v_s1), 'FEATURE_DISABLED');
  -- the base unit is not a pack unit
  perform public.ship_out(v_c, v_w, v_rec, null, null, jsonb_build_array(jsonb_build_object('product_id', v_p, 'qty', 1, 'uom', 'EA')), null, gen_random_uuid());
  perform public.ship_out(v_c, v_w, v_rec, null, null, tests.lines(v_p::text, '1'), null, gen_random_uuid());
  perform tests.logout();
  -- an existing pack size can still be switched off
  update public.product_uoms set is_active = false where product_id = v_p and uom = 'CS';
  perform tests.assert_eq((select is_active from public.product_uoms where product_id = v_p and uom = 'CS'), false, 'a pack size can be deactivated while the switch is off');
  perform tests.assert_throws(format($q$update public.product_uoms set is_active = true where product_id = %L and uom = 'CS'$q$, v_p), 'FEATURE_DISABLED');
end;
$$;
