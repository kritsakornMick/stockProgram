-- Phase 2 review MINOR-1: stock in an inactive product or location is not trapped. Decreasing
-- movements are allowed there, increasing ones are still refused.

do $$
declare
  v_c uuid := tests.make_customer();
  v_w uuid := tests.make_warehouse();
  v_s1 uuid := tests.make_location(v_w, 'INA-S1');
  v_s2 uuid := tests.make_location(v_w, 'INA-S2');
  v_dmg uuid := tests.special_location(v_w, 'damaged');
  v_p uuid := tests.make_product(v_c, 'INA-1');
  v_staff uuid := tests.create_user('staff');
  v_issue uuid;
begin
  perform tests.set_tracking(v_p, false, false, false);
  perform tests.seed_movement(v_p, v_s1, null, 10);
  perform tests.seed_movement(v_p, v_s2, null, 5);

  perform tests.login_as(v_staff);
  v_issue := (public.create_outbound_issue(v_c, v_w, null, 'Inactive test', null, null, null, gen_random_uuid()) ->> 'id')::uuid;
  perform tests.logout();

  -- an inactive location
  update public.locations set is_active = false where id = v_s1;
  perform tests.login_as(v_staff);
  perform public.issue_stock(v_issue, v_p, 2, null, null, null, gen_random_uuid());
  perform tests.assert_eq((select on_hand from public.stock_levels where product_id = v_p and location_id = v_s1), 8, 'FEFO issue takes stock from an inactive location');
  perform public.adjust_stock(v_p, v_s1, null, -1, 'lost', null, gen_random_uuid());
  perform tests.assert_eq((select on_hand from public.stock_levels where product_id = v_p and location_id = v_s1), 7, 'adjust down works on an inactive location');
  perform public.transfer_stock(v_p, null, v_s1, v_s2, 3, gen_random_uuid());
  perform tests.assert_eq((select on_hand from public.stock_levels where product_id = v_p and location_id = v_s1), 4, 'transfer out of an inactive location works');
  perform tests.assert_eq((select on_hand from public.stock_levels where product_id = v_p and location_id = v_s2), 8, 'the stock arrived');
  perform public.adjust_stock(v_p, v_s1, null, -1, 'damaged', null, gen_random_uuid());
  perform tests.assert_eq((select on_hand from public.stock_levels where product_id = v_p and location_id = v_dmg), 1, 'the damaged move-out works from an inactive location');
  perform tests.assert_throws(format('select public.adjust_stock(%L, %L, null, 1, ''found'', null, gen_random_uuid())', v_p, v_s1), 'LOCATION_INACTIVE');
  perform tests.assert_throws(format('select public.transfer_stock(%L, null, %L, %L, 1, gen_random_uuid())', v_p, v_s2, v_s1), 'LOCATION_INACTIVE');
  perform tests.logout();
  perform tests.assert_throws(format($q$select private.apply_movement(%L, %L, null, 1, 'receive', null, null, null)$q$, v_p, v_s1), 'LOCATION_INACTIVE');
  update public.locations set is_active = true where id = v_s1;

  -- an inactive product
  update public.products set is_active = false where id = v_p;
  perform tests.login_as(v_staff);
  perform public.issue_stock(v_issue, v_p, 1, null, null, null, gen_random_uuid());
  perform public.adjust_stock(v_p, v_s2, null, -1, 'lost', null, gen_random_uuid());
  perform tests.assert_eq((select sum(on_hand) from public.stock_levels where product_id = v_p and location_id in (v_s1, v_s2))::integer, 9, 'an inactive product can still be issued (FEFO takes it from S1)');
  perform tests.assert_eq((select on_hand from public.stock_levels where product_id = v_p and location_id = v_s2), 7, 'an inactive product can still be adjusted down');
  perform tests.assert_throws(format('select public.adjust_stock(%L, %L, null, 1, ''found'', null, gen_random_uuid())', v_p, v_s2), 'PRODUCT_INACTIVE');
  perform tests.assert_throws(format('select public.transfer_stock(%L, null, %L, %L, 1, gen_random_uuid())', v_p, v_s2, v_s1), 'PRODUCT_INACTIVE');
  perform tests.logout();
  perform tests.assert_throws(format($q$select private.apply_movement(%L, %L, null, 1, 'receive', null, null, null)$q$, v_p, v_s2), 'PRODUCT_INACTIVE');

  perform tests.assert_ledger_consistent();
  perform tests.assert_cost_consistent();
end;
$$;
