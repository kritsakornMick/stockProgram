-- Phase 2 / Task 0: log_admin_action (MAJOR-1) and inactive customers (MAJOR-2).

-- log_admin_action: admin with MFA works, everyone else is refused ---------------------------------
do $$
declare
  v_admin uuid := tests.create_user('admin');
  v_staff uuid := tests.create_user('staff');
  v_cust uuid := tests.make_customer();
  v_customer_user uuid := tests.create_user('customer', v_cust);
  v_target text := gen_random_uuid()::text;
begin
  perform tests.login_as(v_admin, 'aal2');
  perform public.log_admin_action('USER_PASSWORD_RESET', 'profiles', v_target, '{"role": "staff"}'::jsonb);
  perform public.log_admin_action('USER_DEACTIVATED', 'profiles', v_target);
  perform tests.logout();

  perform tests.assert_eq(
    (select count(*) from public.audit_log where record_id = v_target and action = 'ADMIN_ACTION' and actor_id = v_admin),
    2::bigint, 'two ADMIN_ACTION rows carry the acting admin');
  perform tests.assert(
    (select new_data ->> 'action' = 'USER_PASSWORD_RESET' and new_data -> 'detail' ->> 'role' = 'staff'
       from public.audit_log where record_id = v_target and new_data ->> 'action' = 'USER_PASSWORD_RESET'),
    'the row holds the action name and the detail');
  perform tests.assert(
    (select table_name = 'profiles' from public.audit_log where record_id = v_target and new_data ->> 'action' = 'USER_DEACTIVATED'),
    'target table is stored');

  -- validation
  perform tests.login_as(v_admin, 'aal2');
  perform tests.assert_throws($q$select public.log_admin_action('', 'profiles', 'x')$q$, 'VALIDATION_FAILED');
  perform tests.assert_throws($q$select public.log_admin_action('A', 'profiles', 'x', '[1]'::jsonb)$q$, 'VALIDATION_FAILED');
  perform tests.assert_throws($q$select public.log_admin_action('A', 'profiles', 'x', '{"temp_Password": "abc"}'::jsonb)$q$, 'VALIDATION_FAILED');
  perform tests.logout();

  -- every other caller is forbidden
  perform tests.login_as(v_admin, 'aal1');
  perform tests.assert_throws($q$select public.log_admin_action('A', 'profiles', 'x')$q$, 'FORBIDDEN');
  perform tests.logout();
  perform tests.login_as(v_staff);
  perform tests.assert_throws($q$select public.log_admin_action('A', 'profiles', 'x')$q$, 'FORBIDDEN');
  perform tests.logout();
  perform tests.login_as(v_customer_user);
  perform tests.assert_throws($q$select public.log_admin_action('A', 'profiles', 'x')$q$, 'FORBIDDEN');
  perform tests.logout();
  perform tests.login_anon();
  perform tests.assert_throws($q$select public.log_admin_action('A', 'profiles', 'x')$q$, 'permission denied for function log_admin_action');
  perform tests.logout();

  -- the log itself stays immutable
  perform tests.assert_throws(
    format('update public.audit_log set record_id = ''z'' where record_id = %L', v_target), 'IMMUTABLE_RECORD');
end;
$$;

-- A deactivated customer blocks its portal users, reactivating restores them ----------------------
do $$
declare
  v_cust uuid := tests.make_customer();
  v_other uuid := tests.make_customer();
  v_user uuid := tests.create_user('customer', v_cust);
  v_staff uuid := tests.create_user('staff');
  v_product uuid;
begin
  v_product := tests.make_product(v_cust);
  perform tests.make_product(v_other);

  perform tests.login_as(v_user);
  perform tests.assert_eq((select private.current_app_role()::text), 'customer'::text, 'active customer: role is customer');
  perform tests.assert_eq((select private.current_customer_id()), v_cust, 'active customer: customer id is set');
  perform tests.assert_eq(tests.visible(format('select 1 from public.products where id = %L', v_product)), 1::bigint, 'active customer sees own product');
  perform tests.assert_eq(tests.visible(format('select 1 from public.profiles where id = %L', v_user)), 1::bigint, 'active customer sees own profile');
  perform tests.logout();

  update public.customers set is_active = false where id = v_cust;

  perform tests.login_as(v_user);
  perform tests.assert((select private.current_app_role()) is null, 'inactive customer: no role');
  perform tests.assert((select private.current_customer_id()) is null, 'inactive customer: no customer id');
  perform tests.assert_eq(tests.visible(format('select 1 from public.products where id = %L', v_product)), 0::bigint, 'inactive customer: products hidden');
  perform tests.assert_eq(tests.visible('select 1 from public.customers'), 0::bigint, 'inactive customer: customers hidden');
  perform tests.assert_eq(tests.visible(format('select 1 from public.profiles where id = %L', v_user)), 0::bigint, 'inactive customer: own profile hidden (app shows "no access")');
  perform tests.assert_throws($q$select public.log_export('x', '{}'::jsonb)$q$, 'FORBIDDEN');
  perform tests.logout();

  -- Staff are not affected by a customer being inactive, and still see its products.
  perform tests.login_as(v_staff);
  perform tests.assert_eq(tests.visible(format('select 1 from public.products where id = %L', v_product)), 1::bigint, 'staff still sees the inactive customer''s product');
  perform tests.logout();

  update public.customers set is_active = true where id = v_cust;

  perform tests.login_as(v_user);
  perform tests.assert_eq((select private.current_app_role()::text), 'customer'::text, 'reactivated customer: role is back');
  perform tests.assert_eq(tests.visible(format('select 1 from public.products where id = %L', v_product)), 1::bigint, 'reactivated customer: products visible again');
  perform tests.logout();
end;
$$;
