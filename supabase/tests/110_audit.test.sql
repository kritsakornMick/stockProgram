-- Phase 1 / A2: audit trigger, immutability and log_export.

do $$
declare
  v_admin uuid := tests.create_user('admin');
  v_cust uuid;
  v_before bigint;
begin
  perform tests.login_as(v_admin, 'aal2');
  insert into public.customers (code, name) values ('AUD-1', 'Audit one') returning id into v_cust;
  perform tests.logout();

  perform tests.assert_eq(
    (select count(*) from public.audit_log where table_name = 'customers' and record_id = v_cust::text and action = 'INSERT'),
    1::bigint, 'insert writes one audit row');
  perform tests.assert_eq(
    (select actor_id from public.audit_log where table_name = 'customers' and record_id = v_cust::text and action = 'INSERT'),
    v_admin, 'audit actor is the session user');
  perform tests.assert(
    (select old_data is null and new_data ->> 'code' = 'AUD-1' from public.audit_log
      where table_name = 'customers' and record_id = v_cust::text and action = 'INSERT'),
    'insert audit row has new_data only');

  perform tests.login_as(v_admin, 'aal2');
  update public.customers set name = 'Audit renamed' where id = v_cust;
  perform tests.logout();
  perform tests.assert_eq(
    (select count(*) from public.audit_log where table_name = 'customers' and record_id = v_cust::text and action = 'UPDATE'),
    1::bigint, 'update writes one audit row');
  perform tests.assert(
    (select old_data ->> 'name' = 'Audit one' and new_data ->> 'name' = 'Audit renamed' from public.audit_log
      where table_name = 'customers' and record_id = v_cust::text and action = 'UPDATE'),
    'update audit row holds old and new data');

  -- A no-op update (only updated_at changes) writes nothing.
  select count(*) into v_before from public.audit_log where table_name = 'customers' and record_id = v_cust::text;
  update public.customers set name = name where id = v_cust;
  perform tests.assert_eq(
    (select count(*) from public.audit_log where table_name = 'customers' and record_id = v_cust::text),
    v_before, 'no-op update is not audited');

  -- every customer starts with a placeholder rate card (Phase 5), which references the customer
  delete from public.rate_card_lines where rate_card_id in (select id from public.rate_cards where customer_id = v_cust);
  delete from public.rate_cards where customer_id = v_cust;
  delete from public.customers where id = v_cust;
  perform tests.assert_eq(
    (select count(*) from public.audit_log where table_name = 'customers' and record_id = v_cust::text and action = 'DELETE'),
    1::bigint, 'delete is audited');
end;
$$;

-- app_settings uses its key as the record id; profiles are audited too.
do $$
declare
  v_admin uuid := tests.create_user('admin');
begin
  perform tests.login_as(v_admin, 'aal2');
  update public.app_settings set value = '12' where key = 'adjust_admin_threshold';
  perform tests.logout();
  perform tests.assert(
    exists (select 1 from public.audit_log
             where table_name = 'app_settings' and record_id = 'adjust_admin_threshold'
               and action = 'UPDATE' and actor_id = v_admin and new_data ->> 'value' = '12'),
    'settings change is audited by key');

  perform tests.assert(
    exists (select 1 from public.audit_log where table_name = 'profiles' and record_id = v_admin::text and action = 'INSERT'),
    'profile creation is audited');
end;
$$;

-- audit_log is immutable, even for the superuser.
do $$
declare
  v_id bigint;
begin
  insert into public.audit_log (table_name, record_id, action) values ('t', 'r', 'INSERT') returning id into v_id;
  perform tests.assert_throws(format('update public.audit_log set record_id = ''x'' where id = %s', v_id), 'IMMUTABLE_RECORD');
  perform tests.assert_throws(format('delete from public.audit_log where id = %s', v_id), 'IMMUTABLE_RECORD');
  perform tests.assert_throws($q$insert into public.audit_log (table_name, record_id, action) values ('t', 'r', 'BOGUS')$q$,
    'new row for relation "audit_log" violates check constraint "audit_log_action_check"');
end;
$$;

-- log_export ------------------------------------------------------------------------------------
do $$
declare
  v_staff uuid := tests.create_user('staff');
  v_admin uuid := tests.create_user('admin');
  v_cu uuid := tests.create_user('customer', tests.make_customer());
  v_nobody uuid := gen_random_uuid();
  v_inactive uuid := tests.create_user('staff');
begin
  insert into auth.users (id, instance_id, aud, role, email, raw_app_meta_data, raw_user_meta_data)
  values (v_nobody, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
          v_nobody::text || '@test.invalid', '{}'::jsonb, '{}'::jsonb);
  update public.profiles set is_active = false where id = v_inactive;

  perform tests.login_as(v_staff);
  perform public.log_export('stock-report', '{"from": "2026-10-01"}'::jsonb);
  perform tests.logout();
  perform tests.assert(
    exists (select 1 from public.audit_log
             where action = 'EXPORT' and record_id = 'stock-report' and actor_id = v_staff
               and table_name = 'report' and new_data ->> 'from' = '2026-10-01'),
    'staff export is logged');

  perform tests.login_as(v_cu);
  perform public.log_export('my-stock', '{}'::jsonb);
  perform tests.logout();
  perform tests.assert(exists (select 1 from public.audit_log where action = 'EXPORT' and record_id = 'my-stock' and actor_id = v_cu),
    'customer export is logged');

  perform tests.login_as(v_admin, 'aal1');
  perform public.log_export('admin-report', null);
  perform tests.logout();

  perform tests.login_as(v_nobody);
  perform tests.assert_throws($q$select public.log_export('x', '{}')$q$, 'FORBIDDEN');
  perform tests.logout();

  perform tests.login_as(v_inactive);
  perform tests.assert_throws($q$select public.log_export('x', '{}')$q$, 'FORBIDDEN');
  perform tests.logout();

  perform tests.login_as(v_staff);
  perform tests.assert_throws($q$select public.log_export('', '{}')$q$, 'VALIDATION_FAILED');
  perform tests.assert_throws($q$select public.log_export(null, '{}')$q$, 'VALIDATION_FAILED');
  perform tests.assert_throws(format('select public.log_export(%L, ''{}'')', repeat('x', 101)), 'VALIDATION_FAILED');
  perform tests.logout();

  perform tests.login_anon();
  perform tests.assert_throws($q$select public.log_export('x', '{}')$q$, 'permission denied for function log_export');
  perform tests.logout();
end;
$$;
