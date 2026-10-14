-- Simple flow: the switch feature_advanced_tools (move between shelves, stock import file, cost
-- revaluation, the client-format, sales, value, aging and expiring reports, location management).
-- Off: the functions raise FEATURE_DISABLED. On: they work as before. Also the adjust reason
-- "returned" (รับคืน) that puts a returned parcel back into stock.

do $$
declare
  v_today date := (now() at time zone 'Asia/Bangkok')::date;
  v_c uuid := tests.make_customer();
  v_w uuid := tests.make_warehouse();
  v_s1 uuid := tests.make_location(v_w, 'AT-S1');
  v_s2 uuid := tests.make_location(v_w, 'AT-S2');
  v_p uuid := tests.make_product(v_c, 'AT-1');
  v_staff uuid := tests.create_user('staff');
  v_admin uuid := tests.create_user('admin');
  v_sql text;
  v_u uuid := gen_random_uuid();
begin
  perform tests.set_tracking(v_p, false, false, false);
  perform tests.seed_movement(v_p, v_s1, null, 20);

  perform tests.assert_eq(
    (select count(*) from public.app_settings where key = 'feature_advanced_tools'), 1::bigint, 'the setting exists');

  -- off ---------------------------------------------------------------------------------------------------
  update public.app_settings set value = 'false'::jsonb where key = 'feature_advanced_tools';
  perform tests.login_as(v_admin, 'aal2');
  perform tests.assert_eq((public.app_features() ->> 'advanced_tools')::boolean, false, 'app_features shows advanced tools off');
  perform tests.assert_eq((public.app_features() ->> 'orders')::boolean, true, 'and the others on');
  foreach v_sql in array array[
    format($q$select public.transfer_stock(%L, null, %L, %L, 1, gen_random_uuid(), null)$q$, v_p, v_s1, v_s2),
    format($q$select public.import_stock(%L, %L, null, null, null, '[]'::jsonb, gen_random_uuid())$q$, v_c, v_w),
    format($q$select public.revalue_cost_pool(%L, null, 1, 'a reason', gen_random_uuid())$q$, v_p),
    format($q$select * from public.report_client_stock(%L, %L)$q$, v_c, v_today),
    format($q$select * from public.report_client_movements(%L, %L, %L, null, null)$q$, v_c, v_today, v_today),
    format($q$select * from public.report_sales_by_product(%L, %L, %L, null)$q$, v_c, v_today, v_today),
    format($q$select * from public.report_sales_daily(%L, %L, %L)$q$, v_c, v_today, v_today),
    format($q$select * from public.report_value_by_activity(%L, %L, %L)$q$, v_c, v_today, v_today),
    format($q$select * from public.report_value_by_activity_documents(%L, %L, %L, 'x')$q$, v_c, v_today, v_today),
    format($q$select * from public.report_loss_value(%L, %L, %L)$q$, v_c, v_today, v_today),
    format($q$select * from public.report_aging(%L, %L)$q$, v_w, v_c),
    format($q$select * from public.report_aging_summary(%L, %L)$q$, v_w, v_c),
    format($q$select * from public.report_expiring(30, %L, %L)$q$, v_w, v_c),
    format($q$insert into public.locations (warehouse_id, code, kind) values (%L, 'AT-NEW', 'storage')$q$, v_w),
    format($q$update public.locations set is_active = false where id = %L$q$, v_s2),
    format($q$insert into public.warehouses (code, name) values ('AT-WH', 'x')$q$),
    format($q$update public.warehouses set name = 'y' where id = %L$q$, v_w)
  ] loop
    perform tests.assert_throws(v_sql, 'FEATURE_DISABLED');
  end loop;
  perform tests.logout();

  -- the simple flow itself does not need the switch
  perform tests.login_as(v_staff);
  perform tests.assert(
    public.ship_out(v_c, v_w, '{"name": "N", "address": "A"}'::jsonb, null, null, tests.lines(v_p::text, '1'), null, gen_random_uuid()) is not null,
    'shipping works with the switch off');
  perform public.adjust_stock(v_p, v_s1, null, 2, 'returned', null, gen_random_uuid());
  perform tests.assert_eq(
    (select m.reason from public.stock_movements m where m.product_id = v_p and m.movement_type = 'adjust' order by m.id desc limit 1),
    'returned', 'a returned parcel goes back into stock with the reason returned');
  perform tests.assert((select count(*) from public.report_stock_valuation(v_c, v_today)) >= 1, 'the stock-on-hand report does not need the switch');
  perform tests.logout();

  -- on ----------------------------------------------------------------------------------------------------
  update public.app_settings set value = 'true'::jsonb where key = 'feature_advanced_tools';
  perform tests.login_as(v_admin, 'aal2');
  perform tests.assert_eq((public.app_features() ->> 'advanced_tools')::boolean, true, 'app_features shows advanced tools on');
  perform public.transfer_stock(v_p, null, v_s1, v_s2, 1, gen_random_uuid(), null);
  perform tests.assert_eq((select on_hand from public.stock_levels where product_id = v_p and location_id = v_s2), 1, 'transfer works again when on');
  perform tests.assert((select count(*) from public.report_aging(v_w, v_c)) >= 0, 'reports work again when on');
  insert into public.locations (warehouse_id, code, kind) values (v_w, 'AT-NEW', 'storage');
  perform tests.assert_eq((select count(*) from public.locations where warehouse_id = v_w and code = 'AT-NEW'), 1::bigint, 'locations can be added when on');
  perform tests.logout();
end;
$$;
