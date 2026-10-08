-- Phase 3b / A6, C: stock value, value by activity, loss value, KPIs, portal isolation.

create function tests.new_receipt3(p_customer uuid, p_warehouse uuid)
returns uuid
language sql
as $$
  select (public.create_inbound_receipt(p_customer, p_warehouse, 'INV-R', null, null, null, gen_random_uuid()) ->> 'id')::uuid;
$$;

create function tests.recv_cost(
  p_receipt uuid, p_product uuid, p_location uuid, p_qty integer, p_cost numeric default null,
  p_lot text default null, p_expiry date default null
)
returns jsonb
language sql
as $$
  select public.receive_stock(p_receipt, p_product, p_location, p_qty, null, p_lot, p_expiry, null,
                              gen_random_uuid(), null, false, p_cost, null);
$$;

create function tests.new_issue3(p_customer uuid, p_warehouse uuid, p_activity text default 'Cost test', p_delivered date default null)
returns uuid
language sql
as $$
  select (public.create_outbound_issue(p_customer, p_warehouse, null, p_activity, null, p_delivered, null, gen_random_uuid()) ->> 'id')::uuid;
$$;

-- As-of valuation from the ledger ----------------------------------------------------------------------
do $$
declare
  v_c uuid := tests.make_customer();
  v_w uuid := tests.make_warehouse();
  v_recv uuid := tests.special_location(v_w, 'receiving');
  v_p uuid := tests.make_product(v_c, 'VAL-1');
  v_staff uuid := tests.create_user('staff');
  v_admin uuid := tests.create_user('admin');
  v_i uuid;
  v_today date := (now() at time zone 'Asia/Bangkok')::date;
  v_row record;
begin
  perform tests.set_tracking(v_p, false, false, false);
  -- history written straight into the ledger (a past day cannot be made with the RPCs)
  perform tests.seed_movement(v_p, v_recv, null, 10, 'receive', now() - interval '5 days', null, null, null, 20);   -- 10 EA at 20, 5 days ago
  perform tests.seed_movement(v_p, v_recv, null, 30, 'receive', now() - interval '3 days', null, null, null, 24);   -- 30 EA at 24, 3 days ago
  perform tests.login_as(v_staff);
  v_i := tests.new_issue3(v_c, v_w);
  perform public.issue_stock(v_i, v_p, 15, null, null, null, gen_random_uuid());   -- today
  perform tests.logout();
  perform tests.assert_cost_consistent();

  perform tests.login_as(v_staff);
  -- six days ago: nothing yet
  perform tests.assert_eq((select count(*) from public.report_stock_valuation(v_c, v_today - 6) where row_kind = 'row'), 0::bigint, 'nothing before the first receipt');
  -- four days ago: only the first receipt
  select * into v_row from public.report_stock_valuation(v_c, v_today - 4) where row_kind = 'row';
  perform tests.assert(v_row.qty_ea = 10 and v_row.avg_unit_cost = 20 and v_row.total_value_thb = 200.00 and not v_row.no_cost, 'as of 4 days ago: 10 EA, average 20, value 200.00');
  -- two days ago: both receipts, the average is 23
  select * into v_row from public.report_stock_valuation(v_c, v_today - 2) where row_kind = 'row';
  perform tests.assert(v_row.qty_ea = 40 and v_row.avg_unit_cost = 23 and v_row.total_value_thb = 920.00, 'as of 2 days ago: 40 EA, average 23, value 920.00');
  -- today: after the issue (the later movement is ignored for the past dates above)
  select * into v_row from public.report_stock_valuation(v_c, null) where row_kind = 'row';
  perform tests.assert(v_row.qty_ea = 25 and v_row.avg_unit_cost = 23 and v_row.total_value_thb = 575.00 and v_row.value_thb = 575.00, 'today: 25 EA, average 23, value 575.00');
  perform tests.assert(
    (select qty_ea = 25 and total_value_thb = 575.00 and lots_without_cost = 0 from public.report_stock_valuation(v_c, null) where row_kind = 'total'),
    'the total row');
  perform tests.assert_eq((select count(*) from public.report_stock_valuation(v_c, null) where row_kind = 'total'), 1::bigint, 'one total row');
  perform tests.logout();

  -- a revaluation changes the value from its day on; a past day keeps the old value
  perform tests.login_as(v_admin, 'aal2');
  perform public.revalue_cost_pool(v_p, null, 25, 'invoice corrected', gen_random_uuid());
  perform tests.logout();
  perform tests.login_as(v_staff);
  select * into v_row from public.report_stock_valuation(v_c, null) where row_kind = 'row';
  perform tests.assert(v_row.avg_unit_cost = 25 and v_row.total_value_thb = 625.00, 'after the revaluation: 25 EA x 25 = 625.00');
  select * into v_row from public.report_stock_valuation(v_c, v_today - 2) where row_kind = 'row';
  perform tests.assert(v_row.avg_unit_cost = 23 and v_row.total_value_thb = 920.00, 'a past day ignores the later revaluation');
  perform tests.logout();
  perform tests.assert_cost_consistent();
end;
$$;

-- No cost flag, damaged stock shown separately ---------------------------------------------------------
do $$
declare
  v_c uuid := tests.make_customer();
  v_w uuid := tests.make_warehouse();
  v_recv uuid := tests.special_location(v_w, 'receiving');
  v_p uuid := tests.make_product(v_c, 'VAL-DMG');
  v_nocost uuid := tests.make_product(v_c, 'VAL-NOCOST');
  v_staff uuid := tests.create_user('staff');
  v_cust uuid := tests.create_user('customer', v_c);
  v_r uuid;
  v_row record;
begin
  perform tests.set_tracking(v_p, false, false, false);
  perform tests.set_tracking(v_nocost, false, false, false);
  perform tests.login_as(v_staff);
  v_r := tests.new_receipt3(v_c, v_w);
  perform tests.recv_cost(v_r, v_p, v_recv, 10, 12.5);
  perform tests.recv_cost(v_r, v_nocost, v_recv, 7);
  perform public.adjust_stock(v_p, v_recv, null, -4, 'damaged', null, gen_random_uuid());
  perform tests.logout();

  perform tests.login_as(v_staff);
  select * into v_row from public.report_stock_valuation(v_c, null) where row_kind = 'row' and sku = 'VAL-DMG';
  perform tests.assert(v_row.qty_ea = 6 and v_row.qty_damaged_ea = 4 and v_row.total_value_thb = 125.00
                       and v_row.damaged_value_thb = 50.00 and v_row.value_thb = 75.00, 'damaged stock is shown separately (6 sellable, 4 damaged)');
  select * into v_row from public.report_stock_valuation(v_c, null) where row_kind = 'row' and sku = 'VAL-NOCOST';
  perform tests.assert(v_row.no_cost and v_row.total_value_thb is null and v_row.avg_unit_cost is null and v_row.qty_ea = 7, 'a pool without a cost is flagged and has no value');
  perform tests.assert(
    (select lots_without_cost = 1 and total_value_thb = 125.00 from public.report_stock_valuation(v_c, null) where row_kind = 'total'),
    'the total counts one pool without a cost and leaves it out of the value');

  -- v_stock_on_hand and the stock list totals
  perform tests.assert(
    (select unit_cost = 12.5 and value_thb = 75.00 from public.v_stock_on_hand where sku = 'VAL-DMG' and location_kind = 'receiving'),
    'v_stock_on_hand: value of 6 EA at 12.50');
  perform tests.assert(
    (select unit_cost is null and value_thb is null from public.v_stock_on_hand where sku = 'VAL-NOCOST'),
    'v_stock_on_hand: no cost, no value');
  perform tests.assert(
    (select total_value_thb = 125.00 and rows_without_cost = 1 from public.stock_on_hand_totals(v_c)),
    'stock list totals: 75.00 + 50.00 and one row without a cost');

  -- the client stock report carries the value of the sellable stock
  select * into v_row from public.report_client_stock(v_c) where material_code = 'VAL-DMG';
  perform tests.assert(v_row.qty_ea = 6 and v_row.unit_cost = 12.5 and v_row.value_thb = 75.00, 'client stock report: value columns');
  select * into v_row from public.report_client_stock(v_c) where material_code = 'VAL-NOCOST';
  perform tests.assert(v_row.unit_cost is null and v_row.value_thb is null, 'client stock report: no cost');

  -- the client movement report: receipts positive, issues negative
  perform tests.assert(
    (select unit_cost = 12.5 and value_thb = 125.00 from public.report_client_movements(v_c, current_date - 1, current_date + 1) where material_code = 'VAL-DMG' and doc_type = 'receive'),
    'client movements: a receipt has a positive value');
  perform tests.assert(
    (select value_thb is null from public.report_client_movements(v_c, current_date - 1, current_date + 1) where material_code = 'VAL-NOCOST'),
    'client movements: no cost, no value');
  perform tests.logout();

  -- the brand owner sees the same through the portal
  perform tests.login_as(v_cust);
  perform tests.assert(
    (select unit_cost = 12.5 and value_thb = 75.00 from public.portal_stock() where material_code = 'VAL-DMG'),
    'portal_stock: value of the sellable stock');
  perform tests.assert(
    (select stock_value_thb = 75.00 and lots_without_cost = 1 from public.portal_kpis()),
    'portal_kpis: value without the damaged stock, one pool without a cost');
  perform tests.assert(
    (select unit_cost = 12.5 and value_thb = 125.00 from public.portal_client_movements(current_date - 1, current_date + 1) where material_code = 'VAL-DMG' and doc_type = 'receive'),
    'portal_client_movements: value columns');
  perform tests.logout();

  perform tests.login_as(v_staff);
  perform tests.assert(
    (select stock_value_thb >= 125.00 and lots_without_cost >= 1 from public.dashboard_stock_kpis()),
    'dashboard_stock_kpis: value and lots without a cost');
  perform tests.logout();
end;
$$;

-- Value issued per activity, loss value ---------------------------------------------------------------
do $$
declare
  v_c uuid := tests.make_customer();
  v_other uuid := tests.make_customer();
  v_w uuid := tests.make_warehouse();
  v_recv uuid := tests.special_location(v_w, 'receiving');
  v_p uuid := tests.make_product(v_c, 'ACT-1');
  v_q uuid := tests.make_product(v_c, 'ACT-2');
  v_po uuid := tests.make_product(v_other, 'ACT-O');
  v_staff uuid := tests.create_user('staff');
  v_cust uuid := tests.create_user('customer', v_c);
  v_cust_other uuid := tests.create_user('customer', v_other);
  v_r uuid;
  v_ro uuid;
  v_i1 uuid;
  v_i2 uuid;
  v_i3 uuid;
  v_today date := (now() at time zone 'Asia/Bangkok')::date;
begin
  perform tests.set_tracking(v_p, false, false, false);
  perform tests.set_tracking(v_q, false, false, false);
  perform tests.set_tracking(v_po, false, false, false);
  perform tests.login_as(v_staff);
  v_r := tests.new_receipt3(v_c, v_w);
  v_ro := tests.new_receipt3(v_other, v_w);
  perform tests.recv_cost(v_r, v_p, v_recv, 100, 10);
  perform tests.recv_cost(v_r, v_q, v_recv, 100, 40);
  perform tests.recv_cost(v_ro, v_po, v_recv, 100, 999);
  v_i1 := tests.new_issue3(v_c, v_w, 'Pet Expo');
  v_i2 := tests.new_issue3(v_c, v_w, 'Pet Expo');
  v_i3 := tests.new_issue3(v_c, v_w, null);
  perform public.issue_stock(v_i1, v_p, 5, null, null, null, gen_random_uuid());     -- 50.00
  perform public.issue_stock(v_i1, v_q, 2, null, null, null, gen_random_uuid());     -- 80.00
  perform public.issue_stock(v_i2, v_p, 10, null, null, null, gen_random_uuid());    -- 100.00
  perform public.issue_stock(v_i3, v_q, 1, null, null, null, gen_random_uuid());     -- 40.00, no activity
  perform tests.logout();

  perform tests.login_as(v_staff);
  perform tests.assert(
    (select issued_ea = 17 and value_thb = 230.00 and documents = 2 from public.report_value_by_activity(v_c, v_today - 1, v_today + 1) where row_kind = 'row' and activity = 'Pet Expo'),
    'Pet Expo: 17 EA, 230.00 over 2 documents');
  perform tests.assert(
    (select issued_ea = 1 and value_thb = 40.00 and documents = 1 from public.report_value_by_activity(v_c, v_today - 1, v_today + 1) where row_kind = 'row' and activity is null),
    'issues without an activity are one row');
  perform tests.assert(
    (select issued_ea = 18 and value_thb = 270.00 and documents = 3 and rows_without_cost = 0 from public.report_value_by_activity(v_c, v_today - 1, v_today + 1) where row_kind = 'total'),
    'the total row');
  perform tests.assert_eq((select count(*) from public.report_value_by_activity(v_c, v_today - 10, v_today - 5) where row_kind = 'row'), 0::bigint, 'outside the range there is nothing');
  perform tests.assert_throws(format('select * from public.report_value_by_activity(%L, %L, %L)', v_c, v_today, v_today - 1), 'VALIDATION_FAILED');
  perform tests.assert_throws(format('select * from public.report_value_by_activity(%L, %L, %L)', v_c, v_today - 400, v_today), 'RANGE_TOO_LARGE');
  -- drill-down to the documents
  perform tests.assert_eq((select count(*) from public.report_value_by_activity_documents(v_c, v_today - 1, v_today + 1, 'Pet Expo')), 2::bigint, 'two documents behind Pet Expo');
  perform tests.assert(
    (select bool_and(value_thb in (130.00, 100.00)) from public.report_value_by_activity_documents(v_c, v_today - 1, v_today + 1, 'Pet Expo')),
    'document values 130.00 and 100.00');
  perform tests.assert_eq((select count(*) from public.report_value_by_activity_documents(v_c, v_today - 1, v_today + 1, null)), 1::bigint, 'one document without an activity');
  perform tests.logout();

  -- customers do not call the staff reports; the portal gives them their own numbers only
  perform tests.login_as(v_cust);
  perform tests.assert_throws(format('select * from public.report_value_by_activity(%L, %L, %L)', v_c, v_today - 1, v_today + 1), 'FORBIDDEN');
  perform tests.assert_throws(format('select * from public.report_stock_valuation(%L, null)', v_c), 'FORBIDDEN');
  perform tests.assert_throws(format('select * from public.report_loss_value(%L, %L, %L)', v_c, v_today - 1, v_today + 1), 'FORBIDDEN');
  perform tests.assert(
    (select value_thb = 270.00 from public.portal_value_by_activity(v_today - 1, v_today + 1) where row_kind = 'total'),
    'the portal report: the owner sees its own value');
  perform tests.assert_eq(
    (select count(*) from public.portal_value_by_activity(v_today - 1, v_today + 1) where row_kind = 'row'), 2::bigint, 'two activity rows');
  perform tests.logout();
  perform tests.login_as(v_cust_other);
  perform tests.assert(
    (select value_thb = 0 and issued_ea = 0 from public.portal_value_by_activity(v_today - 1, v_today + 1) where row_kind = 'total'),
    'another brand owner sees none of it');
  perform tests.assert(
    (select stock_value_thb = 99900.00 from public.portal_kpis()),
    'the other brand owner sees its own stock value only');
  perform tests.logout();
  perform tests.login_anon();
  perform tests.assert_throws(format('select * from public.portal_value_by_activity(%L, %L)', v_today - 1, v_today), 'permission denied for function portal_value_by_activity');
  perform tests.assert_throws(format('select * from public.report_stock_valuation(%L, null)', v_c), 'permission denied for function report_stock_valuation');
  perform tests.logout();

  -- loss value: damaged, lost and count_mismatch (a count difference can go both ways)
  perform tests.login_as(v_staff);
  perform public.adjust_stock(v_p, v_recv, null, -3, 'damaged', null, gen_random_uuid());        -- 30.00 loss, once
  perform public.adjust_stock(v_p, v_recv, null, -2, 'lost', 'missing from the pallet', gen_random_uuid());   -- 20.00
  perform public.adjust_stock(v_q, v_recv, null, -4, 'count_mismatch', null, gen_random_uuid());   -- 160.00
  perform public.adjust_stock(v_q, v_recv, null, 1, 'count_mismatch', null, gen_random_uuid());    -- -40.00 (found back)
  perform public.adjust_stock(v_q, v_recv, null, 1, 'found', null, gen_random_uuid());            -- not a loss reason
  perform tests.assert(
    (select qty_ea = 3 and value_thb = 30.00 from public.report_loss_value(v_c, v_today - 1, v_today + 1) where row_kind = 'row' and reason = 'damaged' and sku = 'ACT-1'),
    'damaged counts the stock that left the sellable stock once');
  perform tests.assert(
    (select value_thb = 20.00 from public.report_loss_value(v_c, v_today - 1, v_today + 1) where row_kind = 'row' and reason = 'lost'),
    'lost');
  perform tests.assert(
    (select qty_ea = 3 and value_thb = 120.00 from public.report_loss_value(v_c, v_today - 1, v_today + 1) where row_kind = 'row' and reason = 'count_mismatch'),
    'count_mismatch is the net of both directions');
  perform tests.assert(
    (select value_thb = 30.00 from public.report_loss_value(v_c, v_today - 1, v_today + 1) where row_kind = 'subtotal' and reason = 'damaged'),
    'subtotal per reason');
  perform tests.assert(
    (select value_thb = 170.00 and rows_without_cost = 0 from public.report_loss_value(v_c, v_today - 1, v_today + 1) where row_kind = 'total'),
    'grand total 30 + 20 + 120');
  perform tests.assert_eq((select count(*) from public.report_loss_value(v_c, v_today - 10, v_today - 5)), 1::bigint, 'an empty range has only the total row');
  perform tests.logout();
  perform tests.assert_ledger_consistent();
  perform tests.assert_cost_consistent();
end;
$$;
