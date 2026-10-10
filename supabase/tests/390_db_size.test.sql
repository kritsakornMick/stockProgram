-- Phase 4 / Task 0: admin_db_size is for an MFA-verified admin only.

do $$
declare
  v_admin uuid := tests.create_user('admin');
  v_staff uuid := tests.create_user('staff');
  v_cust uuid := tests.create_user('customer', tests.make_customer());
  v_size bigint;
begin
  perform tests.login_as(v_admin, 'aal2');
  v_size := public.admin_db_size();
  perform tests.assert(v_size > 1000000, 'the size is a real number of bytes: ' || v_size);
  perform tests.logout();

  perform tests.login_as(v_admin, 'aal1');
  perform tests.assert_throws('select public.admin_db_size()', 'FORBIDDEN');
  perform tests.logout();

  perform tests.login_as(v_staff);
  perform tests.assert_throws('select public.admin_db_size()', 'FORBIDDEN');
  perform tests.logout();

  perform tests.login_as(v_cust);
  perform tests.assert_throws('select public.admin_db_size()', 'FORBIDDEN');
  perform tests.logout();

  perform tests.login_anon();
  perform tests.assert_throws('select public.admin_db_size()', 'permission denied for function admin_db_size');
  perform tests.logout();
end;
$$;
