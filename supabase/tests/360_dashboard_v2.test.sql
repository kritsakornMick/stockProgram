-- Phase 3b / F2: dashboard_recent_documents (grouped per document) and dashboard_sales_daily.

do $$
declare
  v_c uuid := tests.make_customer();
  v_w uuid := tests.make_warehouse();
  v_w2 uuid := tests.make_warehouse();
  v_recv uuid := tests.special_location(v_w, 'receiving');
  v_s1 uuid := tests.make_location(v_w, 'DR-S1');
  v_other uuid := tests.special_location(v_w2, 'receiving');
  v_p1 uuid := tests.make_product(v_c, 'DR-1');
  v_p2 uuid := tests.make_product(v_c, 'DR-2');
  v_p3 uuid := tests.make_product(v_c, 'DR-3');
  v_staff uuid := tests.create_user('staff');
  v_cust uuid := tests.create_user('customer', v_c);
  v_r uuid;
  v_i uuid;
  v_receipt_no text;
  v_issue_no text;
  v_today date := (now() at time zone 'Asia/Bangkok')::date;
begin
  perform tests.set_tracking(v_p1, false, false, false);
  perform tests.set_tracking(v_p2, false, false, false);
  perform tests.set_tracking(v_p3, false, false, false);
  update public.products set selling_price = 10 where id = v_p1;

  perform tests.login_as(v_staff);
  v_r := (public.create_inbound_receipt(v_c, v_w, 'INV-DR', null, null, null, gen_random_uuid()) ->> 'id')::uuid;
  perform public.receive_stock(v_r, v_p1, v_recv, 50, null, null, null, null, gen_random_uuid(), null, false, 5, null);
  perform public.receive_stock(v_r, v_p2, v_recv, 20, null, null, null, null, gen_random_uuid());
  perform public.receive_stock(v_r, v_p3, v_recv, 6, null, null, null, null, gen_random_uuid());
  select receipt_no into v_receipt_no from public.inbound_receipts where id = v_r;
  v_i := (public.create_outbound_issue(v_c, v_w, null, 'Dash', null, null, null, gen_random_uuid()) ->> 'id')::uuid;
  perform public.issue_stock(v_i, v_p1, 8, null, null, null, gen_random_uuid());
  select issue_no into v_issue_no from public.outbound_issues where id = v_i;
  perform public.transfer_stock(v_p2, null, v_recv, v_s1, 7, gen_random_uuid());
  perform public.adjust_stock(v_p3, v_recv, null, -2, 'lost', null, gen_random_uuid());

  -- one row per document, not per movement
  perform tests.assert(
    (select line_count = 3 and qty_ea = 76 and doc_kind = 'receipt' and customer_code is not null
       from public.dashboard_recent_documents(100) where doc_no = v_receipt_no),
    'a receipt of 3 products is one row: 3 lines, +76 EA');
  perform tests.assert(
    (select line_count = 1 and qty_ea = -8 and doc_kind = 'issue' from public.dashboard_recent_documents(100) where doc_no = v_issue_no),
    'an issue is one row with the quantity that left (negative)');
  perform tests.assert(
    (select qty_ea = 7 and doc_kind = 'transfer' and doc_no is null from public.dashboard_recent_documents(100, v_w) where doc_kind = 'transfer' and doc_id is not null limit 1),
    'a transfer is one row with the quantity moved');
  perform tests.assert(
    (select qty_ea = -2 and doc_kind = 'adjustment' from public.dashboard_recent_documents(100, v_w) where doc_kind = 'adjustment' limit 1),
    'an adjustment is one row');
  perform tests.assert_eq((select count(*) from public.dashboard_recent_documents(100, v_w)), 4::bigint, 'four documents in the warehouse');
  perform tests.assert_eq((select count(*) from public.dashboard_recent_documents(100, v_w2)), 0::bigint, 'the warehouse filter');
  perform tests.assert_eq((select count(*) from public.dashboard_recent_documents(2)), 2::bigint, 'the limit');
  perform tests.assert((select bool_and(created_at <= lag_at) from (select created_at, lag(created_at) over (order by created_at desc) as lag_at from public.dashboard_recent_documents(100)) x where lag_at is not null) is not false, 'newest first');
  perform tests.assert_throws('select * from public.dashboard_recent_documents(0)', 'VALIDATION_FAILED');
  perform tests.assert_throws('select * from public.dashboard_recent_documents(101)', 'VALIDATION_FAILED');

  -- sales per day: every day of the range, today has the revenue (8 EA x 10.00)
  perform tests.assert_eq((select count(*) from public.dashboard_sales_daily(30)), 30::bigint, '30 days');
  perform tests.assert_eq((select revenue_thb from public.dashboard_sales_daily(30, v_w) where day = v_today), 80.00::numeric, 'today: 8 x 10.00');
  perform tests.assert_eq((select sum(revenue_thb) from public.dashboard_sales_daily(30, v_w2)), 0::numeric, 'another warehouse sold nothing');
  perform tests.assert_eq((select min(day) from public.dashboard_sales_daily(5)), v_today - 4, 'the range ends today');
  perform tests.assert_throws('select * from public.dashboard_sales_daily(0)', 'VALIDATION_FAILED');
  perform tests.assert_throws('select * from public.dashboard_sales_daily(367)', 'VALIDATION_FAILED');
  perform tests.logout();

  perform tests.login_as(v_cust);
  perform tests.assert_throws('select * from public.dashboard_recent_documents()', 'FORBIDDEN');
  perform tests.assert_throws('select * from public.dashboard_sales_daily()', 'FORBIDDEN');
  perform tests.logout();
  perform tests.login_anon();
  perform tests.assert_throws('select * from public.dashboard_recent_documents()', 'permission denied for function dashboard_recent_documents');
  perform tests.assert_throws('select * from public.dashboard_sales_daily()', 'permission denied for function dashboard_sales_daily');
  perform tests.logout();
  perform tests.assert_cost_consistent();
end;
$$;
