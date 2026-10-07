-- Phase 1 / A3: warehouses, locations, QR codes and their RLS.

-- Auto-created locations and QR codes ------------------------------------------------------------
do $$
declare
  v_wh uuid := tests.make_warehouse();
  v_loc uuid;
begin
  perform tests.assert_eq(
    (select count(*) from public.locations where warehouse_id = v_wh), 2::bigint, 'a new warehouse gets two locations');
  perform tests.assert(
    exists (select 1 from public.locations where warehouse_id = v_wh and code = 'RECEIVING' and kind = 'receiving' and is_active),
    'RECEIVING location is created');
  perform tests.assert(
    exists (select 1 from public.locations where warehouse_id = v_wh and code = 'DAMAGED' and kind = 'damaged' and is_active),
    'DAMAGED location is created');
  perform tests.assert(
    (select bool_and(qr_code ~ '^L-[0-9A-HJKMNP-TV-Z]{8}$') from public.locations where warehouse_id = v_wh),
    'location QR codes use the L- Crockford format');

  insert into public.locations (warehouse_id, code) values (v_wh, 'A-01-01') returning id into v_loc;
  perform tests.assert((select qr_code ~ '^L-[0-9A-HJKMNP-TV-Z]{8}$' from public.locations where id = v_loc), 'storage location gets a QR code');
  perform tests.assert_eq((select kind::text from public.locations where id = v_loc), 'storage'::text, 'kind defaults to storage');

  -- QR code never changes
  perform tests.assert_throws(format('update public.locations set qr_code = ''L-00000000'' where id = %L', v_loc), 'IMMUTABLE_RECORD');
  perform tests.assert_throws(format('update public.locations set qr_code = null where id = %L', v_loc),
    'IMMUTABLE_RECORD');

  -- QR codes are unique
  perform tests.assert_throws(
    format('insert into public.locations (warehouse_id, code, qr_code) values (%L, ''A-01-02'', (select qr_code from public.locations where id = %L))', v_wh, v_loc),
    'duplicate key value violates unique constraint "locations_qr_code_key"');

  -- (warehouse, code) is unique
  perform tests.assert_throws(format('insert into public.locations (warehouse_id, code) values (%L, ''A-01-01'')', v_wh),
    'duplicate key value violates unique constraint "locations_warehouse_id_code_key"');

  -- code format
  perform tests.assert_throws(format('insert into public.locations (warehouse_id, code) values (%L, ''a b'')', v_wh),
    'new row for relation "locations" violates check constraint "locations_code_check"');
  perform tests.assert_throws($q$insert into public.warehouses (code, name) values ('x', 'bad')$q$,
    'new row for relation "warehouses" violates check constraint "warehouses_code_check"');
  perform tests.assert_throws(format('insert into public.warehouses (code, name) values (%L, '''')', 'OKCODE'),
    'new row for relation "warehouses" violates check constraint "warehouses_name_check"');

  -- gen_code produces valid, mostly distinct codes
  perform tests.assert(
    (select bool_and(c ~ '^P-[0-9A-HJKMNP-TV-Z]{8}$') from (select private.gen_code('P') as c from generate_series(1, 200)) g),
    'gen_code format');
  perform tests.assert(
    (select count(distinct c) = 200 from (select private.gen_code('P') as c from generate_series(1, 200)) g),
    'gen_code does not repeat in 200 draws');
end;
$$;

-- Exactly one active receiving / damaged location --------------------------------------------------
do $$
declare
  v_wh uuid := tests.make_warehouse();
  v_receiving uuid := (select id from public.locations where warehouse_id = v_wh and kind = 'receiving');
  v_storage uuid;
begin
  perform tests.assert_throws(
    format('insert into public.locations (warehouse_id, code, kind) values (%L, ''RECV2'', ''receiving'')', v_wh),
    'duplicate key value violates unique constraint "locations_one_active_receiving_idx"');
  perform tests.assert_throws(
    format('insert into public.locations (warehouse_id, code, kind) values (%L, ''DMG2'', ''damaged'')', v_wh),
    'duplicate key value violates unique constraint "locations_one_active_damaged_idx"');

  perform tests.assert_throws(format('update public.locations set is_active = false where id = %L', v_receiving), 'LOCATION_PROTECTED');
  perform tests.assert_throws(format('update public.locations set kind = ''storage'' where id = %L', v_receiving), 'LOCATION_PROTECTED');

  insert into public.locations (warehouse_id, code) values (v_wh, 'S-1') returning id into v_storage;
  perform tests.assert_throws(format('update public.locations set kind = ''receiving'' where id = %L', v_storage),
    'duplicate key value violates unique constraint "locations_one_active_receiving_idx"');
  update public.locations set is_active = false where id = v_storage;
  perform tests.assert(not (select is_active from public.locations where id = v_storage), 'storage locations can be deactivated');
end;
$$;

-- RLS matrix: warehouses --------------------------------------------------------------------------
do $$
declare
  v_wh_a uuid := tests.make_warehouse();
  v_wh_b uuid := tests.make_warehouse();
  v_ua uuid := tests.create_user('customer', tests.make_customer());
  v_staff uuid := tests.create_user('staff');
  v_admin uuid := tests.create_user('admin');
  v_ids text := format('(%L, %L)', v_wh_a, v_wh_b);
begin
  update public.warehouses set is_active = false where id = v_wh_b;

  perform tests.login_anon();
  perform tests.assert_throws('select * from public.warehouses', 'permission denied for table warehouses');
  perform tests.assert_throws('select * from public.locations', 'permission denied for table locations');
  perform tests.logout();

  -- customer: active warehouses only, no locations, no writes
  perform tests.login_as(v_ua);
  perform tests.assert_eq(tests.visible('select 1 from public.warehouses where id in ' || v_ids), 1::bigint, 'customer sees active warehouses only');
  perform tests.assert_eq(tests.visible(format('select 1 from public.locations where warehouse_id in %s', v_ids)), 0::bigint, 'customer sees no locations');
  perform tests.assert_write_blocked($q$insert into public.warehouses (code, name) values ('CUSTW', 'x')$q$, 'customer cannot insert warehouses');
  perform tests.assert_write_blocked(format('update public.warehouses set name = ''x'' where id = %L', v_wh_a), 'customer cannot update warehouses');
  perform tests.assert_throws('delete from public.warehouses', 'permission denied for table warehouses');
  perform tests.assert_throws('delete from public.locations', 'permission denied for table locations');
  perform tests.logout();

  -- staff: select everything, no writes
  perform tests.login_as(v_staff);
  perform tests.assert_eq(tests.visible('select 1 from public.warehouses where id in ' || v_ids), 2::bigint, 'staff sees all warehouses');
  perform tests.assert_eq(tests.visible(format('select 1 from public.locations where warehouse_id in %s', v_ids)), 4::bigint, 'staff sees locations');
  perform tests.assert_write_blocked($q$insert into public.warehouses (code, name) values ('STAFFW', 'x')$q$, 'staff cannot insert warehouses');
  perform tests.assert_write_blocked(format('update public.warehouses set name = ''x'' where id = %L', v_wh_a), 'staff cannot update warehouses');
  perform tests.assert_write_blocked(format('insert into public.locations (warehouse_id, code) values (%L, ''X-1'')', v_wh_a), 'staff cannot insert locations');
  perform tests.assert_write_blocked(format('update public.locations set code = ''Q'' where warehouse_id = %L', v_wh_a), 'staff cannot update locations');
  perform tests.logout();

  -- admin aal1: staff-level
  perform tests.login_as(v_admin, 'aal1');
  perform tests.assert_eq(tests.visible('select 1 from public.warehouses where id in ' || v_ids), 2::bigint, 'admin aal1 sees all warehouses');
  perform tests.assert_write_blocked($q$insert into public.warehouses (code, name) values ('A1W', 'x')$q$, 'admin aal1 cannot insert warehouses');
  perform tests.assert_write_blocked(format('update public.warehouses set name = ''x'' where id = %L', v_wh_a), 'admin aal1 cannot update warehouses');
  perform tests.assert_write_blocked(format('insert into public.locations (warehouse_id, code) values (%L, ''X-2'')', v_wh_a), 'admin aal1 cannot insert locations');
  perform tests.logout();

  -- admin aal2: select, insert, update, never delete. The auto-created locations also work
  -- when the warehouse is inserted by a client role.
  perform tests.login_as(v_admin, 'aal2');
  perform tests.assert_write_allowed($q$insert into public.warehouses (code, name) values ('ADMW', 'Admin warehouse')$q$, 'admin aal2 can insert warehouses');
  perform tests.assert_eq(tests.visible('select 1 from public.locations where warehouse_id = (select id from public.warehouses where code = ''ADMW'')'), 2::bigint,
    'default locations exist after an admin inserted the warehouse');
  perform tests.assert_write_allowed(format('update public.warehouses set name = ''renamed'' where id = %L', v_wh_a), 'admin aal2 can update warehouses');
  perform tests.assert_write_allowed(format('insert into public.locations (warehouse_id, code) values (%L, ''X-3'')', v_wh_a), 'admin aal2 can insert locations');
  perform tests.assert_write_allowed(format('update public.locations set is_active = false where warehouse_id = %L and code = ''X-3''', v_wh_a), 'admin aal2 can deactivate locations');
  perform tests.assert_throws('delete from public.warehouses', 'permission denied for table warehouses');
  perform tests.assert_throws('delete from public.locations', 'permission denied for table locations');
  perform tests.logout();

  -- inactive staff sees nothing
  update public.profiles set is_active = false where id = v_staff;
  perform tests.login_as(v_staff);
  perform tests.assert_eq(tests.visible('select 1 from public.warehouses where id in ' || v_ids), 0::bigint, 'inactive staff sees no warehouses');
  perform tests.logout();
end;
$$;
