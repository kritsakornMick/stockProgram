-- Phase 1 / A4b: serial numbers, SERIAL_MODE_LOCKED, immutability and RLS.

-- Uniqueness and SERIAL_MODE_LOCKED ---------------------------------------------------------------
do $$
declare
  v_c uuid := tests.make_customer();
  v_p1 uuid := tests.make_product(v_c);
  v_p2 uuid := tests.make_product(v_c);
  v_wh uuid := tests.make_warehouse();
  v_loc uuid := (select id from public.locations where warehouse_id = v_wh and kind = 'receiving');
  v_serial uuid;
  v_actor uuid := tests.create_user('staff');
begin
  -- With no serial history the mode can be switched freely.
  update public.products set track_serial = false where id = v_p1;
  update public.products set track_serial = true where id = v_p1;
  perform tests.assert((select track_serial from public.products where id = v_p1), 'serial mode can change before any serial exists');

  insert into public.serials (product_id, serial_no, source, location_id, status)
  values (v_p1, 'MFR-0001', 'manufacturer', v_loc, 'in_stock') returning id into v_serial;

  -- Locked once a serial exists, but only an actual change is blocked.
  perform tests.assert_throws(format('update public.products set track_serial = false where id = %L', v_p1), 'SERIAL_MODE_LOCKED');
  update public.products set track_serial = true, name = 'renamed' where id = v_p1;
  update public.products set track_serial = false where id = v_p2;

  -- (product, serial_no) is unique; the same manufacturer number may exist on another product.
  perform tests.assert_throws(
    format('insert into public.serials (product_id, serial_no, source, status) values (%L, ''MFR-0001'', ''manufacturer'', ''in_stock'')', v_p1),
    'duplicate key value violates unique constraint "serials_product_id_serial_no_key"');
  insert into public.serials (product_id, serial_no, source, status) values (v_p2, 'MFR-0001', 'manufacturer', 'in_stock');

  -- Generated serials are unique across all products.
  insert into public.serials (product_id, serial_no, source, status) values (v_p1, private.gen_code('S'), 'generated', 'in_stock');
  perform tests.assert(
    (select serial_no ~ '^S-[0-9A-HJKMNP-TV-Z]{8}$' from public.serials where product_id = v_p1 and source = 'generated'),
    'generated serial format');
  perform tests.assert_throws(
    format('insert into public.serials (product_id, serial_no, source, status) values (%L, (select serial_no from public.serials where product_id = %L and source = ''generated''), ''generated'', ''in_stock'')', v_p2, v_p1),
    'duplicate key value violates unique constraint "serials_generated_serial_no_idx"');

  -- Column rules
  perform tests.assert_throws(
    format('insert into public.serials (product_id, serial_no, source, status) values (%L, ''X'', ''bogus'', ''in_stock'')', v_p2),
    'new row for relation "serials" violates check constraint "serials_source_check"');
  perform tests.assert_throws(
    format('insert into public.serials (product_id, serial_no, source, status) values (%L, '''', ''manufacturer'', ''in_stock'')', v_p2),
    'new row for relation "serials" violates check constraint "serials_serial_no_check"');

  -- serial_events: valid events only, and immutable.
  insert into public.serial_events (serial_id, event, to_location_id, actor_id) values (v_serial, 'received', v_loc, v_actor);
  perform tests.assert_throws(
    format('insert into public.serial_events (serial_id, event, actor_id) values (%L, ''teleported'', %L)', v_serial, v_actor),
    'new row for relation "serial_events" violates check constraint "serial_events_event_check"');
  perform tests.assert_throws(format('update public.serial_events set event = ''moved'' where serial_id = %L', v_serial), 'IMMUTABLE_RECORD');
  perform tests.assert_throws(format('delete from public.serial_events where serial_id = %L', v_serial), 'IMMUTABLE_RECORD');
end;
$$;

-- RLS matrix: serials and serial_events -------------------------------------------------------------
do $$
declare
  v_a uuid := tests.make_customer();
  v_b uuid := tests.make_customer();
  v_ua uuid := tests.create_user('customer', v_a);
  v_staff uuid := tests.create_user('staff');
  v_admin uuid := tests.create_user('admin');
  v_pa uuid := tests.make_product(v_a);
  v_pb uuid := tests.make_product(v_b);
  v_sa uuid;
  v_sb uuid;
  v_ids text;
begin
  insert into public.serials (product_id, serial_no, source, status) values (v_pa, 'A-1', 'manufacturer', 'in_stock') returning id into v_sa;
  insert into public.serials (product_id, serial_no, source, status) values (v_pb, 'B-1', 'manufacturer', 'in_stock') returning id into v_sb;
  insert into public.serial_events (serial_id, event, actor_id) values (v_sa, 'received', v_staff), (v_sb, 'received', v_staff);
  v_ids := format('(%L, %L)', v_sa, v_sb);

  perform tests.login_anon();
  perform tests.assert_throws('select * from public.serials', 'permission denied for table serials');
  perform tests.assert_throws('select * from public.serial_events', 'permission denied for table serial_events');
  perform tests.logout();

  perform tests.login_as(v_ua);
  perform tests.assert_eq(tests.visible('select 1 from public.serials where id in ' || v_ids), 1::bigint, 'customer A sees own serials only');
  perform tests.assert_eq(tests.visible(format('select 1 from public.serial_events where serial_id in %s', v_ids)), 1::bigint, 'customer A sees own serial events only');
  perform tests.assert_throws(format('insert into public.serials (product_id, serial_no, source, status) values (%L, ''HACK'', ''manufacturer'', ''in_stock'')', v_pa),
    'permission denied for table serials');
  perform tests.assert_throws('update public.serials set status = ''lost''', 'permission denied for table serials');
  perform tests.assert_throws('delete from public.serials', 'permission denied for table serials');
  perform tests.assert_throws(format('insert into public.serial_events (serial_id, event, actor_id) values (%L, ''found'', %L)', v_sa, v_ua),
    'permission denied for table serial_events');
  perform tests.logout();

  foreach v_ids in array array[format('(%L, %L)', v_sa, v_sb)] loop
    perform tests.login_as(v_staff);
    perform tests.assert_eq(tests.visible('select 1 from public.serials where id in ' || v_ids), 2::bigint, 'staff sees all serials');
    perform tests.assert_eq(tests.visible(format('select 1 from public.serial_events where serial_id in %s', v_ids)), 2::bigint, 'staff sees all serial events');
    perform tests.assert_throws('update public.serials set status = ''lost''', 'permission denied for table serials');
    perform tests.assert_throws(format('insert into public.serial_events (serial_id, event, actor_id) values (%L, ''found'', %L)', v_sa, v_staff),
      'permission denied for table serial_events');
    perform tests.logout();

    perform tests.login_as(v_admin, 'aal2');
    perform tests.assert_eq(tests.visible('select 1 from public.serials where id in ' || v_ids), 2::bigint, 'admin sees all serials');
    perform tests.assert_throws('update public.serials set status = ''lost''', 'permission denied for table serials');
    perform tests.assert_throws('delete from public.serial_events', 'permission denied for table serial_events');
    perform tests.logout();
  end loop;
end;
$$;
