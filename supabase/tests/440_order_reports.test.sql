-- Phase 4 / A3: sales with orders (issue + pick - unpick - return), order, SLA and return reports,
-- and the order numbers on the dashboard.

do $$
declare
  v_today date := (now() at time zone 'Asia/Bangkok')::date;
  v_a uuid := tests.make_customer();
  v_w uuid := tests.make_warehouse();
  v_s1 uuid := tests.make_location(v_w, 'RP-S1');
  v_p uuid := tests.make_product(v_a, 'RP-P');
  v_staff uuid := tests.create_user('staff');
  v_cust uuid := tests.create_user('customer', v_a);
  v_other uuid := tests.create_user('customer', tests.make_customer());
  v_o1 uuid;
  v_o2 uuid;
  v_issue uuid;
  v_kpi_before numeric;
  v_kpi_after numeric;
  v_row record;
  v_pending uuid;
  v_picking uuid;
  v_packed uuid;
  v_overdue uuid;
begin
  perform tests.set_tracking(v_p, false, false, false);
  update public.products set selling_price = 20 where id = v_p;
  perform tests.seed_movement(v_p, v_s1, null, 100, 'receive', now(), null, null, null, 10);

  perform tests.login_as(v_staff);
  select k.sales_month_thb into v_kpi_before from public.dashboard_stock_kpis(v_w) k;
  -- an order of 6 is shipped, 1 unit comes back; a goods issue sells 2 more
  v_o1 := tests.ship_order(v_a, v_w, jsonb_build_array(jsonb_build_object('product_id', v_p, 'qty', 6)),
    jsonb_build_array(jsonb_build_object('product_id', v_p, 'location_id', v_s1, 'qty', 6)));
  perform public.receive_return(v_a, v_w, v_o1, 'customer_return', null, null,
    jsonb_build_array(jsonb_build_object('product_id', v_p, 'qty', 1, 'condition', 'good')), gen_random_uuid());
  v_issue := (public.create_outbound_issue(v_a, v_w, null, 'Campaign X', 'drop', null, null, gen_random_uuid()) ->> 'id')::uuid;
  perform public.issue_stock(v_issue, v_p, 2, null, null, null, gen_random_uuid());

  -- sales by product: issue 2 + pick 6 - return 1 = 7 units, 140 THB revenue, cost at 10
  select * into v_row from public.report_sales_by_product(v_a, v_today - 1, v_today + 1, null) r where r.row_kind = 'row';
  perform tests.assert_eq(v_row.qty_ea, 7::bigint, 'units: issue + pick - return');
  perform tests.assert_eq(v_row.revenue_thb, 100.00 + 40.00, 'revenue: 6 x 20 - 1 x 20 + 2 x 20 = 140');
  perform tests.assert_eq(v_row.cost_thb, 70.00, 'cost: 7 x 10');
  perform tests.assert_eq(v_row.margin_pct, 50.0, 'margin 50%');
  -- orders have no activity reference: a filter keeps only the issue
  select * into v_row from public.report_sales_by_product(v_a, v_today - 1, v_today + 1, 'Campaign X') r where r.row_kind = 'row';
  perform tests.assert_eq(v_row.qty_ea, 2::bigint, 'with an activity filter only the issue counts');
  perform tests.assert_eq(
    (select r.revenue_thb from public.report_sales_by_product(v_a, v_today - 1, v_today + 1, null) r where r.row_kind = 'total'), 140.00, 'total row');
  perform tests.assert_eq(
    (select r.revenue_thb from public.report_sales_daily(v_a, v_today - 1, v_today + 1) r where r.day = v_today), 140.00, 'sales by day');
  perform tests.assert_eq(
    (select r.revenue_thb from public.dashboard_sales_daily(3, v_w) r where r.day = v_today), 140.00, 'dashboard sales by day');
  select k.sales_month_thb into v_kpi_after from public.dashboard_stock_kpis(v_w) k;
  perform tests.assert_eq(v_kpi_after - v_kpi_before, 140.00, 'the monthly sales KPI follows');
  perform tests.assert_eq((select k.gross_profit_month_thb from public.dashboard_stock_kpis(v_w) k), 70.00, 'gross profit: 140 - 70');
  perform tests.assert_eq(
    (select r.qty_out from public.dashboard_movements_daily(3, v_w) r where r.day = v_today), 7::bigint, 'units out on the chart: 2 + 6 - 1');
  -- recent activity names the order and the return
  perform tests.assert(
    exists (select 1 from public.dashboard_recent_documents(20, v_w) d where d.doc_kind = 'order' and d.doc_no = (select order_no from public.orders where id = v_o1)),
    'recent activity has the order');
  perform tests.assert(
    exists (select 1 from public.dashboard_recent_documents(20, v_w) d where d.doc_kind = 'return' and d.doc_no like 'RT-%'),
    'recent activity has the return');
  perform tests.logout();

  -- the merchant's own view, and nobody else's
  -- (owner decision 2026-10-14: the merchant sees no sales; the portal KPIs count orders instead)
  perform tests.login_as(v_cust);
  perform tests.assert_eq((select k.orders_in_progress from public.portal_kpis() k), 0::bigint, 'portal KPI: no order in progress yet');
  perform tests.assert_eq((select k.shipped_week from public.portal_kpis() k), 1::bigint, 'portal KPI: the shipped order counts this week');
  perform tests.logout();
  perform tests.login_as(v_other);
  perform tests.assert_eq((select k.shipped_week from public.portal_kpis() k), 0::bigint, 'another merchant has no shipped orders');
  perform tests.assert_eq((select k.orders_in_progress from public.portal_kpis() k), 0::bigint, 'another merchant has no orders in progress');
  perform tests.logout();

  -- dashboard order numbers: one order in each state
  perform tests.login_as(v_staff);
  v_pending := tests.new_order(v_a, v_w, jsonb_build_array(jsonb_build_object('product_id', v_p, 'qty', 1)));
  v_picking := tests.new_order(v_a, v_w, jsonb_build_array(jsonb_build_object('product_id', v_p, 'qty', 2)));
  perform tests.pick(tests.item_of(v_picking, v_p), v_s1, null, 1);
  v_packed := tests.new_order(v_a, v_w, jsonb_build_array(jsonb_build_object('product_id', v_p, 'qty', 1)));
  perform tests.pick(tests.item_of(v_packed, v_p), v_s1, null, 1);
  perform public.mark_packed(v_packed, gen_random_uuid());
  v_overdue := tests.new_order(v_a, v_w, jsonb_build_array(jsonb_build_object('product_id', v_p, 'qty', 1)));
  perform tests.logout();
  update public.orders set sla_due_at = now() - interval '1 hour' where id = v_overdue;
  perform tests.login_as(v_staff);
  perform tests.assert_eq(
    (select jsonb_build_array(k.created_today, k.pending, k.picking, k.packed, k.shipped_today, k.overdue) from public.dashboard_order_kpis(v_w) k),
    '[5, 2, 1, 1, 1, 1]'::jsonb, 'created today, pending, picking, packed, shipped today, overdue');
  perform tests.logout();
  perform tests.login_as(v_cust);
  perform tests.assert_eq((select k.orders_in_progress from public.portal_kpis() k), 4::bigint, 'portal KPI: 2 pending + 1 picking + 1 packed');
  perform tests.assert_eq((select k.shipped_week from public.portal_kpis() k), 1::bigint, 'portal KPI: still one shipped order');
  perform tests.logout();
  perform tests.login_as(v_staff);
  perform tests.assert_eq(
    (select jsonb_agg(jsonb_build_array(a.kind, a.order_id = v_overdue or a.order_id = v_packed or a.order_id = v_pending) order by a.ord)
       from (select a.*, row_number() over () as ord from public.dashboard_order_actions(20, v_w) a) a),
    '[["overdue", true], ["to_ship", true], ["to_pick", true]]'::jsonb, 'overdue first, then to ship, then to pick; a picking order is not listed');

  -- reports
  perform tests.assert_eq(
    (select jsonb_agg(jsonb_build_array(r.status, r.orders, r.units_ordered, r.units_shipped) order by r.status)
       from public.report_orders_summary(v_today, v_today, v_a, v_w) r),
    '[["pending", 2, 2, 0], ["picking", 1, 2, 0], ["packed", 1, 1, 0], ["shipped", 1, 6, 6]]'::jsonb, 'orders by status (enum order)');
  perform tests.assert_eq((select sum(r.orders) from public.report_orders_summary(v_today, v_today, null, v_w) r), 5::numeric, 'warehouse filter');
  perform tests.assert_eq((select count(*) from public.report_orders_summary(v_today, v_today, gen_random_uuid(), null)), 0::bigint, 'no orders for another customer');

  -- SLA: the first order shipped on time; make a second one late
  v_o2 := tests.new_order(v_a, v_w, jsonb_build_array(jsonb_build_object('product_id', v_p, 'qty', 1)));
  perform tests.pick(tests.item_of(v_o2, v_p), v_s1, null, 1);
  perform public.mark_packed(v_o2, gen_random_uuid());
  perform tests.logout();
  update public.orders set sla_due_at = now() - interval '2 hours' where id = v_o2;
  perform tests.login_as(v_staff);
  perform public.mark_shipped(v_o2, 'JT', null, 'JT123456', gen_random_uuid());
  select * into v_row from public.report_sla(v_today, v_today, v_a) r;
  perform tests.assert_eq(v_row.orders_shipped, 2::bigint, 'two shipped');
  perform tests.assert_eq(v_row.on_time, 1::bigint, 'one on time');
  perform tests.assert_eq(v_row.on_time_pct, 50.0, 'on time 50%');
  perform tests.assert(v_row.avg_hours >= 0 and v_row.p90_hours >= 0, 'hours are reported');
  perform tests.assert_eq(v_row.overdue_now, 1::bigint, 'one open order is overdue now');
  perform tests.assert_eq((select r.shipped from public.report_sla_daily(v_today, v_today, v_a) r), 2::bigint, 'SLA chart: shipped');
  perform tests.assert_eq((select r.on_time from public.report_sla_daily(v_today, v_today, v_a) r), 1::bigint, 'SLA chart: on time');
  perform tests.assert_eq((select r.orders_shipped from public.report_sla(v_today, v_today, gen_random_uuid()) r), 0::bigint, 'nothing for another customer');

  -- returns report: 1 good return of the first order, 1 damaged
  perform public.receive_return(v_a, v_w, v_o2, 'damaged_in_transit', null, null,
    jsonb_build_array(jsonb_build_object('product_id', v_p, 'qty', 1, 'condition', 'damaged')), gen_random_uuid());
  perform tests.assert_eq(
    (select jsonb_agg(jsonb_build_array(r.row_kind, r.reason, r.returns_count, r.units_good, r.units_damaged) order by (r.row_kind = 'total'), r.reason)
       from public.report_returns(v_today, v_today, v_a) r),
    '[["reason", "customer_return", 1, 1, 0], ["reason", "damaged_in_transit", 1, 0, 1], ["total", null, 2, 1, 1]]'::jsonb, 'returns by reason and the total');
  select * into v_row from public.report_returns(v_today, v_today, v_a) r where r.row_kind = 'total';
  perform tests.assert_eq(v_row.returned_orders, 2::bigint, 'two orders had a return');
  perform tests.assert_eq(v_row.shipped_orders, 2::bigint, 'two orders shipped');
  perform tests.assert_eq(v_row.return_rate_pct, 100.0, 'return rate 100%');

  -- argument checks
  perform tests.assert_throws(format('select * from public.report_sla(%L, %L, null)', v_today, v_today - 1), 'VALIDATION_FAILED');
  perform tests.assert_throws(format('select * from public.report_orders_summary(%L, %L)', v_today - 400, v_today), 'RANGE_TOO_LARGE');
  perform tests.assert_throws(format('select * from public.report_returns(%L, %L)', v_today - 400, v_today), 'RANGE_TOO_LARGE');
  perform tests.assert_throws('select * from public.dashboard_order_actions(0, null)', 'VALIDATION_FAILED');
  perform tests.logout();

  -- merchants and anonymous callers cannot use the staff reports
  perform tests.login_as(v_cust);
  perform tests.assert_throws(format('select * from public.report_orders_summary(%L, %L)', v_today, v_today), 'FORBIDDEN');
  perform tests.assert_throws(format('select * from public.report_sla(%L, %L)', v_today, v_today), 'FORBIDDEN');
  perform tests.assert_throws(format('select * from public.report_sla_daily(%L, %L)', v_today, v_today), 'FORBIDDEN');
  perform tests.assert_throws(format('select * from public.report_returns(%L, %L)', v_today, v_today), 'FORBIDDEN');
  perform tests.assert_throws('select * from public.dashboard_order_kpis(null)', 'FORBIDDEN');
  perform tests.assert_throws('select * from public.dashboard_order_actions(5, null)', 'FORBIDDEN');
  perform tests.logout();
  perform tests.login_anon();
  perform tests.assert_throws(format('select * from public.report_sla(%L, %L)', v_today, v_today), 'permission denied for function report_sla');
  perform tests.assert_throws('select * from public.dashboard_order_kpis(null)', 'permission denied for function dashboard_order_kpis');
  perform tests.logout();

  perform tests.assert_ledger_consistent();
  perform tests.assert_cost_consistent();
  perform tests.assert_orders_consistent();
end;
$$;
