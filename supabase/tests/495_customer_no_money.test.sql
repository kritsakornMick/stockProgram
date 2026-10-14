-- Owner decision 2026-10-14: customers (brand owners) never see any money: no cost, selling price,
-- stock value, sales, revenue, gross profit, service fee, rate card or invoice. Staff and admin keep
-- everything. This file pins the rule at the database level: the portal functions, the money columns,
-- the money tables, the customer-callable functions and the notifications a customer reads.

do $$
declare
  v_today date := (now() at time zone 'Asia/Bangkok')::date;
  v_month date := (date_trunc('month', now() at time zone 'Asia/Bangkok') - interval '1 month')::date;
  v_money text := '(cost|price|value|revenue|profit|sales|amount|fee|thb|vat|total_thb)';
  v_a uuid := tests.make_customer();
  v_b uuid := tests.make_customer();
  v_w uuid := tests.make_warehouse();
  v_s1 uuid := tests.make_location(v_w, 'NM-S1');
  v_pa uuid := tests.make_product(v_a, 'NM-A1');
  v_pb uuid := tests.make_product(v_b, 'NM-B1');
  v_staff uuid := tests.create_user('staff');
  v_admin uuid := tests.create_user('admin');
  v_ua uuid := tests.create_user('customer', v_a);
  v_ub uuid := tests.create_user('customer', v_b);
  v_order uuid;
  v_receipt uuid;
  v_invoice uuid;
  v_keys text[];
  v_expected text[];
  v_fn text;
  v_table text;
  v_col text;
  v_n bigint;
  v_json jsonb;
begin
  perform tests.set_tracking(v_pa, false, false, false);
  perform tests.set_tracking(v_pb, false, false, false);
  update public.products set standard_cost = 8, selling_price = 20, reorder_point = 10 where id in (v_pa, v_pb);
  perform tests.seed_movement(v_pa, v_s1, null, 100, 'receive', now() - interval '40 days', null, null, null, 8);
  perform tests.seed_movement(v_pb, v_s1, null, 100, 'receive', now() - interval '40 days', null, null, null, 8);

  -- an order that ships (a sale with a price), a receipt with an expected line that has a cost,
  -- a finalized invoice, a low-stock alert
  perform tests.login_as(v_staff);
  v_order := tests.ship_order(v_a, v_w,
    jsonb_build_array(jsonb_build_object('product_id', v_pa, 'qty', 6)),
    jsonb_build_array(jsonb_build_object('product_id', v_pa, 'location_id', v_s1, 'qty', 6)));
  v_receipt := (public.create_inbound_receipt(v_a, v_w, 'INV-NM-1', null, v_today, null, gen_random_uuid()) ->> 'id')::uuid;
  perform public.set_receipt_expected(v_receipt,
    jsonb_build_array(jsonb_build_object('sku', 'NM-A1', 'qty', 5, 'unit_cost', 9)), gen_random_uuid());
  perform tests.logout();
  perform tests.login_as(v_admin, 'aal2');
  v_invoice := (public.generate_invoice_draft(v_a, v_month, gen_random_uuid()) ->> 'id')::uuid;
  perform public.finalize_invoice(v_invoice, gen_random_uuid());
  perform tests.logout();
  perform tests.login_as(v_staff);
  perform tests.logout();
  perform private.apply_movement(v_pa, v_s1, null, -90, 'issue', null, null, null);

  -- 1. The functions that only showed money are gone ------------------------------------------------------------
  perform tests.assert(to_regprocedure('public.portal_sales_by_product(date, date)') is null, 'portal_sales_by_product is dropped');
  perform tests.assert(to_regprocedure('public.portal_value_by_activity(date, date)') is null, 'portal_value_by_activity is dropped');

  -- 2. The shape of every portal function: the exact columns, none of them money ----------------------------------
  for v_fn, v_expected in
    select * from (values
      ('portal_kpis', array['total_ea_on_hand', 'skus_with_stock', 'lots_near_bbd', 'expired_lots', 'received_week_ea',
                            'issued_week_ea', 'open_documents', 'orders_in_progress', 'shipped_week']),
      ('portal_stock', array['sort_key', 'material_code', 'material_description', 'lot_no', 'bbd', 'days_left',
                             'qty_ea', 'qty_damaged_ea', 'pack_display']),
      ('portal_documents', array['sort_key', 'doc_type', 'doc_no', 'reference_no', 'activity', 'doc_date',
                                 'delivered_date', 'status', 'total_ea']),
      ('portal_client_movements', array['doc_type', 'movement_date', 'material_code', 'material_description', 'bbd',
                                        'qty_ea', 'activity', 'received_date', 'invoice_no', 'delivered_date',
                                        'delivery_doc_no', 'doc_no', 'location_code', 'actor_name'])
    ) as t (fn, cols)
  loop
    select array_agg(u.name order by u.ord) into v_keys
      from pg_proc p
      join pg_namespace n on n.oid = p.pronamespace and n.nspname = 'public'
      cross join lateral unnest(p.proargnames, p.proargmodes) with ordinality as u (name, mode, ord)
     where p.proname = v_fn and u.mode = 't';
    perform tests.assert_eq(v_keys, v_expected, v_fn || ' returns exactly the expected columns');
    -- invoice_no is the brand owner's own invoice NUMBER on a receipt, not an amount
    perform tests.assert(
      not exists (select 1 from unnest(v_keys) k where k ~ v_money and k <> 'invoice_no'),
      v_fn || ' returns no money-like column');
  end loop;

  -- the rows a customer really gets have no money keys either
  perform tests.login_as(v_ua);
  select to_jsonb(k) into v_json from public.portal_kpis() k;
  perform tests.assert(not exists (select 1 from jsonb_object_keys(v_json) key where key ~ v_money), 'portal_kpis row: no money key');
  perform tests.assert_eq((v_json ->> 'total_ea_on_hand')::bigint, 4::bigint, 'portal_kpis: quantity of A');
  perform tests.assert_eq((v_json ->> 'shipped_week')::bigint, 1::bigint, 'portal_kpis: one order shipped this week');
  select to_jsonb(s) into v_json from public.portal_stock() s limit 1;
  perform tests.assert(v_json is not null and not exists (select 1 from jsonb_object_keys(v_json) key where key ~ v_money), 'portal_stock row: no money key');
  select to_jsonb(m) into v_json from public.portal_client_movements(v_today - 60, v_today) m limit 1;
  perform tests.assert(v_json is not null and not exists (select 1 from jsonb_object_keys(v_json) key where key ~ v_money and key <> 'invoice_no'), 'portal_client_movements row: no money key');
  perform tests.logout();

  -- 3. Money columns: no select for a customer, rows of its own products stay readable ---------------------------
  perform tests.login_as(v_ua);
  perform tests.assert_eq(tests.visible(format('select sku, name, reorder_point from public.products where id = %L', v_pa)), 1::bigint, 'the product row (without money) is readable');
  perform tests.assert_throws(format('select standard_cost from public.products where id = %L', v_pa), 'permission denied for table products');
  perform tests.assert_throws(format('select selling_price from public.products where id = %L', v_pa), 'permission denied for table products');
  perform tests.assert_throws(format('select * from public.products where id = %L', v_pa), 'permission denied for table products');
  perform tests.assert_eq(tests.visible(format('select id, qty from public.order_items where order_id = %L', v_order)), 1::bigint, 'the order lines (without money) are readable');
  perform tests.assert_throws(format('select unit_price from public.order_items where order_id = %L', v_order), 'permission denied for table order_items');
  perform tests.assert_throws('select unit_price from public.return_items', 'permission denied for table return_items');
  perform tests.assert_throws('select unit_cost from public.inbound_receipt_expected', 'permission denied for table inbound_receipt_expected');
  perform tests.assert_throws('select * from public.inbound_receipt_expected', 'permission denied for table inbound_receipt_expected');
  perform tests.assert_eq(tests.visible('select 1 from public.inbound_receipts'), 1::bigint, 'the receipt itself is readable');
  perform tests.logout();

  -- 4. Money tables: zero rows for a customer -----------------------------------------------------------------------
  perform tests.login_as(v_ua);
  foreach v_table in array array['cost_pools', 'cost_revaluations', 'invoices', 'invoice_lines', 'invoice_adjustments',
                                 'rate_cards', 'rate_card_lines', 'stock_movements'] loop
    execute format('select count(*) from public.%I', v_table) into v_n;
    perform tests.assert_eq(v_n, 0::bigint, 'customer A sees 0 rows of ' || v_table);
  end loop;
  perform tests.assert_eq((select count(*) from public.invoices where id = v_invoice), 0::bigint, 'not even its own finalized invoice');
  foreach v_col in array array['unit_cost', 'value_change', 'revenue', 'unit_price', 'avg_cost_after'] loop
    execute format('select count(%I) from public.stock_movements', v_col) into v_n;
    perform tests.assert_eq(v_n, 0::bigint, 'customer A reads no stock_movements.' || v_col);
  end loop;
  perform tests.assert(not exists (select 1 from public.v_stock_on_hand where unit_cost is not null or value_thb is not null), 'v_stock_on_hand shows a customer no cost and no value');
  perform tests.logout();
  perform tests.login_as(v_ub);
  foreach v_table in array array['cost_pools', 'invoices', 'invoice_lines', 'rate_cards'] loop
    execute format('select count(*) from public.%I', v_table) into v_n;
    perform tests.assert_eq(v_n, 0::bigint, 'customer B sees 0 rows of ' || v_table);
  end loop;
  perform tests.logout();

  -- 5. Every other money function refuses a customer -------------------------------------------------------------------
  perform tests.login_as(v_ua);
  perform tests.assert_throws(format('select * from public.report_client_stock(%L, null)', v_a), 'FORBIDDEN');
  perform tests.assert_throws(format('select * from public.report_client_movements(%L, %L, %L)', v_a, v_today - 7, v_today), 'FORBIDDEN');
  perform tests.assert_throws(format('select * from public.report_sales_by_product(%L, %L, %L)', v_a, v_today - 7, v_today), 'FORBIDDEN');
  perform tests.assert_throws(format('select * from public.report_sales_daily(%L, %L, %L)', v_a, v_today - 7, v_today), 'FORBIDDEN');
  perform tests.assert_throws(format('select * from public.report_stock_valuation(%L, null)', v_a), 'FORBIDDEN');
  perform tests.assert_throws(format('select * from public.report_loss_value(%L, %L, %L)', v_a, v_today - 7, v_today), 'FORBIDDEN');
  perform tests.assert_throws(format('select * from public.report_value_by_activity(%L, %L, %L)', v_a, v_today - 7, v_today), 'FORBIDDEN');
  perform tests.assert_throws(format('select * from public.report_value_by_activity_documents(%L, %L, %L, null)', v_a, v_today - 7, v_today), 'FORBIDDEN');
  perform tests.assert_throws(format('select * from public.stock_by_product(%L)', v_a), 'FORBIDDEN');
  perform tests.assert_throws(format('select * from public.stock_on_hand_totals(%L)', v_a), 'FORBIDDEN');
  perform tests.assert_throws(format('select * from public.product_value_summary(%L)', v_pa), 'FORBIDDEN');
  perform tests.assert_throws('select * from public.dashboard_stock_kpis()', 'FORBIDDEN');
  perform tests.assert_throws('select * from public.dashboard_sales_daily(7)', 'FORBIDDEN');
  perform tests.assert_throws(format('select * from public.product_prices(array[%L]::uuid[])', v_pa), 'FORBIDDEN');
  perform tests.assert_throws(format('select * from public.order_item_prices(%L)', v_order), 'FORBIDDEN');
  perform tests.assert_throws(format('select public.finalize_invoice(%L, gen_random_uuid())', v_invoice), 'FORBIDDEN');
  perform tests.assert_throws(format('select * from public.generate_invoice_draft(%L, %L, gen_random_uuid())', v_a, v_month), 'FORBIDDEN');
  perform tests.logout();

  -- 6. Notifications a customer reads carry no money -----------------------------------------------------------------------
  perform tests.login_as(v_ua);
  perform tests.assert((select count(*) > 0 from public.my_notifications(50)), 'the customer has a notification (low stock)');
  perform tests.assert(
    not exists (
      select 1 from public.my_notifications(50) n
       where n.type not in ('low_stock')
          or (n.title || ' ' || n.body || ' ' || n.payload::text) ~* '(฿|บาท|thb|baht|cost|price|ต้นทุน|ราคา|มูลค่า|ยอดขาย|ค่าบริการ|revenue|invoice_total)'),
    'customer notifications have only known non-money types and no money text or payload');
  perform tests.assert(
    not exists (select 1 from public.notifications n where (n.title || ' ' || n.body || ' ' || n.payload::text) ~* '(฿|บาท|thb|baht|unit_cost|price|ต้นทุน|ราคา|มูลค่า|ยอดขาย|ค่าบริการ|revenue)'),
    'no notification row visible to the customer mentions money');
  perform tests.logout();

  -- 7. Staff and admin keep everything ----------------------------------------------------------------------------------------
  perform tests.login_as(v_staff);
  perform tests.assert_eq((select standard_cost from public.product_prices(array[v_pa]) where product_id = v_pa), 8::numeric, 'staff read the standard cost through product_prices');
  perform tests.assert_eq((select selling_price from public.product_prices(array[v_pa]) where product_id = v_pa), 20::numeric, 'and the selling price');
  perform tests.assert_eq((select count(*) from public.product_prices(array[v_pa, v_pb])), 2::bigint, 'of any customer');
  perform tests.assert_eq((select unit_price from public.order_item_prices(v_order)), 20::numeric, 'staff read the order line price');
  perform tests.assert((select count(*) > 0 from public.cost_pools where product_id = v_pa), 'staff see the cost pools');
  perform tests.assert((select count(*) > 0 from public.stock_movements where unit_cost is not null and product_id = v_pa), 'staff see the movement costs');
  perform tests.assert((select count(*) > 0 from public.stock_movements where revenue is not null and product_id = v_pa), 'and the revenue');
  perform tests.assert((select value_thb > 0 from public.report_client_stock(v_a) where material_code = 'NM-A1'), 'staff report: stock value');
  perform tests.assert((select count(*) > 0 from public.report_sales_by_product(v_a, v_today - 1, v_today + 1, null)), 'staff report: sales');
  perform tests.assert((select sales_month_thb > 0 from public.dashboard_stock_kpis() k), 'staff dashboard: sales of the month');
  perform tests.assert_throws(format('select standard_cost from public.products where id = %L', v_pa), 'permission denied for table products');
  perform tests.assert_write_allowed(format('update public.products set standard_cost = 9 where id = %L', v_pa), 'staff still write the cost');
  perform tests.logout();
end;
$$;
