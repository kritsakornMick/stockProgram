-- Phase 5 / C: the invoice is computed from the ledger on demand (no snapshot table, no job).
-- This builds 90 days of movements for 20 products plus 300 shipped orders and checks two things:
--  * the storage line equals the end-of-day stock summed day by day with a separate, naive query;
--  * generating the draft takes under 3 seconds of server time.

do $$
declare
  v_m1 date := (date_trunc('month', now() at time zone 'Asia/Bangkok') - interval '1 month')::date;
  v_end date := (date_trunc('month', now() at time zone 'Asia/Bangkok'))::date - 1;
  v_days integer := (date_trunc('month', now() at time zone 'Asia/Bangkok'))::date - (date_trunc('month', now() at time zone 'Asia/Bangkok') - interval '1 month')::date;
  v_a uuid := tests.make_customer();
  v_w uuid := tests.make_warehouse();
  v_s1 uuid := tests.make_location(v_w, 'BP-S1');
  v_admin uuid := tests.create_user('admin');
  v_started timestamptz;
  v_elapsed_ms numeric;
  v_res jsonb;
  v_inv uuid;
  v_naive numeric;
  v_month_start timestamptz := (v_m1::timestamp at time zone 'Asia/Bangkok');
  v_month_end timestamptz := ((v_end + 1)::timestamp at time zone 'Asia/Bangkok');
begin
  -- 20 products, each receives 10 and issues 3 on each of the last 90 days of the month
  insert into public.products (customer_id, sku, name, track_lots, track_expiry, track_serial)
  select v_a, 'BP-' || lpad(g::text, 2, '0'), 'Billing perf ' || g, false, false, false
    from generate_series(1, 20) as g;

  insert into public.stock_movements (
    product_id, location_id, movement_type, qty_change, balance_after, actor_id, created_at
  )
  select p.id, v_s1,
         case when k.k = 1 then 'receive' else 'issue' end::public.movement_type,
         case when k.k = 1 then 10 else -3 end,
         0,
         v_admin,
         (((v_end - d.d)::timestamp + case when k.k = 1 then interval '9 hours' else interval '15 hours' end)) at time zone 'Asia/Bangkok'
    from public.products p
   cross join generate_series(0, 89) as d (d)
   cross join (values (1), (2)) as k (k)
   where p.customer_id = v_a;

  -- 300 shipped orders spread over the billed month, two lines each
  insert into public.orders (
    customer_id, warehouse_id, order_no, recipient_name, recipient_address, status,
    carrier, carrier_tracking_no, sla_due_at, created_at, packed_at, shipped_at, created_by
  )
  select v_a, v_w, 'BP-O-' || g, 'ผู้รับ', 'ที่อยู่ทดสอบ', 'shipped',
         'FLASH', 'TH' || lpad(g::text, 9, '0'),
         v_month_start + (g % v_days) * interval '1 day' + interval '20 hours',
         v_month_start + (g % v_days) * interval '1 day' + interval '8 hours',
         v_month_start + (g % v_days) * interval '1 day' + interval '9 hours',
         v_month_start + (g % v_days) * interval '1 day' + interval '10 hours',
         v_admin
    from generate_series(1, 300) as g;
  insert into public.order_items (order_id, product_id, qty, picked_qty)
  select o.id, p.id, 1 + (right(o.order_no, 1)::integer % 3), 1 + (right(o.order_no, 1)::integer % 3)
    from public.orders o
    join public.products p on p.customer_id = o.customer_id and p.sku in ('BP-01', 'BP-02')
   where o.customer_id = v_a;

  perform tests.login_as(v_admin, 'aal2');
  v_started := clock_timestamp();
  v_res := public.generate_invoice_draft(v_a, v_m1, gen_random_uuid());
  v_elapsed_ms := extract(epoch from (clock_timestamp() - v_started)) * 1000;
  perform tests.logout();
  raise notice 'TIMING billing draft for 20 products x 90 days (3600 movements, 300 orders): % ms', round(v_elapsed_ms);
  perform tests.assert(v_elapsed_ms < 3000, format('generating the draft took %s ms, the limit is 3000 ms', round(v_elapsed_ms)));

  v_inv := (v_res ->> 'id')::uuid;
  perform tests.assert_eq((select count(*) from public.invoice_lines where invoice_id = v_inv and line_type = 'storage'), 1::bigint, 'one price for the whole month: one storage line');

  -- the storage quantity equals the end-of-day stock, day by day, from a naive query
  select sum(day_units) into v_naive
    from (
      select d.day::date as day,
             (select coalesce(sum(m.qty_change), 0)
                from public.stock_movements m
                join public.products p on p.id = m.product_id
               where p.customer_id = v_a
                 and m.created_at < ((d.day::date + 1)::timestamp at time zone 'Asia/Bangkok')) as day_units
        from generate_series(v_m1::timestamp, v_end::timestamp, interval '1 day') as d (day)
    ) x;
  perform tests.assert_eq((select quantity from public.invoice_lines where invoice_id = v_inv and line_type = 'storage'), v_naive, 'storage unit-days = the sum of the end-of-day stock from the ledger');
  perform tests.assert_eq((select jsonb_array_length(detail) from public.invoice_lines where invoice_id = v_inv and line_type = 'storage'), v_days, 'one entry per day');

  -- receive, issue and orders against direct sums
  perform tests.assert_eq(
    (select quantity from public.invoice_lines where invoice_id = v_inv and line_type = 'receive'),
    (select coalesce(sum(m.qty_change), 0) from public.stock_movements m join public.products p on p.id = m.product_id
      where p.customer_id = v_a and m.movement_type = 'receive' and m.created_at >= v_month_start and m.created_at < v_month_end)::numeric,
    'units received in the month');
  perform tests.assert_eq(
    (select quantity from public.invoice_lines where invoice_id = v_inv and line_type = 'issue'),
    (select coalesce(sum(-m.qty_change), 0) from public.stock_movements m join public.products p on p.id = m.product_id
      where p.customer_id = v_a and m.movement_type = 'issue' and m.created_at >= v_month_start and m.created_at < v_month_end)::numeric,
    'units issued in the month');
  perform tests.assert_eq((select quantity from public.invoice_lines where invoice_id = v_inv and line_type = 'pick_order'), 300::numeric, '300 shipped orders');
  perform tests.assert_eq(
    (select quantity from public.invoice_lines where invoice_id = v_inv and line_type = 'pick_extra_item'),
    (select coalesce(sum(t.units - 1), 0) from (select sum(oi.qty) as units from public.order_items oi join public.orders o on o.id = oi.order_id where o.customer_id = v_a group by o.id) t)::numeric,
    'units beyond the first of each order');
  perform tests.assert_eq((select subtotal from public.invoices where id = v_inv), (select sum(amount) from public.invoice_lines where invoice_id = v_inv), 'subtotal = lines');
end;
$$;
