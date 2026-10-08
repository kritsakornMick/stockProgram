-- Phase 3b / F3: stock_by_product, one row per product with the same filters as the detailed list.

do $$
declare
  v_a uuid := tests.make_customer();
  v_b uuid := tests.make_customer();
  v_w uuid := tests.make_warehouse();
  v_w2 uuid := tests.make_warehouse();
  v_s1 uuid := tests.make_location(v_w, 'SB-S1');
  v_s2 uuid := tests.make_location(v_w, 'SB-S2');
  v_dmg uuid := tests.special_location(v_w, 'damaged');
  v_s3 uuid := tests.make_location(v_w2, 'SB-S3');
  v_p uuid := tests.make_product(v_a, 'SBP-1');
  v_q uuid := tests.make_product(v_a, 'SBP-2');
  v_pb uuid := tests.make_product(v_b, 'SBP-B');
  v_l1 uuid;
  v_l2 uuid;
  v_staff uuid := tests.create_user('staff');
  v_cust uuid := tests.create_user('customer', v_a);
  v_today date := (now() at time zone 'Asia/Bangkok')::date;
begin
  perform tests.set_tracking(v_p, true, true, false);
  perform tests.set_tracking(v_q, false, false, false);
  perform tests.set_tracking(v_pb, false, false, false);
  perform tests.add_pack(v_p, 'CS', 12);
  update public.products set reorder_point = 100 where id = v_q;
  insert into public.lots (product_id, lot_no, expiry_date) values (v_p, 'E', v_today - 3) returning id into v_l1;
  insert into public.lots (product_id, lot_no, expiry_date) values (v_p, 'S', v_today + 10) returning id into v_l2;
  perform tests.seed_movement(v_p, v_s1, v_l1, 4, 'receive', now(), null, null, null, 10);
  perform tests.seed_movement(v_p, v_s2, v_l1, 2, 'receive', now(), null, null, null, 10);
  perform tests.seed_movement(v_p, v_s1, v_l2, 6, 'receive', now(), null, null, null, 20);
  perform tests.seed_movement(v_p, v_dmg, v_l2, 1, 'receive');
  perform tests.seed_movement(v_q, v_s1, null, 30);
  perform tests.seed_movement(v_q, v_s3, null, 5);
  perform tests.seed_movement(v_pb, v_s1, null, 100);

  perform tests.login_as(v_staff);
  -- one row per product, the quantities and the value added up
  perform tests.assert_eq((select count(*) from public.stock_by_product(v_a)), 2::bigint, 'two products for customer A');
  perform tests.assert(
    (select total_ea = 13 and damaged_ea = 1 and lot_count = 2 and location_count = 3 and nearest_expiry = v_today - 3
            and has_expired and has_soon and pack_uom = 'CS' and pack_qty_per_unit = 12 and customer_code is not null
            and value_thb = 4 * 10 + 2 * 10 + 6 * 20 + 20 and rows_without_cost = 0 and not is_low
       from public.stock_by_product(v_a) where sku = 'SBP-1'),
    'SBP-1: 13 EA, 1 damaged, 2 lots in 3 places, the nearest BBD, value 200.00 (the pool average also values the damaged unit)');
  perform tests.assert(
    (select total_ea = 35 and is_low and not has_expired and nearest_expiry is null and rows_without_cost = 2
       from public.stock_by_product(v_a) where sku = 'SBP-2'),
    'SBP-2: 35 EA, below its reorder point, no cost');

  -- filters
  perform tests.assert_eq((select total_ea from public.stock_by_product(v_a, v_w2) where sku = 'SBP-2'), 5::bigint, 'the warehouse filter');
  perform tests.assert_eq((select count(*) from public.stock_by_product(v_a, null, 'sbp-2')), 1::bigint, 'the search is case-insensitive');
  perform tests.assert_eq((select count(*) from public.stock_by_product(v_a, null, 'SBP_')), 0::bigint, 'an underscore is not a wildcard');
  perform tests.assert_eq((select total_ea from public.stock_by_product(v_a, null, null, 0) where sku = 'SBP-1'), 6::bigint, 'BBD within 0 days = the expired lot only');
  perform tests.assert_eq((select count(*) from public.stock_by_product(v_a, null, null, 0)), 1::bigint, 'products without a BBD are not in a BBD filter');
  perform tests.assert_eq((select count(*) from public.stock_by_product(v_a, null, null, null, true)), 1::bigint, 'only rows without a cost: just SBP-2');
  perform tests.assert_eq((select sku from public.stock_by_product(v_a, null, null, null, true)), 'SBP-2', 'SBP-1 has a cost on every row');
  perform tests.assert_eq((select count(*) from public.stock_by_product(v_b)), 1::bigint, 'customer B is separate');

  -- keyset paging
  perform tests.assert_eq((select count(*) from public.stock_by_product(v_a, null, null, null, null, null, 1)), 1::bigint, 'limit 1');
  perform tests.assert_eq(
    (select sku from public.stock_by_product(v_a, null, null, null, null, (select sort_key from public.stock_by_product(v_a, null, null, null, null, null, 1)), 1)),
    'SBP-2', 'the cursor continues with the next product');
  perform tests.assert_eq(
    (select count(*) from public.stock_by_product(v_a, null, null, null, null, (select sort_key from public.stock_by_product(v_a, null, null, null, null, null, 2) order by sort_key desc limit 1), 10)),
    0::bigint, 'nothing after the last product');
  perform tests.assert_throws('select * from public.stock_by_product(null, null, null, null, null, null, 0)', 'VALIDATION_FAILED');
  perform tests.assert_throws('select * from public.stock_by_product(null, null, null, null, null, null, 201)', 'VALIDATION_FAILED');
  perform tests.assert_throws(format('select * from public.stock_by_product(null, null, null, null, null, %L)', repeat('x', 401)), 'VALIDATION_FAILED');
  perform tests.logout();

  perform tests.login_as(v_cust);
  perform tests.assert_throws('select * from public.stock_by_product()', 'FORBIDDEN');
  perform tests.logout();
  perform tests.login_anon();
  perform tests.assert_throws('select * from public.stock_by_product()', 'permission denied for function stock_by_product');
  perform tests.logout();
end;
$$;
