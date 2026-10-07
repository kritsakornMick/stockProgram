-- Phase 1 / A1 + A5: profile trigger, policy helpers, and the RLS matrix for
-- customers, profiles, app_settings and audit_log.
-- Counts are always filtered to the fixtures created here, because the dev database may
-- contain seed data.

-- Profile trigger -------------------------------------------------------------------------------
do $$
declare
  v_cust uuid := tests.make_customer();
  v_staff uuid;
  v_customer_user uuid;
  v_plain uuid := gen_random_uuid();
  v_tampered uuid := gen_random_uuid();
begin
  v_staff := tests.create_user('staff');
  perform tests.assert_eq((select role::text from public.profiles where id = v_staff), 'staff'::text, 'profile created from app_metadata role');
  perform tests.assert_eq((select full_name from public.profiles where id = v_staff), ''::text, 'full_name defaults to empty');
  perform tests.assert((select must_change_password from public.profiles where id = v_staff), 'must_change_password defaults to true');
  perform tests.assert((select is_active from public.profiles where id = v_staff), 'profile is active by default');

  v_customer_user := tests.create_user('customer', v_cust);
  perform tests.assert_eq((select customer_id from public.profiles where id = v_customer_user), v_cust, 'customer profile links the customer');

  -- A user without role in app_metadata gets no profile at all.
  insert into auth.users (id, instance_id, aud, role, email, raw_app_meta_data, raw_user_meta_data)
  values (v_plain, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
          v_plain::text || '@test.invalid', '{}'::jsonb, '{}'::jsonb);
  perform tests.assert_eq((select count(*) from public.profiles where id = v_plain), 0::bigint, 'no app_metadata role -> no profile');

  -- raw_user_meta_data is user-editable and must never grant a role.
  insert into auth.users (id, instance_id, aud, role, email, raw_app_meta_data, raw_user_meta_data)
  values (v_tampered, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
          v_tampered::text || '@test.invalid', '{}'::jsonb, '{"role": "admin"}'::jsonb);
  perform tests.assert_eq((select count(*) from public.profiles where id = v_tampered), 0::bigint, 'user_metadata role is ignored');

  -- An unknown role value creates nothing either.
  perform tests.create_user('superuser');
  perform tests.assert_eq((select count(*) from public.profiles p join auth.users u on u.id = p.id
                    where u.raw_app_meta_data ->> 'role' = 'superuser'), 0::bigint, 'unknown role -> no profile');

  -- The customer_link constraint: customer needs a customer_id, others must not have one.
  perform tests.assert_throws($q$select tests.create_user('customer', null)$q$,
    'new row for relation "profiles" violates check constraint "customer_link"');
end;
$$;

do $$
declare
  v_cust uuid := tests.make_customer();
  v_staff uuid := tests.create_user('staff', v_cust); -- customer_id in metadata is ignored for staff
begin
  perform tests.assert((select customer_id is null from public.profiles where id = v_staff), 'staff profile never carries a customer_id');
end;
$$;

-- Helpers ---------------------------------------------------------------------------------------
do $$
declare
  v_cust uuid := tests.make_customer();
  v_admin uuid := tests.create_user('admin');
  v_staff uuid := tests.create_user('staff');
  v_cu uuid := tests.create_user('customer', v_cust);
  v_nobody uuid := gen_random_uuid();
begin
  insert into auth.users (id, instance_id, aud, role, email, raw_app_meta_data, raw_user_meta_data)
  values (v_nobody, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
          v_nobody::text || '@test.invalid', '{}'::jsonb, '{}'::jsonb);

  perform tests.login_as(v_admin, 'aal2'); perform tests.logout();
  perform tests.assert_eq(private.current_app_role()::text, 'admin'::text, 'admin role');
  perform tests.assert(private.is_staff(), 'admin is staff');
  perform tests.assert(private.is_admin(), 'admin at aal2 is admin');
  perform tests.assert(private.current_customer_id() is null, 'admin has no customer');

  perform tests.login_as(v_admin, 'aal1'); perform tests.logout();
  perform tests.assert(private.is_staff(), 'admin at aal1 is still staff');
  perform tests.assert(not private.is_admin(), 'admin at aal1 is NOT admin');

  perform tests.login_as(v_staff); perform tests.logout();
  perform tests.assert(private.is_staff() and not private.is_admin(), 'staff is staff, not admin');
  perform tests.login_as(v_staff, 'aal2'); perform tests.logout();
  perform tests.assert(not private.is_admin(), 'staff at aal2 is still not admin');

  perform tests.login_as(v_cu); perform tests.logout();
  perform tests.assert_eq(private.current_customer_id(), v_cust, 'customer id resolves');
  perform tests.assert(not private.is_staff() and not private.is_admin(), 'customer is neither staff nor admin');

  -- no profile: everything null / false
  perform tests.login_as(v_nobody, 'aal2'); perform tests.logout();
  perform tests.assert(private.current_app_role() is null, 'no profile -> null role');
  perform tests.assert(not private.is_staff() and not private.is_admin() and private.current_customer_id() is null,
    'no profile -> no access');

  -- inactive: everything null / false
  update public.profiles set is_active = false where id in (v_admin, v_staff, v_cu);
  perform tests.login_as(v_admin, 'aal2'); perform tests.logout();
  perform tests.assert(private.current_app_role() is null and not private.is_staff() and not private.is_admin(),
    'inactive admin -> no access');
  perform tests.login_as(v_staff); perform tests.logout();
  perform tests.assert(private.current_app_role() is null and not private.is_staff(), 'inactive staff -> no access');
  perform tests.login_as(v_cu); perform tests.logout();
  perform tests.assert(private.current_customer_id() is null, 'inactive customer -> no customer id');
end;
$$;

-- Helpers cannot be called by clients -------------------------------------------------------------
do $$
declare
  v_staff uuid := tests.create_user('staff');
begin
  perform tests.login_anon();
  perform tests.assert_throws('select private.is_staff()', 'permission denied for schema private');
  perform tests.logout();
  perform tests.login_as(v_staff);
  -- authenticated may execute helpers (policies need it); that is safe: they only report on the caller.
  perform tests.assert(private.is_staff(), 'authenticated can call helpers');
  perform tests.logout();
end;
$$;

-- RLS matrix: customers ---------------------------------------------------------------------------
do $$
declare
  v_a uuid := tests.make_customer();
  v_b uuid := tests.make_customer();
  v_ua uuid := tests.create_user('customer', v_a);
  v_staff uuid := tests.create_user('staff');
  v_admin uuid := tests.create_user('admin');
  v_ids text := format('(%L, %L)', v_a, v_b);
begin
  -- anon: no table privileges at all
  perform tests.login_anon();
  perform tests.assert_throws('select * from public.customers', 'permission denied for table customers');
  perform tests.assert_throws($q$insert into public.customers (code, name) values ('ANON', 'x')$q$, 'permission denied for table customers');
  perform tests.assert_throws('update public.customers set name = ''x''', 'permission denied for table customers');
  perform tests.assert_throws('delete from public.customers', 'permission denied for table customers');
  perform tests.logout();

  -- customer A: sees only its own row, no writes
  perform tests.login_as(v_ua);
  perform tests.assert_eq(tests.visible('select 1 from public.customers where id in ' || v_ids), 1::bigint, 'customer A sees only own customer row');
  perform tests.assert_eq(tests.visible(format('select 1 from public.customers where id = %L', v_b)), 0::bigint, 'customer A cannot see customer B');
  perform tests.assert_write_blocked($q$insert into public.customers (code, name) values ('NEWC', 'x')$q$, 'customer cannot insert customers');
  perform tests.assert_write_blocked(format('update public.customers set name = ''hack'' where id = %L', v_a), 'customer cannot update own customer row');
  perform tests.assert_write_blocked(format('update public.customers set name = ''hack'' where id = %L', v_b), 'customer cannot update other customer');
  perform tests.assert_throws('delete from public.customers', 'permission denied for table customers');
  perform tests.logout();

  -- staff: select all, no writes
  perform tests.login_as(v_staff);
  perform tests.assert_eq(tests.visible('select 1 from public.customers where id in ' || v_ids), 2::bigint, 'staff sees all customers');
  perform tests.assert_write_blocked($q$insert into public.customers (code, name) values ('NEWS', 'x')$q$, 'staff cannot insert customers');
  perform tests.assert_write_blocked(format('update public.customers set name = ''x'' where id = %L', v_a), 'staff cannot update customers');
  perform tests.assert_throws('delete from public.customers', 'permission denied for table customers');
  perform tests.logout();

  -- admin aal1: staff-level only
  perform tests.login_as(v_admin, 'aal1');
  perform tests.assert_eq(tests.visible('select 1 from public.customers where id in ' || v_ids), 2::bigint, 'admin aal1 sees all customers');
  perform tests.assert_write_blocked($q$insert into public.customers (code, name) values ('NEWA', 'x')$q$, 'admin aal1 cannot insert customers');
  perform tests.assert_write_blocked(format('update public.customers set name = ''x'' where id = %L', v_a), 'admin aal1 cannot update customers');
  perform tests.logout();

  -- admin aal2: select, insert, update; never delete
  perform tests.login_as(v_admin, 'aal2');
  perform tests.assert_eq(tests.visible('select 1 from public.customers where id in ' || v_ids), 2::bigint, 'admin aal2 sees all customers');
  perform tests.assert_write_allowed($q$insert into public.customers (code, name) values ('NEWB', 'x')$q$, 'admin aal2 can insert customers');
  perform tests.assert_write_allowed(format('update public.customers set name = ''renamed'' where id = %L', v_a), 'admin aal2 can update customers');
  perform tests.assert_throws('delete from public.customers', 'permission denied for table customers');
  perform tests.logout();

  -- constraints
  perform tests.assert_throws($q$insert into public.customers (code, name) values ('x', 'bad code')$q$,
    'new row for relation "customers" violates check constraint "customers_code_check"');
  perform tests.assert_throws(format('update public.customers set default_track_expiry = true, default_track_lots = false where id = %L', v_a),
    'new row for relation "customers" violates check constraint "customers_default_expiry_needs_lots"');
end;
$$;

-- RLS matrix: profiles ----------------------------------------------------------------------------
do $$
declare
  v_a uuid := tests.make_customer();
  v_ua uuid := tests.create_user('customer', v_a);
  v_ub uuid := tests.create_user('customer', tests.make_customer());
  v_staff uuid := tests.create_user('staff');
  v_admin uuid := tests.create_user('admin');
  v_ids text := format('(%L, %L, %L, %L)', v_ua, v_ub, v_staff, v_admin);
begin
  perform tests.login_anon();
  perform tests.assert_throws('select * from public.profiles', 'permission denied for table profiles');
  perform tests.logout();

  perform tests.login_as(v_ua);
  perform tests.assert_eq(tests.visible('select 1 from public.profiles where id in ' || v_ids), 1::bigint, 'customer sees only own profile');
  perform tests.assert_eq(tests.visible(format('select 1 from public.profiles where id = %L', v_ua)), 1::bigint, 'it is their own profile');
  perform tests.assert_throws($q$insert into public.profiles (id, role) values (gen_random_uuid(), 'admin')$q$, 'permission denied for table profiles');
  perform tests.assert_throws(format('update public.profiles set role = ''admin'' where id = %L', v_ua), 'permission denied for table profiles');
  perform tests.assert_throws('delete from public.profiles', 'permission denied for table profiles');
  perform tests.logout();

  perform tests.login_as(v_staff);
  perform tests.assert_eq(tests.visible('select 1 from public.profiles where id in ' || v_ids), 4::bigint, 'staff sees all profiles');
  perform tests.assert_throws(format('update public.profiles set role = ''admin'' where id = %L', v_staff), 'permission denied for table profiles');
  perform tests.logout();

  perform tests.login_as(v_admin, 'aal2');
  perform tests.assert_eq(tests.visible('select 1 from public.profiles where id in ' || v_ids), 4::bigint, 'admin sees all profiles');
  perform tests.assert_throws(format('update public.profiles set role = ''staff'' where id = %L', v_admin), 'permission denied for table profiles');
  perform tests.assert_throws('delete from public.profiles', 'permission denied for table profiles');
  perform tests.logout();

  -- an inactive user sees nothing, not even their own profile
  update public.profiles set is_active = false where id = v_ua;
  perform tests.login_as(v_ua);
  perform tests.assert_eq(tests.visible('select 1 from public.profiles where id in ' || v_ids), 0::bigint, 'inactive user sees no profile');
  perform tests.assert_eq(tests.visible('select 1 from public.customers'), 0::bigint, 'inactive customer user sees no customers');
  perform tests.logout();
end;
$$;

-- RLS matrix: app_settings ------------------------------------------------------------------------
do $$
declare
  v_ua uuid := tests.create_user('customer', tests.make_customer());
  v_staff uuid := tests.create_user('staff');
  v_admin uuid := tests.create_user('admin');
begin
  perform tests.assert_eq((select value from public.app_settings where key = 'adjust_admin_threshold'), '10'::jsonb, 'adjust_admin_threshold is seeded as 10');
  perform tests.assert_eq((select value from public.app_settings where key = 'serial_default_new_products'), 'true'::jsonb, 'serial default is seeded as true');

  perform tests.login_anon();
  perform tests.assert_throws('select * from public.app_settings', 'permission denied for table app_settings');
  perform tests.logout();

  perform tests.login_as(v_ua);
  perform tests.assert_eq(tests.visible('select 1 from public.app_settings'), 0::bigint, 'customer sees no settings');
  perform tests.assert_write_blocked($q$update public.app_settings set value = '99' where key = 'adjust_admin_threshold'$q$, 'customer cannot update settings');
  perform tests.logout();

  perform tests.login_as(v_staff);
  perform tests.assert(tests.visible('select 1 from public.app_settings') >= 2, 'staff reads settings');
  perform tests.assert_write_blocked($q$update public.app_settings set value = '99' where key = 'adjust_admin_threshold'$q$, 'staff cannot update settings');
  perform tests.assert_throws($q$insert into public.app_settings (key, value) values ('x', '1')$q$, 'permission denied for table app_settings');
  perform tests.logout();

  perform tests.login_as(v_admin, 'aal1');
  perform tests.assert_write_blocked($q$update public.app_settings set value = '99' where key = 'adjust_admin_threshold'$q$, 'admin aal1 cannot update settings');
  perform tests.logout();

  perform tests.login_as(v_admin, 'aal2');
  perform tests.assert_write_allowed($q$update public.app_settings set value = '25' where key = 'adjust_admin_threshold'$q$, 'admin aal2 can update settings');
  perform tests.assert_eq((select updated_by from public.app_settings where key = 'adjust_admin_threshold'), v_admin, 'updated_by is set from the session');
  perform tests.assert_throws($q$insert into public.app_settings (key, value) values ('x', '1')$q$, 'permission denied for table app_settings');
  perform tests.assert_throws('delete from public.app_settings', 'permission denied for table app_settings');
  -- known keys keep their JSON type
  perform tests.assert_throws($q$update public.app_settings set value = '"ten"' where key = 'adjust_admin_threshold'$q$,
    'new row for relation "app_settings" violates check constraint "app_settings_value_type"');
  perform tests.assert_throws($q$update public.app_settings set value = '"yes"' where key = 'serial_default_new_products'$q$,
    'new row for relation "app_settings" violates check constraint "app_settings_value_type"');
  perform tests.logout();
end;
$$;

-- RLS matrix: audit_log ---------------------------------------------------------------------------
do $$
declare
  v_ua uuid := tests.create_user('customer', tests.make_customer());
  v_staff uuid := tests.create_user('staff');
  v_admin uuid := tests.create_user('admin');
  v_marker text := 'matrix-' || gen_random_uuid()::text;
begin
  insert into public.audit_log (table_name, record_id, action) values ('matrix_test', v_marker, 'INSERT');

  perform tests.login_anon();
  perform tests.assert_throws('select * from public.audit_log', 'permission denied for table audit_log');
  perform tests.logout();

  perform tests.login_as(v_ua);
  perform tests.assert_eq(tests.visible(format('select 1 from public.audit_log where record_id = %L', v_marker)), 0::bigint, 'customer cannot read the audit log');
  perform tests.logout();

  perform tests.login_as(v_staff);
  perform tests.assert_eq(tests.visible(format('select 1 from public.audit_log where record_id = %L', v_marker)), 0::bigint, 'staff cannot read the audit log');
  perform tests.logout();

  perform tests.login_as(v_admin, 'aal1');
  perform tests.assert_eq(tests.visible(format('select 1 from public.audit_log where record_id = %L', v_marker)), 0::bigint, 'admin aal1 cannot read the audit log');
  perform tests.logout();

  perform tests.login_as(v_admin, 'aal2');
  perform tests.assert_eq(tests.visible(format('select 1 from public.audit_log where record_id = %L', v_marker)), 1::bigint, 'admin aal2 can read the audit log');
  perform tests.assert_throws($q$insert into public.audit_log (table_name, record_id, action) values ('x', 'y', 'INSERT')$q$, 'permission denied for table audit_log');
  perform tests.assert_throws('update public.audit_log set table_name = ''x''', 'permission denied for table audit_log');
  perform tests.assert_throws('delete from public.audit_log', 'permission denied for table audit_log');
  perform tests.logout();
end;
$$;

-- Auth admin API: the user row is inserted first and app_metadata is written afterwards.
do $$
declare
  v_cust uuid := tests.make_customer();
  v_id uuid := gen_random_uuid();
begin
  insert into auth.users (id, instance_id, aud, role, email, raw_app_meta_data, raw_user_meta_data)
  values (v_id, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
          v_id::text || '@test.invalid', '{"provider": "email"}'::jsonb, '{}'::jsonb);
  perform tests.assert_eq((select count(*) from public.profiles where id = v_id), 0::bigint, 'no role yet -> no profile');

  update auth.users set raw_app_meta_data = raw_app_meta_data || jsonb_build_object('role', 'customer', 'customer_id', v_cust, 'full_name', 'Late')
   where id = v_id;
  perform tests.assert(
    (select role = 'customer' and customer_id = v_cust and full_name = 'Late' from public.profiles where id = v_id),
    'profile is created when app_metadata gains a role');

  -- A later metadata change does not rewrite an existing profile.
  update auth.users set raw_app_meta_data = raw_app_meta_data || '{"role": "admin"}'::jsonb where id = v_id;
  perform tests.assert_eq((select role::text from public.profiles where id = v_id), 'customer'::text, 'existing profile is left alone');
end;
$$;

-- LAST_ADMIN: the last active admin cannot be demoted or deactivated.
do $$
declare
  v_a uuid := tests.create_user('admin');
  v_b uuid := tests.create_user('admin');
begin
  -- Other admins may exist in the dev database (seed), so make these two the only active ones.
  update public.profiles set is_active = false
   where role = 'admin' and is_active and id not in (v_a, v_b);

  update public.profiles set is_active = false where id = v_a;
  perform tests.assert_throws(format('update public.profiles set is_active = false where id = %L', v_b), 'LAST_ADMIN');
  perform tests.assert_throws(format('update public.profiles set role = ''staff'' where id = %L', v_b), 'LAST_ADMIN');
  perform tests.assert(
    (select role = 'admin' and is_active from public.profiles where id = v_b), 'the last admin is untouched');

  -- With a second active admin the first can be demoted.
  update public.profiles set is_active = true where id = v_a;
  update public.profiles set role = 'staff' where id = v_b;
  perform tests.assert_throws(format('update public.profiles set role = ''staff'' where id = %L', v_a), 'LAST_ADMIN');
end;
$$;
