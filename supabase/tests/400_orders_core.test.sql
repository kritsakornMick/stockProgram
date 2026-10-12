-- Phase 4 / A1: SLA due time, tokens, the status transition matrix and the RLS matrix of the order tables.

-- compute_sla_due: cutoff 14:00 Bangkok, due at 23:59:59 ---------------------------------------------
do $$
begin
  perform tests.assert_eq(private.compute_sla_due('2026-10-12 13:59:59+07'), '2026-10-12 23:59:59+07'::timestamptz, 'before the cutoff: due the same day');
  perform tests.assert_eq(private.compute_sla_due('2026-10-12 14:00:00+07'), '2026-10-13 23:59:59+07'::timestamptz, 'at the cutoff: due the next day');
  perform tests.assert_eq(private.compute_sla_due('2026-10-12 23:59:59+07'), '2026-10-13 23:59:59+07'::timestamptz, 'late evening: due the next day');
  perform tests.assert_eq(private.compute_sla_due('2026-10-31 15:00:00+07'), '2026-11-01 23:59:59+07'::timestamptz, 'across a month end');
  -- around UTC midnight (07:00 in Bangkok) the Bangkok day is what counts
  perform tests.assert_eq(private.compute_sla_due('2026-10-11 17:00:00+00'), '2026-10-12 23:59:59+07'::timestamptz, 'Bangkok midnight');
  perform tests.assert_eq(private.compute_sla_due('2026-10-11 23:59:59+00'), '2026-10-12 23:59:59+07'::timestamptz, 'one second before UTC midnight');
  perform tests.assert_eq(private.compute_sla_due('2026-10-12 00:00:00+00'), '2026-10-12 23:59:59+07'::timestamptz, 'at UTC midnight');
  perform tests.assert_eq(private.compute_sla_due('2026-10-11 16:59:59+00'), '2026-10-12 23:59:59+07'::timestamptz, '23:59:59 Bangkok on the 11th is after the cutoff');

  -- the cutoff is a setting
  update public.app_settings set value = '16'::jsonb where key = 'sla_cutoff_hour';
  perform tests.assert_eq(private.compute_sla_due('2026-10-12 15:59:59+07'), '2026-10-12 23:59:59+07'::timestamptz, 'cutoff 16: before');
  perform tests.assert_eq(private.compute_sla_due('2026-10-12 16:00:00+07'), '2026-10-13 23:59:59+07'::timestamptz, 'cutoff 16: at');
  perform tests.assert_throws($q$update public.app_settings set value = '24'::jsonb where key = 'sla_cutoff_hour'$q$, 'new row for relation "app_settings" violates check constraint "app_settings_value_type"');
end;
$$;

-- gen_token ------------------------------------------------------------------------------------------
do $$
declare
  v_distinct integer;
begin
  perform tests.assert(private.gen_token(12) ~ '^[0-9A-HJKMNP-TV-Z]{12}$', 'a token has 12 Crockford characters');
  select count(distinct private.gen_token(12)) into v_distinct from generate_series(1, 2000);
  perform tests.assert_eq(v_distinct, 2000, '2000 tokens are all different');
  perform tests.assert_throws('select private.gen_token(0)', 'VALIDATION_FAILED');
end;
$$;

-- assert_transition: the whole 5 x 5 matrix --------------------------------------------------------------
do $$
declare
  v_from text;
  v_to text;
  v_allowed text[] := array['pending>picking', 'pending>cancelled', 'picking>pending', 'picking>packed', 'picking>cancelled', 'packed>shipped'];
  v_statuses text[] := array['pending', 'picking', 'packed', 'shipped', 'cancelled'];
  v_count integer := 0;
begin
  foreach v_from in array v_statuses loop
    foreach v_to in array v_statuses loop
      v_count := v_count + 1;
      if (v_from || '>' || v_to) = any (v_allowed) then
        perform private.assert_transition(v_from::public.order_status, v_to::public.order_status);
      else
        perform tests.assert_throws(
          format('select private.assert_transition(%L::public.order_status, %L::public.order_status)', v_from, v_to),
          'INVALID_STATUS_TRANSITION');
      end if;
    end loop;
  end loop;
  perform tests.assert_eq(v_count, 25, 'all 25 pairs were checked');
end;
$$;

-- RLS matrix --------------------------------------------------------------------------------------------
do $$
declare
  v_a uuid := tests.make_customer();
  v_b uuid := tests.make_customer();
  v_w uuid := tests.make_warehouse();
  v_loc uuid := tests.make_location(v_w, 'RLS-A1');
  v_pa uuid := tests.make_product(v_a, 'RLS-PA');
  v_pb uuid := tests.make_product(v_b, 'RLS-PB');
  v_staff uuid := tests.create_user('staff');
  v_admin uuid := tests.create_user('admin');
  v_ua uuid := tests.create_user('customer', v_a);
  v_ub uuid := tests.create_user('customer', v_b);
  v_oa uuid;
  v_ob uuid;
  v_ia uuid;
  v_ib uuid;
  v_move bigint;
  v_pick uuid;
  v_ra uuid;
  v_rb uuid;
  v_table text;
begin
  perform tests.set_tracking(v_pa, false, false, false);
  perform tests.set_tracking(v_pb, false, false, false);
  perform tests.seed_movement(v_pa, v_loc, null, 5);
  v_move := tests.seed_movement(v_pa, v_loc, null, -1, 'pick');
  insert into public.orders (customer_id, warehouse_id, order_no, recipient_name, recipient_address, sla_due_at, created_by)
  values (v_a, v_w, 'RLS-A', 'ผู้รับ เอ', 'ที่อยู่ เอ', now() + interval '1 day', v_staff) returning id into v_oa;
  insert into public.orders (customer_id, warehouse_id, order_no, recipient_name, recipient_address, sla_due_at, created_by)
  values (v_b, v_w, 'RLS-B', 'ผู้รับ บี', 'ที่อยู่ บี', now() + interval '1 day', v_staff) returning id into v_ob;
  insert into public.order_items (order_id, product_id, qty) values (v_oa, v_pa, 2) returning id into v_ia;
  insert into public.order_items (order_id, product_id, qty) values (v_ob, v_pb, 2) returning id into v_ib;
  insert into public.order_picks (order_item_id, location_id, qty, movement_id, picked_by) values (v_ia, v_loc, 1, v_move, v_staff) returning id into v_pick;
  insert into public.returns (return_no, customer_id, warehouse_id, order_id, reason, received_by)
  values ('RT-RLS-A', v_a, v_w, v_oa, 'other', v_staff) returning id into v_ra;
  insert into public.returns (return_no, customer_id, warehouse_id, order_id, reason, received_by)
  values ('RT-RLS-B', v_b, v_w, v_ob, 'other', v_staff) returning id into v_rb;
  insert into public.return_items (return_id, product_id, qty, condition, location_id, movement_id) values (v_ra, v_pa, 1, 'good', v_loc, v_move);
  insert into public.return_items (return_id, product_id, qty, condition, location_id, movement_id) values (v_rb, v_pb, 1, 'good', v_loc, v_move);
  insert into public.rate_limits (bucket, window_start, count) values ('rls-test', now(), 1);

  -- the generated values: a tracking code, a QR code with the O prefix, an SLA time
  perform tests.assert((select tracking_code ~ '^[0-9A-HJKMNP-TV-Z]{12}$' and qr_code ~ '^O-[0-9A-HJKMNP-TV-Z]{8}$' from public.orders where id = v_oa), 'tracking code and QR code are generated');
  perform tests.assert_throws(format('update public.orders set qr_code = ''O-ZZZZZZZZ'' where id = %L', v_oa), 'IMMUTABLE_RECORD');
  perform tests.assert_throws(format($q$insert into public.orders (customer_id, warehouse_id, order_no, recipient_name, recipient_address, sla_due_at, created_by) values (%L, %L, 'RLS-A', 'x', 'y', now(), %L)$q$, v_a, v_w, v_staff), 'duplicate key value violates unique constraint "orders_customer_order_no_key"');
  -- shipped needs a carrier, cancelled needs a reason
  perform tests.assert_throws(format($q$update public.orders set status = 'shipped', packed_at = now(), shipped_at = now() where id = %L$q$, v_oa), 'new row for relation "orders" violates check constraint "orders_shipped_has_carrier"');
  perform tests.assert_throws(format($q$update public.orders set status = 'cancelled' where id = %L$q$, v_oa), 'new row for relation "orders" violates check constraint "orders_cancelled_has_time"');
  -- returns are immutable
  perform tests.assert_throws(format($q$update public.returns set note = 'x' where id = %L$q$, v_ra), 'IMMUTABLE_RECORD');
  perform tests.assert_throws(format($q$delete from public.return_items where return_id = %L$q$, v_ra), 'IMMUTABLE_RECORD');

  -- anonymous: nothing at all
  perform tests.login_anon();
  foreach v_table in array array['orders', 'order_items', 'order_picks', 'order_pick_serials', 'returns', 'return_items', 'rate_limits'] loop
    perform tests.assert_throws(format('select count(*) from public.%I', v_table), format('permission denied for table %s', v_table));
  end loop;
  perform tests.logout();

  -- customer A: own orders, own lines, own returns; never the picks, never the counters
  perform tests.login_as(v_ua);
  perform tests.assert_eq(tests.visible(format('select 1 from public.orders where id in (%L, %L)', v_oa, v_ob)), 1::bigint, 'customer A sees only its own order');
  perform tests.assert_eq(tests.visible(format('select 1 from public.orders where id = %L', v_ob)), 0::bigint, 'customer A cannot see the order of B');
  perform tests.assert_eq(tests.visible(format('select 1 from public.order_items where id in (%L, %L)', v_ia, v_ib)), 1::bigint, 'customer A sees only its own lines');
  perform tests.assert_eq(tests.visible(format('select 1 from public.order_picks where id = %L', v_pick)), 0::bigint, 'customer A cannot see picks');
  perform tests.assert_eq(tests.visible('select 1 from public.order_pick_serials'), 0::bigint, 'customer A cannot see pick serials');
  perform tests.assert_eq(tests.visible(format('select 1 from public.returns where id in (%L, %L)', v_ra, v_rb)), 1::bigint, 'customer A sees only its own return');
  perform tests.assert_eq(tests.visible(format('select 1 from public.return_items where return_id in (%L, %L)', v_ra, v_rb)), 1::bigint, 'customer A sees only its own return lines');
  perform tests.assert_throws('select count(*) from public.rate_limits', 'permission denied for table rate_limits');
  perform tests.logout();

  perform tests.login_as(v_ub);
  perform tests.assert_eq(tests.visible(format('select 1 from public.orders where id in (%L, %L)', v_oa, v_ob)), 1::bigint, 'customer B sees only its own order');
  perform tests.assert_eq(tests.visible(format('select 1 from public.orders where id = %L', v_oa)), 0::bigint, 'customer B cannot see the order of A');
  perform tests.assert_eq(tests.visible(format('select 1 from public.returns where id = %L', v_ra)), 0::bigint, 'customer B cannot see the return of A');
  perform tests.logout();

  -- staff and admin (both assurance levels) see everything
  perform tests.login_as(v_staff);
  perform tests.assert_eq(tests.visible(format('select 1 from public.orders where id in (%L, %L)', v_oa, v_ob)), 2::bigint, 'staff sees both orders');
  perform tests.assert_eq(tests.visible(format('select 1 from public.order_picks where id = %L', v_pick)), 1::bigint, 'staff sees picks');
  perform tests.assert_eq(tests.visible(format('select 1 from public.return_items where return_id in (%L, %L)', v_ra, v_rb)), 2::bigint, 'staff sees return lines');
  perform tests.assert_throws('select count(*) from public.rate_limits', 'permission denied for table rate_limits');
  perform tests.logout();
  perform tests.login_as(v_admin, 'aal1');
  perform tests.assert_eq(tests.visible(format('select 1 from public.orders where id in (%L, %L)', v_oa, v_ob)), 2::bigint, 'admin (aal1) sees both orders');
  perform tests.logout();
  perform tests.login_as(v_admin, 'aal2');
  perform tests.assert_eq(tests.visible(format('select 1 from public.orders where id in (%L, %L)', v_oa, v_ob)), 2::bigint, 'admin (aal2) sees both orders');
  perform tests.logout();

  -- nobody writes directly: not staff, not admin, not customers
  foreach v_table in array array['orders', 'order_items', 'order_picks', 'order_pick_serials', 'returns', 'return_items'] loop
    perform tests.login_as(v_staff);
    perform tests.assert_write_blocked(format('insert into public.%I select * from public.%I limit 1', v_table, v_table), 'staff insert ' || v_table);
    perform tests.assert_write_blocked(format('delete from public.%I', v_table), 'staff delete ' || v_table);
    perform tests.logout();
    perform tests.login_as(v_admin, 'aal2');
    perform tests.assert_write_blocked(format('delete from public.%I', v_table), 'admin delete ' || v_table);
    perform tests.logout();
    perform tests.login_as(v_ua);
    perform tests.assert_write_blocked(format('delete from public.%I', v_table), 'customer delete ' || v_table);
    perform tests.logout();
  end loop;
  perform tests.login_as(v_staff);
  perform tests.assert_write_blocked(format($q$update public.orders set status = 'cancelled' where id = %L$q$, v_oa), 'staff cannot change an order status');
  perform tests.assert_write_blocked(format($q$update public.order_items set picked_qty = 2 where id = %L$q$, v_ia), 'staff cannot change a picked quantity');
  perform tests.logout();
  perform tests.login_as(v_ua);
  perform tests.assert_write_blocked(format($q$update public.orders set status = 'shipped' where id = %L$q$, v_oa), 'customer cannot change an order status');
  perform tests.assert_write_blocked(format($q$update public.orders set note = 'x' where id = %L$q$, v_oa), 'customer cannot change an order note');
  perform tests.assert_write_blocked($q$insert into public.orders (customer_id, warehouse_id, order_no, recipient_name, recipient_address, sla_due_at, created_by) select customer_id, warehouse_id, 'X', 'x', 'y', now(), created_by from public.orders limit 1$q$, 'customer cannot insert an order');
  perform tests.logout();

  -- the stock summary view reads the orders of the caller only
  perform tests.assert_eq((select reserved from public.v_product_stock_summary where product_id = v_pa), 2, 'the view shows the 2 reserved units');
  perform tests.login_as(v_ua);
  perform tests.assert_eq(tests.visible(format('select 1 from public.v_product_stock_summary where product_id = %L', v_pa)), 1::bigint, 'customer A sees its own product in the summary view');
  perform tests.logout();
  perform tests.login_as(v_ub);
  perform tests.assert_eq(tests.visible(format('select 1 from public.v_product_stock_summary where product_id = %L', v_pa)), 0::bigint, 'customer B cannot see the product (and its reserved units) of A');
  perform tests.logout();
end;
$$;
