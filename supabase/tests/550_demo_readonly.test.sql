-- Read-only demo accounts (migration 20261019100001_demo_readonly): a demo user can read everything
-- a normal user of the same role can, and every write path fails in the database itself.

-- Passes when the statement raises one of the allowed messages (a demo customer may be stopped by
-- the role check or by the demo check, whichever comes first).
create function tests.assert_throws_one_of(p_sql text, p_allowed text[])
returns void
language plpgsql
as $$
begin
  begin
    execute p_sql;
  exception when others then
    if sqlerrm = any (p_allowed) then
      return;
    end if;
    raise exception 'ASSERT FAILED: expected one of % but got "%" for: %', p_allowed, sqlerrm, p_sql;
  end;
  raise exception 'ASSERT FAILED: nothing was raised for: %', p_sql;
end;
$$;

do $$
declare
  v_today date := (now() at time zone 'Asia/Bangkok')::date;
  v_a uuid := tests.make_customer();
  v_w uuid := tests.make_warehouse();
  v_s1 uuid := tests.make_location(v_w, 'DM-S1');
  v_s2 uuid := tests.make_location(v_w, 'DM-S2');
  v_p uuid := tests.make_product(v_a, 'DM-PLAIN');
  v_staff uuid := tests.create_user('staff');
  v_dstaff uuid := tests.create_user('staff');
  v_dcust uuid := tests.create_user('customer', v_a);
  v_rec jsonb := tests.recipient();
  v_res jsonb;
  v_issue uuid;
  v_draft uuid;
  v_notif uuid;
  v_key uuid := gen_random_uuid();
  v_exports bigint;
  v_stale text;
  v_before integer;
begin
  perform tests.set_tracking(v_p, false, false, false);
  perform tests.seed_movement(v_p, v_s1, null, 20);

  -- fixtures made by a NORMAL staff user: a pending shipment and a draft goods-out document
  perform tests.login_as(v_staff);
  v_res := public.ship_out(v_a, v_w, v_rec, null, null, tests.lines(v_p::text, '2'), null, gen_random_uuid());
  v_issue := (v_res ->> 'issue_id')::uuid;
  v_draft := (public.create_outbound_issue(v_a, v_w, null, 'Demo test', 'Booth', null, null, gen_random_uuid()) ->> 'id')::uuid;
  perform tests.logout();
  perform tests.assert_eq(tests.onhand(v_p, v_s1), 18, 'fixture: 20 minus the 2 shipped');

  insert into public.notifications (audience, type, title, body)
  values ('staff', 'low_stock', 'demo test', 'demo test')
  returning id into v_notif;

  update public.profiles set is_demo = true where id in (v_dstaff, v_dcust);
  -- this file tests the read-only mode (20261124100001 adds the switch; 551 tests the editable one)
  update public.app_settings set value = 'false'::jsonb where key = 'demo_can_edit';

  -- the flag ---------------------------------------------------------------------------------------
  perform tests.login_as(v_dstaff);
  perform tests.assert((select private.is_demo()), 'a demo user is recognised');
  perform tests.logout();
  perform tests.login_as(v_staff);
  perform tests.assert(not (select private.is_demo()), 'a normal user is not');
  perform tests.logout();
  perform tests.login_anon();
  perform tests.assert_throws('select private.is_demo()', 'permission denied for schema private');
  perform tests.logout();

  -- nobody can set the flag, not even on their own profile ----------------------------------------
  perform tests.assert(
    not has_any_column_privilege('authenticated', 'public.profiles', 'INSERT')
    and not has_any_column_privilege('authenticated', 'public.profiles', 'UPDATE')
    and not has_table_privilege('authenticated', 'public.profiles', 'DELETE')
    and not has_any_column_privilege('anon', 'public.profiles', 'UPDATE'),
    'clients have no write access to profiles at all');
  perform tests.login_as(v_staff);
  perform tests.assert_write_blocked(format('update public.profiles set is_demo = true where id = %L', v_staff), 'a user marks themself demo');
  perform tests.assert_write_blocked(format('update public.profiles set is_demo = true where id = %L', v_dstaff), 'a user marks another user demo');
  perform tests.logout();
  perform tests.login_as(v_dstaff);
  perform tests.assert_write_blocked(format('update public.profiles set is_demo = false where id = %L', v_dstaff), 'a demo user clears their own flag');
  perform tests.logout();
  perform tests.assert((select is_demo from public.profiles where id = v_dstaff), 'the flag is still set');

  -- a demo STAFF user can read ---------------------------------------------------------------------
  perform tests.login_as(v_dstaff);
  perform tests.assert_eq(tests.visible(format('select id from public.products where id = %L', v_p)), 1::bigint, 'products are readable');
  perform tests.assert((select count(*) >= 1 from public.stock_by_product(v_a, v_w, null, null, null, null, 50)), 'the stock list is readable');
  perform tests.assert((select count(*) >= 1 from public.shipments_list(v_a, null, null, null, null, null, null, 50)), 'shipments_list is readable');
  perform tests.assert((select count(*) >= 1 from public.report_movements(v_today - 1, v_today, v_a)), 'a report function is readable');
  perform tests.assert((select count(*) >= 1 from public.dashboard_stock_kpis(null)), 'the dashboard is readable');
  perform tests.assert_eq(tests.visible('select id from public.customers'), (select count(*) from public.customers), 'staff see every customer');
  perform tests.logout();

  -- ...but every write path fails with DEMO_READ_ONLY -----------------------------------------------
  perform tests.login_as(v_dstaff);
  perform tests.assert_throws(format($q$select public.ship_out(%L, %L, %L, null, null, tests.lines(%L, '1'), null, gen_random_uuid())$q$, v_a, v_w, v_rec, v_p), 'DEMO_READ_ONLY');
  perform tests.assert_throws(format($q$select public.import_shipments(%L, %L, %L, gen_random_uuid())$q$, v_a, v_w,
    jsonb_build_array(jsonb_build_object('ref', 'R1', 'name', 'N', 'address', 'A road', 'phone', '0811111111', 'postcode', '10110', 'sku', 'DM-PLAIN', 'qty', 1))), 'DEMO_READ_ONLY');
  perform tests.assert_throws(format($q$select public.set_shipment_tracking(%L, 'FLASH', 'TH12345', gen_random_uuid())$q$, v_issue), 'DEMO_READ_ONLY');
  perform tests.assert_throws(format($q$select public.cancel_shipment(%L, 'no longer needed', gen_random_uuid())$q$, v_issue), 'DEMO_READ_ONLY');
  perform tests.assert_throws(format($q$select public.set_shipment_status(%L, 'delivered', null, gen_random_uuid())$q$, v_issue), 'DEMO_READ_ONLY');
  perform tests.assert_throws(format($q$select public.set_shipment_activity(%L, 'promo', gen_random_uuid())$q$, v_issue), 'DEMO_READ_ONLY');
  perform tests.assert_throws(format($q$select public.add_shipment_proof(%L, %L, 'image/jpeg', 1000, null, gen_random_uuid())$q$, v_issue, 'shipments/' || v_issue || '/' || gen_random_uuid() || '.jpg'), 'DEMO_READ_ONLY');
  perform tests.assert_throws(format($q$select public.quick_receive(%L, %L, null, 1, null, null, null, null, gen_random_uuid(), null)$q$, v_p, v_w), 'DEMO_READ_ONLY');
  perform tests.assert_throws(format($q$select public.adjust_stock(%L, %L, null, -3, 'lost', 'missing after count', gen_random_uuid())$q$, v_p, v_s1), 'DEMO_READ_ONLY');
  perform tests.assert_throws(format($q$select public.issue_stock(%L, %L, 1, null, null, null, gen_random_uuid())$q$, v_draft, v_p), 'DEMO_READ_ONLY');
  perform tests.assert_throws(format($q$select public.create_outbound_issue(%L, %L, null, 'x', 'y', null, null, gen_random_uuid())$q$, v_a, v_w), 'DEMO_READ_ONLY');
  perform tests.assert_throws(format($q$select public.quick_create_product(%L, 'DM-NEW', 'New product', 'EA', null, null, null, null, null, null, gen_random_uuid())$q$, v_a), 'DEMO_READ_ONLY');
  perform tests.assert_throws(format($q$select public.transfer_stock(%L, null, %L, %L, 1, gen_random_uuid())$q$, v_p, v_s1, v_s2), 'DEMO_READ_ONLY');
  -- direct table writes (a demo user with a real JWT can call the API without the app)
  perform tests.assert_write_blocked(format($q$insert into public.products (customer_id, sku, name) values (%L, 'DM-DIRECT', 'direct insert')$q$, v_a), 'product insert');
  perform tests.assert_write_blocked(format($q$update public.products set name = 'renamed by demo' where id = %L$q$, v_p), 'product update');
  perform tests.assert_write_blocked(format($q$insert into public.lots (product_id, lot_no) values (%L, 'DM-LOT')$q$, v_p), 'lot insert');
  perform tests.assert_write_blocked(format($q$update public.warehouses set name = 'renamed by demo' where id = %L$q$, v_w), 'warehouse update');
  perform tests.assert_write_blocked(format($q$update public.locations set is_active = false where id = %L$q$, v_s1), 'location update');
  perform tests.assert_write_blocked(format($q$update public.customers set name = 'renamed by demo' where id = %L$q$, v_a), 'customer update');
  perform tests.assert_write_blocked($q$update public.app_settings set value = 'false'::jsonb where key = 'feature_serials'$q$, 'setting update');
  perform tests.logout();
  perform tests.assert_eq(tests.onhand(v_p, v_s1), 18, 'no stock changed');
  perform tests.assert((select delivery_status = 'pending' and carrier is null and carrier_tracking_no is null from public.outbound_issues where id = v_issue), 'the shipment is untouched');
  perform tests.assert_eq((select count(*) from public.shipment_proofs where issue_id = v_issue), 0::bigint, 'no proof was added');
  perform tests.assert_eq((select name from public.products where id = v_p), 'Test product', 'the product is untouched');
  perform tests.assert_eq((select count(*) from public.idempotency_keys where actor_id = v_dstaff), 0::bigint, 'a refused call leaves no idempotency key');

  -- quiet no-ops: they must not break a screen, and they write nothing -----------------------------
  perform tests.login_as(v_dstaff);
  perform tests.assert_eq(public.mark_notifications_read(null), 0, 'marking notifications read does nothing for a demo user');
  perform tests.assert_write_blocked(format($q$insert into public.notification_reads (notification_id, user_id) values (%L, %L)$q$, v_notif, v_dstaff), 'direct notification mark');
  perform tests.assert_eq(public.close_stale_quick_receipts(), 0, 'closing stale quick receipts does nothing for a demo user');
  perform tests.logout();
  perform tests.assert_eq((select count(*) from public.notification_reads where user_id = v_dstaff), 0::bigint, 'no notification was marked');
  v_exports := (select count(*) from public.audit_log where action = 'EXPORT' and actor_id = v_dstaff);
  perform tests.login_as(v_dstaff);
  perform public.log_export('demo-test', '{}'::jsonb);
  perform tests.logout();
  perform tests.assert_eq((select count(*) from public.audit_log where action = 'EXPORT' and actor_id = v_dstaff), v_exports, 'a demo export writes no audit row');

  -- a demo CUSTOMER can read the portal and cannot write either ------------------------------------
  perform tests.login_as(v_dcust);
  perform tests.assert(tests.visible('select id from public.customers') = 1, 'the customer sees only their own row');
  perform tests.assert((select count(*) >= 1 from public.portal_stock(null, null, 50)), 'portal stock is readable');
  perform tests.assert((select count(*) >= 1 from public.portal_shipments(null, null, null, null, 50)), 'portal shipments are readable');
  perform tests.assert_throws_one_of(format($q$select public.ship_out(%L, %L, %L, null, null, tests.lines(%L, '1'), null, gen_random_uuid())$q$, v_a, v_w, v_rec, v_p), array['DEMO_READ_ONLY', 'FORBIDDEN']);
  perform tests.assert_throws_one_of(format($q$select public.set_shipment_tracking(%L, 'FLASH', 'TH12345', gen_random_uuid())$q$, v_issue), array['DEMO_READ_ONLY', 'FORBIDDEN']);
  perform tests.assert_throws_one_of(format($q$select public.cancel_shipment(%L, 'no longer needed', gen_random_uuid())$q$, v_issue), array['DEMO_READ_ONLY', 'FORBIDDEN']);
  perform tests.assert_throws_one_of(format($q$select public.quick_receive(%L, %L, null, 1, null, null, null, null, gen_random_uuid(), null)$q$, v_p, v_w), array['DEMO_READ_ONLY', 'FORBIDDEN']);
  perform tests.assert_throws_one_of(format($q$select public.adjust_stock(%L, %L, null, -3, 'lost', 'missing after count', gen_random_uuid())$q$, v_p, v_s1), array['DEMO_READ_ONLY', 'FORBIDDEN']);
  perform tests.assert_throws_one_of(format($q$select public.create_order(%L, %L, 'DM-ORD', %L, null, %L, gen_random_uuid())$q$, v_a, v_w, v_rec, jsonb_build_array(jsonb_build_object('product_id', v_p, 'qty', 1))), array['DEMO_READ_ONLY', 'FORBIDDEN']);
  perform tests.assert_write_blocked(format($q$insert into public.products (customer_id, sku, name) values (%L, 'DM-CUST', 'customer insert')$q$, v_a), 'customer product insert');
  perform tests.assert_write_blocked(format($q$update public.products set name = 'renamed by customer' where id = %L$q$, v_p), 'customer product update');
  perform tests.assert_eq(public.mark_notifications_read(null), 0, 'marking notifications read does nothing for a demo customer');
  perform tests.logout();
  perform tests.assert_eq(tests.onhand(v_p, v_s1), 18, 'no stock changed by the demo customer');

  -- regression: a NORMAL staff user still writes everywhere the demo user was stopped ------------------
  perform tests.login_as(v_staff);
  perform public.set_shipment_tracking(v_issue, 'FLASH', 'TH12345', gen_random_uuid());
  perform tests.assert_eq((select carrier_tracking_no from public.outbound_issues where id = v_issue), 'TH12345', 'normal staff set the tracking number');
  perform public.add_shipment_proof(v_issue, 'shipments/' || v_issue || '/' || gen_random_uuid() || '.jpg', 'image/jpeg', 1000, null, gen_random_uuid());
  perform tests.assert_eq((select count(*) from public.shipment_proofs where issue_id = v_issue), 1::bigint, 'normal staff added a proof');
  perform public.quick_receive(v_p, v_w, null, 1, null, null, null, null, gen_random_uuid(), null);
  perform public.adjust_stock(v_p, v_s1, null, -3, 'lost', 'missing after count', gen_random_uuid());
  perform public.issue_stock(v_draft, v_p, 1, null, null, null, gen_random_uuid());
  perform tests.assert_write_allowed(format($q$update public.products set name = 'renamed by staff' where id = %L$q$, v_p), 'normal staff update a product');
  perform tests.assert_write_allowed(format($q$insert into public.products (customer_id, sku, name) values (%L, 'DM-STAFF', 'staff insert')$q$, v_a), 'normal staff insert a product');
  perform tests.assert(public.mark_notifications_read(null) >= 1, 'normal staff mark notifications read');
  perform public.log_export('demo-test', '{}'::jsonb);
  perform tests.logout();
  perform tests.assert_eq((select count(*) from public.audit_log where action = 'EXPORT' and actor_id = v_staff and record_id = 'demo-test'), 1::bigint, 'a normal export is still logged');

  -- a stale quick receipt: a demo user leaves it open, a normal staff user closes it ------------------
  -- (a real stale quick receipt left open in the dev database is closed by the same call: count it)
  update public.inbound_receipts set received_date = v_today - 1 where kind = 'quick' and customer_id = v_a;
  v_before := (select count(*) from public.inbound_receipts where kind = 'quick' and status = 'open' and received_date < v_today and customer_id <> v_a);
  perform tests.login_as(v_dstaff);
  perform tests.assert_eq(public.close_stale_quick_receipts(), 0, 'demo closes nothing');
  perform tests.logout();
  perform tests.assert_eq((select count(*) from public.inbound_receipts where kind = 'quick' and customer_id = v_a and status = 'open'), 1::bigint, 'the stale receipt is still open');
  perform tests.login_as(v_staff);
  perform tests.assert_eq(public.close_stale_quick_receipts(), 1 + v_before, 'normal staff close the stale receipt');
  perform tests.logout();

  -- future tables and functions are caught ----------------------------------------------------------
  -- 1. every table that grants INSERT/UPDATE/DELETE to authenticated has a RESTRICTIVE policy for that
  --    command that mentions private.is_demo(). Add the policy in the migration that adds the grant.
  perform tests.assert(
    (select coalesce(string_agg(format('%s.%s (%s)', n.nspname, c.relname, cmd.name), ', '), '') = ''
       from pg_class c
       join pg_namespace n on n.oid = c.relnamespace
       cross join (values ('INSERT'), ('UPDATE'), ('DELETE')) as cmd(name)
      where n.nspname = 'public'
        and c.relkind in ('r', 'p')
        and case when cmd.name = 'DELETE'
                 then has_table_privilege('authenticated', c.oid, 'DELETE')
                 else has_any_column_privilege('authenticated', c.oid, cmd.name) end
        and not exists (
          select 1
            from pg_policies p
           where p.schemaname = n.nspname
             and p.tablename = c.relname
             and p.permissive = 'RESTRICTIVE'
             and p.cmd in (cmd.name, 'ALL')
             and ('authenticated' = any (p.roles) or 'public' = any (p.roles))
             and (coalesce(p.qual, '') || coalesce(p.with_check, '') like '%is_demo%'
                  or coalesce(p.qual, '') || coalesce(p.with_check, '') like '%demo_read_only%'))),
    'a table with a write grant to authenticated lacks its restrictive demo policy');
  -- 2. every volatile public function that authenticated may execute either goes through idem_begin
  --    (which refuses demo users) or checks private.is_demo() itself. log_admin_action is admin only
  --    (private.is_admin(); demo accounts are staff or customer, never admin).
  perform tests.assert(
    (select coalesce(string_agg(p.proname, ', '), '') = ''
       from pg_proc p
       join pg_namespace n on n.oid = p.pronamespace
      where n.nspname = 'public'
        and p.prokind in ('f', 'p')
        and p.provolatile = 'v'
        and has_function_privilege('authenticated', p.oid, 'execute')
        and p.proname <> 'log_admin_action'
        and pg_get_functiondef(p.oid) not ilike '%private.idem_begin(%'
        and pg_get_functiondef(p.oid) not ilike '%private.is_demo()%'
        and pg_get_functiondef(p.oid) not ilike '%private.demo_read_only()%'),
    'a function that can write lacks the demo check');
end;
$$;
