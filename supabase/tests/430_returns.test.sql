-- Phase 4 / A2: receive_return.

create function tests.ship_order(p_customer uuid, p_warehouse uuid, p_items jsonb, p_picks jsonb)
returns uuid
language plpgsql
as $$
-- Creates an order, picks it as described and ships it (as the logged-in staff user).
-- p_picks: [{"product_id": "...", "location_id": "...", "lot_id": null, "qty": 3, "serials": ["..."]}]
declare
  v_order uuid := tests.new_order(p_customer, p_warehouse, p_items);
  v_pick jsonb;
begin
  for v_pick in select * from jsonb_array_elements(p_picks) loop
    perform tests.pick(
      tests.item_of(v_order, (v_pick ->> 'product_id')::uuid),
      (v_pick ->> 'location_id')::uuid,
      (v_pick ->> 'lot_id')::uuid,
      (v_pick ->> 'qty')::integer,
      null,
      case when v_pick ? 'serials' then array(select jsonb_array_elements_text(v_pick -> 'serials')) end);
  end loop;
  perform public.mark_packed(v_order, gen_random_uuid());
  perform public.mark_shipped(v_order, 'FLASH', null, 'TH' || upper(substr(md5(random()::text), 1, 8)), gen_random_uuid());
  return v_order;
end;
$$;

do $$
declare
  v_a uuid := tests.make_customer();
  v_b uuid := tests.make_customer();
  v_w uuid := tests.make_warehouse();
  v_w2 uuid := tests.make_warehouse();
  v_s1 uuid := tests.make_location(v_w, 'RT-S1');
  v_s2 uuid := tests.make_location(v_w, 'RT-S2');
  v_other uuid := tests.make_location(v_w2, 'RT-OTHER');
  v_recv uuid := tests.special_location(v_w, 'receiving');
  v_dmg uuid := tests.special_location(v_w, 'damaged');
  v_p uuid := tests.make_product(v_a, 'RT-P');
  v_q uuid := tests.make_product(v_a, 'RT-Q');
  v_pb uuid := tests.make_product(v_b, 'RT-PB');
  v_staff uuid := tests.create_user('staff');
  v_cust uuid := tests.create_user('customer', v_a);
  v_pending uuid;
  v_shipped uuid;
  v_res jsonb;
  v_key uuid := gen_random_uuid();
  v_items jsonb;
begin
  perform tests.set_tracking(v_p, false, false, false);
  perform tests.set_tracking(v_q, false, false, false);
  perform tests.set_tracking(v_pb, false, false, false);
  update public.products set selling_price = 20 where id = v_p;
  perform tests.seed_movement(v_p, v_s1, null, 10, 'receive', now(), null, null, null, 10);
  perform tests.seed_movement(v_p, v_s2, null, 10, 'receive', now(), null, null, null, 10);
  perform tests.seed_movement(v_q, v_s1, null, 5);
  perform tests.seed_movement(v_pb, v_s1, null, 5);

  perform tests.login_as(v_staff);
  v_shipped := tests.ship_order(v_a, v_w,
    jsonb_build_array(jsonb_build_object('product_id', v_p, 'qty', 6)),
    jsonb_build_array(jsonb_build_object('product_id', v_p, 'location_id', v_s1, 'qty', 4), jsonb_build_object('product_id', v_p, 'location_id', v_s2, 'qty', 2)));
  v_pending := tests.new_order(v_a, v_w, jsonb_build_array(jsonb_build_object('product_id', v_q, 'qty', 1)));

  -- one good unit to RECEIVING (the default) and one damaged unit to DAMAGED
  v_items := jsonb_build_array(
    jsonb_build_object('product_id', v_p, 'qty', 1, 'condition', 'good'),
    jsonb_build_object('product_id', v_p, 'qty', 1, 'condition', 'damaged'));
  v_res := public.receive_return(v_a, v_w, v_shipped, 'rts_undeliverable', 'rts-001', 'ผู้รับไม่อยู่', v_items, v_key);
  perform tests.assert(v_res ->> 'return_no' ~ '^RT-[0-9]{8}-[0-9]{4,}$', 'return number format');
  perform tests.assert_eq((v_res ->> 'units')::integer, 2, 'two units');
  perform tests.assert_eq(public.receive_return(v_a, v_w, v_shipped, 'rts_undeliverable', 'rts-001', 'ผู้รับไม่อยู่', v_items, v_key), v_res, 'replay returns the same response');
  perform tests.logout();
  perform tests.assert_eq((select count(*) from public.returns where customer_id = v_a), 1::bigint, 'the replay made no second return');
  perform tests.assert_eq((select on_hand from public.stock_levels where product_id = v_p and location_id = v_recv), 1, 'the good unit is in RECEIVING');
  perform tests.assert_eq((select on_hand from public.stock_levels where product_id = v_p and location_id = v_dmg), 1, 'the damaged unit is in DAMAGED');
  perform tests.assert(
    (select bool_and(m.movement_type = 'return' and m.reference_type = 'return' and m.qty_change = 1 and m.unit_price = 20 and m.revenue = -20)
       from public.stock_movements m join public.returns r on r.id = m.reference_id where r.customer_id = v_a),
    'return movements reverse the revenue at the line price');
  perform tests.assert(
    (select r.carrier_tracking_no = 'rts-001' and r.received_by = v_staff and r.order_id = v_shipped and r.reason = 'rts_undeliverable' from public.returns r where r.customer_id = v_a),
    'return header');
  perform tests.assert_eq((select returned_qty from public.order_items where order_id = v_shipped), 2, 'line returned_qty');
  perform tests.assert_eq((select returned_qty from public.orders where id = v_shipped), 2, 'order returned_qty');
  perform tests.assert_eq((select sum(revenue) from public.stock_movements where reference_id = v_shipped), 120.00, 'the order itself still shows 6 x 20 (its returns are on the return)');
  perform tests.login_as(v_staff);
  -- damaged units are not available to promise; the good one in RECEIVING is
  perform tests.assert_eq((select available from public.available_for_products(v_w, array[v_p])), 15, 'available: 20 - 6 + 1 good, damaged not counted');

  -- cannot return more than was shipped (6): 2 returned, 4 left
  perform tests.assert_throws(format($q$select public.receive_return(%L, %L, %L, 'customer_return', null, null, %L, gen_random_uuid())$q$, v_a, v_w, v_shipped,
    jsonb_build_array(jsonb_build_object('product_id', v_p, 'qty', 5, 'condition', 'good'))), 'RETURN_EXCEEDS_SHIPPED');
  perform tests.assert_throws(format($q$select public.receive_return(%L, %L, %L, 'customer_return', null, null, %L, gen_random_uuid())$q$, v_a, v_w, v_shipped,
    jsonb_build_array(jsonb_build_object('product_id', v_p, 'qty', 3, 'condition', 'good'), jsonb_build_object('product_id', v_p, 'qty', 2, 'condition', 'good'))), 'RETURN_EXCEEDS_SHIPPED');
  -- exactly the rest, to a chosen storage location
  v_res := public.receive_return(v_a, v_w, v_shipped, 'customer_return', null, null,
    jsonb_build_array(jsonb_build_object('product_id', v_p, 'qty', 4, 'condition', 'good', 'location_id', v_s1)), gen_random_uuid());
  perform tests.assert_eq((select on_hand from public.stock_levels where product_id = v_p and location_id = v_s1), 10, 'S1 has its 10 again');
  perform tests.assert_throws(format($q$select public.receive_return(%L, %L, %L, 'customer_return', null, null, %L, gen_random_uuid())$q$, v_a, v_w, v_shipped,
    jsonb_build_array(jsonb_build_object('product_id', v_p, 'qty', 1, 'condition', 'good'))), 'RETURN_EXCEEDS_SHIPPED');
  perform tests.assert_eq((select returned_qty from public.orders where id = v_shipped), 6, 'the order is fully returned');

  -- locations
  perform tests.assert_throws(format($q$select public.receive_return(%L, %L, null, 'other', null, null, %L, gen_random_uuid())$q$, v_a, v_w,
    jsonb_build_array(jsonb_build_object('product_id', v_p, 'qty', 1, 'condition', 'good', 'location_id', v_dmg))), 'INVALID_LOCATION_KIND');
  perform tests.assert_throws(format($q$select public.receive_return(%L, %L, null, 'other', null, null, %L, gen_random_uuid())$q$, v_a, v_w,
    jsonb_build_array(jsonb_build_object('product_id', v_p, 'qty', 1, 'condition', 'good', 'location_id', v_other))), 'WRONG_WAREHOUSE');
  perform tests.assert_throws(format($q$select public.receive_return(%L, %L, null, 'other', null, null, %L, gen_random_uuid())$q$, v_a, v_w,
    jsonb_build_array(jsonb_build_object('product_id', v_p, 'qty', 1, 'condition', 'good', 'location_id', gen_random_uuid()))), 'NOT_FOUND');

  -- the order must be shipped, belong to the customer and the warehouse, and contain the product
  perform tests.assert_throws(format($q$select public.receive_return(%L, %L, %L, 'other', null, null, %L, gen_random_uuid())$q$, v_a, v_w, v_pending,
    jsonb_build_array(jsonb_build_object('product_id', v_q, 'qty', 1, 'condition', 'good'))), 'ORDER_NOT_SHIPPED');
  perform tests.assert_throws(format($q$select public.receive_return(%L, %L, %L, 'other', null, null, %L, gen_random_uuid())$q$, v_b, v_w, v_shipped,
    jsonb_build_array(jsonb_build_object('product_id', v_pb, 'qty', 1, 'condition', 'good'))), 'WRONG_CUSTOMER');
  perform tests.assert_throws(format($q$select public.receive_return(%L, %L, %L, 'other', null, null, %L, gen_random_uuid())$q$, v_a, v_w2, v_shipped,
    jsonb_build_array(jsonb_build_object('product_id', v_p, 'qty', 1, 'condition', 'good'))), 'WRONG_WAREHOUSE');
  perform tests.assert_throws(format($q$select public.receive_return(%L, %L, %L, 'other', null, null, %L, gen_random_uuid())$q$, v_a, v_w, v_shipped,
    jsonb_build_array(jsonb_build_object('product_id', v_q, 'qty', 1, 'condition', 'good'))), 'RETURN_PRODUCT_NOT_IN_ORDER');
  perform tests.assert_throws(format($q$select public.receive_return(%L, %L, gen_random_uuid(), 'other', null, null, %L, gen_random_uuid())$q$, v_a, v_w,
    jsonb_build_array(jsonb_build_object('product_id', v_p, 'qty', 1, 'condition', 'good'))), 'NOT_FOUND');
  -- a product of another customer
  perform tests.assert_throws(format($q$select public.receive_return(%L, %L, null, 'other', null, null, %L, gen_random_uuid())$q$, v_a, v_w,
    jsonb_build_array(jsonb_build_object('product_id', v_pb, 'qty', 1, 'condition', 'good'))), 'WRONG_CUSTOMER');

  -- a return without an order: stock comes back, no revenue is reversed
  v_res := public.receive_return(v_a, v_w, null, 'customer_return', null, 'ไม่มีออเดอร์อ้างอิง',
    jsonb_build_array(jsonb_build_object('product_id', v_q, 'qty', 2, 'condition', 'good')), gen_random_uuid());
  perform tests.logout();
  perform tests.assert(
    (select m.revenue is null and m.unit_price is null and m.movement_type = 'return'
       from public.stock_movements m where m.reference_id = (v_res ->> 'id')::uuid limit 1),
    'no order: no revenue');
  perform tests.assert((select order_id is null from public.returns where id = (v_res ->> 'id')::uuid), 'no order id');

  -- validation
  perform tests.login_as(v_staff);
  perform tests.assert_throws(format($q$select public.receive_return(%L, %L, null, 'bogus', null, null, %L, gen_random_uuid())$q$, v_a, v_w,
    jsonb_build_array(jsonb_build_object('product_id', v_p, 'qty', 1, 'condition', 'good'))), 'VALIDATION_FAILED');
  perform tests.assert_throws(format($q$select public.receive_return(%L, %L, null, 'other', null, null, '[]'::jsonb, gen_random_uuid())$q$, v_a, v_w), 'VALIDATION_FAILED');
  perform tests.assert_throws(format($q$select public.receive_return(%L, %L, null, 'other', null, null, %L, gen_random_uuid())$q$, v_a, v_w,
    jsonb_build_array(jsonb_build_object('product_id', v_p, 'qty', 1, 'condition', 'broken'))), 'VALIDATION_FAILED');
  perform tests.assert_throws(format($q$select public.receive_return(%L, %L, null, 'other', null, null, %L, gen_random_uuid())$q$, v_a, v_w,
    jsonb_build_array(jsonb_build_object('product_id', v_p, 'qty', 0, 'condition', 'good'))), 'VALIDATION_FAILED');
  perform tests.assert_throws(format($q$select public.receive_return(%L, %L, null, 'other', null, null, %L, gen_random_uuid())$q$, v_a, v_w,
    jsonb_build_array(jsonb_build_object('product_id', 'nope', 'qty', 1, 'condition', 'good'))), 'VALIDATION_FAILED');
  perform tests.assert_throws(format($q$select public.receive_return(%L, %L, null, 'other', null, null, %L, gen_random_uuid())$q$, v_a, v_w,
    jsonb_build_array(jsonb_build_object('product_id', v_p, 'condition', 'good'))), 'VALIDATION_FAILED');
  perform tests.assert_throws(format($q$select public.receive_return(%L, %L, null, 'other', null, null, %L, gen_random_uuid())$q$, v_a, v_w,
    jsonb_build_array(jsonb_build_object('product_id', v_p, 'qty', 1, 'uom', 'XX', 'condition', 'good'))), 'UOM_NOT_FOUND');
  perform tests.assert_throws(format($q$select public.receive_return(gen_random_uuid(), %L, null, 'other', null, null, %L, gen_random_uuid())$q$, v_w,
    jsonb_build_array(jsonb_build_object('product_id', v_p, 'qty', 1, 'condition', 'good'))), 'NOT_FOUND');
  perform tests.assert_throws(format($q$select public.receive_return(%L, gen_random_uuid(), null, 'other', null, null, %L, gen_random_uuid())$q$, v_a,
    jsonb_build_array(jsonb_build_object('product_id', v_p, 'qty', 1, 'condition', 'good'))), 'NOT_FOUND');
  perform tests.logout();
  update public.customers set is_active = false where id = v_a;
  perform tests.login_as(v_staff);
  perform tests.assert_throws(format($q$select public.receive_return(%L, %L, null, 'other', null, null, %L, gen_random_uuid())$q$, v_a, v_w,
    jsonb_build_array(jsonb_build_object('product_id', v_p, 'qty', 1, 'condition', 'good'))), 'CUSTOMER_INACTIVE');
  perform tests.logout();
  update public.customers set is_active = true where id = v_a;
  update public.warehouses set is_active = false where id = v_w;
  perform tests.login_as(v_staff);
  perform tests.assert_throws(format($q$select public.receive_return(%L, %L, null, 'other', null, null, %L, gen_random_uuid())$q$, v_a, v_w,
    jsonb_build_array(jsonb_build_object('product_id', v_p, 'qty', 1, 'condition', 'good'))), 'WAREHOUSE_INACTIVE');
  perform tests.logout();
  update public.warehouses set is_active = true where id = v_w;

  -- who may call it
  perform tests.login_as(v_cust);
  perform tests.assert_throws(format($q$select public.receive_return(%L, %L, null, 'other', null, null, %L, gen_random_uuid())$q$, v_a, v_w,
    jsonb_build_array(jsonb_build_object('product_id', v_p, 'qty', 1, 'condition', 'good'))), 'FORBIDDEN');
  perform tests.logout();
  perform tests.login_anon();
  perform tests.assert_throws(format($q$select public.receive_return(%L, %L, null, 'other', null, null, '[]'::jsonb, gen_random_uuid())$q$, v_a, v_w), 'permission denied for function receive_return');
  perform tests.logout();

  perform tests.assert_ledger_consistent();
  perform tests.assert_cost_consistent();
  perform tests.assert_orders_consistent();
end;
$$;

-- lots and serials ---------------------------------------------------------------------------------------
do $$
declare
  v_today date := (now() at time zone 'Asia/Bangkok')::date;
  v_a uuid := tests.make_customer();
  v_w uuid := tests.make_warehouse();
  v_s1 uuid := tests.make_location(v_w, 'RS-S1');
  v_recv uuid := tests.special_location(v_w, 'receiving');
  v_dmg uuid := tests.special_location(v_w, 'damaged');
  v_lot uuid;
  v_lot2 uuid;
  v_r uuid := tests.make_product(v_a, 'RS-LOT');
  v_n uuid := tests.make_product(v_a, 'RS-SER');
  v_staff uuid := tests.create_user('staff');
  v_o1 uuid;
  v_o2 uuid;
  v_res jsonb;
begin
  perform tests.set_tracking(v_r, true, true, false);
  perform tests.set_tracking(v_n, false, false, true);
  insert into public.lots (product_id, lot_no, expiry_date) values (v_r, 'R1', v_today + 90) returning id into v_lot;
  insert into public.lots (product_id, lot_no, expiry_date) values (v_n, 'N1', v_today + 90) returning id into v_lot2;
  perform tests.seed_movement(v_r, v_s1, v_lot, 5);
  perform tests.seed_movement(v_n, v_s1, null, 4);
  insert into public.serials (product_id, serial_no, source, location_id, status)
  select v_n, 'RS-' || n, 'manufacturer', v_s1, 'in_stock' from generate_series(1, 4) n;

  perform tests.login_as(v_staff);
  v_o1 := tests.ship_order(v_a, v_w, jsonb_build_array(jsonb_build_object('product_id', v_r, 'qty', 2)),
    jsonb_build_array(jsonb_build_object('product_id', v_r, 'location_id', v_s1, 'lot_id', v_lot, 'qty', 2)));
  v_o2 := tests.ship_order(v_a, v_w, jsonb_build_array(jsonb_build_object('product_id', v_n, 'qty', 3)),
    jsonb_build_array(jsonb_build_object('product_id', v_n, 'location_id', v_s1, 'qty', 3, 'serials', jsonb_build_array('RS-1', 'RS-2', 'RS-3'))));

  -- lot products need their lot
  perform tests.assert_throws(format($q$select public.receive_return(%L, %L, %L, 'other', null, null, %L, gen_random_uuid())$q$, v_a, v_w, v_o1,
    jsonb_build_array(jsonb_build_object('product_id', v_r, 'qty', 1, 'condition', 'good'))), 'LOT_REQUIRED');
  perform tests.assert_throws(format($q$select public.receive_return(%L, %L, %L, 'other', null, null, %L, gen_random_uuid())$q$, v_a, v_w, v_o1,
    jsonb_build_array(jsonb_build_object('product_id', v_r, 'qty', 1, 'condition', 'good', 'lot_id', v_lot2))), 'LOT_NOT_FOUND');
  perform public.receive_return(v_a, v_w, v_o1, 'other', null, null,
    jsonb_build_array(jsonb_build_object('product_id', v_r, 'qty', 1, 'condition', 'good', 'lot_id', v_lot)), gen_random_uuid());

  -- serial products: serials must have been shipped, in this order
  perform tests.assert_throws(format($q$select public.receive_return(%L, %L, %L, 'other', null, null, %L, gen_random_uuid())$q$, v_a, v_w, v_o2,
    jsonb_build_array(jsonb_build_object('product_id', v_n, 'condition', 'good'))), 'SERIAL_REQUIRED');
  perform tests.assert_throws(format($q$select public.receive_return(%L, %L, %L, 'other', null, null, %L, gen_random_uuid())$q$, v_a, v_w, v_o2,
    jsonb_build_array(jsonb_build_object('product_id', v_n, 'condition', 'good', 'serials', jsonb_build_array('RS-4')))), 'SERIAL_NOT_SHIPPED');
  perform tests.assert_throws(format($q$select public.receive_return(%L, %L, %L, 'other', null, null, %L, gen_random_uuid())$q$, v_a, v_w, v_o2,
    jsonb_build_array(jsonb_build_object('product_id', v_n, 'condition', 'good', 'serials', jsonb_build_array('NOPE')))), 'SERIAL_NOT_SHIPPED');
  perform tests.assert_throws(format($q$select public.receive_return(%L, %L, %L, 'other', null, null, %L, gen_random_uuid())$q$, v_a, v_w, v_o1,
    jsonb_build_array(jsonb_build_object('product_id', v_r, 'qty', 1, 'condition', 'good', 'lot_id', v_lot, 'serials', jsonb_build_array('X')))), 'SERIAL_NOT_ALLOWED');
  -- a serial of another order
  v_res := null;
  perform tests.logout();
  perform tests.login_as(v_staff);
  perform tests.assert_throws(format($q$select public.receive_return(%L, %L, %L, 'other', null, null, %L, gen_random_uuid())$q$, v_a, v_w, v_o1,
    jsonb_build_array(jsonb_build_object('product_id', v_n, 'condition', 'good', 'serials', jsonb_build_array('RS-1')))), 'RETURN_PRODUCT_NOT_IN_ORDER');
  -- one good, one damaged: both come back as in_stock, the damaged one inside DAMAGED
  perform public.receive_return(v_a, v_w, v_o2, 'damaged_in_transit', null, null,
    jsonb_build_array(
      jsonb_build_object('product_id', v_n, 'condition', 'good', 'serials', jsonb_build_array('RS-1')),
      jsonb_build_object('product_id', v_n, 'condition', 'damaged', 'serials', jsonb_build_array('RS-2'))), gen_random_uuid());
  perform tests.assert_throws(format($q$select public.receive_return(%L, %L, %L, 'other', null, null, %L, gen_random_uuid())$q$, v_a, v_w, v_o2,
    jsonb_build_array(jsonb_build_object('product_id', v_n, 'condition', 'good', 'serials', jsonb_build_array('RS-1')))), 'SERIAL_NOT_SHIPPED');
  perform tests.assert_throws(format($q$select public.receive_return(%L, %L, %L, 'other', null, null, %L, gen_random_uuid())$q$, v_a, v_w, v_o2,
    jsonb_build_array(jsonb_build_object('product_id', v_n, 'condition', 'good', 'serials', jsonb_build_array('RS-3', 'RS-3')))), 'SERIAL_DUPLICATE_IN_REQUEST');
  perform tests.logout();

  perform tests.assert(
    (select s.status = 'in_stock' and s.location_id = v_recv and s.order_id is null from public.serials s where s.product_id = v_n and s.serial_no = 'RS-1'),
    'the good serial is in stock in RECEIVING');
  perform tests.assert(
    (select s.status = 'in_stock' and s.location_id = v_dmg and s.order_id is null from public.serials s where s.product_id = v_n and s.serial_no = 'RS-2'),
    'the damaged serial is in stock inside DAMAGED');
  perform tests.assert((select s.status = 'shipped' and s.order_id = v_o2 from public.serials s where s.product_id = v_n and s.serial_no = 'RS-3'), 'RS-3 is still shipped');
  perform tests.assert_eq((select count(*) from public.serial_events e join public.serials s on s.id = e.serial_id where s.product_id = v_n and e.event = 'returned' and e.order_id = v_o2), 2::bigint, 'returned events carry the order');
  perform tests.assert_eq((select returned_qty from public.orders where id = v_o2), 2, 'order returned_qty counts the serials');
  perform tests.assert_serials_consistent();
  perform tests.assert_ledger_consistent();
  perform tests.assert_orders_consistent();
end;
$$;
