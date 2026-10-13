-- Admin MFA switch (owner decision 2026-10-13): app_settings.admin_mfa_required.
-- OFF: an active admin is admin at any aal. ON: also needs aal2 (the earlier rule, tested all over
-- the other files, which run under 'true' - see the end of _helpers.sql). Staff, customers and
-- anon never change. Turning it ON needs a verified factor of the acting admin.

-- Sets the switch as the superuser without a user id, as a script or the SQL editor would.
create function tests.set_admin_mfa(p_on boolean)
returns void
language plpgsql
as $$
begin
  perform set_config('request.jwt.claims', '{}', true);
  update public.app_settings set value = to_jsonb(p_on) where key = 'admin_mfa_required';
end;
$$;

create function tests.add_factor(p_user uuid, p_status text default 'verified')
returns void
language plpgsql
as $$
begin
  insert into auth.mfa_factors (id, user_id, friendly_name, factor_type, status, created_at, updated_at)
  values (gen_random_uuid(), p_user, gen_random_uuid()::text, 'totp', p_status::auth.factor_status, now(), now());
end;
$$;

do $$
declare
  v_c uuid := tests.make_customer();
  v_admin uuid := tests.create_user('admin');
  v_staff uuid := tests.create_user('staff');
  v_cust uuid := tests.create_user('customer', v_c);
  v_marker text := 'switch-' || gen_random_uuid()::text;
begin
  -- the setting exists, is a boolean, and the database refuses other types
  perform tests.assert_eq((select jsonb_typeof(value) from public.app_settings where key = 'admin_mfa_required'), 'boolean', 'the switch is a boolean');
  perform tests.assert_throws($q$update public.app_settings set value = '"yes"'::jsonb where key = 'admin_mfa_required'$q$,
    'new row for relation "app_settings" violates check constraint "app_settings_value_type"');
  perform tests.assert_throws($q$update public.app_settings set value = '1'::jsonb where key = 'admin_mfa_required'$q$,
    'new row for relation "app_settings" violates check constraint "app_settings_value_type"');

  -- ===== switch OFF =====
  perform tests.set_admin_mfa(false);
  perform tests.assert_eq(private.admin_mfa_required(), false, 'helper reads false');

  perform tests.login_as(v_admin, 'aal1'); perform tests.logout();
  perform tests.assert(private.is_admin(), 'OFF: admin at aal1 is admin');
  perform tests.login_as(v_admin, 'aal2'); perform tests.logout();
  perform tests.assert(private.is_admin(), 'OFF: admin at aal2 is admin');
  perform tests.login_as(v_staff, 'aal2'); perform tests.logout();
  perform tests.assert(not private.is_admin(), 'OFF: staff is never admin');
  perform tests.login_as(v_cust); perform tests.logout();
  perform tests.assert(not private.is_admin() and not private.is_staff(), 'OFF: a customer is neither');

  insert into public.audit_log (table_name, record_id, action) values ('switch_test', v_marker, 'INSERT');

  perform tests.login_as(v_admin, 'aal1');
  perform tests.assert_write_allowed($q$insert into public.customers (code, name) values ('MFAOFF', 'x')$q$, 'OFF: admin aal1 can insert customers');
  perform tests.assert_write_allowed($q$insert into public.warehouses (code, name) values ('MFAOFF', 'x')$q$, 'OFF: admin aal1 can insert warehouses');
  perform tests.assert_write_allowed($q$update public.app_settings set value = '25' where key = 'adjust_admin_threshold'$q$, 'OFF: admin aal1 can update settings');
  perform tests.assert_eq(tests.visible(format('select 1 from public.audit_log where record_id = %L', v_marker)), 1::bigint, 'OFF: admin aal1 reads the audit log');
  perform tests.logout();

  perform tests.login_as(v_staff);
  perform tests.assert_write_blocked($q$insert into public.customers (code, name) values ('MFAOFF2', 'x')$q$, 'OFF: staff still cannot insert customers');
  perform tests.assert_write_blocked($q$update public.app_settings set value = 'true'::jsonb where key = 'admin_mfa_required'$q$, 'OFF: staff cannot change the switch');
  perform tests.assert_eq(tests.visible(format('select 1 from public.audit_log where record_id = %L', v_marker)), 0::bigint, 'OFF: staff still cannot read the audit log');
  perform tests.logout();

  perform tests.login_as(v_cust);
  perform tests.assert_write_blocked($q$update public.app_settings set value = 'true'::jsonb where key = 'admin_mfa_required'$q$, 'OFF: a customer cannot change the switch');
  perform tests.logout();

  perform tests.login_anon();
  perform tests.assert_throws('select * from public.app_settings', 'permission denied for table app_settings');
  perform tests.logout();

  -- ===== turning ON needs a verified factor of the acting admin =====
  perform tests.login_as(v_admin, 'aal1');
  perform tests.assert_throws($q$update public.app_settings set value = 'true'::jsonb where key = 'admin_mfa_required'$q$, 'MFA_FACTOR_REQUIRED');
  perform tests.logout();
  perform tests.add_factor(v_admin, 'unverified');
  perform tests.login_as(v_admin, 'aal1');
  perform tests.assert_throws($q$update public.app_settings set value = 'true'::jsonb where key = 'admin_mfa_required'$q$, 'MFA_FACTOR_REQUIRED');
  perform tests.logout();
  -- another user's verified factor does not help
  perform tests.add_factor(v_staff);
  perform tests.login_as(v_admin, 'aal1');
  perform tests.assert_throws($q$update public.app_settings set value = 'true'::jsonb where key = 'admin_mfa_required'$q$, 'MFA_FACTOR_REQUIRED');
  perform tests.logout();
  perform tests.assert_eq((select value from public.app_settings where key = 'admin_mfa_required'), 'false'::jsonb, 'a refused switch-on changes nothing');

  perform tests.add_factor(v_admin);
  perform tests.login_as(v_admin, 'aal1');
  perform tests.assert_write_allowed($q$update public.app_settings set value = 'true'::jsonb where key = 'admin_mfa_required'$q$, 'an admin with a verified factor turns it on');
  perform tests.logout();

  -- audited
  perform tests.assert((select count(*) from public.audit_log
                         where table_name = 'app_settings' and record_id = 'admin_mfa_required' and action = 'UPDATE') >= 1,
    'changing the switch is written to the audit log');

  -- ===== switch ON: the earlier rule exactly =====
  perform tests.assert_eq(private.admin_mfa_required(), true, 'helper reads true');
  perform tests.login_as(v_admin, 'aal1'); perform tests.logout();
  perform tests.assert(private.is_staff() and not private.is_admin(), 'ON: admin at aal1 is staff-level only');
  perform tests.login_as(v_admin, 'aal2'); perform tests.logout();
  perform tests.assert(private.is_admin(), 'ON: admin at aal2 is admin');

  perform tests.login_as(v_admin, 'aal1');
  perform tests.assert_write_blocked($q$insert into public.customers (code, name) values ('MFAON', 'x')$q$, 'ON: admin aal1 cannot insert customers');
  perform tests.assert_eq(tests.visible(format('select 1 from public.audit_log where record_id = %L', v_marker)), 0::bigint, 'ON: admin aal1 cannot read the audit log');
  -- turning it OFF needs aal2 while it is ON
  perform tests.assert_write_blocked($q$update public.app_settings set value = 'false'::jsonb where key = 'admin_mfa_required'$q$, 'ON: admin aal1 cannot turn it off');
  perform tests.logout();
  perform tests.assert_eq(private.admin_mfa_required(), true, 'still on after the refused change');

  perform tests.login_as(v_admin, 'aal2');
  perform tests.assert_write_allowed($q$insert into public.customers (code, name) values ('MFAON', 'x')$q$, 'ON: admin aal2 can insert customers');
  perform tests.assert_write_allowed($q$update public.app_settings set value = 'false'::jsonb where key = 'admin_mfa_required'$q$, 'ON: admin aal2 turns it off');
  perform tests.logout();
  perform tests.assert_eq(private.admin_mfa_required(), false, 'off again');

  -- ===== fail closed: a missing setting counts as required =====
  delete from public.app_settings where key = 'admin_mfa_required';
  perform tests.assert_eq(private.admin_mfa_required(), true, 'a missing setting reads as required');
  perform tests.login_as(v_admin, 'aal1'); perform tests.logout();
  perform tests.assert(not private.is_admin(), 'missing setting: admin at aal1 is not admin');
end;
$$;
