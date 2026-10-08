-- Phase 2 / A3b: serial-tracked products through receive, transfer, adjust and issue, and serial_lookup.
-- tests.assert_serials_consistent(): in_stock serials per (product, location, lot) equal on_hand.

create function tests.new_receipt(p_customer uuid, p_warehouse uuid)
returns uuid
language sql
as $$
  select (public.create_inbound_receipt(p_customer, p_warehouse, 'INV-S', null, null, null, gen_random_uuid()) ->> 'id')::uuid;
$$;

create function tests.new_issue(p_customer uuid, p_warehouse uuid)
returns uuid
language sql
as $$
  select (public.create_outbound_issue(p_customer, p_warehouse, null, null, null, null, null, gen_random_uuid()) ->> 'id')::uuid;
$$;

create function tests.recv_s(p_receipt uuid, p_product uuid, p_location uuid, p_qty integer, p_serials text[], p_generate boolean default false, p_lot text default null, p_expiry date default null)
returns jsonb
language sql
as $$
  select public.receive_stock(p_receipt, p_product, p_location, p_qty, null, p_lot, p_expiry, null, gen_random_uuid(), p_serials, p_generate);
$$;

do $$
declare
  v_today date := (now() at time zone 'Asia/Bangkok')::date;
  v_c uuid := tests.make_customer();
  v_w uuid := tests.make_warehouse();
  v_s1 uuid := tests.make_location(v_w, 'SE-S1');
  v_s2 uuid := tests.make_location(v_w, 'SE-S2');
  v_dmg uuid := tests.special_location(v_w, 'damaged');
  v_ps uuid := tests.make_product(v_c, 'SER-1');
  v_pn uuid := tests.make_product(v_c, 'SER-PLAIN');
  v_staff uuid := tests.create_user('staff');
  v_cust uuid := tests.create_user('customer', v_c);
  v_r uuid;
  v_issue uuid;
  v_res jsonb;
  v_gen text[];
  v_i integer;
begin
  perform tests.set_tracking(v_ps, false, false, true);
  perform tests.set_tracking(v_pn, false, false, false);

  perform tests.login_as(v_staff);
  v_r := tests.new_receipt(v_c, v_w);

  -- manufacturer mode ----------------------------------------------------------------------------
  v_res := tests.recv_s(v_r, v_ps, v_s1, 3, array['SN-1', 'SN-2', ' SN-3 ']);
  perform tests.assert_eq(v_res -> 'serials', '["SN-1", "SN-2", "SN-3"]'::jsonb, 'the serials are returned (trimmed)');
  perform tests.assert_eq((v_res ->> 'balance_after')::integer, 3, 'on_hand follows the serial count');
  perform tests.logout();
  perform tests.assert_eq((select count(*) from public.serials where product_id = v_ps and status = 'in_stock' and location_id = v_s1 and source = 'manufacturer'), 3::bigint, 'three serials in stock');
  perform tests.assert_eq((select count(*) from public.serial_events e join public.serials s on s.id = e.serial_id where s.product_id = v_ps and e.event = 'received' and e.to_location_id = v_s1 and e.actor_id = v_staff), 3::bigint, 'a received event per serial');
  perform tests.assert_eq((select count(*) from public.serial_events e join public.serials s on s.id = e.serial_id where s.product_id = v_ps and e.movement_id is not null), 3::bigint, 'events link to the movement');
  perform tests.assert_serials_consistent();

  perform tests.login_as(v_staff);
  perform tests.assert_throws(format($q$select tests.recv_s(%L, %L, %L, 2, array['A', 'B', 'C'])$q$, v_r, v_ps, v_s1), 'SERIAL_COUNT_MISMATCH');
  perform tests.assert_throws(format($q$select tests.recv_s(%L, %L, %L, 2, array['A', 'A'])$q$, v_r, v_ps, v_s1), 'SERIAL_DUPLICATE_IN_REQUEST');
  perform tests.assert_throws(format($q$select tests.recv_s(%L, %L, %L, 2, array['A', ' A '])$q$, v_r, v_ps, v_s1), 'SERIAL_DUPLICATE_IN_REQUEST');
  perform tests.assert_throws(format($q$select tests.recv_s(%L, %L, %L, 2, array['SN-1', 'NEW-1'])$q$, v_r, v_ps, v_s1), 'SERIAL_EXISTS');
  perform tests.assert_eq(tests.error_detail(format($q$select tests.recv_s(%L, %L, %L, 3, array['SN-1', 'NEW-1', 'SN-2'])$q$, v_r, v_ps, v_s1)), 'SN-1, SN-2', 'SERIAL_EXISTS lists the existing serials');
  perform tests.assert_throws(format($q$select tests.recv_s(%L, %L, %L, 1, null)$q$, v_r, v_ps, v_s1), 'SERIAL_REQUIRED');
  perform tests.assert_throws(format($q$select tests.recv_s(%L, %L, %L, 1, array[]::text[])$q$, v_r, v_ps, v_s1), 'SERIAL_REQUIRED');
  perform tests.assert_throws(format($q$select tests.recv_s(%L, %L, %L, 1, array[' '])$q$, v_r, v_ps, v_s1), 'VALIDATION_FAILED');
  perform tests.assert_throws(format($q$select tests.recv_s(%L, %L, %L, 1, array[%L])$q$, v_r, v_ps, v_s1, repeat('x', 101)), 'VALIDATION_FAILED');
  perform tests.assert_throws(format($q$select tests.recv_s(%L, %L, %L, 1001, (select array_agg('M' || g) from generate_series(1, 1001) g))$q$, v_r, v_ps, v_s1), 'VALIDATION_FAILED');
  perform tests.assert_throws(format($q$select tests.recv_s(%L, %L, %L, 1, array['A'], true)$q$, v_r, v_ps, v_s1), 'VALIDATION_FAILED');
  perform tests.assert_throws(format($q$select tests.recv_s(%L, %L, %L, 1001, null, true)$q$, v_r, v_ps, v_s1), 'VALIDATION_FAILED');
  perform tests.assert_throws(format($q$select tests.recv_s(%L, %L, %L, 1, array['X-1'])$q$, v_r, v_pn, v_s1), 'SERIAL_NOT_ALLOWED');
  perform tests.assert_throws(format($q$select tests.recv_s(%L, %L, %L, 1, null, true)$q$, v_r, v_pn, v_s1), 'SERIAL_NOT_ALLOWED');
  -- a failed receipt leaves no serial behind
  perform tests.logout();
  perform tests.assert_eq((select count(*) from public.serials where product_id = v_ps), 3::bigint, 'failed receipts create no serials');
  perform tests.assert_eq((select on_hand from public.stock_levels where product_id = v_ps and location_id = v_s1), 3, 'failed receipts change no stock');

  -- generated mode -------------------------------------------------------------------------------
  perform tests.login_as(v_staff);
  v_res := tests.recv_s(v_r, v_ps, v_s1, 5, null, true);
  perform tests.assert_eq(jsonb_array_length(v_res -> 'serials'), 5, 'five serials were generated');
  perform tests.assert((select bool_and(s ~ '^S-[0-9A-HJKMNP-TV-Z]{8}$') from jsonb_array_elements_text(v_res -> 'serials') s), 'generated serials look like S-XXXXXXXX');
  perform tests.logout();
  perform tests.assert_eq((select count(*) from public.serials where product_id = v_ps and source = 'generated' and status = 'in_stock'), 5::bigint, 'generated serials are stored');
  perform tests.assert_serials_consistent();
  perform tests.assert_ledger_consistent();
  perform tests.assert_cost_consistent();

  -- transfer -------------------------------------------------------------------------------------
  perform tests.login_as(v_staff);
  perform public.transfer_stock(v_ps, null, v_s1, v_s2, 2, gen_random_uuid(), array['SN-1', 'SN-2']);
  perform tests.assert_throws(format($q$select public.transfer_stock(%L, null, %L, %L, 1, gen_random_uuid(), array['SN-1'])$q$, v_ps, v_s1, v_s2), 'SERIAL_NOT_AT_LOCATION');
  perform tests.assert_throws(format($q$select public.transfer_stock(%L, null, %L, %L, 1, gen_random_uuid(), array['NO-SUCH'])$q$, v_ps, v_s1, v_s2), 'SERIAL_NOT_AT_LOCATION');
  perform tests.assert_throws(format($q$select public.transfer_stock(%L, null, %L, %L, 2, gen_random_uuid(), array['SN-3'])$q$, v_ps, v_s1, v_s2), 'SERIAL_COUNT_MISMATCH');
  perform tests.assert_throws(format($q$select public.transfer_stock(%L, null, %L, %L, 2, gen_random_uuid(), array['SN-3', 'SN-3'])$q$, v_ps, v_s1, v_s2), 'SERIAL_DUPLICATE_IN_REQUEST');
  perform tests.assert_throws(format($q$select public.transfer_stock(%L, null, %L, %L, 1, gen_random_uuid(), null)$q$, v_ps, v_s1, v_s2), 'SERIAL_REQUIRED');
  perform tests.assert_throws(format($q$select public.transfer_stock(%L, null, %L, %L, 1, gen_random_uuid(), array['X'])$q$, v_pn, v_s1, v_s2), 'SERIAL_NOT_ALLOWED');
  perform tests.logout();
  perform tests.assert_eq((select count(*) from public.serials where product_id = v_ps and location_id = v_s2), 2::bigint, 'two serials moved');
  perform tests.assert_eq((select count(*) from public.serial_events e join public.serials s on s.id = e.serial_id where s.product_id = v_ps and e.event = 'moved' and e.from_location_id = v_s1 and e.to_location_id = v_s2), 2::bigint, 'a moved event per serial');
  perform tests.assert_serials_consistent();

  -- adjust ---------------------------------------------------------------------------------------
  perform tests.login_as(v_staff);
  perform public.adjust_stock(v_ps, v_s1, null, -1, 'lost', null, gen_random_uuid(), array['SN-3']);
  perform tests.assert_throws(format($q$select public.adjust_stock(%L, %L, null, -1, 'lost', null, gen_random_uuid(), array['SN-1'])$q$, v_ps, v_s1), 'SERIAL_NOT_AT_LOCATION');
  perform tests.assert_throws(format($q$select public.adjust_stock(%L, %L, null, -1, 'lost', null, gen_random_uuid(), null)$q$, v_ps, v_s1), 'SERIAL_REQUIRED');
  perform tests.assert_throws(format($q$select public.adjust_stock(%L, %L, null, -2, 'lost', null, gen_random_uuid(), array['SN-1'])$q$, v_ps, v_s2), 'SERIAL_COUNT_MISMATCH');
  perform tests.assert_throws(format($q$select public.adjust_stock(%L, %L, null, -1, 'lost', null, gen_random_uuid(), array['X'])$q$, v_pn, v_s1), 'SERIAL_NOT_ALLOWED');
  perform tests.logout();
  perform tests.assert((select status = 'lost' and location_id is null from public.serials where product_id = v_ps and serial_no = 'SN-3'), 'a lost serial has status lost and no location');
  perform tests.assert_eq((select count(*) from public.serial_events e join public.serials s on s.id = e.serial_id where s.product_id = v_ps and s.serial_no = 'SN-3' and e.event = 'lost'), 1::bigint, 'a lost event');
  perform tests.assert_serials_consistent();

  perform tests.login_as(v_staff);
  perform public.adjust_stock(v_ps, v_s2, null, -1, 'damaged', 'dented', gen_random_uuid(), array['SN-2']);
  perform tests.logout();
  perform tests.assert((select status = 'in_stock' and location_id = v_dmg from public.serials where product_id = v_ps and serial_no = 'SN-2'), 'a damaged serial is moved to the DAMAGED location');
  perform tests.assert_eq((select count(*) from public.serial_events e join public.serials s on s.id = e.serial_id where s.product_id = v_ps and s.serial_no = 'SN-2' and e.event = 'damaged' and e.to_location_id = v_dmg), 1::bigint, 'a damaged event');
  perform tests.assert_serials_consistent();

  perform tests.login_as(v_staff);
  -- found: a lost serial comes back; an unknown serial is created; an existing one is refused
  perform public.adjust_stock(v_ps, v_s1, null, 1, 'found', null, gen_random_uuid(), array['SN-3']);
  perform public.adjust_stock(v_ps, v_s1, null, 1, 'found', null, gen_random_uuid(), array['SN-NEW']);
  perform tests.assert_throws(format($q$select public.adjust_stock(%L, %L, null, 1, 'found', null, gen_random_uuid(), array['SN-1'])$q$, v_ps, v_s1), 'SERIAL_EXISTS');
  perform tests.logout();
  perform tests.assert((select status = 'in_stock' and location_id = v_s1 from public.serials where product_id = v_ps and serial_no = 'SN-3'), 'the lost serial is back in stock');
  perform tests.assert((select status = 'in_stock' and location_id = v_s1 and source = 'manufacturer' from public.serials where product_id = v_ps and serial_no = 'SN-NEW'), 'an unknown serial is created');
  perform tests.assert_eq((select count(*) from public.serial_events e join public.serials s on s.id = e.serial_id where s.product_id = v_ps and s.serial_no in ('SN-3', 'SN-NEW') and e.event = 'found'), 2::bigint, 'found events');
  perform tests.assert_serials_consistent();
  perform tests.assert_ledger_consistent();
  perform tests.assert_cost_consistent();

  -- issue ----------------------------------------------------------------------------------------
  perform tests.login_as(v_staff);
  v_issue := tests.new_issue(v_c, v_w);
  -- SN-1 is at S2 and SN-3 at S1: the allocations come from the serials themselves
  v_res := public.issue_stock(v_issue, v_ps, 2, null, null, null, gen_random_uuid(), array['SN-1', 'SN-3']);
  perform tests.assert_eq(jsonb_array_length(v_res -> 'allocations'), 2, 'one allocation per location');
  perform tests.assert_throws(format($q$select public.issue_stock(%L, %L, 1, null, null, null, gen_random_uuid(), array['SN-1'])$q$, v_issue, v_ps), 'SERIAL_NOT_AT_LOCATION');
  perform tests.assert_throws(format($q$select public.issue_stock(%L, %L, 1, null, null, null, gen_random_uuid(), null)$q$, v_issue, v_ps), 'SERIAL_REQUIRED');
  perform tests.assert_throws(format($q$select public.issue_stock(%L, %L, 2, null, null, null, gen_random_uuid(), array['SN-NEW'])$q$, v_issue, v_ps), 'SERIAL_COUNT_MISMATCH');
  perform tests.assert_throws(format($q$select public.issue_stock(%L, %L, 1, null, '[]'::jsonb, null, gen_random_uuid(), array['SN-NEW'])$q$, v_issue, v_ps), 'VALIDATION_FAILED');
  perform tests.assert_throws(format($q$select public.issue_stock(%L, %L, 1, null, null, null, gen_random_uuid(), array['X'])$q$, v_issue, v_pn), 'SERIAL_NOT_ALLOWED');
  perform tests.assert_throws(format($q$select public.issue_stock(%L, %L, 1, null, null, null, gen_random_uuid(), array['SN-2'])$q$, v_issue, v_ps), 'INVALID_LOCATION_KIND');
  perform tests.logout();

  perform tests.assert((select status = 'shipped' and location_id is null from public.serials where product_id = v_ps and serial_no in ('SN-1')), 'an issued serial is shipped and has no location');
  perform tests.assert_eq((select count(*) from public.serials where product_id = v_ps and status = 'shipped'), 2::bigint, 'two serials shipped');
  perform tests.assert_eq((select count(*) from public.serial_events e join public.serials s on s.id = e.serial_id where s.product_id = v_ps and e.event = 'shipped' and e.movement_id is not null), 2::bigint, 'a shipped event per serial, linked to its movement');
  perform tests.assert_serials_consistent();
  perform tests.assert_ledger_consistent();
  perform tests.assert_cost_consistent();

  -- serial_lookup ----------------------------------------------------------------------------------
  perform tests.login_as(v_staff);
  perform tests.assert(
    (select l.sku = 'SER-1' and l.status = 'shipped' and l.location_code is null and jsonb_array_length(l.history) = 3
       from public.serial_lookup('SN-1') l),
    'SN-1: shipped, history received -> moved -> shipped');
  perform tests.assert_eq(
    (select jsonb_agg(h ->> 'event') from public.serial_lookup('SN-1') l, jsonb_array_elements(l.history) h),
    '["received", "moved", "shipped"]'::jsonb, 'history is in order');
  perform tests.assert((select l.status = 'in_stock' and l.location_code = 'SE-S1' from public.serial_lookup('SN-NEW') l), 'SN-NEW is in stock at SE-S1');
  perform tests.assert_eq((select count(*) from public.serial_lookup('NOT-A-SERIAL')), 0::bigint, 'an unknown serial returns no rows');
  perform tests.assert_throws($q$select * from public.serial_lookup('   ')$q$, 'VALIDATION_FAILED');
  perform tests.logout();
  perform tests.login_as(v_cust);
  perform tests.assert_throws($q$select * from public.serial_lookup('SN-1')$q$, 'FORBIDDEN');
  perform tests.logout();
  perform tests.login_anon();
  perform tests.assert_throws($q$select * from public.serial_lookup('SN-1')$q$, 'permission denied for function serial_lookup');
  perform tests.logout();
end;
$$;

-- Serial product with lots: FEFO applies to the lot of the serials ------------------------------------
do $$
declare
  v_today date := (now() at time zone 'Asia/Bangkok')::date;
  v_c uuid := tests.make_customer();
  v_w uuid := tests.make_warehouse();
  v_s1 uuid := tests.make_location(v_w, 'SL-S1');
  v_p uuid := tests.make_product(v_c, 'SERLOT-1');
  v_staff uuid := tests.create_user('staff');
  v_r uuid;
  v_issue uuid;
begin
  perform tests.set_tracking(v_p, true, true, true);
  perform tests.login_as(v_staff);
  v_r := tests.new_receipt(v_c, v_w);
  perform tests.recv_s(v_r, v_p, v_s1, 2, array['E-1', 'E-2'], false, 'LA', v_today + 30);
  perform tests.recv_s(v_r, v_p, v_s1, 2, array['L-1', 'L-2'], false, 'LB', v_today + 90);
  perform tests.assert_throws(format($q$select tests.recv_s(%L, %L, %L, 1, array['E-9'], false, null, null)$q$, v_r, v_p, v_s1), 'LOT_REQUIRED');
  perform tests.logout();
  perform tests.assert_serials_consistent();

  perform tests.login_as(v_staff);
  v_issue := tests.new_issue(v_c, v_w);
  -- the earlier BBD first: no reason needed; the later one without a reason is refused
  perform public.issue_stock(v_issue, v_p, 1, null, null, null, gen_random_uuid(), array['E-1']);
  perform tests.assert_throws(format($q$select public.issue_stock(%L, %L, 1, null, null, null, gen_random_uuid(), array['L-1'])$q$, v_issue, v_p), 'FEFO_OVERRIDE_REASON_REQUIRED');
  perform public.issue_stock(v_issue, v_p, 1, null, null, 'customer wants the later lot', gen_random_uuid(), array['L-1']);
  perform tests.logout();
  perform tests.assert_serials_consistent();
  perform tests.assert_ledger_consistent();
  perform tests.assert_cost_consistent();
end;
$$;
