-- Phase 3b / F10: feature switches. FEATURE_DISABLED, FEATURE_IN_USE, defaults, permissions.

create function tests.set_feature(p_key text, p_on boolean)
returns void
language sql
as $$
  update public.app_settings set value = to_jsonb(p_on) where key = p_key;
$$;

do $$
declare
  v_c uuid := tests.make_customer();
  v_w uuid := tests.make_warehouse();
  v_recv uuid := tests.special_location(v_w, 'receiving');
  v_plain uuid := tests.make_product(v_c, 'FT-PLAIN');
  v_lot uuid := tests.make_product(v_c, 'FT-LOT');
  v_ser uuid := tests.make_product(v_c, 'FT-SER');
  v_staff uuid := tests.create_user('staff');
  v_admin uuid := tests.create_user('admin');
  v_cust uuid := tests.create_user('customer', v_c);
  v_r uuid;
  v_res jsonb;
begin
  perform tests.set_tracking(v_plain, false, false, false);
  perform tests.set_tracking(v_lot, true, true, false);
  perform tests.set_tracking(v_ser, false, false, true);

  -- every switch is on by default, and every signed-in user can read them
  perform tests.login_as(v_staff);
  -- (the tests run with every switch on, see the end of _helpers.sql; the migrations seed the four simple-flow switches off)
  perform tests.assert_eq(public.app_features(), '{"lots": true, "serials": true, "invoice_receiving": true, "portal": true, "orders": true, "counts": true, "billing": true, "pack_sizes": true, "advanced_tools": true, "consumers": true}'::jsonb, 'all features on by default');
  v_r := (public.create_inbound_receipt(v_c, v_w, 'INV-F', null, null, null, gen_random_uuid()) ->> 'id')::uuid;
  perform public.receive_stock(v_r, v_lot, v_recv, 5, null, 'L1', (now() at time zone 'Asia/Bangkok')::date + 100, null, gen_random_uuid());
  perform public.receive_stock(v_r, v_ser, v_recv, 2, null, null, null, null, gen_random_uuid(), array['SN-1', 'SN-2']);
  perform public.receive_stock(v_r, v_plain, v_recv, 10, null, null, null, null, gen_random_uuid());
  perform tests.logout();
  perform tests.login_as(v_cust);
  perform tests.assert_eq((public.app_features() ->> 'portal')::boolean, true, 'a brand owner reads the switches');
  perform tests.logout();
  perform tests.login_anon();
  perform tests.assert_throws('select public.app_features()', 'permission denied for function app_features');
  perform tests.logout();

  -- only an admin with aal2 changes a switch; the value must be a boolean
  perform tests.login_as(v_staff);
  perform tests.assert_write_blocked($q$update public.app_settings set value = 'false'::jsonb where key = 'feature_portal'$q$, 'staff cannot change a switch');
  perform tests.logout();
  perform tests.login_as(v_admin, 'aal1');
  perform tests.assert_write_blocked($q$update public.app_settings set value = 'false'::jsonb where key = 'feature_portal'$q$, 'admin without aal2 cannot change a switch');
  perform tests.logout();
  perform tests.login_as(v_admin, 'aal2');
  perform tests.assert_throws($q$update public.app_settings set value = '"no"'::jsonb where key = 'feature_portal'$q$, 'new row for relation "app_settings" violates check constraint "app_settings_value_type"');

  -- lots and serials cannot be turned off while products that track them have stock
  perform tests.assert_throws($q$update public.app_settings set value = 'false'::jsonb where key = 'feature_lots'$q$, 'FEATURE_IN_USE');
  perform tests.assert_throws($q$update public.app_settings set value = 'false'::jsonb where key = 'feature_serials'$q$, 'FEATURE_IN_USE');
  perform tests.assert((tests.error_detail($q$update public.app_settings set value = 'false'::jsonb where key = 'feature_lots'$q$))::integer >= 1, 'the detail is the number of products');
  perform tests.logout();
end;
$$;

do $$
declare
  v_c uuid := tests.make_customer();
  v_w uuid := tests.make_warehouse();
  v_recv uuid := tests.special_location(v_w, 'receiving');
  v_plain uuid := tests.make_product(v_c, 'FD-PLAIN');
  v_lot uuid := tests.make_product(v_c, 'FD-LOT');
  v_staff uuid := tests.create_user('staff');
  v_admin uuid := tests.create_user('admin');
  v_cust uuid := tests.create_user('customer', v_c);
  v_res jsonb;
  v_new uuid;
begin
  perform tests.set_tracking(v_plain, false, false, false);
  perform tests.set_tracking(v_lot, true, true, false);
  -- the database may hold stock of other lot products: make this transaction a clean one
  update public.stock_levels set on_hand = 0 where on_hand > 0;
  update public.cost_pools set qty = 0;

  perform tests.login_as(v_admin, 'aal2');
  perform tests.set_feature('feature_invoice_receiving', false);
  perform tests.set_feature('feature_lots', false);
  perform tests.set_feature('feature_serials', false);
  perform tests.set_feature('feature_portal', false);
  perform tests.assert_eq(public.app_features(), '{"lots": false, "serials": false, "invoice_receiving": false, "portal": false, "orders": true, "counts": true, "billing": true, "pack_sizes": true, "advanced_tools": true, "consumers": true}'::jsonb, 'all off');
  perform tests.logout();

  perform tests.login_as(v_staff);
  -- receiving by invoice
  perform tests.assert_throws(format($q$select public.create_inbound_receipt(%L, %L, 'INV', null, null, null, gen_random_uuid())$q$, v_c, v_w), 'FEATURE_DISABLED');
  perform tests.assert_eq(tests.error_detail(format($q$select public.create_inbound_receipt(%L, %L, 'INV', null, null, null, gen_random_uuid())$q$, v_c, v_w)), 'feature_invoice_receiving', 'the detail names the feature');
  perform tests.assert_throws(format($q$select public.set_receipt_expected(gen_random_uuid(), '[]'::jsonb, gen_random_uuid())$q$), 'FEATURE_DISABLED');
  -- the quick receive does not need an invoice and keeps working for a product without lots
  v_res := public.quick_receive(v_plain, v_w, null, 3, null, null, null, null, gen_random_uuid());
  perform tests.assert_eq((v_res ->> 'qty_ea')::integer, 3, 'quick receive still works');
  -- a lot product cannot receive any more
  perform tests.assert_throws(format($q$select public.quick_receive(%L, %L, null, 1, null, 'L9', '2030-01-01', null, gen_random_uuid())$q$, v_lot, v_w), 'FEATURE_DISABLED');
  -- serial lookup
  perform tests.assert_throws($q$select * from public.serial_lookup('SN-1')$q$, 'FEATURE_DISABLED');
  perform tests.logout();

  -- a product created with lots and serials switched on gets none; an update cannot turn them on
  perform tests.login_as(v_staff);
  insert into public.products (customer_id, sku, name, track_lots, track_expiry, track_serial)
  values (v_c, 'FD-NEW', 'new', true, true, true) returning id into v_new;
  perform tests.logout();
  perform tests.assert(
    (select not track_lots and not track_expiry and not track_serial from public.products where id = v_new),
    'a new product does not track lots, expiry or serials while the features are off');
  perform tests.login_as(v_staff);
  perform tests.assert_throws(format($q$update public.products set track_lots = true where id = %L$q$, v_new), 'FEATURE_DISABLED');
  perform tests.assert_throws(format($q$update public.products set track_serial = true where id = %L$q$, v_new), 'FEATURE_DISABLED');
  -- other edits are fine
  update public.products set name = 'renamed' where id = v_new;
  perform tests.logout();

  -- existing data is kept
  perform tests.assert_eq((select track_lots from public.products where id = v_lot), true, 'an existing lot product keeps its flag');

  -- the brand-owner portal
  perform tests.login_as(v_cust);
  perform tests.assert_throws('select * from public.portal_kpis()', 'FEATURE_DISABLED');
  perform tests.assert_throws('select * from public.portal_stock()', 'FEATURE_DISABLED');
  perform tests.logout();

  -- switched on again, everything works again
  perform tests.login_as(v_admin, 'aal2');
  perform tests.set_feature('feature_invoice_receiving', true);
  perform tests.set_feature('feature_lots', true);
  perform tests.set_feature('feature_serials', true);
  perform tests.set_feature('feature_portal', true);
  perform tests.logout();
  perform tests.login_as(v_staff);
  perform tests.assert(public.create_inbound_receipt(v_c, v_w, 'INV', null, null, null, gen_random_uuid()) is not null, 'receiving by invoice is back');
  update public.products set track_lots = true where id = v_new;
  perform tests.logout();
  perform tests.login_as(v_cust);
  perform tests.assert(exists (select 1 from public.portal_kpis()), 'the portal is back');
  perform tests.logout();
end;
$$;
