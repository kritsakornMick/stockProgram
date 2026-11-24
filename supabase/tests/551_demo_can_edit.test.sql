-- Editable demo (migration 20261124100001_demo_can_edit): with app_settings demo_can_edit on, a demo
-- staff account writes like a normal staff user, but it still cannot touch the end-buyer data or the
-- switches. With the switch off it is read-only again (550 covers that mode in full).

do $$
declare
  v_a uuid := tests.make_customer();
  v_w uuid := tests.make_warehouse();
  v_s1 uuid := tests.make_location(v_w, 'DE-S1');
  v_p uuid := tests.make_product(v_a, 'DE-PLAIN');
  v_dstaff uuid := tests.create_user('staff');
  v_rec jsonb := tests.recipient();
  v_res jsonb;
begin
  perform tests.set_tracking(v_p, false, false, false);
  perform tests.seed_movement(v_p, v_s1, null, 10);
  update public.profiles set is_demo = true where id = v_dstaff;
  update public.app_settings set value = 'true'::jsonb where key = 'demo_can_edit';

  perform tests.login_as(v_dstaff);
  perform tests.assert((select private.is_demo()), 'still a demo account');
  perform tests.assert(not (select private.demo_read_only()), 'not read-only while the switch is on');
  perform tests.assert(not (select public.demo_read_only()), 'the screens read the same answer');

  -- stock and shipment writes work
  v_res := public.ship_out(v_a, v_w, v_rec, null, null, tests.lines(v_p::text, '2'), null, gen_random_uuid());
  perform tests.assert((v_res ->> 'issue_id') is not null, 'a demo staff user can ship out');
  perform tests.assert_eq(tests.onhand(v_p, v_s1), 8, '10 minus the 2 shipped');
  update public.products set name = 'Demo edit' where id = v_p;
  perform tests.assert_eq((select name from public.products where id = v_p), 'Demo edit', 'a demo staff user can edit a product');

  -- end-buyer data and the switches stay closed
  perform tests.assert_write_blocked(
    $q$update public.app_settings set value = 'false'::jsonb where key = 'demo_can_edit'$q$,
    'a demo user turns the switch off');
  perform tests.logout();

  -- the end-buyer refusal itself (idem_begin is private: called as the owner with the demo identity)
  perform set_config('request.jwt.claims', json_build_object('sub', v_dstaff, 'role', 'authenticated')::text, true);
  perform tests.assert_throws(
    $q$select private.idem_begin(gen_random_uuid(), 'consumer_upsert', '{}'::jsonb)$q$,
    'DEMO_READ_ONLY');
  perform set_config('request.jwt.claims', '', true);

  -- switch off: read-only again
  update public.app_settings set value = 'false'::jsonb where key = 'demo_can_edit';
  perform tests.login_as(v_dstaff);
  perform tests.assert((select private.demo_read_only()), 'read-only again when the switch is off');
  perform tests.assert_throws(
    format($q$select public.ship_out(%L, %L, %L, null, null, tests.lines(%L, '1'), null, gen_random_uuid())$q$, v_a, v_w, v_rec, v_p),
    'DEMO_READ_ONLY');
  perform tests.logout();
end;
$$;
