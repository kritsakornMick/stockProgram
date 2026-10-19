-- Simple flow: ship_out (one form, stock deducted at once), set_shipment_tracking, cancel_shipment,
-- set_shipment_status, portal_shipments, shipments_list, products.image_key.

do $$
declare
  v_today date := (now() at time zone 'Asia/Bangkok')::date;
  v_a uuid := tests.make_customer();
  v_b uuid := tests.make_customer();
  v_w uuid := tests.make_warehouse();
  v_s1 uuid := tests.make_location(v_w, 'SH-S1');
  v_s2 uuid := tests.make_location(v_w, 'SH-S2');
  v_p uuid := tests.make_product(v_a, 'SH-LOT');
  v_q uuid := tests.make_product(v_a, 'SH-PLAIN');
  v_r uuid := tests.make_product(v_a, 'SH-OVR');
  v_pb uuid := tests.make_product(v_b, 'SH-B');
  v_l1 uuid;
  v_l2 uuid;
  v_lx uuid;
  v_r1 uuid;
  v_r2 uuid;
  v_staff uuid := tests.create_user('staff');
  v_admin uuid := tests.create_user('admin');
  v_ua uuid := tests.create_user('customer', v_a);
  v_ub uuid := tests.create_user('customer', v_b);
  v_key uuid := gen_random_uuid();
  v_res jsonb;
  v_res2 jsonb;
  v_issue uuid;
  v_pending uuid;
  v_pending_no text;
  v_before integer;
  v_rec jsonb := '{"name": "คุณสมชาย", "phone": "0812345678", "address": "99 ถนนสุขุมวิท กรุงเทพฯ", "postcode": "10110"}';
  v_ord uuid;
  v_bad uuid;
begin
  perform tests.set_tracking(v_p, true, true, false);
  perform tests.set_tracking(v_q, false, false, false);
  perform tests.set_tracking(v_r, true, true, false);
  perform tests.set_tracking(v_pb, false, false, false);
  insert into public.lots (product_id, lot_no, expiry_date) values (v_p, 'L1', v_today + 10) returning id into v_l1;
  insert into public.lots (product_id, lot_no, expiry_date) values (v_p, 'L2', v_today + 60) returning id into v_l2;
  insert into public.lots (product_id, lot_no, expiry_date) values (v_p, 'LX', v_today - 5) returning id into v_lx;
  insert into public.lots (product_id, lot_no, expiry_date) values (v_r, 'R1', v_today + 5) returning id into v_r1;
  insert into public.lots (product_id, lot_no, expiry_date) values (v_r, 'R2', v_today + 50) returning id into v_r2;
  perform tests.seed_movement(v_p, v_s1, v_l1, 5);
  perform tests.seed_movement(v_p, v_s2, v_l2, 20);
  perform tests.seed_movement(v_p, v_s1, v_lx, 50);
  perform tests.seed_movement(v_q, v_s1, null, 10);
  perform tests.seed_movement(v_r, v_s1, v_r1, 4);
  perform tests.seed_movement(v_r, v_s1, v_r2, 10);
  perform tests.seed_movement(v_pb, v_s1, null, 10);

  -- ship_out with a carrier and a tracking number: FEFO across lots, status shipped, issue closed -------
  perform tests.login_as(v_staff);
  v_res := public.ship_out(v_a, v_w, v_rec, 'FLASH', ' th123abc ', tests.lines(v_p::text, '8', v_q::text, '3'), 'note', v_key);
  perform tests.logout();
  v_issue := (v_res ->> 'issue_id')::uuid;
  perform tests.assert(v_res ->> 'issue_no' ~ '^GI-[0-9]{8}-[0-9]{4,}$', 'issue number format');
  perform tests.assert_eq(jsonb_array_length(v_res -> 'lines'), 2, 'two lines in the answer');
  perform tests.assert(position('revenue' in v_res::text) = 0 and position('price' in v_res::text) = 0, 'the answer has no money');
  perform tests.assert_eq(tests.onhand(v_p, v_s1, v_l1), 0, 'FEFO took the nearest BBD first');
  perform tests.assert_eq(tests.onhand(v_p, v_s2, v_l2), 17, 'and the rest from the next lot');
  perform tests.assert_eq(tests.onhand(v_p, v_s1, v_lx), 50, 'the expired lot is untouched');
  perform tests.assert_eq(tests.onhand(v_q, v_s1), 7, 'plain product deducted');
  perform tests.assert(
    (select i.status = 'closed' and i.delivery_status = 'shipped' and i.carrier = 'FLASH' and i.carrier_tracking_no = 'TH123ABC'
            and i.delivery_doc_no = 'TH123ABC' and i.delivered_date = v_today and i.recipient_name = 'คุณสมชาย'
            and i.recipient_postcode = '10110' and i.ship_to = 'คุณสมชาย' and i.note = 'note' and i.created_by = v_staff
       from public.outbound_issues i where i.id = v_issue),
    'issue is closed, shipped, with recipient, carrier and the tracking number as delivery document');

  -- replay and conflict
  perform tests.login_as(v_staff);
  perform tests.assert_eq(public.ship_out(v_a, v_w, v_rec, 'FLASH', ' th123abc ', tests.lines(v_p::text, '8', v_q::text, '3'), 'note', v_key), v_res, 'replay returns the same answer');
  perform tests.assert_throws(format($q$select public.ship_out(%L, %L, %L, 'FLASH', 'TH123ABC', tests.lines(%L, '1'), null, %L)$q$, v_a, v_w, v_rec, v_q, v_key), 'IDEMPOTENCY_CONFLICT');
  perform tests.logout();
  perform tests.assert_eq(tests.onhand(v_q, v_s1), 7, 'the replay took nothing more');
  perform tests.assert_eq((select count(*) from public.outbound_issues where customer_id = v_a), 1::bigint, 'one issue only');

  -- no tracking number, or only a carrier: pending, the delivery document is the issue number ----------
  perform tests.login_as(v_staff);
  v_res2 := public.ship_out(v_a, v_w, v_rec, null, null, tests.lines(v_q::text, '2'), null, gen_random_uuid());
  v_pending := (v_res2 ->> 'issue_id')::uuid;
  v_pending_no := v_res2 ->> 'issue_no';
  perform tests.assert_eq((select delivery_status from public.outbound_issues where id = v_pending), 'pending', 'no carrier and no tracking: pending');
  perform tests.assert_eq((select delivery_doc_no from public.outbound_issues where id = v_pending), v_pending_no, 'delivery document = issue number');
  perform tests.assert_eq(tests.onhand(v_q, v_s1), 5, 'stock is deducted at pending');
  v_res2 := public.ship_out(v_a, v_w, v_rec, 'KERRY', null, tests.lines(v_q::text, '1'), null, gen_random_uuid());
  perform tests.assert_eq((select delivery_status from public.outbound_issues where id = (v_res2 ->> 'issue_id')::uuid), 'pending', 'a carrier without a tracking number is still pending');
  perform tests.logout();

  -- atomic: the second line is short, nothing is taken ------------------------------------------------
  perform tests.login_as(v_staff);
  perform tests.assert_throws(format($q$select public.ship_out(%L, %L, %L, null, null, tests.lines(%L, '1', %L, '9999'), null, gen_random_uuid())$q$, v_a, v_w, v_rec, v_q, v_p), 'INSUFFICIENT_STOCK');
  perform tests.logout();
  perform tests.assert_eq(tests.onhand(v_q, v_s1), 4, 'all or nothing: the first line was rolled back');
  perform tests.assert_eq((select count(*) from public.outbound_issues where customer_id = v_a), 3::bigint, 'no half-made issue');

  -- expired lot, FEFO override, other customer, validation, roles -----------------------------------
  perform tests.login_as(v_staff);
  perform tests.assert_throws(
    format($q$select public.ship_out(%L, %L, %L, null, null, %L, null, gen_random_uuid())$q$, v_a, v_w, v_rec,
      jsonb_build_array(jsonb_build_object('product_id', v_p, 'qty', 1, 'allocations', jsonb_build_array(jsonb_build_object('location_id', v_s1, 'lot_id', v_lx, 'qty', 1)), 'override_reason', 'because I said so'))),
    'LOT_EXPIRED');
  perform tests.assert_throws(
    format($q$select public.ship_out(%L, %L, %L, null, null, %L, null, gen_random_uuid())$q$, v_a, v_w, v_rec,
      jsonb_build_array(jsonb_build_object('product_id', v_r, 'qty', 2, 'allocations', jsonb_build_array(jsonb_build_object('location_id', v_s1, 'lot_id', v_r2, 'qty', 2))))),
    'FEFO_OVERRIDE_REASON_REQUIRED');
  v_res := public.ship_out(v_a, v_w, v_rec, null, null,
      jsonb_build_array(jsonb_build_object('product_id', v_r, 'qty', 2, 'override_reason', 'customer asked', 'allocations', jsonb_build_array(jsonb_build_object('location_id', v_s1, 'lot_id', v_r2, 'qty', 2)))),
      null, gen_random_uuid());
  perform tests.assert_eq(v_res -> 'lines' -> 0 -> 'override', 'true'::jsonb, 'an override with a reason is flagged');
  perform tests.assert_eq(tests.onhand(v_r, v_s1, v_r2), 8, 'the chosen lot was taken');
  perform tests.assert_throws(format($q$select public.ship_out(%L, %L, %L, null, null, tests.lines(%L, '1'), null, gen_random_uuid())$q$, v_a, v_w, v_rec, v_pb), 'WRONG_CUSTOMER');
  perform tests.assert_throws(format($q$select public.ship_out(%L, %L, %L, null, null, tests.lines(%L, '1'), null, gen_random_uuid())$q$, v_a, v_w, v_rec, gen_random_uuid()), 'NOT_FOUND');
  perform tests.assert_throws(format($q$select public.ship_out(%L, %L, %L, null, null, '[]'::jsonb, null, gen_random_uuid())$q$, v_a, v_w, v_rec), 'VALIDATION_FAILED');
  perform tests.assert_throws(format($q$select public.ship_out(%L, %L, '{"address": "x"}'::jsonb, null, null, tests.lines(%L, '1'), null, gen_random_uuid())$q$, v_a, v_w, v_q), 'VALIDATION_FAILED');
  perform tests.assert_throws(format($q$select public.ship_out(%L, %L, '{"name": "x"}'::jsonb, null, null, tests.lines(%L, '1'), null, gen_random_uuid())$q$, v_a, v_w, v_q), 'VALIDATION_FAILED');
  perform tests.assert_throws(format($q$select public.ship_out(%L, %L, %L, null, 'a b!', tests.lines(%L, '1'), null, gen_random_uuid())$q$, v_a, v_w, v_rec, v_q), 'VALIDATION_FAILED');
  perform tests.assert_throws(format($q$select public.ship_out(%L, %L, %L, null, null, tests.lines(%L, '0'), null, gen_random_uuid())$q$, v_a, v_w, v_rec, v_q), 'VALIDATION_FAILED');
  perform tests.assert_throws(format($q$select public.ship_out(%L, %L, %L, null, null, tests.lines(%L, '1'), null, null)$q$, v_a, v_w, v_rec, v_q), 'VALIDATION_FAILED');
  perform tests.logout();
  update public.customers set is_active = false where id = v_a;
  perform tests.login_as(v_staff);
  perform tests.assert_throws(format($q$select public.ship_out(%L, %L, %L, null, null, tests.lines(%L, '1'), null, gen_random_uuid())$q$, v_a, v_w, v_rec, v_q), 'CUSTOMER_INACTIVE');
  perform tests.logout();
  update public.customers set is_active = true where id = v_a;
  perform tests.login_as(v_ua);
  perform tests.assert_throws(format($q$select public.ship_out(%L, %L, %L, null, null, tests.lines(%L, '1'), null, gen_random_uuid())$q$, v_a, v_w, v_rec, v_q), 'FORBIDDEN');
  perform tests.logout();
  perform tests.login_anon();
  perform tests.assert_throws(format($q$select public.ship_out(%L, %L, %L, null, null, tests.lines(%L, '1'), null, gen_random_uuid())$q$, v_a, v_w, v_rec, v_q), 'permission denied for function ship_out');
  perform tests.logout();

  -- reservations: an open order promised part of the stock -----------------------------------------
  perform tests.login_as(v_staff);
  v_ord := tests.new_order(v_a, v_w, jsonb_build_array(jsonb_build_object('product_id', v_q, 'qty', 3)));
  perform tests.assert_throws(format($q$select public.ship_out(%L, %L, %L, null, null, tests.lines(%L, '2'), null, gen_random_uuid())$q$, v_a, v_w, v_rec, v_q), 'INSUFFICIENT_AVAILABLE');
  perform public.ship_out(v_a, v_w, v_rec, null, null, tests.lines(v_q::text, '1'), null, gen_random_uuid());
  perform public.cancel_order(v_ord, 'test is done', gen_random_uuid());
  perform tests.logout();
  perform tests.assert_eq(tests.onhand(v_q, v_s1), 3, 'only the unreserved unit left');

  -- set_shipment_tracking -------------------------------------------------------------------------------
  perform tests.login_as(v_staff);
  perform tests.assert_throws(format($q$select public.set_shipment_tracking(%L, null, 'TH999', gen_random_uuid())$q$, v_pending), 'VALIDATION_FAILED');
  perform tests.assert_throws(format($q$select public.set_shipment_tracking(%L, 'FLASH', null, gen_random_uuid())$q$, v_pending), 'VALIDATION_FAILED');
  perform tests.assert_throws(format($q$select public.set_shipment_tracking(%L, 'FLASH', 'a b', gen_random_uuid())$q$, v_pending), 'VALIDATION_FAILED');
  perform tests.assert_throws(format($q$select public.set_shipment_tracking(%L, 'FLASH', 'TH999', gen_random_uuid())$q$, gen_random_uuid()), 'NOT_FOUND');
  v_key := gen_random_uuid();
  v_res := public.set_shipment_tracking(v_pending, 'FLASH', 'th999xyz', v_key);
  perform tests.assert_eq(public.set_shipment_tracking(v_pending, 'FLASH', 'th999xyz', v_key), v_res, 'tracking replay');
  perform tests.assert(
    (select delivery_status = 'shipped' and carrier = 'FLASH' and carrier_tracking_no = 'TH999XYZ' and delivery_doc_no = 'TH999XYZ'
       from public.outbound_issues where id = v_pending),
    'pending -> shipped with the tracking number as delivery document');
  perform public.set_shipment_tracking(v_pending, 'KERRY', 'KR111', gen_random_uuid());
  perform tests.assert_eq((select carrier || '/' || carrier_tracking_no from public.outbound_issues where id = v_pending), 'KERRY/KR111', 'a shipped shipment can be corrected');
  perform tests.assert_throws(format($q$select public.cancel_shipment(%L, 'customer changed mind', gen_random_uuid())$q$, v_pending), 'SHIPMENT_NOT_PENDING');
  perform public.set_shipment_status(v_pending, 'delivered', null, gen_random_uuid());
  perform tests.assert_throws(format($q$select public.set_shipment_tracking(%L, 'FLASH', 'TH999', gen_random_uuid())$q$, v_pending), 'SHIPMENT_INVALID_TRANSITION');
  perform tests.logout();
  perform tests.login_as(v_ua);
  perform tests.assert_throws(format($q$select public.set_shipment_tracking(%L, 'FLASH', 'TH999', gen_random_uuid())$q$, v_pending), 'FORBIDDEN');
  perform tests.logout();

  -- cancel_shipment: the stock goes back exactly where it came from ------------------------------------
  perform tests.login_as(v_staff);
  v_before := tests.onhand(v_p, v_s2, v_l2);
  v_res := public.ship_out(v_a, v_w, v_rec, null, null, tests.lines(v_p::text, '6', v_q::text, '1'), null, gen_random_uuid());
  v_bad := (v_res ->> 'issue_id')::uuid;
  perform tests.assert_eq(tests.onhand(v_p, v_s2, v_l2), v_before - 6, 'taken from the one lot with stock');
  perform tests.assert_throws(format($q$select public.cancel_shipment(%L, 'abc', gen_random_uuid())$q$, v_bad), 'REASON_REQUIRED');
  perform tests.assert_throws(format($q$select public.cancel_shipment(%L, 'wrong parcel', gen_random_uuid())$q$, gen_random_uuid()), 'NOT_FOUND');
  v_key := gen_random_uuid();
  v_res2 := public.cancel_shipment(v_bad, 'wrong parcel', v_key);
  perform tests.assert_eq(public.cancel_shipment(v_bad, 'wrong parcel', v_key), v_res2, 'cancel replay');
  perform tests.assert_eq((v_res2 ->> 'qty_returned_ea')::integer, 7, 'seven units came back');
  perform tests.assert_eq(tests.onhand(v_p, v_s2, v_l2), v_before, 'same location, same lot');
  perform tests.assert_eq(tests.onhand(v_q, v_s1), 3, 'plain product back as well');
  perform tests.assert_eq(
    (select count(*) from public.stock_movements where reference_type = 'outbound_issue' and reference_id = v_bad and movement_type = 'unpick' and qty_change > 0),
    2::bigint, 'one positive unpick movement per issue movement');
  perform tests.assert_eq((select delivery_status || ':' || status_note from public.outbound_issues where id = v_bad), 'cancelled:wrong parcel', 'cancelled with the reason');
  perform tests.assert_throws(format($q$select public.cancel_shipment(%L, 'again please', gen_random_uuid())$q$, v_bad), 'SHIPMENT_NOT_PENDING');
  perform tests.assert_throws(format($q$select public.set_shipment_tracking(%L, 'FLASH', 'TH999', gen_random_uuid())$q$, v_bad), 'SHIPMENT_INVALID_TRANSITION');
  perform tests.assert_throws(format($q$select public.set_shipment_status(%L, 'delivered', null, gen_random_uuid())$q$, v_bad), 'SHIPMENT_INVALID_TRANSITION');
  perform tests.logout();
  perform tests.login_as(v_ua);
  perform tests.assert_throws(format($q$select public.cancel_shipment(%L, 'customer try', gen_random_uuid())$q$, v_bad), 'FORBIDDEN');
  perform tests.logout();

  -- set_shipment_status: every transition ----------------------------------------------------------------
  perform tests.login_as(v_staff);
  v_res := public.ship_out(v_a, v_w, v_rec, 'FLASH', 'ST0001', tests.lines(v_q::text, '1'), null, gen_random_uuid());
  v_issue := (v_res ->> 'issue_id')::uuid;
  perform tests.assert_throws(format($q$select public.set_shipment_status(%L, 'shipped', null, gen_random_uuid())$q$, v_issue), 'SHIPMENT_INVALID_TRANSITION');
  perform tests.assert_throws(format($q$select public.set_shipment_status(%L, 'pending', null, gen_random_uuid())$q$, v_issue), 'VALIDATION_FAILED');
  perform tests.assert_throws(format($q$select public.set_shipment_status(%L, 'returned', null, gen_random_uuid())$q$, v_issue), 'REASON_REQUIRED');
  perform tests.assert_throws(format($q$select public.set_shipment_status(%L, 'returned', 'abcd', gen_random_uuid())$q$, v_issue), 'REASON_REQUIRED');
  perform tests.assert_throws(format($q$select public.set_shipment_status(%L, 'shipped', null, gen_random_uuid())$q$, v_issue), 'SHIPMENT_INVALID_TRANSITION');
  v_key := gen_random_uuid();
  v_res := public.set_shipment_status(v_issue, 'delivered', 'signed by guard', v_key);
  perform tests.assert_eq(public.set_shipment_status(v_issue, 'delivered', 'signed by guard', v_key), v_res, 'status replay');
  perform tests.assert(
    (select delivery_status = 'delivered' and delivered_at is not null and status_note = 'signed by guard' and status_changed_by = v_staff
       from public.outbound_issues where id = v_issue), 'delivered sets delivered_at');
  perform tests.assert_throws(format($q$select public.set_shipment_status(%L, 'delivered', null, gen_random_uuid())$q$, v_issue), 'SHIPMENT_INVALID_TRANSITION');
  -- undo on the same day
  perform public.set_shipment_status(v_issue, 'shipped', null, gen_random_uuid());
  perform tests.assert((select delivery_status = 'shipped' and delivered_at is null from public.outbound_issues where id = v_issue), 'undo clears delivered_at');
  perform public.set_shipment_status(v_issue, 'delivered', null, gen_random_uuid());
  perform public.set_shipment_status(v_issue, 'returned', 'refused at the door', gen_random_uuid());
  perform tests.assert((select delivery_status = 'returned' and delivered_at is not null and status_note = 'refused at the door' from public.outbound_issues where id = v_issue), 'delivered -> returned');
  perform tests.assert_throws(format($q$select public.set_shipment_status(%L, 'delivered', null, gen_random_uuid())$q$, v_issue), 'SHIPMENT_INVALID_TRANSITION');
  perform tests.logout();
  -- the audit log has the changes
  perform tests.assert(
    exists (select 1 from public.audit_log a where a.table_name = 'outbound_issues' and a.record_id = v_issue::text
              and a.action = 'UPDATE' and a.new_data ->> 'delivery_status' = 'returned' and a.old_data ->> 'delivery_status' = 'delivered'
              and a.actor_id = v_staff),
    'the status change is audited');
  -- the undo window is the Bangkok day the status was set
  update public.outbound_issues set status_changed_at = now() - interval '2 days' where id = v_issue;
  perform tests.login_as(v_staff);
  perform tests.assert_throws(format($q$select public.set_shipment_status(%L, 'shipped', null, gen_random_uuid())$q$, v_issue), 'SHIPMENT_UNDO_EXPIRED');
  perform tests.logout();
  perform tests.login_as(v_ua);
  perform tests.assert_throws(format($q$select public.set_shipment_status(%L, 'delivered', null, gen_random_uuid())$q$, v_issue), 'FORBIDDEN');
  perform tests.logout();
  perform tests.login_anon();
  perform tests.assert_throws(format($q$select public.set_shipment_status(%L, 'delivered', null, gen_random_uuid())$q$, v_issue), 'permission denied for function set_shipment_status');
  perform tests.logout();
  -- an old issue without a recipient is not a shipment
  perform tests.login_as(v_staff);
  perform tests.assert_throws(
    format($q$select public.set_shipment_status(%L, 'delivered', null, gen_random_uuid())$q$, (public.create_outbound_issue(v_a, v_w, null, null, null, null, null, gen_random_uuid()) ->> 'id')::uuid),
    'NOT_FOUND');
  perform tests.logout();

  -- portal_shipments ------------------------------------------------------------------------------------
  perform tests.login_as(v_staff);
  perform public.ship_out(v_b, v_w, '{"name": "ผู้รับ B", "address": "B road"}'::jsonb, 'FLASH', 'BTRACK1', tests.lines(v_pb::text, '2'), null, gen_random_uuid());
  perform tests.logout();
  perform tests.login_as(v_ua);
  perform tests.assert_eq((select count(*) from public.portal_shipments()), (select count(*) from public.outbound_issues where customer_id = v_a and recipient_name is not null), 'a customer sees all own shipments');
  perform tests.assert_eq((select count(*) from public.portal_shipments(null, null, 'BTRACK1')), 0::bigint, 'and none of another customer');
  perform tests.assert_eq((select count(*) from public.portal_shipments(null, null, 'ST0001')), 1::bigint, 'search by tracking number');
  perform tests.assert_eq((select count(*) from public.portal_shipments(null, null, 'SH-OVR')), 1::bigint, 'search by SKU');
  perform tests.assert_eq((select count(*) from public.portal_shipments(v_today + 1, v_today + 2)), 0::bigint, 'date filter');
  perform tests.assert_eq(
    (select array_agg(k order by k) from (select jsonb_object_keys(to_jsonb(s)) k from public.portal_shipments(null, null, 'ST0001') s limit 14) x),
    array['activity_ref', 'carrier', 'carrier_tracking_no', 'created_at', 'delivered_at', 'delivery_status', 'issue_no', 'items', 'proof_count', 'recipient_address', 'recipient_name', 'recipient_phone', 'recipient_postcode', 'sort_key'],
    'the exact shape of a portal shipment');
  perform tests.assert_eq(
    (select (s.items -> 0) - 'sku' - 'name' - 'qty_ea' from public.portal_shipments(null, null, 'ST0001') s), '{}'::jsonb, 'items hold sku, name and qty_ea only');
  perform tests.assert(
    not exists (select 1 from public.portal_shipments() s where (to_jsonb(s) - 'recipient_phone')::text ~* '(cost|price|value|revenue|profit|phone)'),
    'no money in the portal list');
  perform tests.assert(
    exists (select 1 from public.portal_shipments() s where s.recipient_phone is not null)
      and not exists (select 1 from public.portal_shipments() s where s.recipient_phone is distinct from
             (select o.recipient_phone from public.outbound_issues o where o.issue_no = s.issue_no)),
    'a customer sees the phone number of the recipient of its own shipments');
  perform tests.assert_eq((select count(*) from public.portal_shipments(null, null, null, null, 2)), 2::bigint, 'limit');
  perform tests.assert(
    (select s2.issue_no from public.portal_shipments(null, null, null, (select s.sort_key from public.portal_shipments(null, null, null, null, 1) s), 1) s2)
      is distinct from (select s.issue_no from public.portal_shipments(null, null, null, null, 1) s),
    'the cursor moves to the next page');
  perform tests.assert_throws('select * from public.portal_shipments(null, null, null, null, 0)', 'VALIDATION_FAILED');
  perform tests.logout();
  perform tests.login_as(v_ub);
  perform tests.assert_eq((select count(*) from public.portal_shipments()), 1::bigint, 'customer B sees only its own');
  perform tests.logout();
  perform tests.login_as(v_staff);
  perform tests.assert_throws('select * from public.portal_shipments()', 'FORBIDDEN');
  perform tests.logout();
  perform tests.login_as(v_admin);
  perform tests.assert_throws('select * from public.portal_shipments()', 'FORBIDDEN');
  perform tests.logout();
  perform tests.login_anon();
  perform tests.assert_throws('select * from public.portal_shipments()', 'permission denied for function portal_shipments');
  perform tests.logout();

  -- shipments_list ------------------------------------------------------------------------------------
  perform tests.login_as(v_staff);
  perform tests.assert(
    (select count(distinct customer_code) from public.shipments_list(null, null, null, null, null, null, null, 200)
      where customer_id in (v_a, v_b)) = 2, 'staff see both customers with the customer code');
  perform tests.assert_eq((select count(*) from public.shipments_list(v_b)), 1::bigint, 'filter by customer');
  perform tests.assert((select count(*) from public.shipments_list(v_a, 'cancelled')) = 1, 'cancelled is listed');
  perform tests.assert((select count(*) from public.shipments_list(v_a, 'pending')) >= 2, 'pending is listed');
  perform tests.assert_eq((select count(*) from public.shipments_list(v_a, null, 'kerry')), 2::bigint, 'filter by carrier, case-insensitive');
  perform tests.assert_throws($q$select * from public.shipments_list(null, 'lost')$q$, 'VALIDATION_FAILED');
  perform tests.assert((select every(s.issue_id is not null and s.recipient_phone is not null) from public.shipments_list(v_a, 'returned') s), 'staff rows carry the issue id and the phone');
  perform tests.logout();
  perform tests.login_as(v_ua);
  perform tests.assert_throws('select * from public.shipments_list()', 'FORBIDDEN');
  perform tests.logout();

  -- outbound_issues itself: a customer reads only its own rows and cannot write; no money column ------
  perform tests.login_as(v_ua);
  perform tests.assert_eq(tests.visible('select 1 from public.outbound_issues'), (select count(*) from public.outbound_issues where customer_id = v_a), 'customer reads only its own issues');
  perform tests.assert_write_blocked(format('update public.outbound_issues set delivery_status = %L where customer_id = %L', 'delivered', v_a), 'a customer cannot change a delivery status');
  perform tests.logout();
  perform tests.assert(
    not exists (select 1 from information_schema.columns c where c.table_schema = 'public' and c.table_name = 'outbound_issues'
                  and c.column_name ~ '(cost|price|value|revenue|profit|amount|fee)'),
    'no money column on outbound_issues');

  -- products.image_key -------------------------------------------------------------------------------------
  perform tests.login_as(v_staff);
  update public.products set image_key = 'products/' || v_q || '/' || gen_random_uuid() || '.webp' where id = v_q;
  perform tests.assert((select image_key is not null from public.products where id = v_q), 'staff write the image key');
  begin
    update public.products set image_key = 'bad/key.png' where id = v_q;
    raise exception 'ASSERT FAILED: a bad key format was accepted';
  exception when check_violation then
    null;
  end;
  perform tests.logout();
  perform tests.login_as(v_ua);
  perform tests.assert((select image_key is not null from public.products where id = v_q), 'a customer reads the key of its own product');
  perform tests.assert_write_blocked(format('update public.products set image_key = null where id = %L', v_q), 'a customer cannot write the key');
  perform tests.logout();
  perform tests.login_as(v_ub);
  perform tests.assert_eq(tests.visible(format('select 1 from public.products where id = %L', v_q)), 0::bigint, 'another customer does not see the product');
  perform tests.logout();

  perform tests.assert_ledger_consistent();
  perform tests.assert_cost_consistent();
  perform tests.assert_orders_consistent();
end;
$$;
