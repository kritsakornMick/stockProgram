-- Phase 2 / A3: create_outbound_issue, suggest_fefo, issue_stock (FEFO), close_outbound_issue.

create function tests.new_issue(p_customer uuid, p_warehouse uuid)
returns uuid
language sql
as $$
  select (public.create_outbound_issue(p_customer, p_warehouse, null, 'Online Sampling', 'Drop point 1', null, null, gen_random_uuid()) ->> 'id')::uuid;
$$;

create function tests.issue(
  p_issue uuid, p_product uuid, p_qty integer, p_uom text default null, p_alloc jsonb default null,
  p_reason text default null, p_key uuid default gen_random_uuid()
)
returns jsonb
language sql
as $$
  select public.issue_stock(p_issue, p_product, p_qty, p_uom, p_alloc, p_reason, p_key);
$$;

-- create_outbound_issue ----------------------------------------------------------------------------
do $$
declare
  v_a uuid := tests.make_customer();
  v_w uuid := tests.make_warehouse();
  v_staff uuid := tests.create_user('staff');
  v_cust uuid := tests.create_user('customer', v_a);
  v_key uuid := gen_random_uuid();
  v_r jsonb;
  v_id uuid;
begin
  perform tests.login_as(v_staff);
  v_r := public.create_outbound_issue(v_a, v_w, ' DO-001 ', 'Pet Expo', 'Booth 5', '2026-10-05', 'n', v_key);
  v_id := (v_r ->> 'id')::uuid;
  perform tests.assert(v_r ->> 'issue_no' ~ '^GI-[0-9]{8}-[0-9]{4,}$', 'issue number format');
  perform tests.assert_eq(public.create_outbound_issue(v_a, v_w, ' DO-001 ', 'Pet Expo', 'Booth 5', '2026-10-05', 'n', v_key), v_r, 'replay returns the same response');
  perform tests.assert_throws(format($q$select public.create_outbound_issue(%L, %L, 'DO-002', null, null, null, null, %L)$q$, v_a, v_w, v_key), 'IDEMPOTENCY_CONFLICT');
  -- every field is optional until close
  perform tests.assert(tests.new_issue(v_a, v_w) is not null, 'an issue can start with only customer and warehouse');
  perform tests.assert_throws(format($q$select public.create_outbound_issue(%L, %L, %L, null, null, null, null, gen_random_uuid())$q$, v_a, v_w, repeat('x', 101)), 'VALIDATION_FAILED');
  perform tests.assert_throws(format($q$select public.create_outbound_issue(%L, %L, null, %L, null, null, null, gen_random_uuid())$q$, v_a, v_w, repeat('x', 201)), 'VALIDATION_FAILED');
  perform tests.assert_throws(format($q$select public.create_outbound_issue(%L, %L, null, null, %L, null, null, gen_random_uuid())$q$, v_a, v_w, repeat('x', 201)), 'VALIDATION_FAILED');
  perform tests.assert_throws(format($q$select public.create_outbound_issue(gen_random_uuid(), %L, null, null, null, null, null, gen_random_uuid())$q$, v_w), 'NOT_FOUND');
  perform tests.assert_throws(format($q$select public.create_outbound_issue(%L, gen_random_uuid(), null, null, null, null, null, gen_random_uuid())$q$, v_a), 'NOT_FOUND');
  perform tests.logout();

  perform tests.assert(
    (select delivery_doc_no = 'DO-001' and activity_ref = 'Pet Expo' and ship_to = 'Booth 5' and delivered_date = '2026-10-05'
            and status = 'open' and created_by = v_staff and note = 'n'
       from public.outbound_issues where id = v_id),
    'issue fields are stored');
  perform tests.assert_eq((select count(*) from public.outbound_issues where customer_id = v_a), 2::bigint, 'the replay created no extra issue');

  update public.customers set is_active = false where id = v_a;
  perform tests.login_as(v_staff);
  perform tests.assert_throws(format('select tests.new_issue(%L, %L)', v_a, v_w), 'CUSTOMER_INACTIVE');
  perform tests.logout();
  update public.customers set is_active = true where id = v_a;
  update public.warehouses set is_active = false where id = v_w;
  perform tests.login_as(v_staff);
  perform tests.assert_throws(format('select tests.new_issue(%L, %L)', v_a, v_w), 'WAREHOUSE_INACTIVE');
  perform tests.logout();
  update public.warehouses set is_active = true where id = v_w;

  perform tests.login_as(v_cust);
  perform tests.assert_throws(format('select tests.new_issue(%L, %L)', v_a, v_w), 'FORBIDDEN');
  perform tests.logout();
  perform tests.login_anon();
  perform tests.assert_throws(format('select tests.new_issue(%L, %L)', v_a, v_w), 'permission denied for function create_outbound_issue');
  perform tests.logout();
end;
$$;

-- FEFO: suggestion and issuing ---------------------------------------------------------------------
do $$
declare
  v_today date := (now() at time zone 'Asia/Bangkok')::date;
  v_a uuid := tests.make_customer();
  v_b uuid := tests.make_customer();
  v_w uuid := tests.make_warehouse();
  v_w2 uuid := tests.make_warehouse();
  v_s1 uuid := tests.make_location(v_w, 'A-S1');
  v_s2 uuid := tests.make_location(v_w, 'B-S2');
  v_dmg uuid := tests.special_location(v_w, 'damaged');
  v_other_wh uuid := tests.make_location(v_w2, 'Z-W2');
  v_p uuid := tests.make_product(v_a, 'FEFO-1');
  v_pn uuid := tests.make_product(v_a, 'FEFO-NOLOT');
  v_pempty uuid := tests.make_product(v_a, 'FEFO-EMPTY');
  v_pb uuid := tests.make_product(v_b, 'FEFO-B');
  v_pother uuid := tests.make_product(v_a, 'FEFO-OTHERLOT');
  v_l1 uuid;
  v_l2 uuid;
  v_l3 uuid;
  v_lx uuid;
  v_lother uuid;
  v_staff uuid := tests.create_user('staff');
  v_admin uuid := tests.create_user('admin');
  v_cust uuid := tests.create_user('customer', v_a);
  v_issue uuid;
  v_closed uuid;
  v_res jsonb;
  v_key uuid := gen_random_uuid();
  v_alloc jsonb;
begin
  perform tests.set_tracking(v_p, true, true, false);
  perform tests.set_tracking(v_pn, false, false, false);
  perform tests.set_tracking(v_pempty, false, false, false);
  perform tests.set_tracking(v_pb, false, false, false);
  perform tests.set_tracking(v_pother, true, true, false);
  perform tests.add_pack(v_p, 'CS', 6);

  insert into public.lots (product_id, lot_no, expiry_date) values (v_p, 'L1', v_today + 10) returning id into v_l1;
  insert into public.lots (product_id, lot_no, expiry_date) values (v_p, 'L2', v_today + 60) returning id into v_l2;
  insert into public.lots (product_id, lot_no, expiry_date) values (v_p, 'L3', v_today + 200) returning id into v_l3;
  insert into public.lots (product_id, lot_no, expiry_date) values (v_p, 'LX', v_today - 5) returning id into v_lx;
  insert into public.lots (product_id, lot_no, expiry_date) values (v_pother, 'O1', v_today + 5) returning id into v_lother;

  -- three BBDs across two locations, plus an expired lot and damaged stock that must be ignored
  perform tests.seed_movement(v_p, v_s1, v_l1, 5);
  perform tests.seed_movement(v_p, v_s2, v_l1, 10);
  perform tests.seed_movement(v_p, v_s1, v_l2, 20);
  perform tests.seed_movement(v_p, v_s2, v_l3, 40);
  perform tests.seed_movement(v_p, v_s1, v_lx, 50);
  perform tests.seed_movement(v_p, v_dmg, v_l1, 100);
  perform tests.seed_movement(v_p, v_other_wh, v_l1, 100);
  perform tests.seed_movement(v_pn, v_s1, null, 10);
  perform tests.seed_movement(v_pb, v_s1, null, 10);

  perform tests.login_as(v_staff);
  v_issue := tests.new_issue(v_a, v_w);
  v_closed := tests.new_issue(v_a, v_w);
  perform tests.logout();

  -- suggest_fefo: order, exclusions, shortfall
  perform tests.login_as(v_staff);
  perform tests.assert_eq(
    (select jsonb_agg(jsonb_build_array(s.lot_no, s.location_code, s.qty) order by s.lot_no, s.location_code)
       from public.suggest_fefo(v_issue, v_p, 18) s),
    '[["L1", "A-S1", 5], ["L1", "B-S2", 10], ["L2", "A-S1", 3]]'::jsonb,
    'FEFO covers 18 from the nearest BBD first');
  perform tests.assert(
    (select array_agg(s.lot_no || '@' || s.location_code order by s.lot_no) = array['L1@A-S1', 'L1@B-S2', 'L2@A-S1'] from public.suggest_fefo(v_issue, v_p, 18) s),
    'rows come in FEFO order');
  perform tests.assert_eq((select max(s.shortfall) from public.suggest_fefo(v_issue, v_p, 18) s), 0, 'no shortfall when stock is enough');
  perform tests.assert_eq((select sum(s.qty)::integer from public.suggest_fefo(v_issue, v_p, 1000) s), 75, 'only valid stock is suggested: not expired, not damaged, not other warehouse');
  perform tests.assert_eq((select max(s.shortfall) from public.suggest_fefo(v_issue, v_p, 1000) s), 925, 'shortfall = requested - available');
  perform tests.assert(
    (select not exists (select 1 from public.suggest_fefo(v_issue, v_p, 1000) s where s.lot_no = 'LX')),
    'the expired lot is not suggested');
  perform tests.assert_eq(
    (select jsonb_agg(jsonb_build_array(s.lot_no, s.qty) order by s.expiry_date) from public.suggest_fefo(v_issue, v_pn, 4) s),
    '[[null, 4]]'::jsonb, 'a product without lots has lot null');
  perform tests.assert(
    (select s.location_id is null and s.qty = 0 and s.shortfall = 9 and count(*) over () = 1 from public.suggest_fefo(v_issue, v_pempty, 9) s),
    'no stock at all returns one row with the whole quantity as shortfall');
  perform tests.assert_throws(format('select * from public.suggest_fefo(%L, %L, 0)', v_issue, v_p), 'INVALID_QUANTITY');
  perform tests.assert_throws(format('select * from public.suggest_fefo(gen_random_uuid(), %L, 1)', v_p), 'NOT_FOUND');
  perform tests.assert_throws(format('select * from public.suggest_fefo(%L, gen_random_uuid(), 1)', v_issue), 'NOT_FOUND');
  perform tests.assert_throws(format('select * from public.suggest_fefo(%L, %L, 1)', v_issue, v_pb), 'WRONG_CUSTOMER');
  perform tests.logout();
  perform tests.login_as(v_cust);
  perform tests.assert_throws(format('select * from public.suggest_fefo(%L, %L, 1)', v_issue, v_p), 'FORBIDDEN');
  perform tests.logout();
  perform tests.login_anon();
  perform tests.assert_throws(format('select * from public.suggest_fefo(%L, %L, 1)', v_issue, v_p), 'permission denied for function suggest_fefo');
  perform tests.logout();

  -- issuing without allocations: the server allocates by FEFO
  perform tests.login_as(v_staff);
  v_res := tests.issue(v_issue, v_p, 18, null, null, null, v_key);
  perform tests.assert_eq(jsonb_array_length(v_res -> 'allocations'), 3, 'three allocation rows');
  perform tests.assert_eq((v_res ->> 'override')::boolean, false, 'following FEFO is not an override');
  perform tests.assert_eq(tests.issue(v_issue, v_p, 18, null, null, null, v_key), v_res, 'replay returns the stored response');
  perform tests.assert_throws(format('select tests.issue(%L, %L, 17, null, null, null, %L)', v_issue, v_p, v_key), 'IDEMPOTENCY_CONFLICT');
  perform tests.logout();

  perform tests.assert_eq((select count(*) from public.stock_movements where reference_id = v_issue), 3::bigint, 'the replay created no extra movements');
  perform tests.assert(
    (select bool_and(movement_type = 'issue' and reference_type = 'outbound_issue' and actor_id = v_staff and reason is null and qty_change < 0)
       from public.stock_movements where reference_id = v_issue),
    'issue movements: type, reference, actor, no reason');
  perform tests.assert_eq(
    (select on_hand from public.stock_levels where product_id = v_p and location_id = v_s1 and lot_id = v_l1), 0, 'L1 at S1 is emptied first');
  perform tests.assert_eq(
    (select on_hand from public.stock_levels where product_id = v_p and location_id = v_s2 and lot_id = v_l1), 0, 'L1 at S2 is emptied');
  perform tests.assert_eq(
    (select on_hand from public.stock_levels where product_id = v_p and location_id = v_s1 and lot_id = v_l2), 17, 'L2 supplies the rest');
  perform tests.assert_eq(
    (select on_hand from public.stock_levels where product_id = v_p and location_id = v_dmg and lot_id = v_l1), 100, 'damaged stock is untouched');
  perform tests.assert_eq(
    (select on_hand from public.stock_levels where product_id = v_p and location_id = v_s1 and lot_id = v_lx), 50, 'expired stock is untouched');

  -- pack size: 1 CS = 6 EA, recorded as entered
  perform tests.login_as(v_staff);
  perform tests.issue(v_issue, v_p, 1, 'CS');
  perform tests.logout();
  perform tests.assert(
    (select entered_uom = 'CS' and entered_qty = 1 and qty_change = -6 from public.stock_movements
      where reference_id = v_issue order by id desc limit 1),
    'a whole pack is recorded as CS x 1');

  -- not enough valid stock (the expired and damaged stock does not count)
  perform tests.login_as(v_staff);
  perform tests.assert_throws(format('select tests.issue(%L, %L, 1000)', v_issue, v_p), 'INSUFFICIENT_STOCK');
  perform tests.assert_eq(
    (select (tests.error_detail(format('select tests.issue(%L, %L, 1000)', v_issue, v_p))::jsonb ->> 'on_hand')::integer), 51,
    'INSUFFICIENT_STOCK detail carries what is available');
  perform tests.logout();
  perform tests.assert_eq((select on_hand from public.stock_levels where product_id = v_p and location_id = v_s2 and lot_id = v_l3), 40, 'a refused issue changes nothing');

  -- given allocations that are the FEFO suggestion need no reason
  perform tests.login_as(v_staff);
  v_alloc := jsonb_build_array(jsonb_build_object('location_id', v_s1, 'lot_id', v_l2, 'qty', 4));
  v_res := tests.issue(v_issue, v_p, 4, null, v_alloc);
  perform tests.assert_eq((v_res ->> 'override')::boolean, false, 'matching FEFO exactly is no override');
  -- a different choice needs a reason of at least 5 characters
  v_alloc := jsonb_build_array(jsonb_build_object('location_id', v_s2, 'lot_id', v_l3, 'qty', 5));
  perform tests.assert_throws(format('select tests.issue(%L, %L, 5, null, %L::jsonb)', v_issue, v_p, v_alloc), 'FEFO_OVERRIDE_REASON_REQUIRED');
  perform tests.assert_throws(format('select tests.issue(%L, %L, 5, null, %L::jsonb, ''abcd'')', v_issue, v_p, v_alloc), 'FEFO_OVERRIDE_REASON_REQUIRED');
  perform tests.assert_throws(format('select tests.issue(%L, %L, 5, null, %L::jsonb, ''     '')', v_issue, v_p, v_alloc), 'FEFO_OVERRIDE_REASON_REQUIRED');
  v_res := tests.issue(v_issue, v_p, 5, null, v_alloc, 'customer asked for the long-dated lot');
  perform tests.assert_eq((v_res ->> 'override')::boolean, true, 'a different choice with a reason is an override');
  perform tests.logout();
  perform tests.assert_eq(
    (select reason from public.stock_movements where reference_id = v_issue and lot_id = v_l3 order by id desc limit 1),
    'customer asked for the long-dated lot', 'the override reason is recorded on the movement');

  -- allocation validation
  perform tests.login_as(v_staff);
  perform tests.assert_throws(format('select tests.issue(%L, %L, 5, null, %L::jsonb, ''some reason'')', v_issue, v_p,
    jsonb_build_array(jsonb_build_object('location_id', v_s2, 'lot_id', v_l3, 'qty', 4))), 'ALLOCATION_MISMATCH');
  perform tests.assert_throws(format('select tests.issue(%L, %L, 5, null, %L::jsonb, ''some reason'')', v_issue, v_p,
    jsonb_build_array(jsonb_build_object('location_id', v_s2, 'lot_id', v_l3, 'qty', 2), jsonb_build_object('location_id', v_s2, 'lot_id', v_l3, 'qty', 3))), 'VALIDATION_FAILED');
  perform tests.assert_throws(format('select tests.issue(%L, %L, 5, null, ''[]''::jsonb, ''some reason'')', v_issue, v_p), 'VALIDATION_FAILED');
  perform tests.assert_throws(format('select tests.issue(%L, %L, 5, null, ''{}''::jsonb, ''some reason'')', v_issue, v_p), 'VALIDATION_FAILED');
  perform tests.assert_throws(format('select tests.issue(%L, %L, 5, null, %L::jsonb, ''some reason'')', v_issue, v_p,
    jsonb_build_array(jsonb_build_object('location_id', 'not-a-uuid', 'lot_id', v_l3, 'qty', 5))), 'VALIDATION_FAILED');
  perform tests.assert_throws(format('select tests.issue(%L, %L, 5, null, %L::jsonb, ''some reason'')', v_issue, v_p,
    jsonb_build_array(jsonb_build_object('location_id', v_s2, 'lot_id', v_l3, 'qty', -5))), 'VALIDATION_FAILED');
  perform tests.assert_throws(format('select tests.issue(%L, %L, 5, null, %L::jsonb, ''some reason'')', v_issue, v_p,
    jsonb_build_array(jsonb_build_object('location_id', v_dmg, 'lot_id', v_l1, 'qty', 5))), 'INVALID_LOCATION_KIND');
  perform tests.assert_throws(format('select tests.issue(%L, %L, 5, null, %L::jsonb, ''some reason'')', v_issue, v_p,
    jsonb_build_array(jsonb_build_object('location_id', v_other_wh, 'lot_id', v_l1, 'qty', 5))), 'WRONG_WAREHOUSE');
  perform tests.assert_throws(format('select tests.issue(%L, %L, 5, null, %L::jsonb, ''some reason'')', v_issue, v_p,
    jsonb_build_array(jsonb_build_object('location_id', gen_random_uuid(), 'lot_id', v_l3, 'qty', 5))), 'NOT_FOUND');
  perform tests.assert_throws(format('select tests.issue(%L, %L, 5, null, %L::jsonb, ''some reason'')', v_issue, v_p,
    jsonb_build_array(jsonb_build_object('location_id', v_s2, 'lot_id', v_lother, 'qty', 5))), 'LOT_NOT_FOUND');
  perform tests.assert_throws(format('select tests.issue(%L, %L, 5, null, %L::jsonb, ''some reason'')', v_issue, v_p,
    jsonb_build_array(jsonb_build_object('location_id', v_s2, 'lot_id', null, 'qty', 5))), 'LOT_REQUIRED');
  -- more than the location holds
  perform tests.assert_throws(format('select tests.issue(%L, %L, 50, null, %L::jsonb, ''some reason'')', v_issue, v_p,
    jsonb_build_array(jsonb_build_object('location_id', v_s2, 'lot_id', v_l3, 'qty', 50))), 'INSUFFICIENT_STOCK');
  perform tests.logout();

  -- expired lots: staff are refused (a reason does not help), admins need aal2 and a reason
  v_alloc := jsonb_build_array(jsonb_build_object('location_id', v_s1, 'lot_id', v_lx, 'qty', 3));
  perform tests.login_as(v_staff);
  perform tests.assert_throws(format('select tests.issue(%L, %L, 3, null, %L::jsonb)', v_issue, v_p, v_alloc), 'LOT_EXPIRED');
  perform tests.assert_throws(format('select tests.issue(%L, %L, 3, null, %L::jsonb, ''expired but approved'')', v_issue, v_p, v_alloc), 'LOT_EXPIRED');
  perform tests.logout();
  perform tests.login_as(v_admin, 'aal1');
  perform tests.assert_throws(format('select tests.issue(%L, %L, 3, null, %L::jsonb, ''expired but approved'')', v_issue, v_p, v_alloc), 'LOT_EXPIRED');
  perform tests.logout();
  perform tests.login_as(v_admin, 'aal2');
  perform tests.assert_throws(format('select tests.issue(%L, %L, 3, null, %L::jsonb)', v_issue, v_p, v_alloc), 'LOT_EXPIRED');
  perform tests.assert_throws(format('select tests.issue(%L, %L, 3, null, %L::jsonb, ''abc'')', v_issue, v_p, v_alloc), 'LOT_EXPIRED');
  v_res := tests.issue(v_issue, v_p, 3, null, v_alloc, 'expired but approved');
  perform tests.assert_eq((v_res ->> 'override')::boolean, true, 'admin aal2 with a reason may issue an expired lot');
  perform tests.logout();
  perform tests.assert_eq((select on_hand from public.stock_levels where product_id = v_p and location_id = v_s1 and lot_id = v_lx), 47, 'the expired lot was issued');

  -- non-lot product
  perform tests.login_as(v_staff);
  perform tests.issue(v_issue, v_pn, 4);
  perform tests.assert_throws(format('select tests.issue(%L, %L, 7)', v_issue, v_pn), 'INSUFFICIENT_STOCK');
  perform tests.assert_throws(format('select tests.issue(%L, %L, 1, ''PK'')', v_issue, v_pn), 'UOM_NOT_FOUND');
  perform tests.assert_throws(format('select tests.issue(%L, %L, 0)', v_issue, v_pn), 'INVALID_QUANTITY');
  perform tests.assert_throws(format('select tests.issue(%L, %L, 1)', v_issue, v_pb), 'WRONG_CUSTOMER');
  perform tests.assert_throws(format('select tests.issue(gen_random_uuid(), %L, 1)', v_pn), 'NOT_FOUND');
  perform tests.assert_throws(format('select tests.issue(%L, gen_random_uuid(), 1)', v_issue), 'NOT_FOUND');
  perform tests.assert_throws(format($q$select public.issue_stock(%L, %L, 1, null, null, null, null)$q$, v_issue, v_pn), 'VALIDATION_FAILED');
  perform tests.logout();
  update public.products set is_active = false where id = v_pn;
  perform tests.login_as(v_staff);
  perform tests.assert_throws(format('select tests.issue(%L, %L, 1)', v_issue, v_pn), 'PRODUCT_INACTIVE');
  perform tests.logout();
  update public.products set is_active = true where id = v_pn;

  -- authorization
  perform tests.login_as(v_cust);
  perform tests.assert_throws(format('select tests.issue(%L, %L, 1)', v_issue, v_pn), 'FORBIDDEN');
  perform tests.logout();
  perform tests.login_anon();
  perform tests.assert_throws(format('select tests.issue(%L, %L, 1)', v_issue, v_pn), 'permission denied for function issue_stock');
  perform tests.logout();

  -- closing
  perform tests.login_as(v_staff);
  perform tests.assert_throws(format('select public.close_outbound_issue(%L, ''2026-10-06'', ''DO-9'', gen_random_uuid())', v_closed), 'ISSUE_EMPTY');
  perform tests.assert_throws(format('select public.close_outbound_issue(%L, null, null, gen_random_uuid())', v_issue), 'DELIVERY_INFO_REQUIRED');
  perform tests.assert_throws(format('select public.close_outbound_issue(%L, ''2026-10-06'', null, gen_random_uuid())', v_issue), 'DELIVERY_INFO_REQUIRED');
  perform tests.assert_throws(format('select public.close_outbound_issue(%L, ''2026-10-06'', ''   '', gen_random_uuid())', v_issue), 'DELIVERY_INFO_REQUIRED');
  perform tests.assert_throws(format('select public.close_outbound_issue(%L, null, ''DO-9'', gen_random_uuid())', v_issue), 'DELIVERY_INFO_REQUIRED');
  perform tests.assert_throws(format($q$select public.close_outbound_issue(%L, '2026-10-06', %L, gen_random_uuid())$q$, v_issue, repeat('x', 101)), 'VALIDATION_FAILED');
  perform tests.assert_throws($q$select public.close_outbound_issue(gen_random_uuid(), '2026-10-06', 'DO-9', gen_random_uuid())$q$, 'NOT_FOUND');
  v_res := public.close_outbound_issue(v_issue, '2026-10-06', ' DO-9 ', '22222222-2222-2222-2222-222222222222');
  perform tests.assert_eq(public.close_outbound_issue(v_issue, '2026-10-06', ' DO-9 ', '22222222-2222-2222-2222-222222222222'), v_res, 'replay returns the stored response');
  perform tests.assert_throws(format($q$select public.close_outbound_issue(%L, '2026-10-07', 'DO-10', gen_random_uuid())$q$, v_issue), 'ISSUE_CLOSED');
  perform tests.assert_throws(format('select tests.issue(%L, %L, 1)', v_issue, v_pn), 'ISSUE_CLOSED');
  perform tests.logout();
  perform tests.assert(
    (select status = 'closed' and delivered_date = '2026-10-06' and delivery_doc_no = 'DO-9' and closed_by = v_staff and closed_at is not null
       from public.outbound_issues where id = v_issue),
    'closing stores the delivery date and document number');

  -- delivery info given at creation is enough to close
  perform tests.login_as(v_staff);
  v_closed := (public.create_outbound_issue(v_a, v_w, 'DO-PRE', null, null, '2026-10-02', null, gen_random_uuid()) ->> 'id')::uuid;
  perform tests.issue(v_closed, v_pn, 1);
  perform public.close_outbound_issue(v_closed, null, null, gen_random_uuid());
  perform tests.logout();
  perform tests.assert((select status = 'closed' and delivery_doc_no = 'DO-PRE' and delivered_date = '2026-10-02' from public.outbound_issues where id = v_closed), 'values given at creation are kept');

  perform tests.login_as(v_staff);
  v_closed := tests.new_issue(v_a, v_w);
  perform tests.issue(v_closed, v_pn, 1);
  perform tests.logout();
  perform tests.login_as(v_cust);
  perform tests.assert_throws(format($q$select public.close_outbound_issue(%L, '2026-10-06', 'DO-9', gen_random_uuid())$q$, v_closed), 'FORBIDDEN');
  perform tests.logout();
  perform tests.login_anon();
  perform tests.assert_throws(format($q$select public.close_outbound_issue(%L, '2026-10-06', 'DO-9', gen_random_uuid())$q$, v_closed), 'permission denied for function close_outbound_issue');
  perform tests.logout();

  perform tests.assert_ledger_consistent();
end;
$$;

-- FEFO compares lots, not locations -----------------------------------------------------------------
do $$
declare
  v_today date := (now() at time zone 'Asia/Bangkok')::date;
  v_a uuid := tests.make_customer();
  v_w uuid := tests.make_warehouse();
  v_s1 uuid := tests.make_location(v_w, 'FL-A');
  v_s2 uuid := tests.make_location(v_w, 'FL-B');
  v_p uuid := tests.make_product(v_a, 'FEFO-LOCS');
  v_l1 uuid;
  v_l2 uuid;
  v_staff uuid := tests.create_user('staff');
  v_issue uuid;
  v_res jsonb;
begin
  perform tests.set_tracking(v_p, true, true, false);
  insert into public.lots (product_id, lot_no, expiry_date) values (v_p, 'E1', v_today + 20) returning id into v_l1;
  insert into public.lots (product_id, lot_no, expiry_date) values (v_p, 'E2', v_today + 80) returning id into v_l2;
  perform tests.seed_movement(v_p, v_s1, v_l1, 3);
  perform tests.seed_movement(v_p, v_s2, v_l1, 3);
  perform tests.seed_movement(v_p, v_s1, v_l2, 10);

  perform tests.login_as(v_staff);
  v_issue := tests.new_issue(v_a, v_w);
  -- FEFO would take 3 from FL-A and 1 from FL-B; taking them the other way round is the same lots
  v_res := tests.issue(v_issue, v_p, 4, null,
    jsonb_build_array(jsonb_build_object('location_id', v_s2, 'lot_id', v_l1, 'qty', 3), jsonb_build_object('location_id', v_s1, 'lot_id', v_l1, 'qty', 1)));
  perform tests.assert_eq((v_res ->> 'override')::boolean, false, 'other locations of the FEFO lot are not an override');
  -- E2 while E1 still has stock is an override
  perform tests.assert_throws(
    format('select tests.issue(%L, %L, 1, null, %L::jsonb)', v_issue, v_p, jsonb_build_array(jsonb_build_object('location_id', v_s1, 'lot_id', v_l2, 'qty', 1))),
    'FEFO_OVERRIDE_REASON_REQUIRED');
  perform tests.logout();
  perform tests.assert_ledger_consistent();
end;
$$;
