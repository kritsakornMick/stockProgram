-- Phase 3b / F4: stock_for_products, the stock column of the product list.

do $$
declare
  v_a uuid := tests.make_customer();
  v_w uuid := tests.make_warehouse();
  v_s1 uuid := tests.make_location(v_w, 'SFP-S1');
  v_s2 uuid := tests.make_location(v_w, 'SFP-S2');
  v_p uuid := tests.make_product(v_a, 'SFP-1');
  v_q uuid := tests.make_product(v_a, 'SFP-2');
  v_staff uuid := tests.create_user('staff');
  v_cust uuid := tests.create_user('customer', v_a);
begin
  perform tests.add_pack(v_p, 'CS', 12);
  perform tests.seed_movement(v_p, v_s1, null, 30);
  perform tests.seed_movement(v_p, v_s2, null, 6);

  perform tests.login_as(v_staff);
  perform tests.assert(
    (select total_ea = 36 and pack_uom = 'CS' and pack_qty_per_unit = 12
       from public.stock_for_products(array[v_p, v_q]) where product_id = v_p),
    'SFP-1: 36 EA in two places and its pack');
  perform tests.assert(
    (select total_ea = 0 and pack_uom is null
       from public.stock_for_products(array[v_p, v_q]) where product_id = v_q),
    'SFP-2 has no stock and no pack: 0');
  perform tests.assert_eq((select count(*) from public.stock_for_products(array[]::uuid[])), 0::bigint, 'an empty list');
  perform tests.assert_throws(
    format('select * from public.stock_for_products(array(select gen_random_uuid() from generate_series(1, 201)))'),
    'VALIDATION_FAILED');
  perform tests.logout();

  perform tests.login_as(v_cust);
  perform tests.assert_throws(format('select * from public.stock_for_products(array[%L::uuid])', v_p), 'FORBIDDEN');
  perform tests.logout();
  perform tests.login_anon();
  perform tests.assert_throws('select * from public.stock_for_products(array[]::uuid[])', 'permission denied for function stock_for_products');
  perform tests.logout();
end;
$$;
