-- Phase 2 / A4: stock card, movements report, client reports, views.

-- Stock card: Bangkok day boundaries, opening / closing, filters ------------------------------------
do $$
declare
  v_c uuid := tests.make_customer();
  v_w uuid := tests.make_warehouse();
  v_w2 uuid := tests.make_warehouse();
  v_s1 uuid := tests.make_location(v_w, 'SC-S1');
  v_s2 uuid := tests.make_location(v_w2, 'SC-S2');
  v_p uuid := tests.make_product(v_c, 'CARD-1');
  v_plot uuid := tests.make_product(v_c, 'CARD-LOT');
  v_lot1 uuid;
  v_lot2 uuid;
  v_staff uuid := tests.create_user('staff');
  v_cust uuid := tests.create_user('customer', v_c);
begin
  perform tests.set_tracking(v_p, false, false, false);
  perform tests.set_tracking(v_plot, true, false, false);
  insert into public.lots (product_id, lot_no) values (v_plot, 'L1') returning id into v_lot1;
  insert into public.lots (product_id, lot_no) values (v_plot, 'L2') returning id into v_lot2;

  -- 23:59 on 31 Jan (Bangkok) is 16:59 UTC; 00:30 on 1 Feb (Bangkok) is 17:30 UTC on 31 Jan
  perform tests.seed_movement(v_p, v_s1, null, 10, 'receive', '2026-01-31 16:59:00+00');
  perform tests.seed_movement(v_p, v_s1, null, 5, 'receive', '2026-01-31 17:30:00+00');
  perform tests.seed_movement(v_p, v_s1, null, -3, 'issue', '2026-02-05 03:00:00+00');
  perform tests.seed_movement(v_p, v_s2, null, 7, 'receive', '2026-02-10 03:00:00+00');
  perform tests.seed_movement(v_p, v_s1, null, -2, 'issue', '2026-03-01 00:00:00+00');
  perform tests.seed_movement(v_plot, v_s1, v_lot1, 4, 'receive', '2026-02-02 03:00:00+00');
  perform tests.seed_movement(v_plot, v_s1, v_lot2, 6, 'receive', '2026-02-03 03:00:00+00');

  perform tests.login_as(v_staff);

  -- January: the 17:30 UTC movement is already 1 Feb in Bangkok, so it is not in January
  perform tests.assert_eq(
    (select jsonb_agg(jsonb_build_array(c.row_type, c.qty_change, c.balance) order by c.created_at, c.movement_id nulls first)
       from public.report_stock_card(v_p, '2026-01-01', '2026-01-31') c),
    '[["opening", null, 0], ["movement", 10, 10], ["closing", null, 10]]'::jsonb,
    'January card ends at 10');

  -- February: opening 10 (31 Jan 23:59), the 00:30 movement belongs to 1 Feb
  perform tests.assert_eq(
    (select jsonb_agg(jsonb_build_array(c.row_type, c.qty_change, c.balance) order by c.ord)
       from (select c0.*, row_number() over () as ord from public.report_stock_card(v_p, '2026-02-01', '2026-02-28') c0) c),
    '[["opening", null, 10], ["movement", 5, 15], ["movement", -3, 12], ["movement", 7, 19], ["closing", null, 19]]'::jsonb,
    'February card: opening 10, running balance, closing 19');
  perform tests.assert_eq((select c.balance from public.report_stock_card(v_p, '2026-02-01', '2026-02-28') c where c.row_type = 'opening'), 10, 'opening balance');
  perform tests.assert_eq((select c.balance from public.report_stock_card(v_p, '2026-02-01', '2026-03-01') c where c.row_type = 'closing'), 17, 'a movement at midnight UTC on 1 March is 07:00 Bangkok on 1 March, and in the range');
  perform tests.assert_eq((select c.balance from public.report_stock_card(v_p, '2026-02-01', '2026-02-28') c where c.row_type = 'closing'), 19, 'closing balance');
  perform tests.assert_eq((select count(*) from public.report_stock_card(v_p, '2026-04-01', '2026-04-30') c), 2::bigint, 'an empty period has an opening and a closing row');
  perform tests.assert_eq((select c.balance from public.report_stock_card(v_p, '2026-04-01', '2026-04-30') c where c.row_type = 'closing'), 17, 'an empty period keeps the balance');

  -- filters: a warehouse, a lot
  perform tests.assert_eq((select c.balance from public.report_stock_card(v_p, '2026-02-01', '2026-02-28', v_w2) c where c.row_type = 'closing'), 7, 'warehouse filter');
  perform tests.assert_eq((select c.balance from public.report_stock_card(v_plot, '2026-02-01', '2026-02-28', null, v_lot1) c where c.row_type = 'closing'), 4, 'lot filter');
  perform tests.assert_eq((select c.balance from public.report_stock_card(v_plot, '2026-02-01', '2026-02-28') c where c.row_type = 'closing'), 10, 'no lot filter sums every lot');
  perform tests.assert(
    (select c.lot_no = 'L1' and c.location_code = 'SC-S1' and c.warehouse_code is not null and c.movement_type = 'receive'
       from public.report_stock_card(v_plot, '2026-02-01', '2026-02-28', null, v_lot1) c where c.row_type = 'movement'),
    'movement rows carry lot, location, warehouse and type');

  -- range limits
  perform tests.assert(
    (select count(*) > 0 from public.report_stock_card(v_p, '2026-01-01', '2026-12-31') c),
    'a full year (365 days) is allowed');
  perform tests.assert(
    (select count(*) > 0 from public.report_stock_card(v_p, '2026-01-01', '2027-01-01') c),
    '366 days inclusive is allowed');
  perform tests.assert_throws($q$select * from public.report_stock_card(gen_random_uuid(), '2026-01-01', '2027-01-02')$q$, 'RANGE_TOO_LARGE');
  perform tests.assert_throws($q$select * from public.report_stock_card(gen_random_uuid(), '2026-02-02', '2026-02-01')$q$, 'VALIDATION_FAILED');
  perform tests.assert_throws($q$select * from public.report_stock_card(gen_random_uuid(), null, '2026-02-01')$q$, 'VALIDATION_FAILED');
  perform tests.logout();

  perform tests.login_as(v_cust);
  perform tests.assert_throws(format($q$select * from public.report_stock_card(%L, '2026-02-01', '2026-02-28')$q$, v_p), 'FORBIDDEN');
  perform tests.logout();
  perform tests.login_anon();
  perform tests.assert_throws(format($q$select * from public.report_stock_card(%L, '2026-02-01', '2026-02-28')$q$, v_p), 'permission denied for function report_stock_card');
  perform tests.logout();

  -- the ledger still adds up, and the fixtures stay consistent
  perform tests.assert_ledger_consistent();
  perform tests.assert_cost_consistent();
end;
$$;

-- report_movements ---------------------------------------------------------------------------------
do $$
declare
  v_a uuid := tests.make_customer();
  v_b uuid := tests.make_customer();
  v_w uuid := tests.make_warehouse();
  v_s1 uuid := tests.make_location(v_w, 'MV-S1');
  v_pa uuid := tests.make_product(v_a, 'MOV-A');
  v_pb uuid := tests.make_product(v_b, 'MOV-B');
  v_staff uuid := tests.create_user('staff');
  v_other uuid := tests.create_user('staff');
  v_cust uuid := tests.create_user('customer', v_a);
  v_ids bigint[];
  v_last bigint;
  v_page jsonb;
begin
  perform tests.set_tracking(v_pa, false, false, false);
  perform tests.set_tracking(v_pb, false, false, false);
  select array_agg(tests.seed_movement(v_pa, v_s1, null, 1, 'receive', '2026-03-10 03:00:00+00', null, null, v_staff))
    into v_ids from generate_series(1, 5);
  perform tests.seed_movement(v_pa, v_s1, null, -1, 'issue', '2026-03-11 03:00:00+00', null, null, v_other);
  perform tests.seed_movement(v_pb, v_s1, null, 9, 'receive', '2026-03-10 03:00:00+00', null, null, v_staff);

  perform tests.login_as(v_staff);
  perform tests.assert_eq((select count(*) from public.report_movements('2026-03-10', '2026-03-10', v_a)), 5::bigint, 'customer filter and day range');
  perform tests.assert_eq((select count(*) from public.report_movements('2026-03-10', '2026-03-11', v_a)), 6::bigint, 'two days');
  perform tests.assert_eq((select count(*) from public.report_movements('2026-03-10', '2026-03-11', v_a, null, array['issue']::public.movement_type[])), 1::bigint, 'type filter');
  perform tests.assert_eq((select count(*) from public.report_movements('2026-03-10', '2026-03-11', v_a, null, null, v_other)), 1::bigint, 'actor filter');
  perform tests.assert_eq((select count(*) from public.report_movements('2026-03-10', '2026-03-11', v_a, v_w)), 6::bigint, 'warehouse filter');
  perform tests.assert_eq((select count(*) from public.report_movements('2026-03-10', '2026-03-11', v_a, gen_random_uuid())), 0::bigint, 'another warehouse has none');
  perform tests.assert_eq((select count(*) from public.report_movements('2026-03-09', '2026-03-09', v_a)), 0::bigint, 'another day has none');
  perform tests.assert((select m.sku = 'MOV-A' and m.warehouse_code is not null and m.location_code = 'MV-S1' from public.report_movements('2026-03-11', '2026-03-11', v_a) m), 'rows carry product, warehouse and location');

  -- keyset pagination, newest first, limit 2: 6 rows come in 3 pages with no overlap
  v_page := (select jsonb_agg(m.id order by m.id desc) from public.report_movements('2026-03-10', '2026-03-11', v_a, null, null, null, null, 2) m);
  perform tests.assert_eq(jsonb_array_length(v_page), 2, 'first page has 2 rows');
  v_last := (v_page ->> 1)::bigint;
  perform tests.assert((v_page ->> 0)::bigint > v_last, 'ids are descending');
  v_page := (select jsonb_agg(m.id order by m.id desc) from public.report_movements('2026-03-10', '2026-03-11', v_a, null, null, null, v_last, 2) m);
  perform tests.assert((v_page ->> 0)::bigint < v_last, 'the next page starts after the cursor');
  perform tests.assert_eq(
    (select count(*) from (select m.id from public.report_movements('2026-03-10', '2026-03-11', v_a, null, null, null, null, 100) m) x),
    6::bigint, 'one page of 100 returns everything');
  perform tests.assert_eq(
    (select count(*) from public.report_movements('2026-03-10', '2026-03-11', null, null, null, null, null, 100000)), (select count(*) from public.report_movements('2026-03-10', '2026-03-11', null, null, null, null, null, 200)), 'a limit above 200 is capped at 200');
  perform tests.assert_eq((select count(*) from public.report_movements('2026-03-10', '2026-03-11', v_a, null, null, null, null, 0)), 1::bigint, 'a limit below 1 is raised to 1');

  perform tests.assert_throws($q$select * from public.report_movements('2026-01-01', '2027-01-02')$q$, 'RANGE_TOO_LARGE');
  perform tests.assert_throws($q$select * from public.report_movements('2026-02-02', '2026-02-01')$q$, 'VALIDATION_FAILED');
  perform tests.logout();
  perform tests.login_as(v_cust);
  perform tests.assert_throws(format($q$select * from public.report_movements('2026-03-10', '2026-03-11', %L)$q$, v_a), 'FORBIDDEN');
  perform tests.logout();
  perform tests.login_anon();
  perform tests.assert_throws($q$select * from public.report_movements('2026-03-10', '2026-03-11')$q$, 'permission denied for function report_movements');
  perform tests.logout();
end;
$$;

-- Client reports: movement report from real documents ----------------------------------------------
do $$
declare
  v_today date := (now() at time zone 'Asia/Bangkok')::date;
  v_a uuid := tests.make_customer();
  v_b uuid := tests.make_customer();
  v_w uuid := tests.make_warehouse();
  v_s1 uuid := tests.make_location(v_w, 'CR-S1');
  v_p uuid := tests.make_product(v_a, '90010001');
  v_p2 uuid := tests.make_product(v_a, '90010002');
  v_pb uuid := tests.make_product(v_b, '90010001');
  v_staff uuid := tests.create_user('staff');
  v_cust uuid := tests.create_user('customer', v_a);
  v_r1 uuid;
  v_r2 uuid;
  v_i1 uuid;
  v_lot1 uuid;
  v_lot2 uuid;
begin
  update public.profiles set full_name = 'Somchai Staff' where id = v_staff;
  perform tests.set_tracking(v_p, true, true, false);
  perform tests.set_tracking(v_p2, false, false, false);
  perform tests.set_tracking(v_pb, false, false, false);
  perform tests.add_pack(v_p, 'CS', 24);

  perform tests.login_as(v_staff);
  v_r1 := (public.create_inbound_receipt(v_a, v_w, 'INV-DEMO-0001', 'Pet Expo 2026', v_today - 3, null, gen_random_uuid()) ->> 'id')::uuid;
  perform public.receive_stock(v_r1, v_p, v_s1, 2, 'CS', 'L-JAN', v_today + 100, null, gen_random_uuid());
  perform public.receive_stock(v_r1, v_p, v_s1, 1, 'CS', 'L-FEB', v_today + 200, null, gen_random_uuid());
  perform public.receive_stock(v_r1, v_p2, v_s1, 10, null, null, null, null, gen_random_uuid());
  perform public.close_inbound_receipt(v_r1, null, gen_random_uuid());

  v_r2 := (public.create_inbound_receipt(v_a, v_w, 'INV-DEMO-0002', 'KOL Review', v_today - 1, null, gen_random_uuid()) ->> 'id')::uuid;
  perform public.receive_stock(v_r2, v_p, v_s1, 1, 'CS', 'L-JAN', v_today + 100, null, gen_random_uuid());

  v_i1 := (public.create_outbound_issue(v_a, v_w, null, 'Pet Expo 2026', 'Booth 5', null, null, gen_random_uuid()) ->> 'id')::uuid;
  perform public.issue_stock(v_i1, v_p, 20, null, null, null, gen_random_uuid());
  perform public.close_outbound_issue(v_i1, v_today - 1, 'DO-DEMO-0001', gen_random_uuid());

  perform public.adjust_stock(v_p2, v_s1, null, -2, 'damaged', 'crushed', gen_random_uuid());
  perform public.import_stock(v_a, v_w, 'INV-IMPORT', 'Opening stock', v_today - 2, '[{"sku": "90010002", "qty": 5}]'::jsonb, gen_random_uuid());
  perform tests.logout();

  perform tests.login_as(v_staff);
  -- one row per document line, aggregated per (document, product, lot)
  perform tests.assert_eq((select count(*) from public.report_client_movements(v_a, v_today - 10, v_today) where doc_type = 'receive'), 4::bigint, 'receive rows: 3 lines of receipt 1 and 1 of receipt 2');
  perform tests.assert(
    (select r.material_code = '90010001' and r.material_description = 'Test product' and r.bbd = v_today + 100 and r.qty_ea = 48
            and r.activity = 'Pet Expo 2026' and r.received_date = v_today - 3 and r.invoice_no = 'INV-DEMO-0001'
            and r.delivered_date is null and r.delivery_doc_no is null and r.doc_no ~ '^GR-' and r.location_code = 'CR-S1'
            and r.actor_name = 'Somchai Staff' and r.movement_date = v_today - 3
       from public.report_client_movements(v_a, v_today - 10, v_today) r
      where r.doc_type = 'receive' and r.invoice_no = 'INV-DEMO-0001' and r.bbd = v_today + 100),
    'a receive row carries every required field');
  perform tests.assert(
    (select r.qty_ea = -20 and r.bbd = v_today + 100 and r.activity = 'Pet Expo 2026' and r.delivered_date = v_today - 1
            and r.delivery_doc_no = 'DO-DEMO-0001' and r.doc_no ~ '^GI-' and r.received_date is null and r.invoice_no is null
            and r.material_code = '90010001' and r.movement_date = v_today - 1
       from public.report_client_movements(v_a, v_today - 10, v_today) r where r.doc_type = 'issue'),
    'an issue row is negative, takes the oldest BBD and carries the delivery fields');
  perform tests.assert_eq((select count(*) from public.report_client_movements(v_a, v_today - 10, v_today) where doc_type = 'issue'), 1::bigint, 'one issue row');
  perform tests.assert(
    (select r.qty_ea = 5 and r.invoice_no = 'INV-IMPORT' and r.activity = 'Opening stock' and r.received_date = v_today - 2 and r.doc_no ~ '^GR-'
       from public.report_client_movements(v_a, v_today - 10, v_today) r where r.doc_type = 'import'),
    'an import row has the receipt fields');
  perform tests.assert_eq(
    (select jsonb_agg(r.qty_ea order by r.qty_ea) from public.report_client_movements(v_a, v_today - 10, v_today) r where r.doc_type = 'adjust'),
    '[-2, 2]'::jsonb, 'a damaged adjustment shows both sides (source and DAMAGED location)');
  perform tests.assert(
    (select r.invoice_no is null and r.doc_no is null and r.activity is null and r.movement_date = v_today
       from public.report_client_movements(v_a, v_today - 10, v_today) r where r.doc_type = 'adjust' and r.qty_ea = -2),
    'an adjustment has no document fields');

  -- kinds, activity, dates
  perform tests.assert_eq((select count(*) from public.report_client_movements(v_a, v_today - 10, v_today, null, 'receive') where doc_type in ('receive', 'import')), 5::bigint, 'receive kind = receive + import rows');
  perform tests.assert_eq((select count(*) from public.report_client_movements(v_a, v_today - 10, v_today, null, 'receive')), 5::bigint, 'receive kind has only those');
  perform tests.assert_eq((select count(*) from public.report_client_movements(v_a, v_today - 10, v_today, null, 'issue')), 1::bigint, 'issue kind');
  perform tests.assert_eq((select count(*) from public.report_client_movements(v_a, v_today - 10, v_today, 'pet expo')), 4::bigint, 'the activity filter is case-insensitive and keeps receipt 1 lines and the issue');
  perform tests.assert_eq((select count(*) from public.report_client_movements(v_a, v_today - 3, v_today - 3)), 3::bigint, 'a single day selects by receipt date');
  perform tests.assert_eq((select count(*) from public.report_client_movements(v_a, v_today - 10, v_today - 5)), 0::bigint, 'no rows before the documents');
  perform tests.assert_eq((select count(*) from public.report_client_movements(v_a, v_today - 10, v_today, null, 'issue') r where r.material_code = '90010001'), 1::bigint, 'issue filter');
  perform tests.assert_throws(format('select * from public.report_client_movements(%L, %L, %L, null, ''bogus'')', v_a, v_today - 10, v_today), 'VALIDATION_FAILED');
  perform tests.assert_throws(format('select * from public.report_client_movements(null, %L, %L)', v_today - 10, v_today), 'VALIDATION_FAILED');
  perform tests.assert_throws(format('select * from public.report_client_movements(%L, %L, %L)', v_a, v_today, v_today - 10), 'VALIDATION_FAILED');
  perform tests.assert_throws(format('select * from public.report_client_movements(%L, %L, %L)', v_a, v_today - 400, v_today), 'RANGE_TOO_LARGE');

  -- another customer sees none of these rows
  perform tests.assert_eq((select count(*) from public.report_client_movements(v_b, v_today - 10, v_today)), 0::bigint, 'customer B has no rows from customer A documents');
  perform tests.logout();
  perform tests.login_as(v_cust);
  perform tests.assert_throws(format('select * from public.report_client_movements(%L, %L, %L)', v_a, v_today - 10, v_today), 'FORBIDDEN');
  perform tests.assert_throws(format('select * from public.report_client_movements(%L, %L, %L)', v_b, v_today - 10, v_today), 'FORBIDDEN');
  perform tests.assert_throws(format('select * from public.report_client_stock(%L)', v_a), 'FORBIDDEN');
  perform tests.assert_eq(tests.visible(format('select 1 from public.v_stock_on_hand where customer_id = %L', v_b)), 0::bigint, 'the on-hand view shows a customer nothing of customer B');
  perform tests.logout();
  perform tests.login_anon();
  perform tests.assert_throws(format('select * from public.report_client_movements(%L, %L, %L)', v_a, v_today - 10, v_today), 'permission denied for function report_client_movements');
  perform tests.assert_throws(format('select * from public.report_client_stock(%L)', v_a), 'permission denied for function report_client_stock');
  perform tests.logout();

  -- client stock report: as of today, from the ledger
  perform tests.login_as(v_staff);
  perform tests.assert(
    (select r.qty_ea = 52 and r.pack_uom = 'CS' and r.pack_qty_per_unit = 24 and r.qty_damaged_ea = 0 and r.unit = 'EA' and r.bbd = v_today + 100
       from public.report_client_stock(v_a) r where r.material_code = '90010001' and r.lot_no = 'L-JAN'),
    'L-JAN: 48 + 24 received, 20 issued = 52, with the pack size for display');
  perform tests.assert(
    (select r.qty_ea = 24 and r.bbd = v_today + 200 from public.report_client_stock(v_a) r where r.material_code = '90010001' and r.lot_no = 'L-FEB'),
    'L-FEB: 24');
  perform tests.assert(
    (select r.qty_ea = 13 and r.qty_damaged_ea = 2 and r.lot_no is null and r.pack_uom is null
       from public.report_client_stock(v_a) r where r.material_code = '90010002'),
    'a product without lots or packs: 10 + 5 - 2 in stock, 2 damaged');
  perform tests.assert_eq((select count(*) from public.report_client_stock(v_a)), 3::bigint, 'one row per material code and lot');
  perform tests.assert_eq((select count(*) from public.report_client_stock(v_b)), 0::bigint, 'customer B has no stock rows');
  perform tests.assert_eq((select count(*) from public.report_client_stock(v_a, v_today - 5)), 0::bigint, 'before the movements there was nothing');
  perform tests.assert_throws($q$select * from public.report_client_stock(null)$q$, 'VALIDATION_FAILED');

  -- views
  perform tests.assert(
    (select v.days_to_expiry = 100 and v.on_hand = 52 and v.location_code = 'CR-S1' and v.location_kind = 'storage' and v.customer_code is not null
       from public.v_stock_on_hand v where v.product_id = v_p and v.lot_no = 'L-JAN'),
    'on-hand view: days to expiry, quantity, location');
  perform tests.assert(
    (select s.on_hand_storage = 76 and s.on_hand_damaged = 0 and s.reserved = 0 and s.available = 76 and s.nearest_expiry = v_today + 100
       from public.v_product_stock_summary s where s.product_id = v_p),
    'summary view: storage, damaged, reserved, available, nearest expiry');
  perform tests.assert(
    (select s.on_hand_storage = 13 and s.on_hand_damaged = 2 and s.available = 13 from public.v_product_stock_summary s where s.product_id = v_p2),
    'summary view separates damaged stock');
  perform tests.assert_eq((select count(*) from public.v_stock_on_hand v where v.product_id = v_pb), 0::bigint, 'products without stock are not in the on-hand view');
  perform tests.assert_eq((select s.on_hand_storage from public.v_product_stock_summary s where s.product_id = v_pb), 0, 'but they are in the summary with zero');
  perform tests.logout();

  perform tests.assert_ledger_consistent();
  perform tests.assert_cost_consistent();
end;
$$;

-- Stock as of a past date comes from the ledger, not from stock_levels -------------------------------
do $$
declare
  v_c uuid := tests.make_customer();
  v_w uuid := tests.make_warehouse();
  v_s1 uuid := tests.make_location(v_w, 'AO-S1');
  v_dmg uuid := tests.special_location(v_w, 'damaged');
  v_p uuid := tests.make_product(v_c, 'ASOF-1');
  v_staff uuid := tests.create_user('staff');
begin
  perform tests.set_tracking(v_p, false, false, false);
  perform tests.seed_movement(v_p, v_s1, null, 100, 'receive', '2026-01-31 16:59:00+00');
  perform tests.seed_movement(v_p, v_s1, null, 20, 'receive', '2026-01-31 17:30:00+00');
  perform tests.seed_movement(v_p, v_s1, null, -30, 'issue', '2026-02-10 05:00:00+00');
  perform tests.seed_movement(v_p, v_dmg, null, 4, 'adjust', '2026-02-12 05:00:00+00');
  perform tests.seed_movement(v_p, v_s1, null, 50, 'receive', '2026-03-01 05:00:00+00');

  perform tests.login_as(v_staff);
  perform tests.assert_eq((select r.qty_ea from public.report_client_stock(v_c, '2026-01-31') r), 100, '31 Jan ends before the 00:30 receipt of 1 Feb Bangkok');
  perform tests.assert_eq((select r.qty_ea from public.report_client_stock(v_c, '2026-02-01') r), 120, '1 Feb includes the 17:30 UTC receipt');
  perform tests.assert_eq((select r.qty_ea from public.report_client_stock(v_c, '2026-02-10') r), 90, 'after the issue');
  perform tests.assert_eq((select r.qty_damaged_ea from public.report_client_stock(v_c, '2026-02-12') r), 4, 'damaged stock appears from its date');
  perform tests.assert_eq((select r.qty_damaged_ea from public.report_client_stock(v_c, '2026-02-11') r), 0, 'and not before');
  perform tests.assert_eq((select r.qty_ea from public.report_client_stock(v_c, '2026-02-28') r), 90, 'later receipts do not change a past date');
  perform tests.assert_eq((select r.qty_ea from public.report_client_stock(v_c, '2026-03-01') r), 140, 'the date of the later receipt includes it');
  perform tests.assert_eq((select r.qty_ea from public.report_client_stock(v_c) r), 140, 'the default is today, equal to stock_levels');
  perform tests.assert_eq((select sum(on_hand) from public.stock_levels where product_id = v_p)::integer, 144, 'stock_levels total (140 + 4 damaged) agrees with the ledger');
  perform tests.assert_eq((select count(*) from public.report_client_stock(v_c, '2026-01-30')), 0::bigint, 'nothing before the first movement');
  perform tests.logout();
  perform tests.assert_ledger_consistent();
  perform tests.assert_cost_consistent();
end;
$$;

-- stock_on_hand_totals (the totals row of the stock list) --------------------------------------------
do $$
declare
  v_today date := (now() at time zone 'Asia/Bangkok')::date;
  v_a uuid := tests.make_customer();
  v_b uuid := tests.make_customer();
  v_w uuid := tests.make_warehouse();
  v_s1 uuid := tests.make_location(v_w, 'TT-S1');
  v_dmg uuid := tests.special_location(v_w, 'damaged');
  v_p uuid := tests.make_product(v_a, 'TOT-CAT');
  v_q uuid := tests.make_product(v_a, 'TOT-DOG');
  v_pb uuid := tests.make_product(v_b, 'TOT-CAT');
  v_l1 uuid;
  v_l2 uuid;
  v_staff uuid := tests.create_user('staff');
  v_cust uuid := tests.create_user('customer', v_a);
begin
  perform tests.set_tracking(v_p, true, true, false);
  perform tests.set_tracking(v_q, false, false, false);
  perform tests.set_tracking(v_pb, false, false, false);
  insert into public.lots (product_id, lot_no, expiry_date) values (v_p, 'E', v_today - 2) returning id into v_l1;
  insert into public.lots (product_id, lot_no, expiry_date) values (v_p, 'S', v_today + 10) returning id into v_l2;
  perform tests.seed_movement(v_p, v_s1, v_l1, 3);
  perform tests.seed_movement(v_p, v_s1, v_l2, 5);
  perform tests.seed_movement(v_q, v_s1, null, 10);
  perform tests.seed_movement(v_q, v_dmg, null, 2);
  perform tests.seed_movement(v_pb, v_s1, null, 100);

  perform tests.login_as(v_staff);
  perform tests.assert(
    (select t.row_count = 4 and t.product_count = 2 and t.total_on_hand = 20 and t.expired_rows = 1 and t.soon_rows = 1
       from public.stock_on_hand_totals(v_a) t),
    'totals for customer A: 4 rows, 2 products, 20 units, 1 expired, 1 soon');
  -- MINOR-4: lots are counted once, however many locations hold them.
  perform tests.assert(
    (select t.lot_count = 2 and t.expired_lots = 1 and t.soon_lots = 1 from public.stock_on_hand_totals(v_a) t),
    'totals count lots: 2 lots, 1 expired, 1 soon');
  perform tests.assert_eq((select t.total_on_hand from public.stock_on_hand_totals(v_a, null, 'damaged') t), 2::bigint, 'location kind filter');
  perform tests.assert_eq((select t.total_on_hand from public.stock_on_hand_totals(v_a, null, null, 'cat') t), 8::bigint, 'search is case-insensitive on the material code');
  perform tests.assert_eq((select t.total_on_hand from public.stock_on_hand_totals(v_a, null, null, 'TOT_C') t), 0::bigint, 'an underscore in the search text is not a wildcard');
  perform tests.assert_eq((select t.total_on_hand from public.stock_on_hand_totals(v_a, null, null, null, 10) t), 8::bigint, 'BBD within 10 days includes expired lots');
  perform tests.assert_eq((select t.total_on_hand from public.stock_on_hand_totals(v_a, null, null, null, 0) t), 3::bigint, 'within 0 days = expired only');
  perform tests.assert_eq((select t.total_on_hand from public.stock_on_hand_totals(v_b) t), 100::bigint, 'customer B totals are separate');
  perform tests.assert_eq((select t.total_on_hand from public.stock_on_hand_totals(v_a, v_w) t), 20::bigint, 'warehouse filter');
  perform tests.logout();

  perform tests.login_as(v_cust);
  perform tests.assert_throws(format('select * from public.stock_on_hand_totals(%L)', v_a), 'FORBIDDEN');
  perform tests.logout();
  perform tests.login_anon();
  perform tests.assert_throws(format('select * from public.stock_on_hand_totals(%L)', v_a), 'permission denied for function stock_on_hand_totals');
  perform tests.logout();
end;
$$;
