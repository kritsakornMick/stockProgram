-- Phase 4 / A2: create_order, import_orders, available stock and the issue guard.

-- create_order -------------------------------------------------------------------------------------
do $$
declare
  v_today date := (now() at time zone 'Asia/Bangkok')::date;
  v_a uuid := tests.make_customer();
  v_b uuid := tests.make_customer();
  v_w uuid := tests.make_warehouse();
  v_s1 uuid := tests.make_location(v_w, 'CO-S1');
  v_s2 uuid := tests.make_location(v_w, 'CO-S2');
  v_recv uuid := tests.special_location(v_w, 'receiving');
  v_dmg uuid := tests.special_location(v_w, 'damaged');
  v_p1 uuid := tests.make_product(v_a, 'CO-P1');
  v_p2 uuid := tests.make_product(v_a, 'CO-P2');
  v_p3 uuid := tests.make_product(v_b, 'CO-P3');
  v_p4 uuid := tests.make_product(v_a, 'CO-P4');
  v_l1 uuid;
  v_lx uuid;
  v_l2 uuid;
  v_staff uuid := tests.create_user('staff');
  v_cust uuid := tests.create_user('customer', v_a);
  v_key uuid := gen_random_uuid();
  v_res jsonb;
  v_o1 uuid;
  v_o2 uuid;
  v_before bigint;
begin
  perform tests.set_tracking(v_p1, false, false, false);
  perform tests.set_tracking(v_p2, true, true, false);
  perform tests.set_tracking(v_p3, false, false, false);
  perform tests.set_tracking(v_p4, false, false, false);
  update public.products set selling_price = 12.50 where id = v_p1;
  perform tests.add_pack(v_p1, 'CS', 6);
  insert into public.lots (product_id, lot_no, expiry_date) values (v_p2, 'L1', v_today + 10) returning id into v_l1;
  insert into public.lots (product_id, lot_no, expiry_date) values (v_p2, 'LX', v_today - 5) returning id into v_lx;
  insert into public.lots (product_id, lot_no, expiry_date) values (v_p2, 'L2', v_today + 60) returning id into v_l2;

  -- p1: 10 in storage + 2 in receiving + 5 damaged = 12 sellable
  perform tests.seed_movement(v_p1, v_s1, null, 10);
  perform tests.seed_movement(v_p1, v_recv, null, 2);
  perform tests.seed_movement(v_p1, v_dmg, null, 5);
  -- p2: 4 + 5 sellable; 6 expired ones do not count
  perform tests.seed_movement(v_p2, v_s1, v_l1, 4);
  perform tests.seed_movement(v_p2, v_s1, v_lx, 6);
  perform tests.seed_movement(v_p2, v_s2, v_l2, 5);
  perform tests.seed_movement(v_p3, v_s1, null, 50);
  perform tests.seed_movement(v_p4, v_s1, null, 5);
  update public.products set is_active = false where id = v_p4;

  perform tests.assert_eq(private.sellable_on_hand(v_p1, v_w), 12, 'sellable p1: storage and receiving, not damaged');
  perform tests.assert_eq(private.sellable_on_hand(v_p2, v_w), 9, 'sellable p2: expired lots do not count');

  perform tests.login_as(v_staff);
  -- happy path: a typed price of 0 is kept, the product price is the default
  v_res := public.create_order(
    v_a, v_w, ' SO-1001 ', tests.recipient(), 'ฝากวางหน้าบ้าน',
    jsonb_build_array(jsonb_build_object('product_id', v_p1, 'qty', 3), jsonb_build_object('product_id', v_p2, 'qty', 2, 'unit_price', '0')),
    v_key);
  v_o1 := (v_res ->> 'id')::uuid;
  perform tests.assert_eq(v_res ->> 'order_no', 'SO-1001'::text, 'the order number is trimmed');
  perform tests.assert(v_res ->> 'tracking_code' ~ '^[0-9A-HJKMNP-TV-Z]{12}$', 'a tracking code is returned');
  perform tests.assert_eq(public.create_order(v_a, v_w, ' SO-1001 ', tests.recipient(), 'ฝากวางหน้าบ้าน',
    jsonb_build_array(jsonb_build_object('product_id', v_p1, 'qty', 3), jsonb_build_object('product_id', v_p2, 'qty', 2, 'unit_price', '0')), v_key),
    v_res, 'replay returns the same response');
  perform tests.assert_throws(format($q$select public.create_order(%L, %L, 'SO-1001', %L, null, %L, %L)$q$, v_a, v_w, tests.recipient(), jsonb_build_array(jsonb_build_object('product_id', v_p1, 'qty', 4)), v_key), 'IDEMPOTENCY_CONFLICT');
  perform tests.logout();

  perform tests.assert_eq((select count(*) from public.orders where customer_id = v_a), 1::bigint, 'the replay created no second order');
  perform tests.assert(
    (select o.status = 'pending' and o.created_by = v_staff and o.recipient_name = 'ผู้รับทดสอบ' and o.note = 'ฝากวางหน้าบ้าน'
            and o.sla_due_at > now() and o.sla_due_at <= now() + interval '2 days' and o.sla_due_at = private.compute_sla_due(o.created_at)
       from public.orders o where o.id = v_o1),
    'order fields and the SLA time are stored');
  perform tests.assert_eq((select unit_price from public.order_items where order_id = v_o1 and product_id = v_p1), 12.50, 'the product price is the default');
  perform tests.assert_eq((select unit_price from public.order_items where order_id = v_o1 and product_id = v_p2), 0.00, 'a typed price of 0 is kept');

  -- reservations
  perform tests.assert_eq(private.product_reserved(v_p1, v_w), 3, 'reserved p1');
  perform tests.assert_eq(private.product_reserved(v_p2, v_w), 2, 'reserved p2');
  perform tests.login_as(v_staff);
  perform tests.assert_eq(
    (select jsonb_agg(jsonb_build_array(a.on_hand, a.reserved, a.available) order by a.on_hand)
       from public.available_for_products(v_w, array[v_p1, v_p2]) a),
    '[[9, 2, 7], [12, 3, 9]]'::jsonb, 'available = sellable - reserved');

  -- exactly the available quantity is fine, one more is not
  v_o2 := tests.new_order(v_a, v_w, jsonb_build_array(jsonb_build_object('product_id', v_p1, 'qty', 9)));
  perform tests.assert_throws(
    format($q$select tests.new_order(%L, %L, %L)$q$, v_a, v_w, jsonb_build_array(jsonb_build_object('product_id', v_p1, 'qty', 1))),
    'INSUFFICIENT_AVAILABLE');
  perform tests.assert_eq(
    (tests.error_detail(format($q$select tests.new_order(%L, %L, %L)$q$, v_a, v_w, jsonb_build_array(jsonb_build_object('product_id', v_p1, 'qty', 1)))))::jsonb,
    '[{"sku": "CO-P1", "requested": 1, "available": 0}]'::jsonb, 'the detail lists the short SKUs');
  -- all short lines are listed, in order
  perform tests.assert_eq(
    (tests.error_detail(format($q$select tests.new_order(%L, %L, %L)$q$, v_a, v_w,
       jsonb_build_array(jsonb_build_object('product_id', v_p1, 'qty', 5), jsonb_build_object('product_id', v_p2, 'qty', 8)))))::jsonb,
    '[{"sku": "CO-P1", "requested": 5, "available": 0}, {"sku": "CO-P2", "requested": 8, "available": 7}]'::jsonb,
    'every short line is in the detail');
  -- a failed order reserves nothing
  perform tests.assert_eq((select reserved from public.available_for_products(v_w, array[v_p1])), 12, 'p1 is fully reserved');

  -- pack sizes: 1 CS of 6 EA
  perform tests.assert_throws(
    format($q$select tests.new_order(%L, %L, %L)$q$, v_a, v_w, jsonb_build_array(jsonb_build_object('product_id', v_p1, 'qty', 1, 'uom', 'CS'))),
    'INSUFFICIENT_AVAILABLE');
  perform tests.assert_throws(
    format($q$select tests.new_order(%L, %L, %L)$q$, v_a, v_w, jsonb_build_array(jsonb_build_object('product_id', v_p2, 'qty', 1, 'uom', 'XX'))),
    'UOM_NOT_FOUND');
  perform tests.logout();

  -- cancelling nothing yet: validation errors (the staff user creates, nothing is stored)
  perform tests.login_as(v_staff);
  v_before := (select count(*) from public.orders where customer_id = v_a);
  perform tests.assert_throws(format($q$select tests.new_order(%L, %L, '[]'::jsonb)$q$, v_a, v_w), 'VALIDATION_FAILED');
  perform tests.assert_throws(format($q$select tests.new_order(%L, %L, %L)$q$, v_a, v_w, jsonb_build_array(jsonb_build_object('product_id', v_p2, 'qty', 1), jsonb_build_object('product_id', v_p2, 'qty', 1))), 'VALIDATION_FAILED');
  perform tests.assert_throws(format($q$select tests.new_order(%L, %L, %L)$q$, v_a, v_w, jsonb_build_array(jsonb_build_object('product_id', v_p2, 'qty', 0))), 'VALIDATION_FAILED');
  perform tests.assert_throws(format($q$select tests.new_order(%L, %L, %L)$q$, v_a, v_w, jsonb_build_array(jsonb_build_object('product_id', 'not-a-uuid', 'qty', 1))), 'VALIDATION_FAILED');
  perform tests.assert_throws(format($q$select tests.new_order(%L, %L, %L)$q$, v_a, v_w, jsonb_build_array(jsonb_build_object('product_id', v_p2, 'qty', 1, 'unit_price', '1.234'))), 'VALIDATION_FAILED');
  perform tests.assert_throws(format($q$select tests.new_order(%L, %L, %L)$q$, v_a, v_w, jsonb_build_array(jsonb_build_object('product_id', v_p3, 'qty', 1))), 'WRONG_CUSTOMER');
  perform tests.assert_throws(format($q$select tests.new_order(%L, %L, %L)$q$, v_a, v_w, jsonb_build_array(jsonb_build_object('product_id', v_p4, 'qty', 1))), 'PRODUCT_INACTIVE');
  perform tests.assert_throws(format($q$select tests.new_order(%L, %L, %L)$q$, v_a, v_w, jsonb_build_array(jsonb_build_object('product_id', gen_random_uuid(), 'qty', 1))), 'NOT_FOUND');
  perform tests.assert_throws(format($q$select tests.new_order(%L, %L, %L, 'SO-1001')$q$, v_a, v_w, jsonb_build_array(jsonb_build_object('product_id', v_p2, 'qty', 1))), 'DUPLICATE_ORDER_NO');
  perform tests.assert_throws(format($q$select tests.new_order(%L, %L, %L)$q$, v_a, v_w, (select jsonb_agg(jsonb_build_object('product_id', v_p2, 'qty', 1)) from generate_series(1, 201))), 'VALIDATION_FAILED');
  perform tests.assert_throws(format($q$select tests.new_order(%L, %L, %L)$q$, v_a, v_w, jsonb_build_array(jsonb_build_object('product_id', v_p2, 'qty', 1000000))), 'INVALID_QUANTITY');
  perform tests.assert_throws(format($q$select public.create_order(%L, %L, 'R-1', '{"name": "", "address": "x"}'::jsonb, null, %L, gen_random_uuid())$q$, v_a, v_w, jsonb_build_array(jsonb_build_object('product_id', v_p2, 'qty', 1))), 'VALIDATION_FAILED');
  perform tests.assert_eq(tests.error_detail(format($q$select public.create_order(%L, %L, 'R-1', '{"name": "x", "address": "x", "phone": "abc"}'::jsonb, null, %L, gen_random_uuid())$q$, v_a, v_w, jsonb_build_array(jsonb_build_object('product_id', v_p2, 'qty', 1)))), 'recipient phone'::text, 'a bad phone names the field');
  perform tests.assert_eq(tests.error_detail(format($q$select public.create_order(%L, %L, 'R-1', '{"name": "x", "address": "x", "postcode": "1234"}'::jsonb, null, %L, gen_random_uuid())$q$, v_a, v_w, jsonb_build_array(jsonb_build_object('product_id', v_p2, 'qty', 1)))), 'recipient postcode'::text, 'a bad postcode names the field');
  perform tests.assert_throws(format($q$select public.create_order(gen_random_uuid(), %L, 'R-2', %L, null, %L, gen_random_uuid())$q$, v_w, tests.recipient(), jsonb_build_array(jsonb_build_object('product_id', v_p2, 'qty', 1))), 'NOT_FOUND');
  perform tests.assert_throws(format($q$select public.create_order(%L, gen_random_uuid(), 'R-3', %L, null, %L, gen_random_uuid())$q$, v_a, tests.recipient(), jsonb_build_array(jsonb_build_object('product_id', v_p2, 'qty', 1))), 'NOT_FOUND');
  perform tests.logout();
  update public.customers set is_active = false where id = v_a;
  perform tests.login_as(v_staff);
  perform tests.assert_throws(format($q$select tests.new_order(%L, %L, %L)$q$, v_a, v_w, jsonb_build_array(jsonb_build_object('product_id', v_p2, 'qty', 1))), 'CUSTOMER_INACTIVE');
  perform tests.logout();
  update public.customers set is_active = true where id = v_a;
  update public.warehouses set is_active = false where id = v_w;
  perform tests.login_as(v_staff);
  perform tests.assert_throws(format($q$select tests.new_order(%L, %L, %L)$q$, v_a, v_w, jsonb_build_array(jsonb_build_object('product_id', v_p2, 'qty', 1))), 'WAREHOUSE_INACTIVE');
  perform tests.logout();
  update public.warehouses set is_active = true where id = v_w;
  perform tests.assert_eq((select count(*) from public.orders where customer_id = v_a), v_before, 'no failed call stored an order');

  -- a blank order number is numbered by the system
  perform tests.login_as(v_staff);
  v_res := public.create_order(v_a, v_w, '  ', tests.recipient(), null, jsonb_build_array(jsonb_build_object('product_id', v_p2, 'qty', 1)), gen_random_uuid());
  perform tests.assert(v_res ->> 'order_no' ~ '^ORD-[0-9]{8}-[0-9]{4,}$', 'a blank order number gets ORD-YYYYMMDD-####: ' || (v_res ->> 'order_no'));
  perform tests.logout();

  -- who may call it
  perform tests.login_as(v_cust);
  perform tests.assert_throws(format($q$select tests.new_order(%L, %L, %L)$q$, v_a, v_w, jsonb_build_array(jsonb_build_object('product_id', v_p2, 'qty', 1))), 'FORBIDDEN');
  perform tests.assert_throws(format($q$select public.available_for_products(%L, array[%L]::uuid[])$q$, v_w, v_p1), 'FORBIDDEN');
  perform tests.logout();
  perform tests.login_anon();
  perform tests.assert_throws(format($q$select tests.new_order(%L, %L, %L)$q$, v_a, v_w, jsonb_build_array(jsonb_build_object('product_id', v_p2, 'qty', 1))), 'permission denied for function create_order');
  perform tests.logout();

  perform tests.assert_ledger_consistent();
  perform tests.assert_orders_consistent();
end;
$$;

-- a goods issue may not take the units that open orders have promised -------------------------------------
do $$
declare
  v_a uuid := tests.make_customer();
  v_w uuid := tests.make_warehouse();
  v_s1 uuid := tests.make_location(v_w, 'IG-S1');
  v_p uuid := tests.make_product(v_a, 'IG-P');
  v_staff uuid := tests.create_user('staff');
  v_issue uuid;
begin
  perform tests.set_tracking(v_p, false, false, false);
  perform tests.seed_movement(v_p, v_s1, null, 12);
  perform tests.login_as(v_staff);
  perform tests.new_order(v_a, v_w, jsonb_build_array(jsonb_build_object('product_id', v_p, 'qty', 8)));
  v_issue := (public.create_outbound_issue(v_a, v_w, null, 'activity', 'drop', null, null, gen_random_uuid()) ->> 'id')::uuid;
  perform tests.assert_throws(format('select public.issue_stock(%L, %L, 5, null, null, null, gen_random_uuid())', v_issue, v_p), 'INSUFFICIENT_AVAILABLE');
  perform tests.assert_eq(
    (tests.error_detail(format('select public.issue_stock(%L, %L, 5, null, null, null, gen_random_uuid())', v_issue, v_p)))::jsonb,
    '[{"sku": "IG-P", "requested": 5, "available": 4}]'::jsonb, 'the detail says what is available');
  perform public.issue_stock(v_issue, v_p, 4, null, null, null, gen_random_uuid());
  perform tests.logout();
  perform tests.assert_eq((select sum(on_hand) from public.stock_levels where product_id = v_p), 8::bigint, 'only the 4 free units left');
  perform tests.assert_ledger_consistent();
end;
$$;

-- import_orders ------------------------------------------------------------------------------------------
do $$
declare
  v_a uuid := tests.make_customer();
  v_b uuid := tests.make_customer();
  v_w uuid := tests.make_warehouse();
  v_s1 uuid := tests.make_location(v_w, 'IO-S1');
  v_p1 uuid := tests.make_product(v_a, 'IO-P1');
  v_p2 uuid := tests.make_product(v_a, 'IO-P2');
  v_p3 uuid := tests.make_product(v_a, 'IO-BIG');
  v_staff uuid := tests.create_user('staff');
  v_cust uuid := tests.create_user('customer', v_a);
  v_key uuid := gen_random_uuid();
  v_res jsonb;
  v_rows jsonb;
  v_before bigint;
  v_started timestamptz;
  v_elapsed interval;
  v_row jsonb := '{"recipient_name": "ผู้รับ", "recipient_address": "1 ถนนทดสอบ", "recipient_phone": "0812345678", "recipient_postcode": "10110"}'::jsonb;
begin
  perform tests.set_tracking(v_p1, false, false, false);
  perform tests.set_tracking(v_p2, false, false, false);
  perform tests.set_tracking(v_p3, false, false, false);
  update public.products set selling_price = 20 where id = v_p1;
  perform tests.seed_movement(v_p1, v_s1, null, 9);
  perform tests.seed_movement(v_p2, v_s1, null, 100);
  perform tests.seed_movement(v_p3, v_s1, null, 100000);

  perform tests.login_as(v_staff);
  v_rows := jsonb_build_array(
    v_row || '{"order_no": "IMP-1", "sku": "IO-P1", "qty": 2}',
    v_row || '{"order_no": "IMP-1", "sku": "IO-P2", "qty": 5, "unit_price": "0"}',
    v_row || '{"order_no": "IMP-2", "sku": "IO-P1", "qty": 3}');
  v_res := public.import_orders(v_a, v_w, v_rows, v_key);
  perform tests.assert_eq((v_res ->> 'orders')::integer, 2, 'two orders');
  perform tests.assert_eq((v_res ->> 'lines')::integer, 3, 'three lines');
  perform tests.assert_eq(public.import_orders(v_a, v_w, v_rows, v_key), v_res, 'replay returns the same response');
  perform tests.assert_eq((select count(*) from public.orders where customer_id = v_a), 2::bigint, 'the replay created nothing');
  perform tests.assert_eq((select pr.unit_price from public.orders o join public.order_item_prices(o.id) pr on true join public.order_items i on i.id = pr.order_item_id where o.order_no = 'IMP-1' and i.product_id = v_p1), 20.00, 'the product price is the default');
  perform tests.assert_eq((select pr.unit_price from public.orders o join public.order_item_prices(o.id) pr on true join public.order_items i on i.id = pr.order_item_id where o.order_no = 'IMP-1' and i.product_id = v_p2), 0.00, 'a typed 0 is kept');
  perform tests.assert_eq((select reserved from public.available_for_products(v_w, array[v_p1])), 5, 'the import reserved 2 + 3');

  v_before := (select count(*) from public.orders where customer_id = v_a);
  -- row errors
  perform tests.assert_eq(tests.error_detail(format($q$select public.import_orders(%L, %L, %L, gen_random_uuid())$q$, v_a, v_w,
    jsonb_build_array(v_row || '{"order_no": "IMP-3", "sku": "NOPE", "qty": 1}', v_row || '{"order_no": "IMP-3", "sku": "IO-P2", "qty": 1}'))), 'row 1 NOPE'::text, 'an unknown SKU names its row');
  perform tests.assert_throws(format($q$select public.import_orders(%L, %L, %L, gen_random_uuid())$q$, v_a, v_w,
    jsonb_build_array(v_row || '{"order_no": "IMP-3", "sku": "NOPE", "qty": 1}')), 'PRODUCT_NOT_FOUND');
  perform tests.assert_eq(tests.error_detail(format($q$select public.import_orders(%L, %L, %L, gen_random_uuid())$q$, v_a, v_w,
    jsonb_build_array(v_row || '{"order_no": "IMP-3", "sku": "IO-P2", "qty": 1}', v_row || '{"order_no": "IMP-3", "sku": "IO-P1", "qty": 0}'))), 'row 2 qty'::text, 'a bad quantity names its row');
  perform tests.assert_eq(tests.error_detail(format($q$select public.import_orders(%L, %L, %L, gen_random_uuid())$q$, v_a, v_w,
    jsonb_build_array(v_row || '{"order_no": "IMP-3", "sku": "IO-P2", "qty": 1}', (v_row - 'recipient_name') || '{"order_no": "IMP-4", "sku": "IO-P2", "qty": 1}'))), 'row 2 recipient_name'::text, 'a missing name names its row');
  perform tests.assert_throws(format($q$select public.import_orders(%L, %L, %L, gen_random_uuid())$q$, v_a, v_w,
    jsonb_build_array(v_row || '{"order_no": "IMP-3", "sku": "IO-P2", "qty": 1}', v_row || '{"order_no": "IMP-3", "sku": "IO-P2", "qty": 2}')), 'DUPLICATE_SKU_IN_FILE');
  perform tests.assert_throws(format($q$select public.import_orders(%L, %L, %L, gen_random_uuid())$q$, v_a, v_w,
    jsonb_build_array(v_row || '{"order_no": "IMP-3", "sku": "IO-P2", "qty": 1}', (v_row || '{"recipient_name": "คนอื่น"}') || '{"order_no": "IMP-3", "sku": "IO-P1", "qty": 1}')), 'VALIDATION_FAILED');
  perform tests.assert_eq(tests.error_detail(format($q$select public.import_orders(%L, %L, %L, gen_random_uuid())$q$, v_a, v_w,
    jsonb_build_array(v_row || '{"order_no": "IMP-1", "sku": "IO-P2", "qty": 1}'))), 'IMP-1'::text, 'an existing order number is named');
  perform tests.assert_throws(format($q$select public.import_orders(%L, %L, %L, gen_random_uuid())$q$, v_a, v_w,
    jsonb_build_array(v_row || '{"order_no": "IMP-1", "sku": "IO-P2", "qty": 1}')), 'DUPLICATE_ORDER_NO');
  -- availability is checked across the whole file: 4 + 1 does not fit into 9 - 5 = 4
  perform tests.assert_throws(format($q$select public.import_orders(%L, %L, %L, gen_random_uuid())$q$, v_a, v_w,
    jsonb_build_array(v_row || '{"order_no": "IMP-5", "sku": "IO-P1", "qty": 3}', v_row || '{"order_no": "IMP-6", "sku": "IO-P1", "qty": 2}')), 'INSUFFICIENT_AVAILABLE');
  perform tests.assert_eq(
    (tests.error_detail(format($q$select public.import_orders(%L, %L, %L, gen_random_uuid())$q$, v_a, v_w,
      jsonb_build_array(v_row || '{"order_no": "IMP-5", "sku": "IO-P1", "qty": 3}', v_row || '{"order_no": "IMP-6", "sku": "IO-P1", "qty": 2}'))))::jsonb,
    '[{"sku": "IO-P1", "requested": 5, "available": 4}]'::jsonb, 'two orders for one SKU must fit together');
  perform tests.assert_eq((select count(*) from public.orders where customer_id = v_a), v_before, 'a refused file stores nothing');
  -- limits
  perform tests.assert_throws(format($q$select public.import_orders(%L, %L, '[]'::jsonb, gen_random_uuid())$q$, v_a, v_w), 'VALIDATION_FAILED');
  perform tests.assert_throws(format($q$select public.import_orders(%L, %L, %L, gen_random_uuid())$q$, v_a, v_w,
    (select jsonb_agg(v_row || jsonb_build_object('order_no', 'BIG-' || i, 'sku', 'IO-BIG', 'qty', 1)) from generate_series(1, 2001) i)), 'VALIDATION_FAILED');
  perform tests.assert_eq(tests.error_detail(format($q$select public.import_orders(%L, %L, %L, gen_random_uuid())$q$, v_a, v_w,
    (select jsonb_agg(v_row || jsonb_build_object('order_no', 'BIG-' || i, 'sku', 'IO-BIG', 'qty', 1)) from generate_series(1, 2001) i))), 'a file has at most 2000 orders'::text, '2001 orders are refused');
  perform tests.assert_throws(format($q$select public.import_orders(%L, %L, %L, gen_random_uuid())$q$, v_a, v_w,
    (select jsonb_agg(v_row || jsonb_build_object('order_no', 'BIG-' || i, 'sku', 'IO-BIG', 'qty', 1)) from generate_series(1, 10001) i)), 'VALIDATION_FAILED');

  -- a big file is fast (server time of the call; the hard limit is the 8 s of the API)
  v_rows := (select jsonb_agg(v_row || jsonb_build_object('order_no', 'BIG-' || i, 'sku', 'IO-BIG', 'qty', 1)) from generate_series(1, 500) i);
  v_started := clock_timestamp();
  v_res := public.import_orders(v_a, v_w, v_rows, gen_random_uuid());
  v_elapsed := clock_timestamp() - v_started;
  raise notice 'TIMING 500-order import: %', v_elapsed;
  perform tests.assert_eq((v_res ->> 'orders')::integer, 500, '500 orders imported');
  perform tests.assert(v_elapsed < interval '8 seconds', '500 orders stay under the 8 s API limit: ' || v_elapsed::text);
  perform tests.logout();

  perform tests.login_as(v_cust);
  perform tests.assert_throws(format($q$select public.import_orders(%L, %L, %L, gen_random_uuid())$q$, v_a, v_w, jsonb_build_array(v_row || '{"order_no": "Z-1", "sku": "IO-P2", "qty": 1}')), 'FORBIDDEN');
  perform tests.logout();
  perform tests.login_anon();
  perform tests.assert_throws(format($q$select public.import_orders(%L, %L, '[]'::jsonb, gen_random_uuid())$q$, v_a, v_w), 'permission denied for function import_orders');
  perform tests.logout();

  -- another customer's SKU is not found
  perform tests.login_as(v_staff);
  perform tests.assert_throws(format($q$select public.import_orders(%L, %L, %L, gen_random_uuid())$q$, v_b, v_w,
    jsonb_build_array(v_row || '{"order_no": "X-1", "sku": "IO-P2", "qty": 1}')), 'PRODUCT_NOT_FOUND');
  perform tests.logout();

  perform tests.assert_ledger_consistent();
  perform tests.assert_orders_consistent();
end;
$$;
