-- Phase 2 / A3: create_inbound_receipt, set_receipt_expected, receive_stock,
-- get_receipt_reconciliation, close_inbound_receipt.

create function tests.new_receipt(p_customer uuid, p_warehouse uuid, p_invoice text default 'INV-1')
returns uuid
language sql
as $$
  select (public.create_inbound_receipt(p_customer, p_warehouse, p_invoice, 'Pet Expo', null, null, gen_random_uuid()) ->> 'id')::uuid;
$$;

create function tests.recv(
  p_receipt uuid, p_product uuid, p_location uuid, p_qty integer, p_uom text default null,
  p_lot text default null, p_expiry date default null, p_key uuid default gen_random_uuid()
)
returns jsonb
language sql
as $$
  select public.receive_stock(p_receipt, p_product, p_location, p_qty, p_uom, p_lot, p_expiry, null, p_key);
$$;

-- create_inbound_receipt ---------------------------------------------------------------------------
do $$
declare
  v_a uuid := tests.make_customer();
  v_w uuid := tests.make_warehouse();
  v_staff uuid := tests.create_user('staff');
  v_admin uuid := tests.create_user('admin');
  v_cust uuid := tests.create_user('customer', v_a);
  v_inactive uuid := tests.create_user('staff');
  v_key uuid := gen_random_uuid();
  v_r jsonb;
  v_r2 jsonb;
  v_id uuid;
  v_today date := (now() at time zone 'Asia/Bangkok')::date;
begin
  perform tests.login_as(v_staff);
  v_r := public.create_inbound_receipt(v_a, v_w, '  INV-001 ', 'Pet Expo 2026', null, 'note', v_key);
  v_id := (v_r ->> 'id')::uuid;
  perform tests.assert(v_r ->> 'receipt_no' ~ '^GR-[0-9]{8}-[0-9]{4,}$', 'receipt number format');
  perform tests.logout();

  perform tests.assert(
    (select supplier_invoice_no = 'INV-001' and activity_ref = 'Pet Expo 2026' and received_date = v_today
            and status = 'open' and created_by = v_staff and customer_id = v_a and warehouse_id = v_w and note = 'note'
       from public.inbound_receipts where id = v_id),
    'receipt fields are stored (invoice trimmed, date defaults to today in Bangkok)');

  -- idempotency: same key and parameters returns the stored response, no second row
  perform tests.login_as(v_staff);
  v_r2 := public.create_inbound_receipt(v_a, v_w, '  INV-001 ', 'Pet Expo 2026', null, 'note', v_key);
  perform tests.assert_eq(v_r2, v_r, 'replay returns the same response');
  perform tests.assert_eq(
    (select count(*) from public.inbound_receipts where customer_id = v_a), 1::bigint, 'replay creates no second receipt');
  perform tests.assert_throws(
    format($q$select public.create_inbound_receipt(%L, %L, 'OTHER', null, null, null, %L)$q$, v_a, v_w, v_key),
    'IDEMPOTENCY_CONFLICT');
  perform tests.assert_throws(
    format($q$select public.create_inbound_receipt(%L, %L, null, null, null, null, null)$q$, v_a, v_w),
    'VALIDATION_FAILED');

  -- dates
  perform tests.assert_throws(
    format($q$select public.create_inbound_receipt(%L, %L, null, null, %L, null, gen_random_uuid())$q$, v_a, v_w, v_today + 1),
    'INVALID_DATE');
  v_r := public.create_inbound_receipt(v_a, v_w, null, null, v_today - 5, null, gen_random_uuid());
  perform tests.logout();
  perform tests.assert_eq(
    (select received_date from public.inbound_receipts where id = (v_r ->> 'id')::uuid), v_today - 5, 'a past date is accepted');

  -- validation and state
  perform tests.login_as(v_staff);
  perform tests.assert_throws(
    format($q$select public.create_inbound_receipt(%L, %L, %L, null, null, null, gen_random_uuid())$q$, v_a, v_w, repeat('x', 101)),
    'VALIDATION_FAILED');
  perform tests.assert_throws(
    format($q$select public.create_inbound_receipt(%L, %L, null, %L, null, null, gen_random_uuid())$q$, v_a, v_w, repeat('x', 201)),
    'VALIDATION_FAILED');
  perform tests.assert_throws(
    format($q$select public.create_inbound_receipt(gen_random_uuid(), %L, null, null, null, null, gen_random_uuid())$q$, v_w),
    'NOT_FOUND');
  perform tests.assert_throws(
    format($q$select public.create_inbound_receipt(%L, gen_random_uuid(), null, null, null, null, gen_random_uuid())$q$, v_a),
    'NOT_FOUND');
  perform tests.logout();
  update public.customers set is_active = false where id = v_a;
  perform tests.login_as(v_staff);
  perform tests.assert_throws(
    format($q$select public.create_inbound_receipt(%L, %L, null, null, null, null, gen_random_uuid())$q$, v_a, v_w),
    'CUSTOMER_INACTIVE');
  perform tests.logout();
  update public.customers set is_active = true where id = v_a;
  update public.warehouses set is_active = false where id = v_w;
  perform tests.login_as(v_staff);
  perform tests.assert_throws(
    format($q$select public.create_inbound_receipt(%L, %L, null, null, null, null, gen_random_uuid())$q$, v_a, v_w),
    'WAREHOUSE_INACTIVE');
  perform tests.logout();
  update public.warehouses set is_active = true where id = v_w;

  -- authorization
  perform tests.login_as(v_admin, 'aal1');
  perform tests.assert(tests.new_receipt(v_a, v_w) is not null, 'an admin (any aal) works as staff');
  perform tests.logout();
  perform tests.login_as(v_cust);
  perform tests.assert_throws(format('select tests.new_receipt(%L, %L)', v_a, v_w), 'FORBIDDEN');
  perform tests.logout();
  update public.profiles set is_active = false where id = v_inactive;
  perform tests.login_as(v_inactive);
  perform tests.assert_throws(format('select tests.new_receipt(%L, %L)', v_a, v_w), 'FORBIDDEN');
  perform tests.logout();
  perform tests.login_anon();
  perform tests.assert_throws(format('select tests.new_receipt(%L, %L)', v_a, v_w), 'permission denied for function create_inbound_receipt');
  perform tests.logout();
end;
$$;

-- Concurrent-safe numbering (sequential here): numbers are unique and increasing --------------------
do $$
declare
  v_a uuid := tests.make_customer();
  v_w uuid := tests.make_warehouse();
  v_staff uuid := tests.create_user('staff');
  v_i integer;
begin
  perform tests.login_as(v_staff);
  for v_i in 1..5 loop
    perform tests.new_receipt(v_a, v_w);
  end loop;
  perform tests.logout();
  perform tests.assert_eq(
    (select count(distinct receipt_no) from public.inbound_receipts where customer_id = v_a), 5::bigint, 'five distinct numbers');
end;
$$;

-- set_receipt_expected -----------------------------------------------------------------------------
do $$
declare
  v_a uuid := tests.make_customer();
  v_b uuid := tests.make_customer();
  v_w uuid := tests.make_warehouse();
  v_loc uuid := tests.make_location(v_w);
  v_p1 uuid := tests.make_product(v_a, 'EXP-1');
  v_p2 uuid := tests.make_product(v_a, 'EXP-2');
  v_pb uuid := tests.make_product(v_b, 'EXP-B');
  v_staff uuid := tests.create_user('staff');
  v_cust uuid := tests.create_user('customer', v_a);
  v_r uuid;
  v_key uuid := gen_random_uuid();
  v_res jsonb;
  v_lines jsonb;
begin
  perform tests.set_tracking(v_p1, false, false, false);
  perform tests.set_tracking(v_p2, true, true, false);
  perform tests.add_pack(v_p1, 'CS', 24);

  perform tests.login_as(v_staff);
  v_r := tests.new_receipt(v_a, v_w);
  v_lines := '[{"sku": "EXP-1", "qty": 2, "uom": "CS"}, {"sku": "EXP-2", "qty": 50, "lot_no": "A1", "expiry_date": "2027-01-31"}]'::jsonb;
  v_res := public.set_receipt_expected(v_r, v_lines, v_key);
  perform tests.assert_eq((v_res ->> 'lines')::integer, 2, 'two lines stored');
  perform tests.assert_eq(public.set_receipt_expected(v_r, v_lines, v_key), v_res, 'replay returns the same response');
  perform tests.assert_throws(format('select public.set_receipt_expected(%L, ''[]''::jsonb, %L)', v_r, v_key), 'IDEMPOTENCY_CONFLICT');
  perform tests.logout();

  perform tests.assert_eq(
    (select expected_qty from public.inbound_receipt_expected where receipt_id = v_r and product_id = v_p1), 48, '2 CS is stored as 48 EA');
  perform tests.assert(
    (select lot_no = 'A1' and expiry_date = '2027-01-31' from public.inbound_receipt_expected where receipt_id = v_r and product_id = v_p2),
    'lot and BBD are stored');

  -- replacing the list replaces every line; an empty list clears it
  perform tests.login_as(v_staff);
  perform public.set_receipt_expected(v_r, '[{"sku": "EXP-1", "qty": 7}]'::jsonb, gen_random_uuid());
  perform tests.assert_eq((select count(*) from public.inbound_receipt_expected where receipt_id = v_r), 1::bigint, 'the list was replaced');

  -- errors carry row numbers and nothing is changed (all or nothing)
  perform tests.assert_eq(
    tests.error_detail(format($q$select public.set_receipt_expected(%L, '[{"sku": "EXP-1", "qty": 1}, {"sku": "NOPE", "qty": 1}]'::jsonb, gen_random_uuid())$q$, v_r)),
    'row 2: NOPE', 'PRODUCT_NOT_FOUND detail has the row number');
  perform tests.assert_throws(
    format($q$select public.set_receipt_expected(%L, '[{"sku": "NOPE", "qty": 1}]'::jsonb, gen_random_uuid())$q$, v_r), 'PRODUCT_NOT_FOUND');
  perform tests.assert_throws(
    format($q$select public.set_receipt_expected(%L, '[{"sku": "EXP-B", "qty": 1}]'::jsonb, gen_random_uuid())$q$, v_r), 'PRODUCT_NOT_FOUND');
  perform tests.assert_eq((select count(*) from public.inbound_receipt_expected where receipt_id = v_r), 1::bigint, 'a failed replacement leaves the old list');
  perform tests.assert_throws(
    format($q$select public.set_receipt_expected(%L, '[{"sku": "EXP-1", "qty": 0}]'::jsonb, gen_random_uuid())$q$, v_r), 'INVALID_QUANTITY');
  perform tests.assert_throws(
    format($q$select public.set_receipt_expected(%L, '[{"sku": "EXP-1", "qty": "x"}]'::jsonb, gen_random_uuid())$q$, v_r), 'VALIDATION_FAILED');
  perform tests.assert_throws(
    format($q$select public.set_receipt_expected(%L, '[{"qty": 1}]'::jsonb, gen_random_uuid())$q$, v_r), 'VALIDATION_FAILED');
  perform tests.assert_throws(
    format($q$select public.set_receipt_expected(%L, '[{"sku": "EXP-1", "qty": 1, "expiry_date": "31/01/2027"}]'::jsonb, gen_random_uuid())$q$, v_r), 'VALIDATION_FAILED');
  perform tests.assert_throws(
    format($q$select public.set_receipt_expected(%L, '[{"sku": "EXP-1", "qty": 1, "expiry_date": "2027-02-31"}]'::jsonb, gen_random_uuid())$q$, v_r), 'VALIDATION_FAILED');
  perform tests.assert_throws(
    format($q$select public.set_receipt_expected(%L, '[{"sku": "EXP-1", "qty": 1, "uom": "PK"}]'::jsonb, gen_random_uuid())$q$, v_r), 'UOM_NOT_FOUND');
  perform tests.assert_throws(
    format($q$select public.set_receipt_expected(%L, '[{"sku": "EXP-1", "qty": 1, "lot_no": "L"}]'::jsonb, gen_random_uuid())$q$, v_r), 'LOT_NOT_ALLOWED');
  perform tests.assert_throws(
    format($q$select public.set_receipt_expected(%L, '[{"sku": "EXP-2", "qty": 1, "lot_no": "L"}, {"sku": "EXP-2", "qty": 2, "lot_no": "L"}]'::jsonb, gen_random_uuid())$q$, v_r), 'VALIDATION_FAILED');
  perform tests.assert_throws(
    format($q$select public.set_receipt_expected(%L, '"x"'::jsonb, gen_random_uuid())$q$, v_r), 'VALIDATION_FAILED');
  perform tests.assert_throws(
    format($q$select public.set_receipt_expected(%L, %L::jsonb, gen_random_uuid())$q$, v_r,
           (select jsonb_agg(jsonb_build_object('sku', 'EXP-1', 'qty', 1, 'lot_no', null)) from generate_series(1, 2001))),
    'VALIDATION_FAILED');
  perform tests.assert_throws(
    format($q$select public.set_receipt_expected(gen_random_uuid(), '[]'::jsonb, gen_random_uuid())$q$), 'NOT_FOUND');

  -- 2000 lines are fine (one product, different lots would need a lot product: use EXP-2 lots)
  perform public.set_receipt_expected(v_r,
    (select jsonb_agg(jsonb_build_object('sku', 'EXP-2', 'qty', 1, 'lot_no', 'LOT' || g)) from generate_series(1, 2000) g),
    gen_random_uuid());
  perform tests.assert_eq((select count(*) from public.inbound_receipt_expected where receipt_id = v_r), 2000::bigint, '2000 lines are accepted');
  perform public.set_receipt_expected(v_r, '[{"sku": "EXP-1", "qty": 1}]'::jsonb, gen_random_uuid());

  -- the receipt must be untouched: once something was received the list is frozen
  perform tests.recv(v_r, v_p1, v_loc, 1);
  perform tests.assert_throws(
    format($q$select public.set_receipt_expected(%L, '[{"sku": "EXP-1", "qty": 5}]'::jsonb, gen_random_uuid())$q$, v_r), 'RECEIPT_STARTED');
  perform tests.logout();

  -- closed receipt
  update public.inbound_receipts set status = 'closed', closed_at = now() where id = v_r;
  perform tests.login_as(v_staff);
  perform tests.assert_throws(
    format($q$select public.set_receipt_expected(%L, '[{"sku": "EXP-1", "qty": 5}]'::jsonb, gen_random_uuid())$q$, v_r), 'RECEIPT_CLOSED');
  perform tests.logout();

  -- authorization
  perform tests.login_as(v_cust);
  perform tests.assert_throws(format($q$select public.set_receipt_expected(%L, '[]'::jsonb, gen_random_uuid())$q$, v_r), 'FORBIDDEN');
  perform tests.logout();
  perform tests.login_anon();
  perform tests.assert_throws(format($q$select public.set_receipt_expected(%L, '[]'::jsonb, gen_random_uuid())$q$, v_r), 'permission denied for function set_receipt_expected');
  perform tests.logout();

  perform tests.assert_ledger_consistent();
  perform tests.assert_cost_consistent();
end;
$$;

-- receive_stock ------------------------------------------------------------------------------------
do $$
declare
  v_a uuid := tests.make_customer();
  v_b uuid := tests.make_customer();
  v_w uuid := tests.make_warehouse();
  v_w2 uuid := tests.make_warehouse();
  v_loc uuid := tests.make_location(v_w, 'R-S1');
  v_recv uuid := tests.special_location(v_w, 'receiving');
  v_dmg uuid := tests.special_location(v_w, 'damaged');
  v_loc_w2 uuid := tests.make_location(v_w2);
  v_loc_off uuid := tests.make_location(v_w, 'R-OFF');
  v_p uuid := tests.make_product(v_a, 'RCV-1');
  v_plot uuid := tests.make_product(v_a, 'RCV-LOT');
  v_pnolot_exp uuid := tests.make_product(v_a, 'RCV-LOTONLY');
  v_pb uuid := tests.make_product(v_b, 'RCV-B');
  v_staff uuid := tests.create_user('staff');
  v_cust uuid := tests.create_user('customer', v_a);
  v_r uuid;
  v_closed uuid;
  v_res jsonb;
  v_res2 jsonb;
  v_key uuid := gen_random_uuid();
  v_lot uuid;
begin
  perform tests.set_tracking(v_p, false, false, false);
  perform tests.set_tracking(v_plot, true, true, false);
  perform tests.set_tracking(v_pnolot_exp, true, false, false);
  perform tests.set_tracking(v_pb, false, false, false);
  perform tests.add_pack(v_p, 'CS', 24);
  update public.locations set is_active = false where id = v_loc_off;

  perform tests.login_as(v_staff);
  v_r := tests.new_receipt(v_a, v_w);
  v_closed := tests.new_receipt(v_a, v_w);
  perform tests.logout();
  -- a closed receipt (one line was received before closing)
  perform tests.login_as(v_staff);
  perform tests.recv(v_closed, v_p, v_recv, 1);
  perform tests.logout();
  update public.inbound_receipts set status = 'closed', closed_at = now() where id = v_closed;

  perform tests.login_as(v_staff);
  -- 3 CS of a 24-per-case product = +72 EA, with the entered quantity recorded
  v_res := public.receive_stock(v_r, v_p, v_loc, 3, 'CS', null, null, 'pallet 1', v_key);
  perform tests.assert_eq((v_res ->> 'qty_ea')::integer, 72, 'response qty in EA');
  perform tests.assert_eq((v_res ->> 'balance_after')::integer, 72, 'response balance');
  perform tests.assert_eq(public.receive_stock(v_r, v_p, v_loc, 3, 'CS', null, null, 'pallet 1', v_key), v_res, 'replay returns the stored response');
  perform tests.assert_throws(format($q$select public.receive_stock(%L, %L, %L, 4, 'CS', null, null, 'pallet 1', %L)$q$, v_r, v_p, v_loc, v_key), 'IDEMPOTENCY_CONFLICT');
  perform tests.logout();

  perform tests.assert_eq((select count(*) from public.stock_movements where reference_id = v_r), 1::bigint, 'the replay created no second movement');
  perform tests.assert(
    (select qty_change = 72 and entered_uom = 'CS' and entered_qty = 3 and movement_type = 'receive'
            and reference_type = 'inbound_receipt' and reason = 'pallet 1' and actor_id = v_staff and balance_after = 72
       from public.stock_movements where reference_id = v_r),
    'ledger row: +72 EA, entered CS x 3, receipt reference, actor, note');

  perform tests.login_as(v_staff);
  -- base unit: no entered fields
  perform tests.recv(v_r, v_p, v_loc, 5, 'EA');
  perform tests.recv(v_r, v_p, v_loc, 5);
  perform tests.logout();
  perform tests.assert_eq(
    (select count(*) from public.stock_movements where reference_id = v_r and entered_uom is null), 2::bigint, 'EA entries have no entered_uom');
  perform tests.assert_eq((select on_hand from public.stock_levels where product_id = v_p and location_id = v_loc), 82, 'stock level after three lines');

  perform tests.login_as(v_staff);
  -- the RECEIVING location works too; a product that is not in the expected list is allowed
  perform tests.recv(v_r, v_p, v_recv, 1);

  -- receipt checks
  perform tests.assert_throws(format('select tests.recv(%L, %L, %L, 1)', v_closed, v_p, v_loc), 'RECEIPT_CLOSED');
  perform tests.assert_throws(format('select tests.recv(gen_random_uuid(), %L, %L, 1)', v_p, v_loc), 'NOT_FOUND');
  perform tests.assert_throws(format('select tests.recv(%L, %L, %L, 1)', v_r, v_pb, v_loc), 'WRONG_CUSTOMER');
  perform tests.assert_throws(format('select tests.recv(%L, %L, %L, 1)', v_r, v_p, v_loc_w2), 'WRONG_WAREHOUSE');
  perform tests.assert_throws(format('select tests.recv(%L, %L, %L, 1)', v_r, v_p, v_dmg), 'INVALID_LOCATION_KIND');
  perform tests.assert_throws(format('select tests.recv(%L, %L, %L, 1)', v_r, v_p, v_loc_off), 'LOCATION_INACTIVE');
  perform tests.assert_throws(format('select tests.recv(%L, %L, gen_random_uuid(), 1)', v_r, v_p), 'NOT_FOUND');
  perform tests.assert_throws(format('select tests.recv(%L, gen_random_uuid(), %L, 1)', v_r, v_loc), 'NOT_FOUND');
  perform tests.assert_throws(format('select tests.recv(%L, %L, %L, 1, ''PK'')', v_r, v_p, v_loc), 'UOM_NOT_FOUND');
  perform tests.assert_throws(format('select tests.recv(%L, %L, %L, 0)', v_r, v_p, v_loc), 'INVALID_QUANTITY');
  perform tests.assert_throws(format('select tests.recv(%L, %L, %L, 1000001)', v_r, v_p, v_loc), 'INVALID_QUANTITY');
  perform tests.assert_throws(format($q$select public.receive_stock(%L, %L, %L, 1, null, null, null, null, null)$q$, v_r, v_p, v_loc), 'VALIDATION_FAILED');
  perform tests.logout();
  update public.products set is_active = false where id = v_p;
  perform tests.login_as(v_staff);
  perform tests.assert_throws(format('select tests.recv(%L, %L, %L, 1)', v_r, v_p, v_loc), 'PRODUCT_INACTIVE');
  perform tests.logout();
  update public.products set is_active = true where id = v_p;

  -- lot rules
  perform tests.login_as(v_staff);
  perform tests.assert_throws(format('select tests.recv(%L, %L, %L, 1, null, ''LOT-X'')', v_r, v_p, v_loc), 'LOT_NOT_ALLOWED');
  perform tests.assert_throws(format('select tests.recv(%L, %L, %L, 1, null, null, ''2027-01-01'')', v_r, v_p, v_loc), 'LOT_NOT_ALLOWED');
  perform tests.assert_throws(format('select tests.recv(%L, %L, %L, 1)', v_r, v_plot, v_loc), 'LOT_REQUIRED');
  perform tests.assert_throws(format('select tests.recv(%L, %L, %L, 1, null, ''  '')', v_r, v_plot, v_loc), 'LOT_REQUIRED');
  perform tests.assert_throws(format('select tests.recv(%L, %L, %L, 1, null, ''L1'')', v_r, v_plot, v_loc), 'EXPIRY_REQUIRED');
  perform tests.assert_throws(format('select tests.recv(%L, %L, %L, 1, null, %L)', v_r, v_plot, v_loc, repeat('x', 65)), 'VALIDATION_FAILED');

  v_res := tests.recv(v_r, v_plot, v_loc, 10, null, 'L1', '2027-06-30');
  v_lot := (v_res ->> 'lot_id')::uuid;
  perform tests.assert(v_lot is not null, 'the lot is created on first receipt');
  v_res2 := tests.recv(v_r, v_plot, v_loc, 5, null, ' L1 ', '2027-06-30');
  perform tests.assert_eq((v_res2 ->> 'lot_id')::uuid, v_lot, 'the same lot number reuses the lot');
  perform tests.assert_eq((v_res2 ->> 'balance_after')::integer, 15, 'lot balance accumulates');
  perform tests.assert_throws(format('select tests.recv(%L, %L, %L, 1, null, ''L1'', ''2027-07-01'')', v_r, v_plot, v_loc), 'LOT_EXPIRY_MISMATCH');
  -- an already expired lot can be received (stock that arrives late is still stock)
  perform tests.recv(v_r, v_plot, v_loc, 2, null, 'OLD', '2026-01-01');
  -- a lot-tracked product without expiry tracking needs a lot, and may omit the date
  perform tests.recv(v_r, v_pnolot_exp, v_loc, 2, null, 'N1');
  perform tests.assert_throws(format('select tests.recv(%L, %L, %L, 1)', v_r, v_pnolot_exp, v_loc), 'LOT_REQUIRED');
  perform tests.logout();
  perform tests.assert_eq((select count(*) from public.lots where product_id = v_plot), 2::bigint, 'two lots exist');

  -- authorization
  perform tests.login_as(v_cust);
  perform tests.assert_throws(format('select tests.recv(%L, %L, %L, 1)', v_r, v_p, v_loc), 'FORBIDDEN');
  perform tests.logout();
  perform tests.login_anon();
  perform tests.assert_throws(format('select tests.recv(%L, %L, %L, 1)', v_r, v_p, v_loc), 'permission denied for function receive_stock');
  perform tests.logout();

  perform tests.assert_ledger_consistent();
  perform tests.assert_cost_consistent();
end;
$$;

-- Reconciliation and close_inbound_receipt ---------------------------------------------------------
do $$
declare
  v_a uuid := tests.make_customer();
  v_w uuid := tests.make_warehouse();
  v_loc uuid := tests.make_location(v_w);
  v_p1 uuid := tests.make_product(v_a, 'REC-OK');
  v_p2 uuid := tests.make_product(v_a, 'REC-SHORT');
  v_p3 uuid := tests.make_product(v_a, 'REC-OVER');
  v_p4 uuid := tests.make_product(v_a, 'REC-BBD');
  v_p5 uuid := tests.make_product(v_a, 'REC-EXTRA');
  v_p6 uuid := tests.make_product(v_a, 'REC-PRODLEVEL');
  v_p7 uuid := tests.make_product(v_a, 'REC-NOTRECEIVED');
  v_staff uuid := tests.create_user('staff');
  v_cust uuid := tests.create_user('customer', v_a);
  v_r uuid;
  v_r2 uuid;
  v_r3 uuid;
  v_res jsonb;
  v_status text;
begin
  perform tests.set_tracking(v_p1, false, false, false);
  perform tests.set_tracking(v_p2, true, true, false);
  perform tests.set_tracking(v_p3, false, false, false);
  perform tests.set_tracking(v_p4, true, true, false);
  perform tests.set_tracking(v_p5, false, false, false);
  perform tests.set_tracking(v_p6, true, true, false);
  perform tests.set_tracking(v_p7, false, false, false);
  perform tests.add_pack(v_p1, 'CS', 24);

  perform tests.login_as(v_staff);
  v_r := tests.new_receipt(v_a, v_w);
  perform public.set_receipt_expected(v_r, jsonb_build_array(
    jsonb_build_object('sku', 'REC-OK', 'qty', 2, 'uom', 'CS'),
    jsonb_build_object('sku', 'REC-SHORT', 'qty', 100, 'lot_no', 'A1', 'expiry_date', '2027-01-01'),
    jsonb_build_object('sku', 'REC-OVER', 'qty', 10),
    jsonb_build_object('sku', 'REC-BBD', 'qty', 5, 'lot_no', 'B1', 'expiry_date', '2027-03-01'),
    jsonb_build_object('sku', 'REC-PRODLEVEL', 'qty', 20),
    jsonb_build_object('sku', 'REC-NOTRECEIVED', 'qty', 4)
  ), gen_random_uuid());

  -- nothing received yet: closing is refused
  perform tests.assert_throws(format($q$select public.close_inbound_receipt(%L, 'a note here', gen_random_uuid())$q$, v_r), 'RECEIPT_EMPTY');

  perform tests.recv(v_r, v_p1, v_loc, 2, 'CS');
  perform tests.recv(v_r, v_p2, v_loc, 60, null, 'A1', '2027-01-01');
  perform tests.recv(v_r, v_p3, v_loc, 15);
  perform tests.recv(v_r, v_p4, v_loc, 5, null, 'B1', '2027-04-01');
  perform tests.recv(v_r, v_p5, v_loc, 3);
  -- product-level expectation (no lot) is met by two lots together
  perform tests.recv(v_r, v_p6, v_loc, 12, null, 'X', '2027-05-01');
  perform tests.recv(v_r, v_p6, v_loc, 8, null, 'Y', '2027-05-02');
  perform tests.logout();

  perform tests.login_as(v_staff);
  foreach v_status in array array['REC-OK:ok', 'REC-SHORT:short', 'REC-OVER:over', 'REC-BBD:bbd_mismatch', 'REC-EXTRA:unexpected', 'REC-NOTRECEIVED:short'] loop
    perform tests.assert_eq(
      (select r.status from public.get_receipt_reconciliation(v_r) r where r.sku = split_part(v_status, ':', 1) limit 1),
      split_part(v_status, ':', 2), 'status of ' || split_part(v_status, ':', 1));
  end loop;
  perform tests.assert_eq((select r.status from public.get_receipt_reconciliation(v_r) r where r.sku = 'REC-PRODLEVEL' and r.expected_qty is not null), 'ok'::text, 'two lots meet a product-level expectation');
  perform tests.assert_eq((select count(*) from public.get_receipt_reconciliation(v_r) r where r.sku = 'REC-PRODLEVEL'), 1::bigint, 'one row for the product-level expectation');
  perform tests.assert(
    (select r.expected_qty = 48 and r.received_qty = 48 and r.difference = 0 from public.get_receipt_reconciliation(v_r) r where r.sku = 'REC-OK'),
    'expected and received are in EA');
  perform tests.assert(
    (select r.expected_qty = 100 and r.received_qty = 60 and r.difference = -40 from public.get_receipt_reconciliation(v_r) r where r.sku = 'REC-SHORT'),
    'short: difference is negative');
  perform tests.assert(
    (select r.expected_qty = 10 and r.received_qty = 15 and r.difference = 5 from public.get_receipt_reconciliation(v_r) r where r.sku = 'REC-OVER'),
    'over: difference is positive');
  perform tests.assert(
    (select r.expected_expiry = '2027-03-01' and r.received_expiry = '2027-04-01' from public.get_receipt_reconciliation(v_r) r where r.sku = 'REC-BBD'),
    'bbd mismatch shows both dates');
  perform tests.assert(
    (select r.expected_qty is null and r.received_qty = 3 from public.get_receipt_reconciliation(v_r) r where r.sku = 'REC-EXTRA'),
    'unexpected rows have no expected quantity');
  perform tests.logout();

  -- the reconciliation is staff-only
  perform tests.login_as(v_cust);
  perform tests.assert_throws(format('select * from public.get_receipt_reconciliation(%L)', v_r), 'FORBIDDEN');
  perform tests.logout();
  perform tests.login_anon();
  perform tests.assert_throws(format('select * from public.get_receipt_reconciliation(%L)', v_r), 'permission denied for function get_receipt_reconciliation');
  perform tests.logout();

  -- closing with differences needs a note of at least 5 characters
  perform tests.login_as(v_staff);
  perform tests.assert_throws(format('select public.close_inbound_receipt(%L, null, gen_random_uuid())', v_r), 'DISCREPANCY_NOTE_REQUIRED');
  perform tests.assert_throws(format($q$select public.close_inbound_receipt(%L, '    ', gen_random_uuid())$q$, v_r), 'DISCREPANCY_NOTE_REQUIRED');
  perform tests.assert_throws(format($q$select public.close_inbound_receipt(%L, 'abcd', gen_random_uuid())$q$, v_r), 'DISCREPANCY_NOTE_REQUIRED');
  perform tests.assert_throws(format($q$select public.close_inbound_receipt(%L, %L, gen_random_uuid())$q$, v_r, repeat('x', 1001)), 'VALIDATION_FAILED');
  v_res := public.close_inbound_receipt(v_r, ' short 40 pcs, damaged pallet ', '11111111-1111-1111-1111-111111111111');
  perform tests.assert_eq((v_res ->> 'differences')::boolean, true, 'the response says there were differences');
  perform tests.assert_eq(public.close_inbound_receipt(v_r, ' short 40 pcs, damaged pallet ', '11111111-1111-1111-1111-111111111111'), v_res, 'replay returns the stored response');
  perform tests.assert_throws(format($q$select public.close_inbound_receipt(%L, 'another note', gen_random_uuid())$q$, v_r), 'RECEIPT_CLOSED');
  perform tests.assert_throws(format('select tests.recv(%L, %L, %L, 1)', v_r, v_p1, v_loc), 'RECEIPT_CLOSED');
  perform tests.assert_throws($q$select public.close_inbound_receipt(gen_random_uuid(), 'a note here', gen_random_uuid())$q$, 'NOT_FOUND');
  perform tests.logout();
  perform tests.assert(
    (select status = 'closed' and discrepancy_note = 'short 40 pcs, damaged pallet' and closed_by = v_staff and closed_at is not null
       from public.inbound_receipts where id = v_r),
    'the receipt is closed with the trimmed note, closer and time');

  -- all lines match: closes without a note
  perform tests.login_as(v_staff);
  v_r2 := tests.new_receipt(v_a, v_w);
  perform public.set_receipt_expected(v_r2, '[{"sku": "REC-OK", "qty": 2, "uom": "CS"}]'::jsonb, gen_random_uuid());
  perform tests.recv(v_r2, v_p1, v_loc, 48);
  v_res := public.close_inbound_receipt(v_r2, null, gen_random_uuid());
  perform tests.assert_eq((v_res ->> 'differences')::boolean, false, 'no differences');
  perform tests.logout();
  perform tests.assert((select discrepancy_note is null from public.inbound_receipts where id = v_r2), 'no note was needed');

  -- a receipt without an expected list closes without a note
  perform tests.login_as(v_staff);
  v_r3 := tests.new_receipt(v_a, v_w);
  perform tests.recv(v_r3, v_p5, v_loc, 7);
  perform tests.assert_eq((select r.status from public.get_receipt_reconciliation(v_r3) r limit 1), 'ok'::text, 'without an expected list the rows are ok');
  perform public.close_inbound_receipt(v_r3, null, gen_random_uuid());
  perform tests.logout();

  -- a BBD difference alone needs a note
  perform tests.login_as(v_staff);
  v_r2 := tests.new_receipt(v_a, v_w);
  perform public.set_receipt_expected(v_r2, '[{"sku": "REC-BBD", "qty": 5, "lot_no": "B9", "expiry_date": "2027-03-01"}]'::jsonb, gen_random_uuid());
  perform tests.recv(v_r2, v_p4, v_loc, 5, null, 'B9', '2027-03-15');
  perform tests.assert_throws(format('select public.close_inbound_receipt(%L, null, gen_random_uuid())', v_r2), 'DISCREPANCY_NOTE_REQUIRED');
  perform public.close_inbound_receipt(v_r2, 'BBD differs from invoice', gen_random_uuid());
  perform tests.logout();

  -- authorization of close
  perform tests.login_as(v_staff);
  v_r2 := tests.new_receipt(v_a, v_w);
  perform tests.recv(v_r2, v_p5, v_loc, 1);
  perform tests.logout();
  perform tests.login_as(v_cust);
  perform tests.assert_throws(format('select public.close_inbound_receipt(%L, null, gen_random_uuid())', v_r2), 'FORBIDDEN');
  perform tests.logout();
  perform tests.login_anon();
  perform tests.assert_throws(format('select public.close_inbound_receipt(%L, null, gen_random_uuid())', v_r2), 'permission denied for function close_inbound_receipt');
  perform tests.logout();

  perform tests.assert_ledger_consistent();
  perform tests.assert_cost_consistent();
end;
$$;
