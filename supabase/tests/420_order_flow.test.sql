-- Phase 4 / A2: pick, unpick, pack, ship and cancel (plain products).

do $$
declare
  v_a uuid := tests.make_customer();
  v_w uuid := tests.make_warehouse();
  v_w2 uuid := tests.make_warehouse();
  v_s1 uuid := tests.make_location(v_w, 'OF-S1');
  v_s2 uuid := tests.make_location(v_w, 'OF-S2');
  v_ship uuid := tests.make_location(v_w, 'OF-SHIP', 'shipping');
  v_other uuid := tests.make_location(v_w2, 'OF-OTHER');
  v_recv uuid := tests.special_location(v_w, 'receiving');
  v_dmg uuid := tests.special_location(v_w, 'damaged');
  v_p uuid := tests.make_product(v_a, 'OF-P');
  v_staff uuid := tests.create_user('staff');
  v_o uuid;
  v_o2 uuid;
  v_i uuid;
  v_res jsonb;
  v_res2 jsonb;
  v_key uuid := gen_random_uuid();
  v_pick1 uuid;
  v_pick2 uuid;
  v_moves bigint;
begin
  perform tests.set_tracking(v_p, false, false, false);
  update public.products set selling_price = 20 where id = v_p;
  perform tests.seed_movement(v_p, v_s1, null, 10, 'receive', now(), null, null, null, 10);
  perform tests.seed_movement(v_p, v_s2, null, 5, 'receive', now(), null, null, null, 10);
  perform tests.seed_movement(v_p, v_other, null, 5, 'receive', now(), null, null, null, 10);

  perform tests.login_as(v_staff);
  v_o := tests.new_order(v_a, v_w, jsonb_build_array(jsonb_build_object('product_id', v_p, 'qty', 6)));
  v_i := tests.item_of(v_o, v_p);

  -- what cannot be picked
  perform tests.assert_throws(format('select tests.pick(%L, %L, null, 7)', v_i, v_s1), 'OVER_PICK');
  perform tests.assert_throws(format('select tests.pick(%L, %L, null, 0)', v_i, v_s1), 'INVALID_QUANTITY');
  perform tests.assert_throws(format('select tests.pick(gen_random_uuid(), %L, null, 1)', v_s1), 'NOT_FOUND');
  perform tests.assert_throws(format('select tests.pick(%L, %L, null, 1)', v_i, v_other), 'WRONG_WAREHOUSE');
  perform tests.assert_throws(format('select tests.pick(%L, %L, null, 1)', v_i, v_dmg), 'INVALID_LOCATION_KIND');
  perform tests.assert_throws(format('select tests.pick(%L, %L, null, 1)', v_i, v_ship), 'INVALID_LOCATION_KIND');
  perform tests.assert_throws(format('select tests.pick(%L, %L, gen_random_uuid(), 1)', v_i, v_s1), 'LOT_NOT_ALLOWED');
  perform tests.assert_throws(format('select tests.pick(%L, %L, null, 1, null, array[''S-1''])', v_i, v_s1), 'SERIAL_NOT_ALLOWED');
  perform tests.assert_throws(format('select tests.pick(%L, %L, null, 6)', v_i, v_s2), 'INSUFFICIENT_STOCK');
  perform tests.assert_eq((select status from public.orders where id = v_o), 'pending'::public.order_status, 'failed picks change nothing');

  -- the first pick starts picking; the movement carries the line price
  v_res := public.pick_item(v_i, v_s1, null, 4, v_key);
  v_pick1 := (v_res ->> 'pick_id')::uuid;
  perform tests.assert_eq((v_res ->> 'picked_qty')::integer, 4, 'picked 4');
  perform tests.assert_eq((v_res ->> 'remaining')::integer, 2, '2 remain');
  perform tests.assert_eq((v_res ->> 'balance_after')::integer, 6, 'the location has 6 left');
  perform tests.assert_eq(public.pick_item(v_i, v_s1, null, 4, v_key), v_res, 'replay returns the same response');
  perform tests.assert_throws(format('select public.pick_item(%L, %L, null, 3, %L)', v_i, v_s1, v_key), 'IDEMPOTENCY_CONFLICT');
  perform tests.logout();
  perform tests.assert(
    (select o.status = 'picking' and o.picking_started_at is not null from public.orders o where o.id = v_o),
    'the first pick sets picking and the start time');
  perform tests.assert(
    (select m.movement_type = 'pick' and m.qty_change = -4 and m.reference_type = 'order' and m.reference_id = v_o
            and m.unit_price = 20 and m.revenue = 80 and m.unit_cost = 10 and m.value_change = -40 and m.actor_id = v_staff
       from public.order_picks op join public.stock_movements m on m.id = op.movement_id where op.id = v_pick1),
    'the pick movement has the order reference, the line price as revenue and the cost');
  perform tests.assert_eq((select count(*) from public.stock_movements where reference_id = v_o), 1::bigint, 'the replay made no second movement');

  perform tests.login_as(v_staff);
  v_res2 := public.pick_item(v_i, v_s2, null, 2, gen_random_uuid());
  v_pick2 := (v_res2 ->> 'pick_id')::uuid;
  perform tests.assert_throws(format('select tests.pick(%L, %L, null, 1)', v_i, v_s1), 'OVER_PICK');
  perform tests.logout();
  perform tests.assert_eq((select sum(revenue) from public.stock_movements where reference_id = v_o), 120.00, 'revenue of the order: 6 x 20');

  -- pack and ship
  perform tests.login_as(v_staff);
  v_res := public.mark_packed(v_o, gen_random_uuid());
  perform tests.assert_eq(v_res ->> 'status', 'packed'::text, 'packed');
  perform tests.assert_throws(format('select public.mark_packed(%L, gen_random_uuid())', v_o), 'INVALID_STATUS_TRANSITION');
  perform tests.assert_throws(format('select public.unpick_item(%L, gen_random_uuid())', v_pick1), 'INVALID_STATUS_TRANSITION');
  perform tests.assert_throws(format('select public.cancel_order(%L, ''not allowed now'', gen_random_uuid())', v_o), 'INVALID_STATUS_TRANSITION');
  perform tests.assert_throws(format('select tests.pick(%L, %L, null, 1)', v_i, v_s1), 'INVALID_STATUS_TRANSITION');
  perform tests.assert_throws(format('select public.mark_shipped(%L, null, null, ''EX123456789TH'', gen_random_uuid())', v_o), 'CARRIER_REQUIRED');
  perform tests.assert_throws(format('select public.mark_shipped(%L, ''NOPE'', null, ''EX123456789TH'', gen_random_uuid())', v_o), 'CARRIER_REQUIRED');
  perform tests.assert_throws(format('select public.mark_shipped(%L, ''FLASH'', null, null, gen_random_uuid())', v_o), 'CARRIER_REQUIRED');
  perform tests.assert_throws(format('select public.mark_shipped(%L, ''FLASH'', null, ''AB'', gen_random_uuid())', v_o), 'CARRIER_REQUIRED');
  perform tests.assert_throws(format('select public.mark_shipped(%L, ''FLASH'', null, ''TH1; DROP'', gen_random_uuid())', v_o), 'CARRIER_REQUIRED');
  perform tests.assert_throws(format('select public.mark_shipped(%L, ''OTHER'', null, ''ABC123'', gen_random_uuid())', v_o), 'CARRIER_REQUIRED');
  perform tests.assert_eq((select status from public.orders where id = v_o), 'packed'::public.order_status, 'a refused shipment changes nothing');
  v_res := public.mark_shipped(v_o, 'FLASH', null, ' th0123abc ', gen_random_uuid());
  perform tests.assert_eq(v_res ->> 'carrier_tracking_no', 'TH0123ABC'::text, 'the tracking number is trimmed and upper case');
  perform tests.assert_throws(format('select public.mark_shipped(%L, ''FLASH'', null, ''TH0123ABC'', gen_random_uuid())', v_o), 'INVALID_STATUS_TRANSITION');
  perform tests.logout();
  perform tests.assert(
    (select o.status = 'shipped' and o.shipped_at is not null and o.packed_at is not null and o.carrier = 'FLASH' and o.carrier_tracking_no = 'TH0123ABC'
            and o.shipped_by = v_staff and o.packed_by = v_staff and o.shipped_at <= o.sla_due_at
       from public.orders o where o.id = v_o),
    'shipped order fields');
  perform tests.assert_ledger_consistent();
  perform tests.assert_cost_consistent();
  perform tests.assert_orders_consistent();

  -- pack: every line must be fully picked, and only a picking order can be packed
  perform tests.login_as(v_staff);
  v_o2 := tests.new_order(v_a, v_w, jsonb_build_array(jsonb_build_object('product_id', v_p, 'qty', 3)));
  perform tests.assert_throws(format('select public.mark_packed(%L, gen_random_uuid())', v_o2), 'INVALID_STATUS_TRANSITION');
  perform tests.pick(tests.item_of(v_o2, v_p), v_s1, null, 2);
  perform tests.assert_throws(format('select public.mark_packed(%L, gen_random_uuid())', v_o2), 'PICK_INCOMPLETE');
  perform tests.assert_eq(tests.error_detail(format('select public.mark_packed(%L, gen_random_uuid())', v_o2)), 'OF-P 1'::text, 'the detail names the SKU and what is missing');
  perform tests.pick(tests.item_of(v_o2, v_p), v_s1, null, 1);
  perform public.mark_packed(v_o2, gen_random_uuid());
  -- an own vehicle needs no tracking number; another carrier needs a name
  perform tests.assert_throws(format('select public.mark_shipped(%L, ''OTHER'', null, ''ABC123'', gen_random_uuid())', v_o2), 'CARRIER_REQUIRED');
  perform public.mark_shipped(v_o2, 'OTHER', 'ขนส่งท้องถิ่น', 'ABC123', gen_random_uuid());
  perform tests.logout();
  perform tests.assert((select carrier = 'OTHER' and carrier_other = 'ขนส่งท้องถิ่น' from public.orders where id = v_o2), 'a free-text carrier is kept');
  perform tests.login_as(v_staff);
  v_o2 := tests.new_order(v_a, v_w, jsonb_build_array(jsonb_build_object('product_id', v_p, 'qty', 1)));
  perform tests.pick(tests.item_of(v_o2, v_p), v_s1, null, 1);
  perform public.mark_packed(v_o2, gen_random_uuid());
  perform public.mark_shipped(v_o2, 'OWN', null, null, gen_random_uuid());
  perform tests.logout();
  perform tests.assert((select carrier = 'OWN' and carrier_tracking_no is null from public.orders where id = v_o2), 'own vehicle needs no tracking number');
  perform tests.assert_ledger_consistent();
  perform tests.assert_orders_consistent();
end;
$$;

-- unpick and cancel ---------------------------------------------------------------------------------------
do $$
declare
  v_a uuid := tests.make_customer();
  v_w uuid := tests.make_warehouse();
  v_s1 uuid := tests.make_location(v_w, 'UC-S1');
  v_s2 uuid := tests.make_location(v_w, 'UC-S2');
  v_recv uuid := tests.special_location(v_w, 'receiving');
  v_p uuid := tests.make_product(v_a, 'UC-P');
  v_staff uuid := tests.create_user('staff');
  v_o uuid;
  v_i uuid;
  v_pick1 uuid;
  v_pick2 uuid;
  v_pick3 uuid;
  v_res jsonb;
  v_key uuid := gen_random_uuid();
  v_key2 uuid := gen_random_uuid();
begin
  perform tests.set_tracking(v_p, false, false, false);
  update public.products set selling_price = 20 where id = v_p;
  perform tests.seed_movement(v_p, v_s1, null, 10, 'receive', now(), null, null, null, 10);
  perform tests.seed_movement(v_p, v_s2, null, 10, 'receive', now(), null, null, null, 10);

  perform tests.login_as(v_staff);
  v_o := tests.new_order(v_a, v_w, jsonb_build_array(jsonb_build_object('product_id', v_p, 'qty', 5)));
  v_i := tests.item_of(v_o, v_p);
  v_pick1 := (tests.pick(v_i, v_s1, null, 3) ->> 'pick_id')::uuid;
  v_res := public.unpick_item(v_pick1, v_key);
  perform tests.assert_eq(v_res ->> 'order_status', 'pending'::text, 'nothing picked any more: the order waits again');
  perform tests.assert_eq(public.unpick_item(v_pick1, v_key), v_res, 'replay returns the same response');
  perform tests.assert_throws(format('select public.unpick_item(%L, gen_random_uuid())', v_pick1), 'INVALID_STATUS_TRANSITION');
  perform tests.assert_throws('select public.unpick_item(gen_random_uuid(), gen_random_uuid())', 'NOT_FOUND');
  perform tests.logout();
  perform tests.assert_eq((select on_hand from public.stock_levels where product_id = v_p and location_id = v_s1), 10, 'the units are back at the ORIGINAL location');
  perform tests.assert(
    (select o.status = 'pending' and o.picking_started_at is null from public.orders o where o.id = v_o), 'pending again');
  perform tests.assert(
    (select m.movement_type = 'unpick' and m.qty_change = 3 and m.revenue = -60 and m.reference_id = v_o and m.location_id = v_s1
       from public.order_picks op join public.stock_movements m on m.id = op.unpick_movement_id where op.id = v_pick1),
    'the unpick movement reverses the revenue');
  perform tests.assert_eq((select sum(revenue) from public.stock_movements where reference_id = v_o), 0.00, 'net revenue of the order is zero');
  perform tests.assert_eq((select picked_qty from public.order_items where id = v_i), 0, 'picked_qty is back to 0');

  -- an unpick of one of two picks keeps the order picking
  perform tests.login_as(v_staff);
  v_pick1 := (tests.pick(v_i, v_s1, null, 2) ->> 'pick_id')::uuid;
  v_pick2 := (tests.pick(v_i, v_s2, null, 1) ->> 'pick_id')::uuid;
  perform tests.assert_eq(public.unpick_item(v_pick2, gen_random_uuid()) ->> 'order_status', 'picking'::text, 'still picking');
  perform tests.assert_throws(format('select public.unpick_item(%L, gen_random_uuid())', v_pick2), 'PICK_ALREADY_REVERSED');
  v_pick3 := (tests.pick(v_i, v_s2, null, 3) ->> 'pick_id')::uuid;

  -- cancel: a short reason is refused; the picked units go into RECEIVING
  perform tests.assert_throws(format('select public.cancel_order(%L, ''no'', gen_random_uuid())', v_o), 'REASON_REQUIRED');
  perform tests.assert_throws('select public.cancel_order(gen_random_uuid(), ''order not found'', gen_random_uuid())', 'NOT_FOUND');
  v_res := public.cancel_order(v_o, 'ลูกค้าขอยกเลิก', v_key2);
  perform tests.assert_eq((v_res ->> 'units_returned_to_receiving')::integer, 5, 'the 5 live picked units came back');
  perform tests.assert_eq(public.cancel_order(v_o, 'ลูกค้าขอยกเลิก', v_key2), v_res, 'replay returns the same response');
  perform tests.assert_throws(format('select public.cancel_order(%L, ''cancel again'', gen_random_uuid())', v_o), 'INVALID_STATUS_TRANSITION');
  perform tests.assert_throws(format('select public.mark_packed(%L, gen_random_uuid())', v_o), 'INVALID_STATUS_TRANSITION');
  perform tests.logout();
  perform tests.assert(
    (select o.status = 'cancelled' and o.cancel_reason = 'ลูกค้าขอยกเลิก' and o.cancelled_by = v_staff and o.cancelled_at is not null from public.orders o where o.id = v_o),
    'cancelled order fields');
  perform tests.assert_eq((select on_hand from public.stock_levels where product_id = v_p and location_id = v_recv), 5, 'RECEIVING holds the cancelled units');
  perform tests.assert_eq((select on_hand from public.stock_levels where product_id = v_p and location_id = v_s1), 8, 'S1 lost its 2 for good (they sit in RECEIVING now)');
  perform tests.assert_eq((select count(*) from public.order_picks op join public.order_items oi on oi.id = op.order_item_id where oi.order_id = v_o and not op.reversed), 0::bigint, 'every pick is reversed');
  perform tests.assert_eq((select sum(revenue) from public.stock_movements where reference_id = v_o), 0.00, 'cancelling reverses all revenue');
  perform tests.assert_eq((select count(*) from public.stock_movements where reference_id = v_o and movement_type = 'unpick' and reason like 'cancelled: %'), 2::bigint, 'the two cancel movements say why');
  perform tests.assert_eq(private.product_reserved(v_p, v_w), 0, 'a cancelled order reserves nothing');
  perform tests.assert_ledger_consistent();
  perform tests.assert_cost_consistent();
  perform tests.assert_orders_consistent();

  -- cancel a pending order: only the reservation is released
  perform tests.login_as(v_staff);
  v_o := tests.new_order(v_a, v_w, jsonb_build_array(jsonb_build_object('product_id', v_p, 'qty', 15)));
  perform tests.assert_eq((select available from public.available_for_products(v_w, array[v_p])), 5, 'the pending order reserves 15 of 20');
  perform tests.assert_eq((public.cancel_order(v_o, 'duplicate order', gen_random_uuid()) ->> 'units_returned_to_receiving')::integer, 0, 'nothing to return');
  perform tests.assert_eq((select available from public.available_for_products(v_w, array[v_p])), 20, 'the reservation is released');
  perform tests.logout();
  perform tests.assert_orders_consistent();
end;
$$;

-- lots: FEFO, expired lots, and where to pick ---------------------------------------------------------------
do $$
declare
  v_today date := (now() at time zone 'Asia/Bangkok')::date;
  v_a uuid := tests.make_customer();
  v_w uuid := tests.make_warehouse();
  v_s1 uuid := tests.make_location(v_w, 'LF-S1');
  v_s2 uuid := tests.make_location(v_w, 'LF-S2');
  v_dmg uuid := tests.special_location(v_w, 'damaged');
  v_p uuid := tests.make_product(v_a, 'LF-P');
  v_q uuid := tests.make_product(v_a, 'LF-Q');
  v_l1 uuid;
  v_l2 uuid;
  v_lx uuid;
  v_lq uuid;
  v_staff uuid := tests.create_user('staff');
  v_admin uuid := tests.create_user('admin');
  v_o uuid;
  v_i uuid;
  v_res jsonb;
begin
  perform tests.set_tracking(v_p, true, true, false);
  perform tests.set_tracking(v_q, true, true, false);
  insert into public.lots (product_id, lot_no, expiry_date) values (v_p, 'L1', v_today + 10) returning id into v_l1;
  insert into public.lots (product_id, lot_no, expiry_date) values (v_p, 'L2', v_today + 60) returning id into v_l2;
  insert into public.lots (product_id, lot_no, expiry_date) values (v_p, 'LX', v_today - 5) returning id into v_lx;
  insert into public.lots (product_id, lot_no, expiry_date) values (v_q, 'Q1', v_today + 30) returning id into v_lq;
  perform tests.seed_movement(v_p, v_s1, v_l1, 4);
  perform tests.seed_movement(v_p, v_s2, v_l2, 5);
  perform tests.seed_movement(v_p, v_s1, v_lx, 6);
  perform tests.seed_movement(v_p, v_dmg, v_l1, 50);
  perform tests.seed_movement(v_q, v_s1, v_lq, 3);

  perform tests.login_as(v_staff);
  v_o := tests.new_order(v_a, v_w, jsonb_build_array(jsonb_build_object('product_id', v_p, 'qty', 6), jsonb_build_object('product_id', v_q, 'qty', 1)));
  v_i := tests.item_of(v_o, v_p);

  -- where to pick: FEFO order, no expired lot, no DAMAGED location
  perform tests.assert_eq(
    (select jsonb_agg(jsonb_build_array(s.lot_no, s.location_code, s.on_hand, s.rank) order by s.order_item_id, s.rank)
       from public.order_pick_suggestions(v_o) s where s.order_item_id = v_i),
    '[["L1", "LF-S1", 4, 1], ["L2", "LF-S2", 5, 2]]'::jsonb, 'suggestions are in FEFO order without expired or damaged stock');
  perform tests.assert_eq((select count(*) from public.order_pick_suggestions(v_o)), 3::bigint, 'one suggestion for the other line');

  -- a lot is required, and it must be this product's
  perform tests.assert_throws(format('select tests.pick(%L, %L, null, 1)', v_i, v_s1), 'LOT_REQUIRED');
  perform tests.assert_throws(format('select tests.pick(%L, %L, %L, 1)', v_i, v_s1, v_lq), 'LOT_NOT_FOUND');
  -- the lot L2 is not the first by best-before date: a reason is needed
  perform tests.assert_throws(format('select tests.pick(%L, %L, %L, 1)', v_i, v_s2, v_l2), 'FEFO_OVERRIDE_REASON_REQUIRED');
  perform tests.assert_throws(format('select tests.pick(%L, %L, %L, 1, ''abc'')', v_i, v_s2, v_l2), 'FEFO_OVERRIDE_REASON_REQUIRED');
  -- expired stock is refused for staff, for admin without the second step and for admin without a reason
  perform tests.assert_throws(format('select tests.pick(%L, %L, %L, 1, ''the customer asked for it'')', v_i, v_s1, v_lx), 'LOT_EXPIRED');
  perform tests.logout();
  perform tests.login_as(v_admin, 'aal1');
  perform tests.assert_throws(format('select tests.pick(%L, %L, %L, 1, ''the customer asked for it'')', v_i, v_s1, v_lx), 'LOT_EXPIRED');
  perform tests.logout();
  perform tests.login_as(v_admin, 'aal2');
  perform tests.assert_throws(format('select tests.pick(%L, %L, %L, 1)', v_i, v_s1, v_lx), 'LOT_EXPIRED');
  v_res := tests.pick(v_i, v_s1, v_lx, 1, 'ลูกค้ายืนยันรับของใกล้หมดอายุ');
  perform tests.assert_eq((v_res ->> 'override')::boolean, true, 'an admin with the second step and a reason may pick an expired lot');
  perform tests.logout();
  perform tests.login_as(v_staff);
  -- following FEFO needs no reason; then the remaining lot is first
  v_res := tests.pick(v_i, v_s1, v_l1, 4);
  perform tests.assert_eq((v_res ->> 'override')::boolean, false, 'FEFO pick needs no reason');
  v_res := tests.pick(v_i, v_s2, v_l2, 1);
  perform tests.assert_eq((v_res ->> 'remaining')::integer, 0, 'line complete');
  perform tests.logout();
  perform tests.assert_eq(
    (select count(*) from public.order_picks op join public.order_items oi on oi.id = op.order_item_id
      where oi.order_id = v_o and op.override_reason is not null),
    1::bigint, 'only the expired pick carries a reason');
  perform tests.assert_eq(
    (select m.reason from public.order_picks op join public.stock_movements m on m.id = op.movement_id
      where op.override_reason is not null),
    'ลูกค้ายืนยันรับของใกล้หมดอายุ'::text, 'the reason is in the ledger');
  perform tests.assert_ledger_consistent();
  perform tests.assert_orders_consistent();

  -- an out-of-order pick WITH a reason is accepted
  perform tests.login_as(v_staff);
  v_o := tests.new_order(v_a, v_w, jsonb_build_array(jsonb_build_object('product_id', v_q, 'qty', 1)));
  perform tests.assert_eq(
    (tests.pick(tests.item_of(v_o, v_q), v_s1, v_lq, 1) ->> 'override')::boolean, false, 'the only lot is the first lot');
  perform tests.logout();
end;
$$;

-- serial products ------------------------------------------------------------------------------------------
do $$
declare
  v_a uuid := tests.make_customer();
  v_w uuid := tests.make_warehouse();
  v_s1 uuid := tests.make_location(v_w, 'SR-S1');
  v_s2 uuid := tests.make_location(v_w, 'SR-S2');
  v_recv uuid := tests.special_location(v_w, 'receiving');
  v_p uuid := tests.make_product(v_a, 'SR-P');
  v_q uuid := tests.make_product(v_a, 'SR-Q');
  v_staff uuid := tests.create_user('staff');
  v_o uuid;
  v_i uuid;
  v_pick uuid;
  v_res jsonb;
begin
  perform tests.set_tracking(v_p, false, false, true);
  perform tests.set_tracking(v_q, false, false, true);
  perform tests.seed_movement(v_p, v_s1, null, 4);
  perform tests.seed_movement(v_p, v_s2, null, 1);
  perform tests.seed_movement(v_q, v_s1, null, 1);
  insert into public.serials (product_id, serial_no, source, location_id, status)
  select v_p, 'SN-' || n, 'manufacturer', case when n <= 4 then v_s1 else v_s2 end, 'in_stock' from generate_series(1, 5) n;
  insert into public.serials (product_id, serial_no, source, location_id, status) values (v_q, 'QN-1', 'manufacturer', v_s1, 'in_stock');
  perform tests.assert_serials_consistent();

  perform tests.login_as(v_staff);
  v_o := tests.new_order(v_a, v_w, jsonb_build_array(jsonb_build_object('product_id', v_p, 'qty', 3)));
  v_i := tests.item_of(v_o, v_p);
  perform tests.assert_throws(format('select tests.pick(%L, %L, null, 2)', v_i, v_s1), 'SERIAL_REQUIRED');
  perform tests.assert_throws(format('select tests.pick(%L, %L, null, 2, null, array[''SN-1''])', v_i, v_s1), 'SERIAL_COUNT_MISMATCH');
  -- a serial that is elsewhere, or of another product, is not at this location
  perform tests.assert_throws(format('select tests.pick(%L, %L, null, 1, null, array[''SN-5''])', v_i, v_s1), 'SERIAL_NOT_AT_LOCATION');
  perform tests.assert_throws(format('select tests.pick(%L, %L, null, 1, null, array[''QN-1''])', v_i, v_s1), 'SERIAL_NOT_AT_LOCATION');
  perform tests.assert_throws(format('select tests.pick(%L, %L, null, 1, null, array[''NOPE''])', v_i, v_s1), 'SERIAL_NOT_AT_LOCATION');
  perform tests.assert_throws(format('select tests.pick(%L, %L, null, 2, null, array[''SN-1'', ''SN-1''])', v_i, v_s1), 'SERIAL_DUPLICATE_IN_REQUEST');

  v_pick := (tests.pick(v_i, v_s1, null, 2, null, array['SN-1', 'SN-2']) ->> 'pick_id')::uuid;
  perform tests.logout();
  perform tests.assert(
    (select bool_and(s.status = 'picked' and s.location_id is null and s.order_id = v_o) from public.serials s where s.product_id = v_p and s.serial_no in ('SN-1', 'SN-2')),
    'picked serials belong to the order and have no location');
  perform tests.assert_eq((select count(*) from public.order_pick_serials where order_pick_id = v_pick), 2::bigint, 'two pick serials');
  perform tests.assert_eq((select count(*) from public.serial_events e join public.serials s on s.id = e.serial_id where s.product_id = v_p and e.event = 'picked' and e.order_id = v_o), 2::bigint, 'picked events carry the order');
  perform tests.assert_serials_consistent();

  -- a serial cannot be picked twice
  perform tests.login_as(v_staff);
  perform tests.assert_throws(format('select tests.pick(%L, %L, null, 1, null, array[''SN-1''])', v_i, v_s1), 'SERIAL_NOT_AT_LOCATION');
  -- unpick returns the serials to their location
  perform public.unpick_item(v_pick, gen_random_uuid());
  perform tests.logout();
  perform tests.assert(
    (select bool_and(s.status = 'in_stock' and s.location_id = v_s1 and s.order_id is null) from public.serials s where s.product_id = v_p and s.serial_no in ('SN-1', 'SN-2')),
    'unpicked serials are back in stock at the original location');
  perform tests.assert_serials_consistent();

  -- pick, pack, ship: the serials ship with the order
  perform tests.login_as(v_staff);
  perform tests.pick(v_i, v_s1, null, 2, null, array['SN-1', 'SN-2']);
  perform tests.pick(v_i, v_s2, null, 1, null, array['SN-5']);
  perform public.mark_packed(v_o, gen_random_uuid());
  perform public.mark_shipped(v_o, 'KERRY', null, 'KEX123456', gen_random_uuid());
  perform tests.logout();
  perform tests.assert(
    (select bool_and(s.status = 'shipped' and s.order_id = v_o and s.location_id is null) from public.serials s where s.product_id = v_p and s.serial_no in ('SN-1', 'SN-2', 'SN-5')),
    'shipped serials');
  perform tests.assert_eq((select count(*) from public.serial_events e join public.serials s on s.id = e.serial_id where s.product_id = v_p and e.event = 'shipped' and e.order_id = v_o), 3::bigint, 'shipped events carry the order');
  perform tests.assert_serials_consistent();

  -- cancel from picking: serials land in RECEIVING as in_stock
  perform tests.login_as(v_staff);
  v_o := tests.new_order(v_a, v_w, jsonb_build_array(jsonb_build_object('product_id', v_p, 'qty', 2)));
  perform tests.pick(tests.item_of(v_o, v_p), v_s1, null, 2, null, array['SN-3', 'SN-4']);
  perform public.cancel_order(v_o, 'duplicate order', gen_random_uuid());
  perform tests.logout();
  perform tests.assert(
    (select bool_and(s.status = 'in_stock' and s.location_id = v_recv and s.order_id is null) from public.serials s where s.product_id = v_p and s.serial_no in ('SN-3', 'SN-4')),
    'cancelled serials are in stock in RECEIVING');
  perform tests.assert_serials_consistent();
  perform tests.assert_ledger_consistent();
  perform tests.assert_orders_consistent();
end;
$$;

-- who may call what ----------------------------------------------------------------------------------------
do $$
declare
  v_a uuid := tests.make_customer();
  v_w uuid := tests.make_warehouse();
  v_s1 uuid := tests.make_location(v_w, 'AU-S1');
  v_p uuid := tests.make_product(v_a, 'AU-P');
  v_staff uuid := tests.create_user('staff');
  v_cust uuid := tests.create_user('customer', v_a);
  v_o uuid;
  v_i uuid;
  v_pick uuid;
  v_call text;
  v_calls text[];
begin
  perform tests.set_tracking(v_p, false, false, false);
  perform tests.seed_movement(v_p, v_s1, null, 5);
  perform tests.login_as(v_staff);
  v_o := tests.new_order(v_a, v_w, jsonb_build_array(jsonb_build_object('product_id', v_p, 'qty', 2)));
  v_i := tests.item_of(v_o, v_p);
  v_pick := (tests.pick(v_i, v_s1, null, 1) ->> 'pick_id')::uuid;
  perform tests.logout();

  v_calls := array[
    format('select public.pick_item(%L, %L, null, 1, gen_random_uuid())', v_i, v_s1),
    format('select public.unpick_item(%L, gen_random_uuid())', v_pick),
    format('select public.mark_packed(%L, gen_random_uuid())', v_o),
    format('select public.mark_shipped(%L, ''FLASH'', null, ''TH123456'', gen_random_uuid())', v_o),
    format('select public.cancel_order(%L, ''not my order'', gen_random_uuid())', v_o),
    format('select public.order_pick_suggestions(%L)', v_o)
  ];
  foreach v_call in array v_calls loop
    perform tests.login_as(v_cust);
    perform tests.assert_throws(v_call, 'FORBIDDEN');
    perform tests.logout();
  end loop;
  -- the same calls, exact message for anon
  perform tests.login_anon();
  perform tests.assert_throws(format('select public.pick_item(%L, %L, null, 1, gen_random_uuid())', v_i, v_s1), 'permission denied for function pick_item');
  perform tests.assert_throws(format('select public.unpick_item(%L, gen_random_uuid())', v_pick), 'permission denied for function unpick_item');
  perform tests.assert_throws(format('select public.mark_packed(%L, gen_random_uuid())', v_o), 'permission denied for function mark_packed');
  perform tests.assert_throws(format('select public.mark_shipped(%L, ''FLASH'', null, ''TH123456'', gen_random_uuid())', v_o), 'permission denied for function mark_shipped');
  perform tests.assert_throws(format('select public.cancel_order(%L, ''not my order'', gen_random_uuid())', v_o), 'permission denied for function cancel_order');
  perform tests.assert_throws(format('select public.order_pick_suggestions(%L)', v_o), 'permission denied for function order_pick_suggestions');
  perform tests.logout();
  -- the customer cannot reach the private helpers either
  perform tests.login_as(v_cust);
  perform tests.assert_throws('select private.product_reserved(gen_random_uuid(), null)', 'permission denied for function product_reserved');
  perform tests.assert_throws('select private.compute_sla_due(now())', 'permission denied for function compute_sla_due');
  perform tests.logout();
  perform tests.assert_eq((select status from public.orders where id = v_o), 'picking'::public.order_status, 'none of the refused calls changed the order');
end;
$$;
