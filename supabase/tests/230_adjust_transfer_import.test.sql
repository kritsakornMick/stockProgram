-- Phase 2 / A3: adjust_stock, transfer_stock, import_stock.

create function tests.adjust(
  p_product uuid, p_location uuid, p_lot uuid, p_qty integer, p_code text default 'count_mismatch',
  p_note text default null, p_key uuid default gen_random_uuid()
)
returns jsonb
language sql
as $$
  select public.adjust_stock(p_product, p_location, p_lot, p_qty, p_code, p_note, p_key);
$$;

create function tests.transfer(
  p_product uuid, p_lot uuid, p_from uuid, p_to uuid, p_qty integer, p_key uuid default gen_random_uuid()
)
returns jsonb
language sql
as $$
  select public.transfer_stock(p_product, p_lot, p_from, p_to, p_qty, p_key);
$$;

-- adjust_stock -------------------------------------------------------------------------------------
do $$
declare
  v_c uuid := tests.make_customer();
  v_w uuid := tests.make_warehouse();
  v_s1 uuid := tests.make_location(v_w, 'AD-S1');
  v_off uuid := tests.make_location(v_w, 'AD-OFF');
  v_dmg uuid := tests.special_location(v_w, 'damaged');
  v_p uuid := tests.make_product(v_c, 'ADJ-1');
  v_plot uuid := tests.make_product(v_c, 'ADJ-LOT');
  v_pother uuid := tests.make_product(v_c, 'ADJ-OTHERLOT');
  v_lot uuid;
  v_lother uuid;
  v_staff uuid := tests.create_user('staff');
  v_admin uuid := tests.create_user('admin');
  v_cust uuid := tests.create_user('customer', v_c);
  v_res jsonb;
  v_key uuid := gen_random_uuid();
begin
  perform tests.set_tracking(v_p, false, false, false);
  perform tests.set_tracking(v_plot, true, false, false);
  perform tests.set_tracking(v_pother, true, false, false);
  insert into public.lots (product_id, lot_no) values (v_plot, 'L1') returning id into v_lot;
  insert into public.lots (product_id, lot_no) values (v_pother, 'L1') returning id into v_lother;
  perform tests.seed_movement(v_p, v_s1, null, 50);
  perform tests.seed_movement(v_plot, v_s1, v_lot, 20);
  update public.locations set is_active = false where id = v_off;

  perform tests.login_as(v_staff);
  v_res := public.adjust_stock(v_p, v_s1, null, -3, 'lost', '  missing after count ', v_key);
  perform tests.assert_eq((v_res ->> 'balance_after')::integer, 47, 'balance after a loss');
  perform tests.assert_eq(public.adjust_stock(v_p, v_s1, null, -3, 'lost', '  missing after count ', v_key), v_res, 'replay returns the stored response');
  perform tests.assert_throws(format($q$select public.adjust_stock(%L, %L, null, -4, 'lost', 'missing after count', %L)$q$, v_p, v_s1, v_key), 'IDEMPOTENCY_CONFLICT');
  perform tests.logout();
  perform tests.assert_eq((select count(*) from public.stock_movements where product_id = v_p and movement_type = 'adjust'), 1::bigint, 'the replay created no second movement');
  perform tests.assert(
    (select qty_change = -3 and reason = 'lost: missing after count' and reference_type = 'adjustment' and reference_id is not null
            and actor_id = v_staff and balance_after = 47
       from public.stock_movements where product_id = v_p and movement_type = 'adjust'),
    'ledger row holds reason code and note, reference and actor');

  perform tests.login_as(v_staff);
  -- reason codes
  perform tests.assert_eq((tests.adjust(v_p, v_s1, null, 2, 'found') ->> 'balance_after')::integer, 49, 'found adds stock');
  perform tests.assert_eq((tests.adjust(v_p, v_s1, null, -1, 'count_mismatch') ->> 'balance_after')::integer, 48, 'no note is needed for count_mismatch');
  perform tests.assert_throws(format('select tests.adjust(%L, %L, null, -1, ''other'')', v_p, v_s1), 'REASON_REQUIRED');
  perform tests.assert_throws(format('select tests.adjust(%L, %L, null, -1, ''other'', ''abcd'')', v_p, v_s1), 'REASON_REQUIRED');
  perform tests.assert_throws(format('select tests.adjust(%L, %L, null, -1, ''other'', ''     '')', v_p, v_s1), 'REASON_REQUIRED');
  perform tests.assert_eq((tests.adjust(v_p, v_s1, null, -1, 'other', 'forklift incident') ->> 'balance_after')::integer, 47, 'other with a note works');
  perform tests.assert_throws(format('select tests.adjust(%L, %L, null, -1, ''because'')', v_p, v_s1), 'VALIDATION_FAILED');
  perform tests.assert_throws(format('select tests.adjust(%L, %L, null, -1, null)', v_p, v_s1), 'VALIDATION_FAILED');
  perform tests.assert_throws(format('select tests.adjust(%L, %L, null, -1, ''lost'', %L)', v_p, v_s1, repeat('x', 501)), 'VALIDATION_FAILED');
  perform tests.assert_throws(format('select tests.adjust(%L, %L, null, 0)', v_p, v_s1), 'INVALID_QUANTITY');
  perform tests.assert_throws(format($q$select public.adjust_stock(%L, %L, null, null, 'lost', null, gen_random_uuid())$q$, v_p, v_s1), 'INVALID_QUANTITY');
  perform tests.assert_throws(format($q$select public.adjust_stock(%L, %L, null, -1, 'lost', null, null)$q$, v_p, v_s1), 'VALIDATION_FAILED');

  -- threshold: default 10; larger changes need an admin with aal2
  perform tests.assert_eq((tests.adjust(v_p, v_s1, null, 10, 'found') ->> 'balance_after')::integer, 57, 'exactly the threshold is allowed for staff');
  perform tests.assert_throws(format('select tests.adjust(%L, %L, null, 11, ''found'')', v_p, v_s1), 'ADJUSTMENT_REQUIRES_ADMIN');
  perform tests.assert_throws(format('select tests.adjust(%L, %L, null, -11, ''lost'')', v_p, v_s1), 'ADJUSTMENT_REQUIRES_ADMIN');
  perform tests.logout();
  perform tests.login_as(v_admin, 'aal1');
  perform tests.assert_throws(format('select tests.adjust(%L, %L, null, 11, ''found'')', v_p, v_s1), 'ADJUSTMENT_REQUIRES_ADMIN');
  perform tests.logout();
  perform tests.login_as(v_admin, 'aal2');
  perform tests.assert_eq((tests.adjust(v_p, v_s1, null, 11, 'found') ->> 'balance_after')::integer, 68, 'admin aal2 may adjust above the threshold');
  perform tests.assert_throws(format('select tests.adjust(%L, %L, null, -1000, ''lost'')', v_p, v_s1), 'INSUFFICIENT_STOCK');
  perform tests.logout();
  update public.app_settings set value = '2' where key = 'adjust_admin_threshold';
  perform tests.login_as(v_staff);
  perform tests.assert_throws(format('select tests.adjust(%L, %L, null, 3, ''found'')', v_p, v_s1), 'ADJUSTMENT_REQUIRES_ADMIN');
  perform tests.assert_eq((tests.adjust(v_p, v_s1, null, 2, 'found') ->> 'balance_after')::integer, 70, 'the threshold setting is respected');
  perform tests.logout();
  update public.app_settings set value = '10' where key = 'adjust_admin_threshold';

  -- damaged: a negative adjustment also moves the units into the DAMAGED location
  perform tests.login_as(v_staff);
  v_res := tests.adjust(v_p, v_s1, null, -4, 'damaged', 'crushed cartons');
  perform tests.assert(v_res ->> 'damaged_movement_id' is not null, 'a second movement is made');
  perform tests.logout();
  perform tests.assert_eq((select on_hand from public.stock_levels where product_id = v_p and location_id = v_s1), 66, 'source decreased');
  perform tests.assert_eq((select on_hand from public.stock_levels where product_id = v_p and location_id = v_dmg), 4, 'DAMAGED increased');
  perform tests.assert_eq(
    (select count(distinct reference_id) from public.stock_movements where id in ((v_res ->> 'movement_id')::bigint, (v_res ->> 'damaged_movement_id')::bigint)),
    1::bigint, 'both movements share one reference');
  perform tests.assert_eq(
    (select qty_change from public.stock_movements where id = (v_res ->> 'damaged_movement_id')::bigint), 4, 'the DAMAGED movement is positive');
  perform tests.login_as(v_staff);
  perform tests.assert_throws(format('select tests.adjust(%L, %L, null, -1, ''damaged'')', v_p, v_dmg), 'INVALID_LOCATION_KIND');
  -- a positive "damaged" adjustment is an ordinary one
  v_res := tests.adjust(v_p, v_s1, null, 1, 'damaged');
  perform tests.assert(v_res ->> 'damaged_movement_id' is null, 'only a negative damaged adjustment moves stock to DAMAGED');
  -- the damaged transfer fails as a whole when the source is short
  perform tests.assert_throws(format('select tests.adjust(%L, %L, null, -9, ''damaged'')', v_p, v_off), 'INSUFFICIENT_STOCK');
  perform tests.logout();

  -- lots
  perform tests.login_as(v_staff);
  perform tests.assert_eq((tests.adjust(v_plot, v_s1, v_lot, -5, 'lost') ->> 'balance_after')::integer, 15, 'a lot is adjusted per lot');
  perform tests.assert_throws(format('select tests.adjust(%L, %L, null, -1)', v_plot, v_s1), 'LOT_REQUIRED');
  perform tests.assert_throws(format('select tests.adjust(%L, %L, %L, -1)', v_p, v_s1, v_lot), 'LOT_NOT_ALLOWED');
  perform tests.assert_throws(format('select tests.adjust(%L, %L, %L, -1)', v_plot, v_s1, v_lother), 'LOT_NOT_FOUND');
  perform tests.assert_throws(format('select tests.adjust(%L, %L, gen_random_uuid(), -1)', v_plot, v_s1), 'LOT_NOT_FOUND');

  -- other checks
  perform tests.assert_throws(format('select tests.adjust(gen_random_uuid(), %L, null, -1)', v_s1), 'NOT_FOUND');
  perform tests.assert_throws(format('select tests.adjust(%L, gen_random_uuid(), null, -1)', v_p), 'NOT_FOUND');
  perform tests.assert_throws(format('select tests.adjust(%L, %L, null, 1)', v_p, v_off), 'LOCATION_INACTIVE');
  perform tests.logout();
  update public.products set is_active = false where id = v_p;
  perform tests.login_as(v_staff);
  perform tests.assert_throws(format('select tests.adjust(%L, %L, null, 1)', v_p, v_s1), 'PRODUCT_INACTIVE');
  perform tests.logout();
  update public.products set is_active = true where id = v_p;

  -- authorization
  perform tests.login_as(v_cust);
  perform tests.assert_throws(format('select tests.adjust(%L, %L, null, 1)', v_p, v_s1), 'FORBIDDEN');
  perform tests.logout();
  perform tests.login_anon();
  perform tests.assert_throws(format('select tests.adjust(%L, %L, null, 1)', v_p, v_s1), 'permission denied for function adjust_stock');
  perform tests.logout();

  perform tests.assert_ledger_consistent();
  perform tests.assert_cost_consistent();
end;
$$;

-- transfer_stock -----------------------------------------------------------------------------------
do $$
declare
  v_c uuid := tests.make_customer();
  v_w uuid := tests.make_warehouse();
  v_w2 uuid := tests.make_warehouse();
  v_s1 uuid := tests.make_location(v_w, 'TR-S1');
  v_s2 uuid := tests.make_location(v_w, 'TR-S2');
  v_off uuid := tests.make_location(v_w, 'TR-OFF');
  v_dmg uuid := tests.special_location(v_w, 'damaged');
  v_far uuid := tests.make_location(v_w2, 'TR-FAR');
  v_p uuid := tests.make_product(v_c, 'TRF-1');
  v_plot uuid := tests.make_product(v_c, 'TRF-LOT');
  v_pother uuid := tests.make_product(v_c, 'TRF-OTHERLOT');
  v_lot uuid;
  v_lother uuid;
  v_staff uuid := tests.create_user('staff');
  v_cust uuid := tests.create_user('customer', v_c);
  v_res jsonb;
  v_key uuid := gen_random_uuid();
begin
  perform tests.set_tracking(v_p, false, false, false);
  perform tests.set_tracking(v_plot, true, false, false);
  perform tests.set_tracking(v_pother, true, false, false);
  insert into public.lots (product_id, lot_no) values (v_plot, 'L1') returning id into v_lot;
  insert into public.lots (product_id, lot_no) values (v_pother, 'L1') returning id into v_lother;
  perform tests.seed_movement(v_p, v_s1, null, 10);
  perform tests.seed_movement(v_p, v_dmg, null, 5);
  perform tests.seed_movement(v_plot, v_s1, v_lot, 10);
  update public.locations set is_active = false where id = v_off;

  perform tests.login_as(v_staff);
  v_res := public.transfer_stock(v_p, null, v_s1, v_s2, 4, v_key);
  perform tests.assert_eq((v_res ->> 'from_balance')::integer, 6, 'source balance');
  perform tests.assert_eq((v_res ->> 'to_balance')::integer, 4, 'destination balance');
  perform tests.assert_eq(public.transfer_stock(v_p, null, v_s1, v_s2, 4, v_key), v_res, 'replay returns the stored response');
  perform tests.assert_throws(format('select public.transfer_stock(%L, null, %L, %L, 5, %L)', v_p, v_s1, v_s2, v_key), 'IDEMPOTENCY_CONFLICT');
  perform tests.logout();
  perform tests.assert_eq((select count(*) from public.stock_movements where reference_id = (v_res ->> 'reference_id')::uuid), 2::bigint, 'one out and one in, no duplicates from the replay');
  perform tests.assert(
    (select bool_and(reference_type = 'transfer' and actor_id = v_staff) from public.stock_movements where reference_id = (v_res ->> 'reference_id')::uuid),
    'both movements reference the transfer');
  perform tests.assert(
    (select max(qty_change) filter (where movement_type = 'transfer_in') = 4 and min(qty_change) filter (where movement_type = 'transfer_out') = -4
       from public.stock_movements where reference_id = (v_res ->> 'reference_id')::uuid),
    'transfer_out is negative, transfer_in positive');

  perform tests.login_as(v_staff);
  -- across warehouses, a lot, and out of the damaged location
  perform tests.transfer(v_p, null, v_s2, v_far, 1);
  perform tests.assert_eq((select on_hand from public.stock_levels where product_id = v_p and location_id = v_far), 1, 'transfers work across warehouses');
  perform tests.transfer(v_plot, v_lot, v_s1, v_s2, 3);
  perform tests.assert_eq((select on_hand from public.stock_levels where product_id = v_plot and location_id = v_s2 and lot_id = v_lot), 3, 'the lot moves with the stock');
  perform tests.transfer(v_p, null, v_dmg, v_s1, 2);

  perform tests.assert_throws(format('select tests.transfer(%L, null, %L, %L, 1)', v_p, v_s1, v_s1), 'SAME_LOCATION');
  perform tests.assert_throws(format('select tests.transfer(%L, null, %L, %L, 1)', v_p, v_s1, v_dmg), 'INVALID_LOCATION_KIND');
  perform tests.assert_throws(format('select tests.transfer(%L, null, %L, %L, 100)', v_p, v_s1, v_s2), 'INSUFFICIENT_STOCK');
  perform tests.assert_throws(format('select tests.transfer(%L, null, %L, %L, 0)', v_p, v_s1, v_s2), 'INVALID_QUANTITY');
  perform tests.assert_throws(format('select tests.transfer(%L, null, %L, %L, 1000001)', v_p, v_s1, v_s2), 'INVALID_QUANTITY');
  perform tests.assert_throws(format('select tests.transfer(%L, null, %L, %L, 1)', v_p, v_s1, v_off), 'LOCATION_INACTIVE');
  perform tests.assert_throws(format('select tests.transfer(%L, null, %L, %L, 1)', v_p, v_off, v_s1), 'INSUFFICIENT_STOCK');
  perform tests.assert_throws(format('select tests.transfer(%L, null, gen_random_uuid(), %L, 1)', v_p, v_s1), 'NOT_FOUND');
  perform tests.assert_throws(format('select tests.transfer(%L, null, %L, gen_random_uuid(), 1)', v_p, v_s1), 'NOT_FOUND');
  perform tests.assert_throws(format('select tests.transfer(gen_random_uuid(), null, %L, %L, 1)', v_s1, v_s2), 'NOT_FOUND');
  perform tests.assert_throws(format('select tests.transfer(%L, null, %L, %L, 1)', v_plot, v_s1, v_s2), 'LOT_REQUIRED');
  perform tests.assert_throws(format('select tests.transfer(%L, %L, %L, %L, 1)', v_p, v_lot, v_s1, v_s2), 'LOT_NOT_ALLOWED');
  perform tests.assert_throws(format('select tests.transfer(%L, %L, %L, %L, 1)', v_plot, v_lother, v_s1, v_s2), 'LOT_NOT_FOUND');
  perform tests.assert_throws(format($q$select public.transfer_stock(%L, null, %L, %L, 1, null)$q$, v_p, v_s1, v_s2), 'VALIDATION_FAILED');
  perform tests.logout();
  update public.products set is_active = false where id = v_p;
  perform tests.login_as(v_staff);
  perform tests.assert_throws(format('select tests.transfer(%L, null, %L, %L, 1)', v_p, v_s1, v_s2), 'PRODUCT_INACTIVE');
  perform tests.logout();
  update public.products set is_active = true where id = v_p;

  perform tests.login_as(v_cust);
  perform tests.assert_throws(format('select tests.transfer(%L, null, %L, %L, 1)', v_p, v_s1, v_s2), 'FORBIDDEN');
  perform tests.logout();
  perform tests.login_anon();
  perform tests.assert_throws(format('select tests.transfer(%L, null, %L, %L, 1)', v_p, v_s1, v_s2), 'permission denied for function transfer_stock');
  perform tests.logout();

  perform tests.assert_ledger_consistent();
  perform tests.assert_cost_consistent();
end;
$$;

-- import_stock -------------------------------------------------------------------------------------
create function tests.import_stock(p_customer uuid, p_warehouse uuid, p_rows jsonb, p_key uuid default gen_random_uuid())
returns jsonb
language sql
as $$
  select public.import_stock(p_customer, p_warehouse, 'INV-DEMO-1', 'Opening stock', null, p_rows, p_key);
$$;

do $$
declare
  v_today date := (now() at time zone 'Asia/Bangkok')::date;
  v_c uuid := tests.make_customer();
  v_w uuid := tests.make_warehouse();
  v_s1 uuid := tests.make_location(v_w, 'IM-S1');
  v_recv uuid := tests.special_location(v_w, 'receiving');
  v_p uuid := tests.make_product(v_c, 'IMP-1');
  v_plot uuid := tests.make_product(v_c, 'IMP-LOT');
  v_pser uuid := tests.make_product(v_c, 'IMP-SER');
  v_staff uuid := tests.create_user('staff');
  v_cust uuid := tests.create_user('customer', v_c);
  v_res jsonb;
  v_key uuid := gen_random_uuid();
  v_rows jsonb;
  v_before bigint;
  v_t timestamptz;
  v_big jsonb;
  v_elapsed interval;
begin
  perform tests.set_tracking(v_p, false, false, false);
  perform tests.set_tracking(v_plot, true, true, false);
  perform tests.set_tracking(v_pser, false, false, true);
  perform tests.add_pack(v_plot, 'CS', 12);

  v_rows := '[
    {"sku": "IMP-1", "qty": 10},
    {"sku": "IMP-1", "qty": 5, "location_code": "im-s1"},
    {"sku": "IMP-LOT", "qty": 2, "uom": "CS", "lot_no": "L1", "expiry_date": "2027-06-30", "location_code": "IM-S1"}
  ]'::jsonb;

  perform tests.login_as(v_staff);
  v_res := public.import_stock(v_c, v_w, ' INV-DEMO-1 ', ' Opening stock ', null, v_rows, v_key);
  perform tests.assert_eq((v_res ->> 'rows')::integer, 3, 'three rows imported');
  perform tests.assert_eq((v_res ->> 'qty_ea')::integer, 39, 'total quantity in EA');
  perform tests.assert_eq(public.import_stock(v_c, v_w, ' INV-DEMO-1 ', ' Opening stock ', null, v_rows, v_key), v_res, 'replay returns the stored response');
  perform tests.assert_throws(format($q$select public.import_stock(%L, %L, 'OTHER', null, null, %L::jsonb, %L)$q$, v_c, v_w, v_rows, v_key), 'IDEMPOTENCY_CONFLICT');
  perform tests.logout();

  perform tests.assert(
    (select status = 'closed' and supplier_invoice_no = 'INV-DEMO-1' and activity_ref = 'Opening stock' and received_date = v_today
            and created_by = v_staff and closed_by = v_staff and receipt_no ~ '^GR-'
       from public.inbound_receipts where id = (v_res ->> 'receipt_id')::uuid),
    'a closed receipt is created');
  perform tests.assert_eq((select count(*) from public.stock_movements where reference_id = (v_res ->> 'receipt_id')::uuid), 3::bigint, 'one movement per row, none from the replay');
  perform tests.assert(
    (select bool_and(movement_type = 'import' and reference_type = 'stock_import') from public.stock_movements where reference_id = (v_res ->> 'receipt_id')::uuid),
    'movements are import / stock_import');
  perform tests.assert_eq((select on_hand from public.stock_levels where product_id = v_p and location_id = v_recv), 10, 'the default location is RECEIVING');
  perform tests.assert_eq((select on_hand from public.stock_levels where product_id = v_p and location_id = v_s1), 5, 'location codes are case-insensitive');
  perform tests.assert(
    (select qty_change = 24 and entered_uom = 'CS' and entered_qty = 2 from public.stock_movements where product_id = v_plot and reference_id = (v_res ->> 'receipt_id')::uuid),
    '2 CS = 24 EA with the entered unit recorded');
  perform tests.assert((select expiry_date = '2027-06-30' from public.lots where product_id = v_plot and lot_no = 'L1'), 'the lot is created with its BBD');

  -- errors carry the row number; nothing is written
  select count(*) into v_before from public.inbound_receipts where customer_id = v_c;
  perform tests.login_as(v_staff);
  perform tests.assert_eq(tests.error_detail(format($q$select tests.import_stock(%L, %L, '[{"sku": "IMP-1", "qty": 1}, {"sku": "NOPE", "qty": 1}]'::jsonb)$q$, v_c, v_w)),
    'row 2: NOPE', 'unknown SKU: code PRODUCT_NOT_FOUND with the row number');
  perform tests.assert_throws(format($q$select tests.import_stock(%L, %L, '[{"sku": "NOPE", "qty": 1}]'::jsonb)$q$, v_c, v_w), 'PRODUCT_NOT_FOUND');
  perform tests.assert_throws(format($q$select tests.import_stock(%L, %L, '[{"sku": "IMP-LOT", "qty": 1}]'::jsonb)$q$, v_c, v_w), 'LOT_REQUIRED');
  perform tests.assert_throws(format($q$select tests.import_stock(%L, %L, '[{"sku": "IMP-LOT", "qty": 1, "lot_no": "L2"}]'::jsonb)$q$, v_c, v_w), 'EXPIRY_REQUIRED');
  perform tests.assert_throws(format($q$select tests.import_stock(%L, %L, '[{"sku": "IMP-LOT", "qty": 1, "lot_no": "L1", "expiry_date": "2028-01-01"}]'::jsonb)$q$, v_c, v_w), 'LOT_EXPIRY_MISMATCH');
  perform tests.assert_throws(format($q$select tests.import_stock(%L, %L, '[{"sku": "IMP-1", "qty": 1, "lot_no": "L1"}]'::jsonb)$q$, v_c, v_w), 'LOT_NOT_ALLOWED');
  perform tests.assert_throws(format($q$select tests.import_stock(%L, %L, '[{"sku": "IMP-1", "qty": 1, "uom": "PK"}]'::jsonb)$q$, v_c, v_w), 'UOM_NOT_FOUND');
  perform tests.assert_throws(format($q$select tests.import_stock(%L, %L, '[{"sku": "IMP-1", "qty": 0}]'::jsonb)$q$, v_c, v_w), 'INVALID_QUANTITY');
  perform tests.assert_throws(format($q$select tests.import_stock(%L, %L, '[{"sku": "IMP-1", "qty": "abc"}]'::jsonb)$q$, v_c, v_w), 'VALIDATION_FAILED');
  perform tests.assert_throws(format($q$select tests.import_stock(%L, %L, '[{"qty": 1}]'::jsonb)$q$, v_c, v_w), 'VALIDATION_FAILED');
  perform tests.assert_throws(format($q$select tests.import_stock(%L, %L, '[{"sku": "IMP-1", "qty": 1, "expiry_date": "01/01/2027"}]'::jsonb)$q$, v_c, v_w), 'VALIDATION_FAILED');
  perform tests.assert_throws(format($q$select tests.import_stock(%L, %L, '[1]'::jsonb)$q$, v_c, v_w), 'VALIDATION_FAILED');
  perform tests.assert_throws(format($q$select tests.import_stock(%L, %L, '[{"sku": "IMP-1", "qty": 1, "location_code": "NOPE"}]'::jsonb)$q$, v_c, v_w), 'LOCATION_NOT_FOUND');
  perform tests.assert_throws(format($q$select tests.import_stock(%L, %L, '[{"sku": "IMP-1", "qty": 1, "location_code": "DAMAGED"}]'::jsonb)$q$, v_c, v_w), 'INVALID_LOCATION_KIND');
  perform tests.assert_throws(format($q$select tests.import_stock(%L, %L, '[{"sku": "IMP-SER", "qty": 1}]'::jsonb)$q$, v_c, v_w), 'SERIAL_REQUIRED');
  perform tests.assert_throws(format($q$select tests.import_stock(%L, %L, '[]'::jsonb)$q$, v_c, v_w), 'VALIDATION_FAILED');
  perform tests.assert_throws(format($q$select tests.import_stock(%L, %L, '{}'::jsonb)$q$, v_c, v_w), 'VALIDATION_FAILED');
  perform tests.assert_throws(format($q$select public.import_stock(%L, %L, null, null, %L, '[{"sku": "IMP-1", "qty": 1}]'::jsonb, gen_random_uuid())$q$, v_c, v_w, v_today + 1), 'INVALID_DATE');
  perform tests.assert_throws(format($q$select public.import_stock(%L, %L, null, null, null, '[{"sku": "IMP-1", "qty": 1}]'::jsonb, null)$q$, v_c, v_w), 'VALIDATION_FAILED');
  perform tests.assert_throws(format($q$select tests.import_stock(gen_random_uuid(), %L, '[{"sku": "IMP-1", "qty": 1}]'::jsonb)$q$, v_w), 'NOT_FOUND');
  perform tests.assert_throws(format($q$select tests.import_stock(%L, gen_random_uuid(), '[{"sku": "IMP-1", "qty": 1}]'::jsonb)$q$, v_c), 'NOT_FOUND');
  perform tests.logout();
  perform tests.assert_eq((select count(*) from public.inbound_receipts where customer_id = v_c), v_before, 'failed imports create no receipt');
  perform tests.assert_eq((select on_hand from public.stock_levels where product_id = v_p and location_id = v_recv), 10, 'failed imports change no stock');

  -- all or nothing: a bad row after good ones undoes the good ones
  perform tests.login_as(v_staff);
  perform tests.assert_throws(format($q$select tests.import_stock(%L, %L, '[{"sku": "IMP-1", "qty": 100}, {"sku": "IMP-1", "qty": 100}, {"sku": "NOPE", "qty": 1}]'::jsonb)$q$, v_c, v_w), 'PRODUCT_NOT_FOUND');
  perform tests.logout();
  perform tests.assert_eq((select on_hand from public.stock_levels where product_id = v_p and location_id = v_recv), 10, 'rows before the bad one were rolled back');

  update public.customers set is_active = false where id = v_c;
  perform tests.login_as(v_staff);
  perform tests.assert_throws(format($q$select tests.import_stock(%L, %L, '[{"sku": "IMP-1", "qty": 1}]'::jsonb)$q$, v_c, v_w), 'CUSTOMER_INACTIVE');
  perform tests.logout();
  update public.customers set is_active = true where id = v_c;
  update public.warehouses set is_active = false where id = v_w;
  perform tests.login_as(v_staff);
  perform tests.assert_throws(format($q$select tests.import_stock(%L, %L, '[{"sku": "IMP-1", "qty": 1}]'::jsonb)$q$, v_c, v_w), 'WAREHOUSE_INACTIVE');
  perform tests.logout();
  update public.warehouses set is_active = true where id = v_w;

  perform tests.login_as(v_cust);
  perform tests.assert_throws(format($q$select tests.import_stock(%L, %L, '[{"sku": "IMP-1", "qty": 1}]'::jsonb)$q$, v_c, v_w), 'FORBIDDEN');
  perform tests.logout();
  perform tests.login_anon();
  perform tests.assert_throws(format($q$select tests.import_stock(%L, %L, '[{"sku": "IMP-1", "qty": 1}]'::jsonb)$q$, v_c, v_w), 'permission denied for function import_stock');
  perform tests.logout();

  -- 5000 rows are accepted (and finish well inside the API statement timeout), 5001 are not
  perform tests.login_as(v_staff);
  -- Phase 3b review MINOR-1: server time of the import call only (see 150_import_products); the
  -- hard limit is the 8 s PostgREST limit, slower than 6 s is only reported as a TIMING notice.
  v_big := (select jsonb_agg(jsonb_build_object('sku', 'IMP-1', 'qty', 1)) from generate_series(1, 5000));
  v_t := clock_timestamp();
  v_res := tests.import_stock(v_c, v_w, v_big);
  v_elapsed := clock_timestamp() - v_t;
  raise notice 'TIMING 5000-row stock import: %', v_elapsed;
  perform tests.assert_eq((v_res ->> 'qty_ea')::integer, 5000, '5000 rows imported');
  perform tests.assert(v_elapsed < interval '8 seconds', 'a 5000-row import stays under the 8 s API limit (took ' || v_elapsed || ')');
  perform tests.assert_throws(
    format($q$select tests.import_stock(%L, %L, %L::jsonb)$q$, v_c, v_w, (select jsonb_agg(jsonb_build_object('sku', 'IMP-1', 'qty', 1)) from generate_series(1, 5001))),
    'VALIDATION_FAILED');
  perform tests.logout();

  perform tests.assert_ledger_consistent();
  perform tests.assert_cost_consistent();
end;
$$;
