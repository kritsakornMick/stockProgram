-- Simple flow: import_shipments (many pending shipments from a recipient list).

create function tests.shipment_row(
  p_sku text, p_qty integer, p_name text default 'N', p_address text default 'A road', p_ref text default null,
  p_note text default null
)
returns jsonb
language sql
as $$
  select jsonb_strip_nulls(jsonb_build_object('ref', p_ref, 'name', p_name, 'address', p_address, 'phone', '0811111111',
                                              'postcode', '10110', 'sku', p_sku, 'qty', p_qty, 'note', p_note));
$$;

do $$
declare
  v_today date := (now() at time zone 'Asia/Bangkok')::date;
  v_a uuid := tests.make_customer();
  v_b uuid := tests.make_customer();
  v_w uuid := tests.make_warehouse();
  v_s1 uuid := tests.make_location(v_w, 'IM-S1');
  v_p1 uuid := tests.make_product(v_a, 'IM-PLAIN');
  v_p2 uuid := tests.make_product(v_a, 'IM-LOT');
  v_pb uuid := tests.make_product(v_b, 'IM-OTHER');
  v_l1 uuid;
  v_l2 uuid;
  v_lx uuid;
  v_staff uuid := tests.create_user('staff');
  v_ua uuid := tests.create_user('customer', v_a);
  v_key uuid := gen_random_uuid();
  v_rows jsonb;
  v_res jsonb;
  v_issues bigint;
begin
  perform tests.set_tracking(v_p1, false, false, false);
  perform tests.set_tracking(v_p2, true, true, false);
  perform tests.set_tracking(v_pb, false, false, false);
  insert into public.lots (product_id, lot_no, expiry_date) values (v_p2, 'L1', v_today + 10) returning id into v_l1;
  insert into public.lots (product_id, lot_no, expiry_date) values (v_p2, 'L2', v_today + 60) returning id into v_l2;
  insert into public.lots (product_id, lot_no, expiry_date) values (v_p2, 'LX', v_today - 3) returning id into v_lx;
  perform tests.seed_movement(v_p1, v_s1, null, 10);
  perform tests.seed_movement(v_p2, v_s1, v_l1, 3);
  perform tests.seed_movement(v_p2, v_s1, v_l2, 10);
  perform tests.seed_movement(v_p2, v_s1, v_lx, 40);
  perform tests.seed_movement(v_pb, v_s1, null, 10);

  v_rows := jsonb_build_array(
    tests.shipment_row('IM-PLAIN', 2, 'N1', 'AD1', 'R1'),
    tests.shipment_row('IM-LOT', 4, 'N1', 'AD1', 'R1', 'fragile'),
    tests.shipment_row('IM-PLAIN', 1, 'N2', 'AD2'),
    tests.shipment_row('IM-PLAIN', 1, 'N2', 'AD2'),
    tests.shipment_row('IM-PLAIN', 1, 'N3', 'AD3'));

  -- grouping, FEFO, pending, stock deducted ------------------------------------------------------------
  perform tests.login_as(v_staff);
  v_res := public.import_shipments(v_a, v_w, v_rows, v_key);
  perform tests.logout();
  perform tests.assert_eq((v_res ->> 'count')::integer, 3, 'a ref and two recipients: three shipments');
  perform tests.assert_eq(v_res -> 'shipments' -> 0 -> 'rows', '[1, 2]'::jsonb, 'rows of one ref form one shipment');
  perform tests.assert_eq(v_res -> 'shipments' -> 1 -> 'rows', '[3, 4]'::jsonb, 'rows with the same name and address are grouped');
  perform tests.assert_eq(v_res -> 'shipments' -> 2 -> 'rows', '[5]'::jsonb, 'a third recipient');
  perform tests.assert_eq(v_res -> 'shipments' -> 0 ->> 'ref', 'R1', 'the ref is returned');
  perform tests.assert(v_res -> 'shipments' -> 1 ->> 'ref' is null, 'no ref when none was given');
  perform tests.assert_eq(tests.onhand(v_p1, v_s1), 5, 'five plain units deducted');
  perform tests.assert_eq(tests.onhand(v_p2, v_s1, v_l1), 0, 'FEFO: the nearest BBD first');
  perform tests.assert_eq(tests.onhand(v_p2, v_s1, v_l2), 9, 'then the next lot');
  perform tests.assert_eq(tests.onhand(v_p2, v_s1, v_lx), 40, 'the expired lot is never taken');
  perform tests.assert(
    (select bool_and(i.delivery_status = 'pending' and i.status = 'closed' and i.carrier is null and i.carrier_tracking_no is null
                     and i.delivery_doc_no = i.issue_no)
       from public.outbound_issues i where i.id in (select (s ->> 'issue_id')::uuid from jsonb_array_elements(v_res -> 'shipments') s)),
    'every shipment is pending and closed');
  perform tests.assert_eq(
    (select i.recipient_name || '|' || i.recipient_address || '|' || i.recipient_phone || '|' || i.recipient_postcode || '|' || i.note
       from public.outbound_issues i where i.id = (v_res -> 'shipments' -> 0 ->> 'issue_id')::uuid),
    'N1|AD1|0811111111|10110|ref: R1; fragile', 'recipient and notes are stored');
  perform tests.assert_eq(
    (select jsonb_array_length(s.items) from public.shipments_list(v_a, 'pending', null, 'N1') s where s.issue_no = v_res -> 'shipments' -> 0 ->> 'issue_no'),
    2, 'the shipment has two items');

  -- idempotency -----------------------------------------------------------------------------------------
  perform tests.login_as(v_staff);
  perform tests.assert_eq(public.import_shipments(v_a, v_w, v_rows, v_key), v_res, 'replay returns the same answer');
  perform tests.assert_throws(format($q$select public.import_shipments(%L, %L, %L, %L)$q$, v_a, v_w, jsonb_build_array(tests.shipment_row('IM-PLAIN', 1)), v_key), 'IDEMPOTENCY_CONFLICT');
  perform tests.logout();
  perform tests.assert_eq(tests.onhand(v_p1, v_s1), 5, 'the replay deducted nothing');
  perform tests.assert_eq((select count(*) from public.outbound_issues where customer_id = v_a), 3::bigint, 'and made no shipment');

  -- errors carry row numbers; nothing is kept --------------------------------------------------------------
  perform tests.login_as(v_staff);
  perform tests.assert_throws(format($q$select public.import_shipments(%L, %L, %L, gen_random_uuid())$q$, v_a, v_w,
    jsonb_build_array(tests.shipment_row('IM-PLAIN', 1), tests.shipment_row('NOPE', 1))), 'SKU_NOT_FOUND');
  perform tests.assert_eq(tests.error_detail(format($q$select public.import_shipments(%L, %L, %L, gen_random_uuid())$q$, v_a, v_w,
    jsonb_build_array(tests.shipment_row('IM-PLAIN', 1), tests.shipment_row('NOPE', 1)))), 'row 2: NOPE', 'the detail names the row and the SKU');
  perform tests.assert_throws(format($q$select public.import_shipments(%L, %L, %L, gen_random_uuid())$q$, v_a, v_w,
    jsonb_build_array(tests.shipment_row('IM-OTHER', 1))), 'SKU_NOT_FOUND');
  perform tests.assert_eq(tests.error_detail(format($q$select public.import_shipments(%L, %L, %L, gen_random_uuid())$q$, v_a, v_w,
    jsonb_build_array(tests.shipment_row('IM-PLAIN', 1), tests.shipment_row('IM-PLAIN', 0)))), 'row 2: qty must be a whole number of at least 1', 'qty error with the row');
  perform tests.assert_eq(tests.error_detail(format($q$select public.import_shipments(%L, %L, %L, gen_random_uuid())$q$, v_a, v_w,
    jsonb_build_array(tests.shipment_row('IM-PLAIN', 1), tests.shipment_row('IM-PLAIN', 1), tests.shipment_row('IM-PLAIN', 1, '')))), 'row 3: name is required, at most 200 characters', 'name error with the row');
  perform tests.assert_throws(format($q$select public.import_shipments(%L, %L, %L, gen_random_uuid())$q$, v_a, v_w,
    jsonb_build_array(tests.shipment_row('IM-PLAIN', 1, 'N1', 'AD1', 'R9'), tests.shipment_row('IM-PLAIN', 1, 'N2', 'AD1', 'R9'))), 'VALIDATION_FAILED');
  perform tests.assert_throws(format($q$select public.import_shipments(%L, %L, '[]'::jsonb, gen_random_uuid())$q$, v_a, v_w), 'VALIDATION_FAILED');
  perform tests.assert_throws(format($q$select public.import_shipments(%L, %L, (select jsonb_agg(tests.shipment_row('IM-PLAIN', 1)) from generate_series(1, 2001)), gen_random_uuid())$q$, v_a, v_w), 'VALIDATION_FAILED');

  -- the stock is checked across the whole file: each row alone fits, the three together do not
  perform tests.assert_throws(format($q$select public.import_shipments(%L, %L, %L, gen_random_uuid())$q$, v_a, v_w,
    jsonb_build_array(tests.shipment_row('IM-PLAIN', 2, 'X1'), tests.shipment_row('IM-PLAIN', 2, 'X2'), tests.shipment_row('IM-PLAIN', 2, 'X3'))), 'INSUFFICIENT_STOCK');
  perform tests.assert_eq(tests.error_detail(format($q$select public.import_shipments(%L, %L, %L, gen_random_uuid())$q$, v_a, v_w,
    jsonb_build_array(tests.shipment_row('IM-PLAIN', 2, 'X1'), tests.shipment_row('IM-PLAIN', 2, 'X2'), tests.shipment_row('IM-PLAIN', 2, 'X3')))),
    'row 3: IM-PLAIN needs 6, in stock 5', 'the row where the stock runs out');
  -- the expired lot does not count as stock
  perform tests.assert_throws(format($q$select public.import_shipments(%L, %L, %L, gen_random_uuid())$q$, v_a, v_w,
    jsonb_build_array(tests.shipment_row('IM-LOT', 10))), 'INSUFFICIENT_STOCK');
  perform tests.logout();
  perform tests.assert_eq(tests.onhand(v_p1, v_s1), 5, 'all or nothing: stock unchanged after the failed files');
  perform tests.assert_eq((select count(*) from public.outbound_issues where customer_id = v_a), 3::bigint, 'and no shipment was made');

  -- roles and inactive parties ------------------------------------------------------------------------------
  perform tests.login_as(v_ua);
  perform tests.assert_throws(format($q$select public.import_shipments(%L, %L, %L, gen_random_uuid())$q$, v_a, v_w, jsonb_build_array(tests.shipment_row('IM-PLAIN', 1))), 'FORBIDDEN');
  perform tests.logout();
  perform tests.login_anon();
  perform tests.assert_throws(format($q$select public.import_shipments(%L, %L, %L, gen_random_uuid())$q$, v_a, v_w, jsonb_build_array(tests.shipment_row('IM-PLAIN', 1))), 'permission denied for function import_shipments');
  perform tests.logout();
  update public.customers set is_active = false where id = v_a;
  perform tests.login_as(v_staff);
  perform tests.assert_throws(format($q$select public.import_shipments(%L, %L, %L, gen_random_uuid())$q$, v_a, v_w, jsonb_build_array(tests.shipment_row('IM-PLAIN', 1))), 'CUSTOMER_INACTIVE');
  perform tests.logout();
  update public.customers set is_active = true where id = v_a;

  -- an imported shipment can be shipped and cancelled like any other ----------------------------------------
  perform tests.login_as(v_staff);
  perform public.cancel_shipment((v_res -> 'shipments' -> 2 ->> 'issue_id')::uuid, 'recipient not valid', gen_random_uuid());
  perform public.set_shipment_tracking((v_res -> 'shipments' -> 0 ->> 'issue_id')::uuid, 'FLASH', 'IMP0001', gen_random_uuid());
  perform tests.logout();
  perform tests.assert_eq(tests.onhand(v_p1, v_s1), 6, 'the cancelled shipment returned its unit');

  perform tests.assert_ledger_consistent();
  perform tests.assert_cost_consistent();
end;
$$;
