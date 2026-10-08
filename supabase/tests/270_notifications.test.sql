-- Phase 3 / A2 + A3: notifications, notification_reads, the low-stock alert in apply_movement.

-- The low-stock alert ------------------------------------------------------------------------------
do $$
declare
  v_a uuid := tests.make_customer();
  v_w uuid := tests.make_warehouse();
  v_s1 uuid := tests.make_location(v_w, 'NT-S1');
  v_s2 uuid := tests.make_location(v_w, 'NT-S2');
  v_ship uuid := tests.make_location(v_w, 'NT-SHIP', 'shipping');
  v_dmg uuid := tests.special_location(v_w, 'damaged');
  v_p uuid := tests.make_product(v_a, 'LOW-1');
  v_p0 uuid := tests.make_product(v_a, 'LOW-NORP');
  v_p2 uuid := tests.make_product(v_a, 'LOW-2');
  v_p3 uuid := tests.make_product(v_a, 'LOW-3');
  v_staff uuid := tests.create_user('staff');
  v_n bigint;
begin
  perform tests.set_tracking(v_p, false, false, false);
  perform tests.set_tracking(v_p0, false, false, false);
  perform tests.set_tracking(v_p2, false, false, false);
  perform tests.set_tracking(v_p3, false, false, false);
  update public.products set reorder_point = 10 where id in (v_p, v_p2, v_p3);
  perform tests.seed_movement(v_p, v_s1, null, 30);
  perform tests.seed_movement(v_p0, v_s1, null, 30);

  -- act as the staff user, then call the internal function as the superuser (the claims stay)
  perform tests.login_as(v_staff);
  perform tests.logout();

  -- 30 -> 15: still above the reorder point
  perform private.apply_movement(v_p, v_s1, null, -15, 'issue', null, null, null);
  perform tests.assert_eq((select count(*) from public.notifications where payload ->> 'product_id' = v_p::text), 0::bigint, 'no alert above the reorder point');

  -- 15 -> 10: at the reorder point, a downward crossing: one staff and one customer alert
  perform private.apply_movement(v_p, v_s1, null, -5, 'issue', null, null, null);
  perform tests.assert_eq((select count(*) from public.notifications where payload ->> 'product_id' = v_p::text), 2::bigint, 'two alerts on the crossing');
  perform tests.assert_eq((select count(*) from public.notifications where payload ->> 'product_id' = v_p::text and audience = 'staff' and customer_id is null), 1::bigint, 'one staff alert');
  perform tests.assert_eq((select count(*) from public.notifications where payload ->> 'product_id' = v_p::text and audience = 'customer' and customer_id = v_a), 1::bigint, 'one alert for the product customer');
  perform tests.assert(
    (select title = 'สินค้าใกล้หมด: LOW-1' and body like '%10 EA%' and type = 'low_stock'
            and (payload ->> 'remaining_ea')::integer = 10 and (payload ->> 'reorder_point')::integer = 10
       from public.notifications where payload ->> 'product_id' = v_p::text and audience = 'staff'),
    'title carries the material code, body the remaining EA');

  -- already below: no repeat
  perform private.apply_movement(v_p, v_s1, null, -3, 'issue', null, null, null);
  perform tests.assert_eq((select count(*) from public.notifications where payload ->> 'product_id' = v_p::text), 2::bigint, 'staying below creates no repeat');

  -- back above, then below again: a new pair
  perform private.apply_movement(v_p, v_s1, null, 20, 'receive', null, null, null);
  perform tests.assert_eq((select count(*) from public.notifications where payload ->> 'product_id' = v_p::text), 2::bigint, 'going up creates nothing');
  perform private.apply_movement(v_p, v_s1, null, -20, 'issue', null, null, null);
  perform tests.assert_eq((select count(*) from public.notifications where payload ->> 'product_id' = v_p::text), 4::bigint, 'a new crossing creates a new pair');

  -- reorder point 0 never alerts
  perform private.apply_movement(v_p0, v_s1, null, -30, 'issue', null, null, null);
  perform tests.assert_eq((select count(*) from public.notifications where payload ->> 'product_id' = v_p0::text), 0::bigint, 'reorder point 0 means no alert');

  -- a transfer between two storage locations is net zero: no false alert
  perform tests.seed_movement(v_p2, v_s1, null, 12);
  perform tests.login_as(v_staff);
  perform public.transfer_stock(v_p2, null, v_s1, v_s2, 5, gen_random_uuid());
  perform tests.logout();
  perform tests.assert_eq((select count(*) from public.notifications where payload ->> 'product_id' = v_p2::text), 0::bigint, 'moving stock between storage locations raises no alert');
  perform tests.login_as(v_staff);

  -- stock set aside as damaged is no longer sellable: 12 -> 7 crosses the reorder point
  perform tests.login_as(v_staff);
  perform public.adjust_stock(v_p2, v_s1, null, -5, 'damaged', null, gen_random_uuid());
  perform tests.logout();
  perform tests.assert_eq((select count(*) from public.notifications where payload ->> 'product_id' = v_p2::text), 2::bigint, 'a damaged write-off that crosses the reorder point alerts');
  perform tests.logout();

  -- moving stock to a location that is not sellable (shipping) counts as a decrease
  perform tests.seed_movement(v_p3, v_s1, null, 12);
  perform tests.login_as(v_staff);
  perform public.transfer_stock(v_p3, null, v_s1, v_ship, 5, gen_random_uuid());
  perform tests.logout();
  perform tests.assert_eq((select count(*) from public.notifications where payload ->> 'product_id' = v_p3::text), 2::bigint, 'a transfer out of the sellable locations alerts');
  perform tests.logout();

  perform tests.assert_ledger_consistent();
  perform tests.assert_cost_consistent();
end;
$$;

-- RLS matrix: notifications and notification_reads -------------------------------------------------
do $$
declare
  v_a uuid := tests.make_customer();
  v_b uuid := tests.make_customer();
  v_w uuid := tests.make_warehouse();
  v_s1 uuid := tests.make_location(v_w, 'NR-S1');
  v_pa uuid := tests.make_product(v_a, 'RLS-A');
  v_pb uuid := tests.make_product(v_b, 'RLS-B');
  v_staff uuid := tests.create_user('staff');
  v_staff2 uuid := tests.create_user('staff');
  v_admin uuid := tests.create_user('admin');
  v_ua uuid := tests.create_user('customer', v_a);
  v_ub uuid := tests.create_user('customer', v_b);
  v_na_staff uuid;
  v_na_cust uuid;
  v_nb_cust uuid;
  v_ids text;
begin
  perform tests.set_tracking(v_pa, false, false, false);
  perform tests.set_tracking(v_pb, false, false, false);
  update public.products set reorder_point = 10 where id in (v_pa, v_pb);
  perform tests.seed_movement(v_pa, v_s1, null, 20);
  perform tests.seed_movement(v_pb, v_s1, null, 20);
  perform tests.login_as(v_staff);
  perform tests.logout();
  perform private.apply_movement(v_pa, v_s1, null, -15, 'issue', null, null, null);
  perform private.apply_movement(v_pb, v_s1, null, -15, 'issue', null, null, null);

  select id into v_na_staff from public.notifications where payload ->> 'product_id' = v_pa::text and audience = 'staff';
  select id into v_na_cust from public.notifications where payload ->> 'product_id' = v_pa::text and audience = 'customer';
  select id into v_nb_cust from public.notifications where payload ->> 'product_id' = v_pb::text and audience = 'customer';
  v_ids := format('(%L, %L, %L)', v_na_staff, v_na_cust, v_nb_cust);

  -- anon: no access
  perform tests.login_anon();
  perform tests.assert_throws('select * from public.notifications', 'permission denied for table notifications');
  perform tests.assert_throws('select * from public.notification_reads', 'permission denied for table notification_reads');
  perform tests.assert_throws('delete from public.notification_reads', 'permission denied for table notification_reads');
  perform tests.logout();

  -- customer A: only the notification for their own customer
  perform tests.login_as(v_ua);
  perform tests.assert_eq(tests.visible('select 1 from public.notifications where id in ' || v_ids), 1::bigint, 'customer A sees one');
  perform tests.assert_eq(tests.visible(format('select 1 from public.notifications where id = %L', v_na_cust)), 1::bigint, 'customer A sees its own');
  perform tests.assert_eq(tests.visible(format('select 1 from public.notifications where id in (%L, %L)', v_na_staff, v_nb_cust)), 0::bigint, 'customer A sees no staff and no other customer notification');
  perform tests.logout();

  -- customer B: the mirror image
  perform tests.login_as(v_ub);
  perform tests.assert_eq(tests.visible(format('select 1 from public.notifications where id = %L', v_nb_cust)), 1::bigint, 'customer B sees its own');
  perform tests.assert_eq(tests.visible(format('select 1 from public.notifications where id in (%L, %L)', v_na_staff, v_na_cust)), 0::bigint, 'customer B sees nothing of A');
  perform tests.logout();

  -- staff and admin (aal1 and aal2): staff notifications only
  perform tests.login_as(v_staff);
  perform tests.assert_eq(tests.visible(format('select 1 from public.notifications where id = %L', v_na_staff)), 1::bigint, 'staff sees the staff notification');
  perform tests.assert_eq(tests.visible(format('select 1 from public.notifications where id in (%L, %L)', v_na_cust, v_nb_cust)), 0::bigint, 'staff do not see customer notifications');
  perform tests.logout();
  perform tests.login_as(v_admin, 'aal1');
  perform tests.assert_eq(tests.visible(format('select 1 from public.notifications where id = %L', v_na_staff)), 1::bigint, 'admin aal1 sees the staff notification');
  perform tests.logout();
  perform tests.login_as(v_admin, 'aal2');
  perform tests.assert_eq(tests.visible(format('select 1 from public.notifications where id = %L', v_na_staff)), 1::bigint, 'admin aal2 sees the staff notification');
  perform tests.assert_eq(tests.visible(format('select 1 from public.notifications where id = %L', v_na_cust)), 0::bigint, 'admin does not see customer notifications');
  perform tests.logout();

  -- no client writes on notifications, for anyone
  perform tests.login_as(v_admin, 'aal2');
  perform tests.assert_write_blocked(format('update public.notifications set title = ''x'' where id = %L', v_na_staff), 'admin update');
  perform tests.assert_write_blocked(format('delete from public.notifications where id = %L', v_na_staff), 'admin delete');
  perform tests.assert_write_blocked($q$insert into public.notifications (audience, type, title, body) values ('staff', 'low_stock', 'x', 'y')$q$, 'admin insert');
  perform tests.logout();
  perform tests.login_as(v_ua);
  perform tests.assert_write_blocked(format('update public.notifications set title = ''x'' where id = %L', v_na_cust), 'customer update');
  perform tests.assert_write_blocked(format('delete from public.notifications where id = %L', v_na_cust), 'customer delete');
  perform tests.assert_write_blocked(format($q$insert into public.notifications (audience, customer_id, type, title, body) values ('customer', %L, 'low_stock', 'x', 'y')$q$, v_a), 'customer insert');
  perform tests.logout();

  -- notification_reads: own rows only
  perform tests.login_as(v_ua);
  perform tests.assert_write_allowed(format('insert into public.notification_reads (notification_id, user_id) values (%L, %L)', v_na_cust, v_ua), 'a customer marks its own notification read');
  perform tests.assert_write_blocked(format('insert into public.notification_reads (notification_id, user_id) values (%L, %L)', v_na_staff, v_ua), 'cannot mark a staff notification (not visible)');
  perform tests.assert_write_blocked(format('insert into public.notification_reads (notification_id, user_id) values (%L, %L)', v_nb_cust, v_ua), 'cannot mark another customer notification');
  perform tests.assert_write_blocked(format('insert into public.notification_reads (notification_id, user_id) values (%L, %L)', v_na_cust, v_ub), 'cannot mark as another user');
  perform tests.assert_write_blocked(format('update public.notification_reads set read_at = now() where notification_id = %L', v_na_cust), 'no update grant');
  perform tests.assert_eq(tests.visible('select 1 from public.notification_reads'), 1::bigint, 'sees its own read mark');
  perform tests.logout();

  perform tests.login_as(v_staff);
  perform tests.assert_write_allowed(format('insert into public.notification_reads (notification_id, user_id) values (%L, %L)', v_na_staff, v_staff), 'staff marks a notification read');
  perform tests.assert_eq(tests.visible('select 1 from public.notification_reads'), 1::bigint, 'staff sees only its own mark');
  perform tests.logout();

  -- another staff user does not see those marks and cannot delete them
  perform tests.login_as(v_staff2);
  perform tests.assert_eq(tests.visible('select 1 from public.notification_reads'), 0::bigint, 'another user sees no marks');
  perform tests.assert_write_blocked(format('delete from public.notification_reads where notification_id = %L', v_na_staff), 'cannot delete someone else''s mark');
  perform tests.logout();
  perform tests.login_as(v_staff);
  perform tests.assert_write_allowed(format('delete from public.notification_reads where notification_id = %L', v_na_staff), 'can delete its own mark');
  perform tests.logout();
end;
$$;

-- my_notifications, my_unread_notification_count, mark_notifications_read --------------------------
do $$
declare
  v_a uuid := tests.make_customer();
  v_w uuid := tests.make_warehouse();
  v_s1 uuid := tests.make_location(v_w, 'MY-S1');
  v_p1 uuid := tests.make_product(v_a, 'MY-1');
  v_p2 uuid := tests.make_product(v_a, 'MY-2');
  v_staff uuid := tests.create_user('staff');
  v_ua uuid := tests.create_user('customer', v_a);
  v_before_staff integer;
  v_first uuid;
begin
  perform tests.set_tracking(v_p1, false, false, false);
  perform tests.set_tracking(v_p2, false, false, false);
  update public.products set reorder_point = 10 where id in (v_p1, v_p2);
  perform tests.seed_movement(v_p1, v_s1, null, 20);
  perform tests.seed_movement(v_p2, v_s1, null, 20);

  perform tests.login_as(v_staff);
  v_before_staff := public.my_unread_notification_count();
  perform tests.logout();

  perform private.apply_movement(v_p1, v_s1, null, -15, 'issue', null, null, null);
  perform private.apply_movement(v_p2, v_s1, null, -15, 'issue', null, null, null);

  perform tests.login_as(v_ua);
  perform tests.assert_eq(public.my_unread_notification_count(), 2, 'the customer has two unread');
  perform tests.assert_eq((select count(*) from public.my_notifications(10)), 2::bigint, 'two listed');
  perform tests.assert((select bool_and(not n.is_read) from public.my_notifications(10) n), 'all unread');
  select n.id into v_first from public.my_notifications(10) n limit 1;
  perform tests.assert_eq(public.mark_notifications_read(array[v_first]), 1, 'one marked');
  perform tests.assert_eq(public.my_unread_notification_count(), 1, 'one left unread');
  perform tests.assert_eq(public.mark_notifications_read(array[v_first]), 0, 'marking again changes nothing');
  perform tests.assert_eq(public.mark_notifications_read(), 1, 'mark all read marks the rest');
  perform tests.assert_eq(public.my_unread_notification_count(), 0, 'nothing unread');
  perform tests.assert_throws('select * from public.my_notifications(0)', 'VALIDATION_FAILED');
  perform tests.assert_throws('select * from public.my_notifications(101)', 'VALIDATION_FAILED');
  perform tests.logout();

  -- the staff user's count rose by two (staff notifications) and is not touched by the customer
  perform tests.login_as(v_staff);
  perform tests.assert_eq(public.my_unread_notification_count(), v_before_staff + 2, 'staff have their own unread count');
  perform tests.logout();

  perform tests.login_anon();
  perform tests.assert_throws('select public.my_unread_notification_count()', 'permission denied for function my_unread_notification_count');
  perform tests.assert_throws('select public.mark_notifications_read()', 'permission denied for function mark_notifications_read');
  perform tests.logout();
end;
$$;

-- Realtime publication --------------------------------------------------------------------------------
do $$
begin
  perform tests.assert_eq(
    (select array_agg(tablename::text order by tablename) from pg_publication_tables
      where pubname = 'supabase_realtime' and schemaname = 'public'
        and tablename in ('stock_levels', 'inbound_receipts', 'outbound_issues', 'notifications', 'stock_movements')),
    array['inbound_receipts', 'notifications', 'outbound_issues', 'stock_levels'],
    'the realtime publication has the four tables and NOT stock_movements');
end;
$$;
