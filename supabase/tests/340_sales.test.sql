-- Phase 3b / E: selling price, the price snapshot on issues, sales reports, KPIs, isolation.

create function tests.new_receipt4(p_customer uuid, p_warehouse uuid)
returns uuid
language sql
as $$
  select (public.create_inbound_receipt(p_customer, p_warehouse, 'INV-S', null, null, null, gen_random_uuid()) ->> 'id')::uuid;
$$;

create function tests.new_issue4(p_customer uuid, p_warehouse uuid, p_activity text default 'Sales test')
returns uuid
language sql
as $$
  select (public.create_outbound_issue(p_customer, p_warehouse, null, p_activity, null, null, null, gen_random_uuid()) ->> 'id')::uuid;
$$;

create function tests.sell(
  p_issue uuid, p_product uuid, p_qty integer, p_uom text default null, p_price numeric default null, p_price_uom text default null
)
returns jsonb
language sql
as $$
  select public.issue_stock(p_issue, p_product, p_qty, p_uom, null, null, gen_random_uuid(), null, p_price, p_price_uom);
$$;

do $$
declare
  v_c uuid := tests.make_customer();
  v_other uuid := tests.make_customer();
  v_w uuid := tests.make_warehouse();
  v_recv uuid := tests.special_location(v_w, 'receiving');
  v_p uuid := tests.make_product(v_c, 'SAL-1');
  v_q uuid := tests.make_product(v_c, 'SAL-2');
  v_nop uuid := tests.make_product(v_c, 'SAL-NOPRICE');
  v_po uuid := tests.make_product(v_other, 'SAL-O');
  v_staff uuid := tests.create_user('staff');
  v_cust uuid := tests.create_user('customer', v_c);
  v_cust_other uuid := tests.create_user('customer', v_other);
  v_r uuid;
  v_ro uuid;
  v_i uuid;
  v_res jsonb;
  v_today date := (now() at time zone 'Asia/Bangkok')::date;
begin
  perform tests.set_tracking(v_p, false, false, false);
  perform tests.set_tracking(v_q, false, false, false);
  perform tests.set_tracking(v_nop, false, false, false);
  perform tests.set_tracking(v_po, false, false, false);
  perform tests.add_pack(v_p, 'CS', 24);
  update public.products set selling_price = 30 where id = v_p;
  update public.products set selling_price = 100 where id = v_q;
  update public.products set selling_price = 999 where id = v_po;

  perform tests.login_as(v_staff);
  v_r := tests.new_receipt4(v_c, v_w);
  v_ro := tests.new_receipt4(v_other, v_w);
  perform public.receive_stock(v_r, v_p, v_recv, 200, null, null, null, null, gen_random_uuid(), null, false, 20, null);
  perform public.receive_stock(v_r, v_q, v_recv, 50, null, null, null, null, gen_random_uuid(), null, false, 60, null);
  perform public.receive_stock(v_r, v_nop, v_recv, 50, null, null, null, null, gen_random_uuid(), null, false, 5, null);
  perform public.receive_stock(v_ro, v_po, v_recv, 50, null, null, null, null, gen_random_uuid(), null, false, 10, null);

  -- the default price is the product's selling price
  v_i := tests.new_issue4(v_c, v_w);
  v_res := tests.sell(v_i, v_p, 10);
  perform tests.assert_eq((v_res ->> 'revenue')::numeric, 300.00::numeric, '10 EA x 30.00');
  perform tests.assert_eq((v_res ->> 'unit_price')::numeric, 30::numeric, 'the response carries the price');
  perform tests.assert(
    (select unit_price = 30 and revenue = 300.00 and value_change = -200.00 from public.stock_movements where product_id = v_p and movement_type = 'issue'),
    'the movement is a snapshot of price, revenue and cost');

  -- changing the price later does not change what was sold
  update public.products set selling_price = 50 where id = v_p;
  perform tests.assert_eq((select revenue from public.stock_movements where product_id = v_p and movement_type = 'issue'), 300.00::numeric, 'past revenue unchanged after a price change');
  v_res := tests.sell(v_i, v_p, 2);
  perform tests.assert_eq((v_res ->> 'revenue')::numeric, 100.00::numeric, 'the new price applies to the next issue');

  -- a price on the issue wins over the product price; a price per CS becomes per EA
  v_res := tests.sell(v_i, v_p, 1, 'CS', 480, 'CS');
  perform tests.assert_eq((v_res ->> 'unit_price')::numeric, 20::numeric, '480 per CS = 20 per EA');
  perform tests.assert_eq((v_res ->> 'revenue')::numeric, 480.00::numeric, '24 EA x 20.00');
  v_res := tests.sell(v_i, v_p, 3, null, 40);
  perform tests.assert_eq((v_res ->> 'revenue')::numeric, 120.00::numeric, 'a price per EA typed on the issue');
  v_res := tests.sell(v_i, v_p, 1, 'CS', 100, 'CS');
  perform tests.assert_eq((v_res ->> 'unit_price')::numeric, 4.17::numeric, '100 per CS = 4.17 per EA (2 decimals)');

  -- 0 is a price: free goods
  v_res := tests.sell(v_i, v_p, 4, null, 0);
  perform tests.assert_eq((v_res ->> 'revenue')::numeric, 0.00::numeric, 'a price of 0 gives no revenue');
  perform tests.assert((select unit_price = 0 and revenue = 0 from public.stock_movements where id = ((v_res -> 'allocations' -> 0) ->> 'movement_id')::bigint), 'price 0 is stored as 0, not as no price');

  -- no price at all: revenue stays null
  v_res := tests.sell(v_i, v_nop, 5);
  perform tests.assert_eq(v_res -> 'revenue', 'null'::jsonb, 'no price: no revenue');
  perform tests.assert((select unit_price is null and revenue is null from public.stock_movements where product_id = v_nop and movement_type = 'issue'), 'no price on the movement');

  -- validation
  perform tests.assert_throws(format('select tests.sell(%L, %L, 1, null, -1)', v_i, v_p), 'INVALID_PRICE');
  perform tests.assert_throws(format('select tests.sell(%L, %L, 1, null, 1.005)', v_i, v_p), 'INVALID_PRICE');
  perform tests.assert_throws(format('select tests.sell(%L, %L, 1, null, 5, ''ZZ'')', v_i, v_p), 'UOM_NOT_FOUND');
  perform tests.logout();
  perform tests.assert_throws(
    format('select private.apply_movement(%L, %L, null, 1, ''receive'', null, null, null, null, null, null, false, 5)', v_p, v_recv),
    'VALIDATION_FAILED');

  -- sales by product: gross profit = revenue - cost on the fixture
  -- SAL-1: sold 10 + 2 + 24 + 3 + 24 (4.17 x 24 = 100.08) + 4 free; cost 20 per EA
  perform tests.login_as(v_staff);
  perform tests.assert(
    (select qty_ea = 67 and revenue_thb = 1100.08 and cost_thb = 1340.00 and gross_profit_thb = revenue_thb - cost_thb
       from public.report_sales_by_product(v_c, v_today - 1, v_today + 1) where row_kind = 'row' and sku = 'SAL-1'),
    'SAL-1: quantity, revenue, cost and gross profit = revenue - cost');
  perform tests.assert(
    (select margin_pct = round((1100.08 - 1340.00) * 100 / 1100.08, 1) from public.report_sales_by_product(v_c, v_today - 1, v_today + 1) where sku = 'SAL-1'),
    'margin % of the revenue');
  perform tests.assert(
    (select rows_without_price = 1 and rows_without_cost = 0 and revenue_thb = 0 and margin_pct is null and gross_profit_thb = -25.00
       from public.report_sales_by_product(v_c, v_today - 1, v_today + 1) where sku = 'SAL-NOPRICE'),
    'no price: flagged, margin is null');
  perform tests.assert(
    (select revenue_thb = 1100.08 and cost_thb = 1365.00 and gross_profit_thb = -264.92 and qty_ea = 72 and rows_without_price = 1
       from public.report_sales_by_product(v_c, v_today - 1, v_today + 1) where row_kind = 'total'),
    'the total row');
  perform tests.assert_eq((select count(*) from public.report_sales_by_product(v_c, v_today - 1, v_today + 1, 'sales test') where row_kind = 'row'), 2::bigint, 'the activity filter finds the issue (any case)');
  perform tests.assert_eq((select count(*) from public.report_sales_by_product(v_c, v_today - 1, v_today + 1, 'no such activity') where row_kind = 'row'), 0::bigint, 'the activity filter excludes the rest');
  perform tests.assert_eq((select count(*) from public.report_sales_by_product(v_c, v_today - 30, v_today - 5) where row_kind = 'row'), 0::bigint, 'outside the range there is nothing');
  perform tests.assert_throws(format('select * from public.report_sales_by_product(%L, %L, %L)', v_c, v_today, v_today - 1), 'VALIDATION_FAILED');
  perform tests.assert_throws(format('select * from public.report_sales_by_product(%L, %L, %L)', v_c, v_today - 400, v_today), 'RANGE_TOO_LARGE');

  -- the daily series has every day, zero days included
  perform tests.assert_eq((select count(*) from public.report_sales_daily(v_c, v_today - 4, v_today)), 5::bigint, 'one row per day');
  perform tests.assert(
    (select revenue_thb = 1100.08 and cost_thb = 1365.00 and gross_profit_thb = -264.92 from public.report_sales_daily(v_c, v_today, v_today) ),
    'today');
  perform tests.assert((select bool_and(revenue_thb = 0 and cost_thb = 0) from public.report_sales_daily(v_c, v_today - 4, v_today - 1)), 'zero days are zero');

  -- KPIs of this month
  perform tests.assert(
    (select sales_month_thb >= 1100.08 and gross_profit_month_thb is not null from public.dashboard_stock_kpis()),
    'the dashboard has sales and gross profit of the month');
  perform tests.logout();

  -- isolation and permissions
  perform tests.login_as(v_cust);
  perform tests.assert_throws(format('select * from public.report_sales_by_product(%L, %L, %L)', v_c, v_today - 1, v_today + 1), 'FORBIDDEN');
  perform tests.assert_throws(format('select * from public.report_sales_daily(%L, %L, %L)', v_c, v_today - 1, v_today + 1), 'FORBIDDEN');
  perform tests.assert(
    (select revenue_thb = 1100.08 and cost_thb = 1365.00 from public.portal_sales_by_product(v_today - 1, v_today + 1) where row_kind = 'total'),
    'the brand owner sees its own sales');
  perform tests.assert(
    (select sales_month_thb >= 1100.08 from public.portal_kpis()),
    'portal_kpis has the sales of the month');
  perform tests.assert_eq((select selling_price from public.products where id = v_p), 50::numeric, 'the owner sees the price of its own product');
  perform tests.assert_eq(tests.visible(format('select 1 from public.products where id = %L', v_po)), 0::bigint, 'and not the price of another owner');
  perform tests.assert_throws('select tests.sell(gen_random_uuid(), gen_random_uuid(), 1)', 'FORBIDDEN');
  perform tests.logout();
  perform tests.login_as(v_cust_other);
  perform tests.assert(
    (select revenue_thb = 0 and qty_ea = 0 from public.portal_sales_by_product(v_today - 1, v_today + 1) where row_kind = 'total'),
    'another brand owner sees none of it');
  perform tests.logout();
  perform tests.login_anon();
  perform tests.assert_throws(format('select * from public.portal_sales_by_product(%L, %L)', v_today - 1, v_today), 'permission denied for function portal_sales_by_product');
  perform tests.assert_throws(format('select * from public.report_sales_by_product(%L, %L, %L)', v_c, v_today - 1, v_today), 'permission denied for function report_sales_by_product');
  perform tests.logout();

  perform tests.assert_ledger_consistent();
  perform tests.assert_cost_consistent();
end;
$$;

-- selling_price in product import and the table check ---------------------------------------------
do $$
declare
  v_c uuid := tests.make_customer();
  v_staff uuid := tests.create_user('staff');
begin
  perform tests.login_as(v_staff);
  perform public.import_products(v_c, '[{"sku": "PR-1", "name": "One", "selling_price": "29.5"}, {"sku": "PR-2", "name": "Free", "selling_price": "0"}, {"sku": "PR-3", "name": "None"}]'::jsonb, false, gen_random_uuid());
  perform tests.assert_eq((select selling_price from public.products where customer_id = v_c and sku = 'PR-1'), 29.5::numeric, 'price imported');
  perform tests.assert_eq((select selling_price from public.products where customer_id = v_c and sku = 'PR-2'), 0::numeric, 'a price of 0 is kept');
  perform tests.assert_eq((select selling_price from public.products where customer_id = v_c and sku = 'PR-3'), null::numeric, 'no price stays null');
  perform public.import_products(v_c, '[{"sku": "PR-1", "name": "One"}, {"sku": "PR-3", "name": "None", "selling_price": "12"}]'::jsonb, true, gen_random_uuid());
  perform tests.assert_eq((select selling_price from public.products where customer_id = v_c and sku = 'PR-1'), 29.5::numeric, 'blank keeps the price');
  perform tests.assert_eq((select selling_price from public.products where customer_id = v_c and sku = 'PR-3'), 12::numeric, 'a new price replaces');
  perform tests.assert_throws(format('select public.import_products(%L, ''[{"sku": "PR-9", "name": "x", "selling_price": "1.234"}]''::jsonb, false, gen_random_uuid())', v_c), 'VALIDATION_FAILED');
  perform tests.assert_throws(format('select public.import_products(%L, ''[{"sku": "PR-9", "name": "x", "selling_price": "-1"}]''::jsonb, false, gen_random_uuid())', v_c), 'VALIDATION_FAILED');
  perform tests.assert_throws(format('update public.products set selling_price = -1 where customer_id = %L', v_c), 'new row for relation "products" violates check constraint "products_selling_price_check"');
  perform tests.logout();
end;
$$;
