-- Phase 3 / A4: dashboard read functions (staff only, Bangkok "today").

do $$
declare
  v_today date := (now() at time zone 'Asia/Bangkok')::date;
  -- 00:05 today and 23:55 yesterday, Bangkok time. 00:05 Bangkok is 17:05 UTC of the day before,
  -- so a function that used the UTC date would put it on the wrong day.
  v_today_early timestamptz := (v_today::timestamp at time zone 'Asia/Bangkok') + interval '5 minutes';
  v_yesterday_late timestamptz := (v_today::timestamp at time zone 'Asia/Bangkok') - interval '5 minutes';
  v_c uuid := tests.make_customer();
  v_c2 uuid := tests.make_customer();
  v_w uuid := tests.make_warehouse();
  v_w2 uuid := tests.make_warehouse();
  v_s1 uuid := tests.make_location(v_w, 'DB-S1');
  v_s2 uuid := tests.make_location(v_w, 'DB-S2');
  v_other uuid := tests.make_location(v_w2, 'DB-OTHER');
  v_pa uuid := tests.make_product(v_c, 'DASH-A');
  v_pb uuid := tests.make_product(v_c, 'DASH-B');
  v_pc uuid := tests.make_product(v_c2, 'DASH-C');
  v_pinactive uuid := tests.make_product(v_c, 'DASH-OFF');
  v_lot_exp uuid;
  v_lot_soon uuid;
  v_lot_ok uuid;
  v_lot_far uuid;
  v_staff uuid := tests.create_user('staff');
  v_cust uuid := tests.create_user('customer', v_c);
  v_r_open uuid;
  v_r_today uuid;
  v_r_ok uuid;
  v_i_open uuid;
  v_k record;
  v_low_before bigint;
  v_low_after bigint;
begin
  perform tests.set_tracking(v_pa, true, true, false);
  perform tests.set_tracking(v_pb, false, false, false);
  perform tests.set_tracking(v_pc, false, false, false);
  perform tests.set_tracking(v_pinactive, false, false, false);
  update public.products set reorder_point = 100 where id = v_pb;
  update public.products set reorder_point = 200 where id = v_pc;

  insert into public.lots (product_id, lot_no, expiry_date) values (v_pa, 'EXP', v_today - 1) returning id into v_lot_exp;
  insert into public.lots (product_id, lot_no, expiry_date) values (v_pa, 'SOON', v_today + 10) returning id into v_lot_soon;
  insert into public.lots (product_id, lot_no, expiry_date) values (v_pa, 'OK', v_today + 31) returning id into v_lot_ok;
  insert into public.lots (product_id, lot_no, expiry_date) values (v_pa, 'FAR', v_today + 200) returning id into v_lot_far;

  -- stock in warehouse w: A has four lots (one lot in two locations), B is low (30 of 100), C has stock in
  -- another warehouse only; an inactive product holds stock too
  perform tests.seed_movement(v_pa, v_s1, v_lot_exp, 5, 'receive', now() - interval '5 days');
  perform tests.seed_movement(v_pa, v_s1, v_lot_soon, 6, 'receive', now() - interval '5 days');
  perform tests.seed_movement(v_pa, v_s2, v_lot_soon, 4, 'receive', now() - interval '5 days');
  perform tests.seed_movement(v_pa, v_s1, v_lot_ok, 7, 'receive', now() - interval '5 days');
  perform tests.seed_movement(v_pa, v_s1, v_lot_far, 8, 'receive', now() - interval '5 days');
  perform tests.seed_movement(v_pb, v_s1, null, 30, 'receive', now() - interval '5 days');
  perform tests.seed_movement(v_pc, v_other, null, 9, 'receive', now() - interval '5 days');
  perform tests.seed_movement(v_pinactive, v_s1, null, 3, 'receive', now() - interval '5 days');
  update public.products set is_active = false where id = v_pinactive;

  -- today (Bangkok, 00:05) and yesterday (23:55): 40 received today, 100 yesterday, 12 issued today, 20 issued yesterday
  perform tests.seed_movement(v_pb, v_s1, null, 40, 'receive', v_today_early);
  perform tests.seed_movement(v_pb, v_s1, null, 100, 'receive', v_yesterday_late);
  perform tests.seed_movement(v_pb, v_s1, null, -12, 'issue', v_today_early);
  perform tests.seed_movement(v_pb, v_s1, null, -20, 'issue', v_yesterday_late);
  -- an adjustment and a transfer are neither received nor issued
  perform tests.seed_movement(v_pb, v_s1, null, -1, 'adjust', v_today_early);

  -- documents
  insert into public.inbound_receipts (receipt_no, customer_id, warehouse_id, received_date, created_by)
  values ('GR-DB-' || substr(md5(random()::text), 1, 8), v_c, v_w, v_today, v_staff) returning id into v_r_today;
  insert into public.inbound_receipts (receipt_no, customer_id, warehouse_id, received_date, created_by)
  values ('GR-DB-' || substr(md5(random()::text), 1, 8), v_c, v_w, v_today - 1, v_staff) returning id into v_r_ok;
  insert into public.inbound_receipts (receipt_no, customer_id, warehouse_id, received_date, created_by)
  values ('GR-DB-' || substr(md5(random()::text), 1, 8), v_c, v_w2, v_today, v_staff);
  -- r_today: expected 10, received 6 -> short -> a discrepancy; r_ok: expected 5, received 5 -> fine
  insert into public.inbound_receipt_expected (receipt_id, product_id, expected_qty) values (v_r_today, v_pb, 10), (v_r_ok, v_pb, 5);
  perform tests.seed_movement(v_pb, v_s2, null, 6, 'receive', now(), 'inbound_receipt', v_r_today);
  perform tests.seed_movement(v_pb, v_s2, null, 5, 'receive', now(), 'inbound_receipt', v_r_ok);

  insert into public.outbound_issues (issue_no, customer_id, warehouse_id, created_by)
  values ('GI-DB-' || substr(md5(random()::text), 1, 8), v_c, v_w, v_staff) returning id into v_i_open;
  insert into public.outbound_issues (issue_no, customer_id, warehouse_id, delivery_doc_no, delivered_date, created_by)
  values ('GI-DB-' || substr(md5(random()::text), 1, 8), v_c, v_w, 'DO-1', v_today, v_staff);
  insert into public.outbound_issues (issue_no, customer_id, warehouse_id, delivery_doc_no, created_by)
  values ('GI-DB-' || substr(md5(random()::text), 1, 8), v_c, v_w, 'DO-2', v_staff);
  insert into public.outbound_issues (issue_no, customer_id, warehouse_id, created_by, status, closed_at)
  values ('GI-DB-' || substr(md5(random()::text), 1, 8), v_c, v_w, v_staff, 'closed', now());

  -- KPIs for the test warehouse ---------------------------------------------------------------------
  perform tests.login_as(v_staff);
  select * into v_k from public.dashboard_stock_kpis(v_w);
  -- active products with stock in w: A and B (the inactive one is not counted; C is in w2)
  perform tests.assert_eq(v_k.active_skus_with_stock, 2::bigint, 'active SKUs with stock');
  -- A: 5+6+4+7+8 = 30; B: 30+40+100-12-20-1+6+5 = 148; inactive 3 -> 181
  perform tests.assert_eq(v_k.total_units_ea, 181::bigint, 'total units in the warehouse');
  perform tests.assert_eq(v_k.near_expiry_lots, 1::bigint, 'one lot expires within 30 days (a lot in two locations counts once)');
  perform tests.assert_eq(v_k.expired_lots_on_hand, 1::bigint, 'one expired lot is on hand');
  perform tests.assert_eq(v_k.receipts_today, 1::bigint, 'one receipt dated today in this warehouse');
  perform tests.assert_eq(v_k.units_received_today, 40::bigint + 6 + 5, 'units received today: the 00:05 Bangkok movement counts, 23:55 yesterday does not');
  perform tests.assert_eq(v_k.units_issued_today, 12::bigint, 'units issued today');
  perform tests.assert_eq(v_k.open_receipts_with_discrepancy, 1::bigint, 'one open receipt with a difference');
  perform tests.assert_eq(v_k.open_issues_missing_delivery_info, 2::bigint, 'two open issues lack a delivery document or date');
  perform tests.assert_eq((select k.receipts_today from public.dashboard_stock_kpis(v_w2) k), 1::bigint, 'the other warehouse has its own receipt');
  perform tests.assert_eq((select k.total_units_ea from public.dashboard_stock_kpis(v_w2) k), 9::bigint, 'the other warehouse has 9');

  -- low stock is product-wide: B (sellable 148 > 100) is not low yet; move it below
  select k.low_stock_count into v_low_before from public.dashboard_stock_kpis(null) k;
  perform tests.logout();
  perform tests.seed_movement(v_pb, v_s1, null, -100, 'issue', now());
  perform tests.login_as(v_staff);
  select k.low_stock_count into v_low_after from public.dashboard_stock_kpis(null) k;
  perform tests.assert_eq(v_low_after, v_low_before + 1, 'low-stock count rises by one when B drops below its reorder point');
  perform tests.assert(
    exists (select 1 from public.low_stock_products(500) l where l.product_id = v_pb and l.available = 48 and l.reorder_point = 100 and l.customer_code is not null),
    'low_stock_products lists B with its available and reorder point');
  perform tests.assert(
    not exists (select 1 from public.low_stock_products(500) l where l.product_id in (v_pa, v_pinactive)),
    'products without a reorder point, and inactive products, are not listed');
  perform tests.assert(
    (select l.product_id from public.low_stock_products(500) l where l.product_id in (v_pb, v_pc) order by l.available - l.reorder_point, l.sku limit 1) = v_pc,
    'ordered by available - reorder_point (C: 9 of 200 is further below than B: 48 of 100)');
  perform tests.assert_eq((select count(*) from public.low_stock_products(1)), 1::bigint, 'the limit applies');
  perform tests.assert_throws('select * from public.low_stock_products(0)', 'VALIDATION_FAILED');
  perform tests.assert_throws('select * from public.low_stock_products(501)', 'VALIDATION_FAILED');

  -- movements per day -------------------------------------------------------------------------------
  perform tests.assert_eq((select count(*) from public.dashboard_movements_daily(7, v_w)), 7::bigint, 'one row per day');
  perform tests.assert_eq((select count(*) from public.dashboard_movements_daily(30, v_w)), 30::bigint, '30 days by default');
  perform tests.assert_eq((select min(d.day) from public.dashboard_movements_daily(7, v_w) d), v_today - 6, 'first day');
  perform tests.assert_eq((select max(d.day) from public.dashboard_movements_daily(7, v_w) d), v_today, 'last day is the Bangkok date today');
  perform tests.assert(
    (select d.qty_in = 40 + 6 + 5 and d.qty_out = 12 + 100 from public.dashboard_movements_daily(7, v_w) d where d.day = v_today),
    'today: in 51 (the 00:05 movement belongs to today), out 112');
  perform tests.assert(
    (select d.qty_in = 100 and d.qty_out = 20 from public.dashboard_movements_daily(7, v_w) d where d.day = v_today - 1),
    'yesterday: the 23:55 movements');
  perform tests.assert(
    (select d.qty_in = 0 and d.qty_out = 0 from public.dashboard_movements_daily(7, v_w) d where d.day = v_today - 3),
    'a day without movements is a zero row');
  perform tests.assert_eq((select d.qty_in from public.dashboard_movements_daily(7, v_w2) d where d.day = v_today), 0::bigint, 'the warehouse filter applies');
  perform tests.assert_throws('select * from public.dashboard_movements_daily(0)', 'VALIDATION_FAILED');
  perform tests.assert_throws('select * from public.dashboard_movements_daily(367)', 'VALIDATION_FAILED');

  -- expiring lots -------------------------------------------------------------------------------------
  perform tests.assert_eq(
    (select jsonb_agg(jsonb_build_array(e.lot_no, e.days_left, e.on_hand, e.location_count) order by e.expiry_date, e.lot_no)
       from public.expiring_lots(30, 50, v_w) e),
    '[["EXP", -1, 5, 1], ["SOON", 10, 10, 2]]'::jsonb,
    'expired lot first, then the near lot with two locations summed');
  perform tests.assert_eq((select count(*) from public.expiring_lots(365, 50, v_w)), 4::bigint, 'a wider window includes the later lots');
  perform tests.assert_eq((select count(*) from public.expiring_lots(30, 1, v_w)), 1::bigint, 'the limit applies');
  perform tests.assert_throws('select * from public.expiring_lots(-1)', 'VALIDATION_FAILED');
  perform tests.assert_throws('select * from public.expiring_lots(30, 0)', 'VALIDATION_FAILED');

  -- recent movements ------------------------------------------------------------------------------------
  perform tests.assert_eq((select count(*) from public.recent_movements(5, v_w)), 5::bigint, 'the limit applies');
  perform tests.assert(
    (select r.qty_change = -100 and r.sku = 'DASH-B' and r.movement_type = 'issue' from public.recent_movements(5, v_w) r order by r.id desc limit 1),
    'newest first');
  perform tests.assert(
    exists (select 1 from public.recent_movements(50, v_w) r where r.doc_no like 'GR-DB-%'),
    'the document number of a receipt is shown');
  perform tests.assert(
    not exists (select 1 from public.recent_movements(200, v_w) r where r.sku = 'DASH-C'),
    'the warehouse filter applies');
  perform tests.assert_throws('select * from public.recent_movements(0)', 'VALIDATION_FAILED');

  -- pending documents -----------------------------------------------------------------------------------
  perform tests.assert_eq(
    (select jsonb_agg(p.problem order by p.problem) from public.dashboard_pending_documents(50, v_w) p),
    '["discrepancy", "missing_delivery_date", "missing_delivery_info"]'::jsonb,
    'the discrepancy receipt and the two issues, each with its problem');
  perform tests.assert_throws('select * from public.dashboard_pending_documents(0)', 'VALIDATION_FAILED');
  perform tests.logout();

  -- authorization ------------------------------------------------------------------------------------------
  perform tests.login_as(v_cust);
  perform tests.assert_throws('select * from public.dashboard_stock_kpis()', 'FORBIDDEN');
  perform tests.assert_throws('select * from public.dashboard_movements_daily()', 'FORBIDDEN');
  perform tests.assert_throws('select * from public.low_stock_products()', 'FORBIDDEN');
  perform tests.assert_throws('select * from public.expiring_lots()', 'FORBIDDEN');
  perform tests.assert_throws('select * from public.recent_movements()', 'FORBIDDEN');
  perform tests.assert_throws('select * from public.dashboard_pending_documents()', 'FORBIDDEN');
  perform tests.logout();
  update public.profiles set is_active = false where id = v_staff;
  perform tests.login_as(v_staff);
  perform tests.assert_throws('select * from public.dashboard_stock_kpis()', 'FORBIDDEN');
  perform tests.logout();
  perform tests.login_anon();
  perform tests.assert_throws('select * from public.dashboard_stock_kpis()', 'permission denied for function dashboard_stock_kpis');
  perform tests.assert_throws('select * from public.dashboard_movements_daily()', 'permission denied for function dashboard_movements_daily');
  perform tests.assert_throws('select * from public.low_stock_products()', 'permission denied for function low_stock_products');
  perform tests.assert_throws('select * from public.expiring_lots()', 'permission denied for function expiring_lots');
  perform tests.assert_throws('select * from public.recent_movements()', 'permission denied for function recent_movements');
  perform tests.assert_throws('select * from public.dashboard_pending_documents()', 'permission denied for function dashboard_pending_documents');
  perform tests.logout();
end;
$$;
