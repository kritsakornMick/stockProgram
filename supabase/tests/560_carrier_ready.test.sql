-- Carrier-ready (migrations 20261020090001 to 20261020090003): shipment events, the duplicate
-- tracking guard, the tracking number file import, and carrier ingestion.

-- Number of events of one issue, optionally of one code.
create function tests.ev(p_issue uuid, p_code text default null)
returns bigint
language sql
as $$
  select count(*) from public.shipment_events e where e.issue_id = p_issue and (p_code is null or e.code = p_code);
$$;

-- The error code of the row N of an import answer ("" when the row is fine).
create function tests.row_error(p_answer jsonb, p_row integer)
returns text
language sql
as $$
  select coalesce(r.value ->> 'error', '') from jsonb_array_elements(p_answer -> 'rows') r where (r.value ->> 'row')::integer = p_row;
$$;

do $$
declare
  v_a uuid := tests.make_customer();
  v_b uuid := tests.make_customer();
  v_w uuid := tests.make_warehouse();
  v_s1 uuid := tests.make_location(v_w, 'CR-S1');
  v_pa uuid := tests.make_product(v_a, 'CR-A');
  v_pb uuid := tests.make_product(v_b, 'CR-B');
  v_staff uuid := tests.create_user('staff');
  v_dstaff uuid := tests.create_user('staff');
  v_ua uuid := tests.create_user('customer', v_a);
  v_ub uuid := tests.create_user('customer', v_b);
  v_rec jsonb := tests.recipient();
  v_res jsonb;
  v_ans jsonb;
  v_key uuid := gen_random_uuid();
  v_i1 uuid;
  v_i1_no text;
  v_i2 uuid;
  v_i2_no text;
  v_i3 uuid;
  v_i4 uuid;
  v_i4_no text;
  v_p1 uuid;
  v_p1_no text;
  v_p2 uuid;
  v_p2_no text;
  v_p3 uuid;
  v_p3_no text;
  v_ib uuid;
  v_ib_no text;
  v_before bigint;
  v_stock integer;
  v_t timestamptz := date_trunc('second', now()) - interval '3 hours';
begin
  perform tests.set_tracking(v_pa, false, false, false);
  perform tests.set_tracking(v_pb, false, false, false);
  perform tests.seed_movement(v_pa, v_s1, null, 100);
  perform tests.seed_movement(v_pb, v_s1, null, 20);
  update public.profiles set is_demo = true where id = v_dstaff;

  -- 1. events written by the existing functions ------------------------------------------------------
  perform tests.login_as(v_staff);
  v_res := public.ship_out(v_a, v_w, v_rec, null, null, tests.lines(v_pa::text, '1'), null, gen_random_uuid());
  v_i1 := (v_res ->> 'issue_id')::uuid;
  v_i1_no := v_res ->> 'issue_no';
  perform tests.assert_eq(tests.ev(v_i1), 1::bigint, 'ship_out without tracking writes one event');
  perform tests.logout();  -- created_by can only be read by the superuser
  perform tests.assert((select e.code = 'created' and e.source = 'staff' and e.created_by = v_staff and e.customer_id = v_a
                          from public.shipment_events e where e.issue_id = v_i1), 'a created event by staff for the customer');
  perform tests.login_as(v_staff);

  v_res := public.ship_out(v_a, v_w, v_rec, 'FLASH', ' t560-a1 ', tests.lines(v_pa::text, '1'), null, gen_random_uuid());
  v_i2 := (v_res ->> 'issue_id')::uuid;
  v_i2_no := v_res ->> 'issue_no';
  perform tests.assert_eq(tests.ev(v_i2), 2::bigint, 'ship_out with tracking writes created and shipped');
  perform tests.assert((select e.carrier = 'FLASH' and e.source = 'staff' from public.shipment_events e where e.issue_id = v_i2 and e.code = 'shipped'), 'the shipped event names the carrier');

  v_res := public.import_shipments(v_a, v_w,
    jsonb_build_array(jsonb_build_object('ref', 'CR-1', 'name', 'Imported', 'address', '1 Road', 'sku', 'CR-A', 'qty', 1)), gen_random_uuid());
  v_i3 := (v_res -> 'shipments' -> 0 ->> 'issue_id')::uuid;
  perform tests.assert((select count(*) = 1 and min(e.code) = 'created' and min(e.source) = 'import' from public.shipment_events e where e.issue_id = v_i3), 'import_shipments writes a created event from the import');

  perform public.set_shipment_tracking(v_i1, 'FLASH', 'T560-B1', gen_random_uuid());
  perform tests.assert_eq(tests.ev(v_i1, 'shipped'), 1::bigint, 'set_shipment_tracking on a pending shipment writes shipped');
  perform public.set_shipment_tracking(v_i1, 'KERRY', 't560-b2', gen_random_uuid());
  perform tests.assert((select e.message = 'แก้เลขพัสดุ' and e.carrier = 'KERRY' from public.shipment_events e where e.issue_id = v_i1 and e.code = 'note'), 'a correction writes a note');
  perform public.set_shipment_tracking(v_i1, 'KERRY', 'T560-B2', gen_random_uuid());
  perform tests.assert_eq(tests.ev(v_i1, 'note'), 1::bigint, 'saving the same carrier and number again writes nothing');

  perform public.set_shipment_status(v_i1, 'delivered', null, gen_random_uuid());
  perform tests.assert_eq(tests.ev(v_i1, 'delivered'), 1::bigint, 'delivered writes an event');
  perform public.set_shipment_status(v_i1, 'shipped', null, gen_random_uuid());
  perform tests.assert_eq(tests.ev(v_i1, 'note'), 2::bigint, 'the undo writes a note');
  perform public.set_shipment_status(v_i1, 'returned', 'refused by the buyer', gen_random_uuid());
  perform tests.assert_eq(tests.ev(v_i1, 'returned'), 1::bigint, 'returned writes an event');
  perform tests.assert_eq(tests.ev(v_i1), 6::bigint, 'created, shipped, note, delivered, note, returned');

  perform public.cancel_shipment(v_i3, 'wrong parcel made', gen_random_uuid());
  perform tests.assert_eq(tests.ev(v_i3, 'cancelled'), 1::bigint, 'cancel_shipment writes a cancelled event');

  -- a replay of a call writes nothing more
  v_key := gen_random_uuid();
  v_res := public.set_shipment_status(v_i2, 'delivered', null, v_key);
  v_before := tests.ev(v_i2);
  perform public.set_shipment_status(v_i2, 'delivered', null, v_key);
  perform tests.assert_eq(tests.ev(v_i2), v_before, 'a replay writes no second event');
  perform public.set_shipment_status(v_i2, 'shipped', null, gen_random_uuid());
  perform tests.logout();

  -- the shipment search finds the recipient phone number (dispatch scan: name, phone or issue number)
  perform tests.login_as(v_staff);
  perform tests.assert((select count(*) >= 1 from public.shipments_list(v_a, null, null, '0812345', null, null, null, 50) l where l.issue_id = v_i1), 'shipments_list searches the phone');
  perform tests.assert((select count(*) = 0 from public.shipments_list(v_a, null, null, '0999999999', null, null, null, 50)), 'and finds nothing for another phone');
  perform tests.logout();
  perform tests.login_as(v_ua);
  perform tests.assert((select count(*) >= 1 from public.portal_shipments(null, null, '0812345', null, 50) l where l.issue_no = v_i1_no), 'the portal search finds the phone of an own shipment');
  perform tests.logout();

  -- 2. the list for staff, in order ----------------------------------------------------------------------
  perform tests.login_as(v_staff);
  perform tests.assert_eq((select string_agg(e.code, ',' order by e.ord) from (select e.code, row_number() over () as ord from public.shipment_events_list(v_i1) e) e),
    'created,shipped,note,delivered,note,returned', 'shipment_events_list returns the story in order');
  perform tests.assert_eq((select count(*) from public.shipment_events_list(gen_random_uuid())), 0::bigint, 'an unknown issue has no events');
  perform tests.logout();

  -- 3. the duplicate guard ---------------------------------------------------------------------------------
  perform tests.login_as(v_staff);
  v_res := public.ship_out(v_a, v_w, v_rec, null, null, tests.lines(v_pa::text, '1'), null, gen_random_uuid());
  v_i4 := (v_res ->> 'issue_id')::uuid;
  v_i4_no := v_res ->> 'issue_no';
  perform tests.assert_throws(format($q$select public.set_shipment_tracking(%L, 'FLASH', 'T560-A1', gen_random_uuid())$q$, v_i4), 'TRACKING_ALREADY_USED');
  perform tests.assert_eq(tests.error_detail(format($q$select public.set_shipment_tracking(%L, 'FLASH', 't560-a1', gen_random_uuid())$q$, v_i4)), v_i2_no, 'the detail names the other shipment (any letter case)');
  perform tests.assert_throws(format($q$select public.set_shipment_tracking(%L, 'KERRY', 'T560-B2', gen_random_uuid())$q$, v_i4), 'TRACKING_ALREADY_USED');
  perform tests.assert_eq(tests.error_detail(format($q$select public.set_shipment_tracking(%L, 'KERRY', 'T560-B2', gen_random_uuid())$q$, v_i4)), v_i1_no, 'a returned shipment keeps its number');
  perform tests.assert((select delivery_status = 'pending' and carrier_tracking_no is null from public.outbound_issues where id = v_i4), 'the refused call changed nothing');
  perform tests.assert_eq(tests.ev(v_i4), 1::bigint, 'and wrote no event');

  v_stock := tests.onhand(v_pa, v_s1);
  v_before := (select count(*) from public.outbound_issues where customer_id = v_a);
  perform tests.assert_throws(format($q$select public.ship_out(%L, %L, %L, 'FLASH', 'T560-A1', tests.lines(%L, '1'), null, gen_random_uuid())$q$, v_a, v_w, v_rec, v_pa), 'TRACKING_ALREADY_USED');
  perform tests.assert_eq(tests.error_detail(format($q$select public.ship_out(%L, %L, %L, 'FLASH', 'T560-A1', tests.lines(%L, '1'), null, gen_random_uuid())$q$, v_a, v_w, v_rec, v_pa)), v_i2_no, 'ship_out names the other shipment');
  perform tests.assert_eq(tests.onhand(v_pa, v_s1), v_stock, 'ship_out refused: no stock taken');
  perform tests.assert_eq((select count(*) from public.outbound_issues where customer_id = v_a), v_before, 'ship_out refused: no issue made');
  -- another customer's shipment counts too
  v_res := public.ship_out(v_b, v_w, v_rec, 'JT', 'T560-BB1', tests.lines(v_pb::text, '1'), null, gen_random_uuid());
  v_ib := (v_res ->> 'issue_id')::uuid;
  v_ib_no := v_res ->> 'issue_no';
  perform tests.assert_throws(format($q$select public.set_shipment_tracking(%L, 'JT', 'T560-BB1', gen_random_uuid())$q$, v_i4), 'TRACKING_ALREADY_USED');
  -- a shipment may save its own number again
  perform public.set_shipment_tracking(v_i2, 'FLASH', 'T560-A1', gen_random_uuid());
  -- the number of a cancelled shipment is free again
  perform tests.logout();
  update public.outbound_issues set carrier = 'FLASH', carrier_tracking_no = 'T560-CX' where id = v_i3;
  perform tests.login_as(v_staff);
  perform public.set_shipment_tracking(v_i4, 'FLASH', 'T560-CX', gen_random_uuid());
  perform tests.assert_eq((select carrier_tracking_no from public.outbound_issues where id = v_i4), 'T560-CX', 'a cancelled shipment does not hold its number');
  perform tests.logout();
  -- the partial index exists
  perform tests.assert(exists (select 1 from pg_indexes where schemaname = 'public' and indexname = 'outbound_issues_live_tracking_idx'), 'the tracking lookup has its partial index');

  -- 4. the tracking file import -------------------------------------------------------------------------
  perform tests.login_as(v_staff);
  v_res := public.ship_out(v_a, v_w, v_rec, null, null, tests.lines(v_pa::text, '1'), null, gen_random_uuid());
  v_p1 := (v_res ->> 'issue_id')::uuid;
  v_p1_no := v_res ->> 'issue_no';
  v_res := public.ship_out(v_a, v_w, v_rec, null, null, tests.lines(v_pa::text, '1'), null, gen_random_uuid());
  v_p2 := (v_res ->> 'issue_id')::uuid;
  v_p2_no := v_res ->> 'issue_no';
  v_res := public.ship_out(v_a, v_w, v_rec, null, null, tests.lines(v_pa::text, '1'), null, gen_random_uuid());
  v_p3 := (v_res ->> 'issue_id')::uuid;
  v_p3_no := v_res ->> 'issue_no';

  -- a bad file: every kind of error, and a good row among them
  v_key := gen_random_uuid();
  v_ans := public.import_shipment_tracking(jsonb_build_array(
    jsonb_build_object('issue_no', v_p1_no, 'carrier', 'FLASH', 'tracking', 'T560-I1'),            -- 1 ok
    jsonb_build_object('issue_no', 'GI-20990101-0001', 'carrier', 'FLASH', 'tracking', 'T560-I2'), -- 2 unknown issue
    jsonb_build_object('issue_no', v_i3::text, 'carrier', 'FLASH', 'tracking', 'T560-I3'),         -- 3 not an issue number
    jsonb_build_object('issue_no', v_i1_no, 'carrier', 'FLASH', 'tracking', 'T560-I4'),            -- 4 returned
    jsonb_build_object('issue_no', v_p2_no, 'carrier', 'FLASH', 'tracking', 'T560-A1'),            -- 5 used by another shipment
    jsonb_build_object('issue_no', v_p3_no, 'carrier', 'FLASH', 'tracking', 'a b!'),               -- 6 bad format
    jsonb_build_object('issue_no', v_p2_no, 'carrier', 'FLASH', 'tracking', 'T560-I1'),            -- 7 same number as row 1
    jsonb_build_object('issue_no', v_p1_no, 'carrier', 'FLASH', 'tracking', 'T560-I9'),            -- 8 same shipment twice
    jsonb_build_object('issue_no', v_p3_no, 'carrier', '', 'tracking', 'T560-I5'),                 -- 9 no carrier
    jsonb_build_object('issue_no', v_p3_no, 'carrier', 'FLASH', 'tracking', 'T560-CX')             -- 10 used by i4
  ), v_key);
  perform tests.assert_eq(v_ans ->> 'applied', 'false', 'a bad file saves nothing');
  perform tests.assert_eq((v_ans ->> 'errors')::integer, 9, 'nine bad rows');
  perform tests.assert_eq((v_ans ->> 'count')::integer, 10, 'ten rows');
  perform tests.assert_eq(tests.row_error(v_ans, 1), '', 'row 1 is fine');
  perform tests.assert_eq(tests.row_error(v_ans, 2), 'NOT_FOUND', 'unknown issue number');
  perform tests.assert_eq(tests.row_error(v_ans, 3), 'VALIDATION_FAILED', 'not an issue number');
  perform tests.assert_eq(tests.row_error(v_ans, 4), 'SHIPMENT_INVALID_TRANSITION', 'a returned shipment');
  perform tests.assert_eq(tests.row_error(v_ans, 5), 'TRACKING_ALREADY_USED', 'number used by another shipment');
  perform tests.assert_eq((select r.value ->> 'detail' from jsonb_array_elements(v_ans -> 'rows') r where (r.value ->> 'row')::integer = 5), v_i2_no, 'and which one');
  perform tests.assert_eq(tests.row_error(v_ans, 6), 'VALIDATION_FAILED', 'bad number format');
  perform tests.assert_eq(tests.row_error(v_ans, 7), 'TRACKING_ALREADY_USED', 'the same number twice in the file');
  perform tests.assert_eq((select r.value ->> 'detail' from jsonb_array_elements(v_ans -> 'rows') r where (r.value ->> 'row')::integer = 7), v_p1_no, 'names the first row');
  perform tests.assert_eq(tests.row_error(v_ans, 8), 'VALIDATION_FAILED', 'the same shipment twice in the file');
  perform tests.assert_eq(tests.row_error(v_ans, 9), 'VALIDATION_FAILED', 'a carrier is required');
  perform tests.assert_eq(tests.row_error(v_ans, 10), 'TRACKING_ALREADY_USED', 'the number of another live shipment');
  perform tests.assert((select delivery_status = 'pending' and carrier_tracking_no is null from public.outbound_issues where id = v_p1), 'the good row was NOT saved (all or nothing)');
  perform tests.assert_eq(tests.ev(v_p1), 1::bigint, 'and wrote no event');
  perform tests.assert_eq(public.import_shipment_tracking(jsonb_build_array(jsonb_build_object('issue_no', v_p1_no, 'carrier', 'FLASH', 'tracking', 'T560-I1'),
    jsonb_build_object('issue_no', 'GI-20990101-0001', 'carrier', 'FLASH', 'tracking', 'T560-I2'),
    jsonb_build_object('issue_no', v_i3::text, 'carrier', 'FLASH', 'tracking', 'T560-I3'),
    jsonb_build_object('issue_no', v_i1_no, 'carrier', 'FLASH', 'tracking', 'T560-I4'),
    jsonb_build_object('issue_no', v_p2_no, 'carrier', 'FLASH', 'tracking', 'T560-A1'),
    jsonb_build_object('issue_no', v_p3_no, 'carrier', 'FLASH', 'tracking', 'a b!'),
    jsonb_build_object('issue_no', v_p2_no, 'carrier', 'FLASH', 'tracking', 'T560-I1'),
    jsonb_build_object('issue_no', v_p1_no, 'carrier', 'FLASH', 'tracking', 'T560-I9'),
    jsonb_build_object('issue_no', v_p3_no, 'carrier', '', 'tracking', 'T560-I5'),
    jsonb_build_object('issue_no', v_p3_no, 'carrier', 'FLASH', 'tracking', 'T560-CX')), v_key), v_ans, 'a replay of the bad file gives the same answer');
  -- the read-only preview says the same
  v_ans := public.preview_shipment_tracking(jsonb_build_array(
    jsonb_build_object('issue_no', v_p1_no, 'carrier', 'FLASH', 'tracking', 'T560-I1'),
    jsonb_build_object('issue_no', v_p2_no, 'carrier', 'FLASH', 'tracking', 'T560-A1')));
  perform tests.assert((v_ans ->> 'errors')::integer = 1 and tests.row_error(v_ans, 2) = 'TRACKING_ALREADY_USED' and v_ans ->> 'applied' = 'false', 'the preview shows the row errors');
  perform tests.assert_eq((select delivery_status from public.outbound_issues where id = v_p1), 'pending', 'the preview saved nothing');

  -- a good file: new numbers, and a correction of a shipped one
  v_key := gen_random_uuid();
  v_ans := public.import_shipment_tracking(jsonb_build_array(
    jsonb_build_object('issue_no', lower(v_p1_no), 'carrier', 'FLASH', 'tracking', ' t560-i1 '),
    jsonb_build_object('issue_no', v_p2_no, 'carrier', 'KERRY', 'tracking', 'T560-I2'),
    jsonb_build_object('issue_no', v_p3_no, 'carrier', 'JT', 'tracking', 'T560-I3'),
    jsonb_build_object('issue_no', v_i2_no, 'carrier', 'FLASH', 'tracking', 'T560-A9'),
    jsonb_build_object('issue_no', v_i4_no, 'carrier', 'FLASH', 'tracking', 'T560-CX')), v_key);
  perform tests.assert_eq(v_ans ->> 'applied', 'true', 'a good file is saved');
  perform tests.assert((v_ans ->> 'shipped')::integer = 3 and (v_ans ->> 'corrected')::integer = 1 and (v_ans ->> 'unchanged')::integer = 1, 'three shipped, one corrected, one unchanged');
  perform tests.assert((select delivery_status = 'shipped' and carrier = 'FLASH' and carrier_tracking_no = 'T560-I1' and delivery_doc_no = 'T560-I1' from public.outbound_issues where id = v_p1), 'pending -> shipped, number upper-cased');
  perform tests.assert((select carrier = 'KERRY' and carrier_tracking_no = 'T560-I2' from public.outbound_issues where id = v_p2), 'the carrier is saved');
  perform tests.assert((select carrier_tracking_no = 'T560-A9' from public.outbound_issues where id = v_i2), 'a shipped shipment is corrected');
  perform tests.assert((select e.source = 'import' and e.carrier = 'FLASH' from public.shipment_events e where e.issue_id = v_p1 and e.code = 'shipped'), 'the shipped event comes from the import');
  perform tests.assert((select e.source = 'import' from public.shipment_events e where e.issue_id = v_i2 and e.code = 'note' and e.message = 'แก้เลขพัสดุ'), 'the correction is a note from the import');
  perform tests.assert_eq(tests.ev(v_i4), 2::bigint, 'an unchanged row writes no event (created, shipped)');
  perform tests.assert_eq(public.import_shipment_tracking(jsonb_build_array(
    jsonb_build_object('issue_no', lower(v_p1_no), 'carrier', 'FLASH', 'tracking', ' t560-i1 '),
    jsonb_build_object('issue_no', v_p2_no, 'carrier', 'KERRY', 'tracking', 'T560-I2'),
    jsonb_build_object('issue_no', v_p3_no, 'carrier', 'JT', 'tracking', 'T560-I3'),
    jsonb_build_object('issue_no', v_i2_no, 'carrier', 'FLASH', 'tracking', 'T560-A9'),
    jsonb_build_object('issue_no', v_i4_no, 'carrier', 'FLASH', 'tracking', 'T560-CX')), v_key), v_ans, 'the replay gives the same answer');
  perform tests.assert_eq(tests.ev(v_p1, 'shipped'), 1::bigint, 'and writes no second event');
  perform tests.assert_throws(format($q$select public.import_shipment_tracking(%L, %L)$q$,
    jsonb_build_array(jsonb_build_object('issue_no', v_p1_no, 'carrier', 'FLASH', 'tracking', 'T560-ZZ')), v_key), 'IDEMPOTENCY_CONFLICT');
  -- limits
  perform tests.assert_throws($q$select public.import_shipment_tracking('[]'::jsonb, gen_random_uuid())$q$, 'VALIDATION_FAILED');
  perform tests.assert_throws($q$select public.import_shipment_tracking('{}'::jsonb, gen_random_uuid())$q$, 'VALIDATION_FAILED');
  perform tests.assert_throws($q$select public.import_shipment_tracking(null, gen_random_uuid())$q$, 'VALIDATION_FAILED');
  perform tests.assert_throws($q$select public.import_shipment_tracking(
    (select jsonb_agg(jsonb_build_object('issue_no', 'GI-20990101-0001', 'carrier', 'FLASH', 'tracking', 'T' || i)) from generate_series(1, 2001) i), gen_random_uuid())$q$, 'VALIDATION_FAILED');
  v_ans := public.import_shipment_tracking(
    (select jsonb_agg(jsonb_build_object('issue_no', 'GI-20990101-0001', 'carrier', 'FLASH', 'tracking', 'T56' || i)) from generate_series(1, 2000) i), gen_random_uuid());
  perform tests.assert((v_ans ->> 'count')::integer = 2000 and (v_ans ->> 'errors')::integer = 2000, '2000 rows are accepted (and all unknown here)');
  perform tests.logout();

  -- 5. who may do what -------------------------------------------------------------------------------------
  perform tests.login_as(v_ua);
  perform tests.assert_throws($q$select public.import_shipment_tracking('[{"issue_no": "GI-20990101-0001", "carrier": "FLASH", "tracking": "T560-N1"}]'::jsonb, gen_random_uuid())$q$, 'FORBIDDEN');
  perform tests.assert_throws($q$select public.preview_shipment_tracking('[{"issue_no": "GI-20990101-0001", "carrier": "FLASH", "tracking": "T560-N1"}]'::jsonb)$q$, 'FORBIDDEN');
  perform tests.assert_throws(format($q$select * from public.shipment_events_list(%L)$q$, v_i1), 'FORBIDDEN');
  perform tests.logout();
  perform tests.login_anon();
  perform tests.assert_throws($q$select public.import_shipment_tracking('[]'::jsonb, gen_random_uuid())$q$, 'permission denied for function import_shipment_tracking');
  perform tests.assert_throws($q$select public.preview_shipment_tracking('[]'::jsonb)$q$, 'permission denied for function preview_shipment_tracking');
  perform tests.assert_throws(format($q$select * from public.shipment_events_list(%L)$q$, v_i1), 'permission denied for function shipment_events_list');
  perform tests.assert_throws($q$select * from public.portal_shipment_events('GI-20261016-0001')$q$, 'permission denied for function portal_shipment_events');
  perform tests.assert_throws($q$select id from public.shipment_events$q$, 'permission denied for table shipment_events');
  perform tests.logout();
  perform tests.login_as(v_dstaff);
  perform tests.assert_throws($q$select public.import_shipment_tracking('[{"issue_no": "GI-20990101-0001", "carrier": "FLASH", "tracking": "T560-N1"}]'::jsonb, gen_random_uuid())$q$, 'DEMO_READ_ONLY');
  perform tests.assert_throws(format($q$select public.set_shipment_tracking(%L, 'FLASH', 'T560-DEMO', gen_random_uuid())$q$, v_i4), 'DEMO_READ_ONLY');
  perform tests.assert_eq((select count(*) from public.shipment_events_list(v_i1)), 6::bigint, 'a demo user can read the events');
  perform tests.assert_write_blocked(format($q$insert into public.shipment_events (issue_id, customer_id, occurred_at, code, source) values (%L, %L, now(), 'note', 'staff')$q$, v_i1, v_a), 'demo event insert');
  perform tests.logout();

  -- 6. who sees which events -----------------------------------------------------------------------------------
  perform tests.login_as(v_ua);
  perform tests.assert_eq((select count(*) from public.portal_shipment_events(v_i1_no)), 6::bigint, 'the customer sees the events of an own shipment');
  perform tests.assert_eq((select count(*) from public.portal_shipment_events(v_ib_no)), 0::bigint, 'and nothing of another customer');
  perform tests.assert_eq((select count(*) from public.portal_shipment_events('GI-20990101-0001')), 0::bigint, 'an unknown number gives nothing');
  perform tests.assert_eq(
    (select array_agg(k order by k) from (select distinct jsonb_object_keys(to_jsonb(e)) k from public.portal_shipment_events(v_i1_no) e) x),
    array['carrier', 'code', 'location', 'message', 'occurred_at'], 'the portal rows have no raw, no source and no actor');
  perform tests.assert_eq(tests.visible('select id from public.shipment_events'), (select count(*) from public.shipment_events where customer_id = v_a), 'the table shows only the own customer');
  perform tests.assert_eq(tests.visible(format('select id from public.shipment_events where issue_id = %L', v_ib)), 0::bigint, 'not the events of another customer');
  perform tests.assert_throws('select raw from public.shipment_events', 'permission denied for table shipment_events');
  perform tests.assert_throws('select created_by from public.shipment_events', 'permission denied for table shipment_events');
  perform tests.assert_throws('select * from public.shipment_events', 'permission denied for table shipment_events');
  perform tests.assert_write_blocked(format($q$insert into public.shipment_events (issue_id, customer_id, occurred_at, code, source) values (%L, %L, now(), 'note', 'staff')$q$, v_i1, v_a), 'customer insert');
  perform tests.assert_write_blocked(format($q$update public.shipment_events set message = 'x' where issue_id = %L$q$, v_i1), 'customer update');
  perform tests.assert_write_blocked(format($q$delete from public.shipment_events where issue_id = %L$q$, v_i1), 'customer delete');
  perform tests.logout();
  perform tests.login_as(v_ub);
  perform tests.assert_eq((select count(*) from public.portal_shipment_events(v_i1_no)), 0::bigint, 'customer B sees nothing of customer A');
  perform tests.assert_eq((select count(*) from public.portal_shipment_events(v_ib_no)), 2::bigint, 'and the own events');
  perform tests.logout();
  perform tests.login_as(v_staff);
  perform tests.assert((select count(*) > 0 from public.shipment_events), 'staff read the events table');
  perform tests.assert_throws('select raw from public.shipment_events', 'permission denied for table shipment_events');
  perform tests.assert_write_blocked(format($q$insert into public.shipment_events (issue_id, customer_id, occurred_at, code, source) values (%L, %L, now(), 'note', 'staff')$q$, v_i1, v_a), 'staff insert');
  perform tests.assert_write_blocked(format($q$update public.shipment_events set message = 'x' where issue_id = %L$q$, v_i1), 'staff update');
  perform tests.assert_write_blocked(format($q$delete from public.shipment_events where issue_id = %L$q$, v_i1), 'staff delete');
  perform tests.logout();

  -- 7. the backfill and the base invariants (these hold for old shipments too) ------------------------------------
  perform tests.assert(not exists (select 1 from public.outbound_issues i where i.recipient_name is not null
      and not exists (select 1 from public.shipment_events e where e.issue_id = i.id and e.code = 'created')),
    'every shipment has a created event');
  perform tests.assert(not exists (select 1 from public.outbound_issues i where i.recipient_name is not null
      and i.delivery_status in ('shipped', 'delivered', 'returned')
      and not exists (select 1 from public.shipment_events e where e.issue_id = i.id and e.code = 'shipped')),
    'every shipment that went out has a shipped event');
  perform tests.assert(not exists (select 1 from public.outbound_issues i where i.recipient_name is not null
      and i.delivery_status in ('delivered', 'returned', 'cancelled')
      and not exists (select 1 from public.shipment_events e where e.issue_id = i.id and e.code = i.delivery_status)),
    'every delivered, returned or cancelled shipment has the matching event');
  perform tests.assert(not exists (select 1 from public.outbound_issues i join public.shipment_events e on e.issue_id = i.id and e.code = 'delivered'
      where e.source = 'system' and i.delivery_status = 'delivered' and e.occurred_at <> i.delivered_at),
    'a backfilled delivered event has the time of delivered_at');
  perform tests.assert(not exists (select 1 from public.outbound_issues i join public.shipment_events e on e.issue_id = i.id and e.code = 'created'
      where e.source = 'system' and e.occurred_at <> i.created_at),
    'a backfilled created event has the time of created_at');

  -- the dedupe key
  begin
    insert into public.shipment_events (issue_id, customer_id, occurred_at, code, source, message)
    select e.issue_id, e.customer_id, e.occurred_at, e.code, 'carrier', e.message from public.shipment_events e where e.issue_id = v_i1 and e.code = 'returned';
    raise exception 'ASSERT FAILED: a second identical event was accepted';
  exception when unique_violation then
    null;
  end;

  -- 8. carrier ingestion --------------------------------------------------------------------------------------------
  perform tests.assert(not has_function_privilege('authenticated', 'public.ingest_carrier_events(jsonb)', 'execute')
    and not has_function_privilege('anon', 'public.ingest_carrier_events(jsonb)', 'execute')
    and has_function_privilege('service_role', 'public.ingest_carrier_events(jsonb)', 'execute'), 'only service_role may execute ingest_carrier_events');
  perform tests.login_as(v_staff);
  perform tests.assert_throws($q$select public.ingest_carrier_events('[]'::jsonb)$q$, 'permission denied for function ingest_carrier_events');
  perform tests.logout();
  perform tests.login_as(v_ua);
  perform tests.assert_throws($q$select public.ingest_carrier_events('[]'::jsonb)$q$, 'permission denied for function ingest_carrier_events');
  perform tests.logout();
  perform tests.login_anon();
  perform tests.assert_throws($q$select public.ingest_carrier_events('[]'::jsonb)$q$, 'permission denied for function ingest_carrier_events');
  perform tests.logout();

  -- fixtures: five parcels with carrier tracking numbers, made by staff
  perform tests.login_as(v_staff);
  perform public.ship_out(v_a, v_w, v_rec, 'FLASH', 'T560-C1', tests.lines(v_pa::text, '1'), null, gen_random_uuid());
  perform public.ship_out(v_a, v_w, v_rec, 'FLASH', 'T560-C2', tests.lines(v_pa::text, '1'), null, gen_random_uuid());
  perform public.ship_out(v_a, v_w, v_rec, 'FLASH', 'T560-C3', tests.lines(v_pa::text, '1'), null, gen_random_uuid());
  perform public.ship_out(v_a, v_w, v_rec, 'FLASH', 'T560-C4', tests.lines(v_pa::text, '1'), null, gen_random_uuid());
  perform public.ship_out(v_a, v_w, v_rec, 'KERRY', 'T560-C5', tests.lines(v_pa::text, '1'), null, gen_random_uuid());
  perform public.set_shipment_status((select id from public.outbound_issues where carrier_tracking_no = 'T560-C4'), 'delivered', null, gen_random_uuid());
  perform tests.logout();

  -- the service role has no user id in its token
  perform set_config('request.jwt.claims', '{"role": "service_role"}', true);
  set local role service_role;
  v_ans := public.ingest_carrier_events(jsonb_build_array(
    jsonb_build_object('carrier', 'flash', 'tracking_no', 't560-c1', 'occurred_at', v_t, 'code', 'in_transit', 'message', 'Arrived at hub', 'location', 'Bangkok hub', 'raw', jsonb_build_object('status', 'IN', 'secret_note', 'payload')),
    jsonb_build_object('carrier', 'FLASH', 'tracking_no', 'T560-C1', 'occurred_at', v_t + interval '1 hour', 'code', 'out_for_delivery'),
    jsonb_build_object('carrier', 'FLASH', 'tracking_no', 'T560-C1', 'occurred_at', v_t + interval '2 hours', 'code', 'delivered', 'message', 'Signed by receiver'),
    jsonb_build_object('carrier', 'FLASH', 'tracking_no', 'T560-C2', 'occurred_at', v_t, 'code', 'returned', 'message', 'Receiver refused'),
    jsonb_build_object('carrier', 'FLASH', 'tracking_no', 'T560-C2', 'occurred_at', v_t + interval '1 hour', 'code', 'delivered'),
    jsonb_build_object('carrier', 'FLASH', 'tracking_no', 'T560-C4', 'occurred_at', v_t, 'code', 'in_transit'),
    jsonb_build_object('carrier', 'FLASH', 'tracking_no', 'T560-C4', 'occurred_at', v_t + interval '1 hour', 'code', 'returned'),
    jsonb_build_object('carrier', 'FLASH', 'tracking_no', 'T560-NOPE', 'occurred_at', v_t, 'code', 'delivered'),
    jsonb_build_object('carrier', 'FLASH', 'tracking_no', 'T560-C5', 'occurred_at', v_t, 'code', 'delivered'),
    jsonb_build_object('carrier', 'FLASH', 'tracking_no', 'T560-C3', 'occurred_at', v_t, 'code', 'created'),
    jsonb_build_object('carrier', 'FLASH', 'tracking_no', 'T560-C3', 'occurred_at', 'not a time', 'code', 'delivered'),
    jsonb_build_object('carrier', 'FLASH', 'tracking_no', 'a b', 'occurred_at', v_t, 'code', 'delivered'),
    jsonb_build_object('carrier', 'FLASH', 'occurred_at', v_t, 'code', 'delivered'),
    to_jsonb('text'::text)
  ));
  reset role;
  perform tests.assert_eq((v_ans ->> 'received')::integer, 14, 'received 14');
  perform tests.assert_eq((v_ans ->> 'inserted')::integer, 7, 'inserted 7 (three of C1, two of C2, two of C4)');
  perform tests.assert_eq((v_ans ->> 'duplicates')::integer, 0, 'no duplicates yet');
  perform tests.assert_eq((v_ans ->> 'unmatched')::integer, 2, 'an unknown number and a number of another carrier');
  perform tests.assert_eq((v_ans ->> 'invalid')::integer, 5, 'created is not a carrier code, a bad time, a bad number, no number, not an object');
  perform tests.assert_eq((v_ans ->> 'delivered')::integer, 1, 'one moved to delivered (C1)');
  perform tests.assert_eq((v_ans ->> 'returned')::integer, 2, 'two moved to returned (C2 and C4)');
  perform tests.assert((select delivery_status = 'delivered' and delivered_at = v_t + interval '2 hours' from public.outbound_issues where carrier_tracking_no = 'T560-C1'),
    'C1: shipped -> delivered at the time the carrier gave');
  perform tests.assert((select delivery_status = 'returned' and status_note = 'Receiver refused' and delivered_at is null from public.outbound_issues where carrier_tracking_no = 'T560-C2'),
    'C2: shipped -> returned, a later delivered event does not bring it back');
  perform tests.assert_eq(tests.ev((select id from public.outbound_issues where carrier_tracking_no = 'T560-C2'), 'delivered'), 1::bigint, 'but the delivered event is kept in the history');
  perform tests.assert((select delivery_status = 'returned' and delivered_at is not null from public.outbound_issues where carrier_tracking_no = 'T560-C4'),
    'C4: delivered -> returned');
  perform tests.assert_eq((select delivery_status from public.outbound_issues where carrier_tracking_no = 'T560-C3'), 'shipped', 'C3 was not touched by the bad events');
  perform tests.assert_eq((select delivery_status from public.outbound_issues where carrier_tracking_no = 'T560-C5'), 'shipped', 'C5 belongs to another carrier');
  perform tests.assert((select e.source = 'carrier' and e.carrier = 'FLASH' and e.location = 'Bangkok hub' and e.raw ->> 'status' = 'IN'
      from public.shipment_events e where e.code = 'in_transit' and e.issue_id = (select id from public.outbound_issues where carrier_tracking_no = 'T560-C1')),
    'the event keeps the carrier, the location and the raw payload');

  -- idempotent: the same batch again stores nothing and moves nothing
  perform set_config('request.jwt.claims', '{"role": "service_role"}', true);
  set local role service_role;
  v_ans := public.ingest_carrier_events(jsonb_build_array(
    jsonb_build_object('carrier', 'FLASH', 'tracking_no', 'T560-C1', 'occurred_at', v_t, 'code', 'in_transit', 'message', 'Arrived at hub', 'raw', jsonb_build_object('status', 'AGAIN')),
    jsonb_build_object('carrier', 'FLASH', 'tracking_no', 'T560-C1', 'occurred_at', v_t + interval '2 hours', 'code', 'delivered', 'message', 'Signed by receiver'),
    jsonb_build_object('carrier', 'FLASH', 'tracking_no', 'T560-C2', 'occurred_at', v_t, 'code', 'returned', 'message', 'Receiver refused')));
  reset role;
  perform tests.assert((v_ans ->> 'inserted')::integer = 0 and (v_ans ->> 'duplicates')::integer = 3 and (v_ans ->> 'delivered')::integer = 0 and (v_ans ->> 'returned')::integer = 0,
    'the same events again: stored once, nothing moves');
  perform tests.assert_eq(tests.ev((select id from public.outbound_issues where carrier_tracking_no = 'T560-C1')), 5::bigint, 'C1: created, shipped, in_transit, out_for_delivery, delivered');

  -- never backwards: a late "in transit" after the delivery, and a "delivered" after the return
  perform set_config('request.jwt.claims', '{"role": "service_role"}', true);
  set local role service_role;
  v_ans := public.ingest_carrier_events(jsonb_build_array(
    jsonb_build_object('carrier', 'FLASH', 'tracking_no', 'T560-C1', 'occurred_at', v_t - interval '1 hour', 'code', 'in_transit', 'message', 'Late news'),
    jsonb_build_object('carrier', 'FLASH', 'tracking_no', 'T560-C4', 'occurred_at', v_t + interval '3 hours', 'code', 'delivered')));
  reset role;
  perform tests.assert_eq((v_ans ->> 'inserted')::integer, 2, 'late events are kept in the history');
  perform tests.assert_eq((select delivery_status from public.outbound_issues where carrier_tracking_no = 'T560-C1'), 'delivered', 'but delivered stays delivered');
  perform tests.assert_eq((select delivery_status from public.outbound_issues where carrier_tracking_no = 'T560-C4'), 'returned', 'and returned stays returned');

  -- pending and cancelled shipments are never matched
  update public.outbound_issues set carrier = 'FLASH', carrier_tracking_no = 'T560-CX2' where id = v_i3;
  perform set_config('request.jwt.claims', '{"role": "service_role"}', true);
  set local role service_role;
  v_ans := public.ingest_carrier_events(jsonb_build_array(
    jsonb_build_object('carrier', 'FLASH', 'tracking_no', 'T560-CX2', 'occurred_at', v_t, 'code', 'delivered')));
  reset role;
  perform tests.assert_eq((v_ans ->> 'unmatched')::integer, 1, 'a number on a cancelled shipment is not matched');
  perform tests.assert_eq((select delivery_status from public.outbound_issues where id = v_i3), 'cancelled', 'the cancelled shipment is still cancelled');
  update public.outbound_issues set carrier_tracking_no = null where id = v_i3;

  -- a user token cannot ride on the service role: the second lock
  perform tests.login_as(v_staff);
  perform tests.logout();
  set local role service_role;
  perform tests.assert_throws($q$select public.ingest_carrier_events('[]'::jsonb)$q$, 'FORBIDDEN');
  reset role;
  perform set_config('request.jwt.claims', '{"role": "service_role"}', true);
  set local role service_role;
  perform tests.assert_throws($q$select public.ingest_carrier_events('{}'::jsonb)$q$, 'VALIDATION_FAILED');
  perform tests.assert_throws($q$select public.ingest_carrier_events(null)$q$, 'VALIDATION_FAILED');
  reset role;

  -- what a customer sees of the carrier events: the history, never the payload
  perform tests.login_as(v_ua);
  perform tests.assert((select count(*) = 6 from public.portal_shipment_events((select issue_no from public.outbound_issues where carrier_tracking_no = 'T560-C1'))),
    'the customer sees the carrier events of the own parcel');
  perform tests.assert((select bool_or(e.message = 'Arrived at hub' and e.location = 'Bangkok hub') from public.portal_shipment_events((select issue_no from public.outbound_issues where carrier_tracking_no = 'T560-C1')) e),
    'with their message and location');
  perform tests.assert_eq(position('secret_note' in (select jsonb_agg(to_jsonb(e))::text from public.portal_shipment_events((select issue_no from public.outbound_issues where carrier_tracking_no = 'T560-C1')) e)), 0,
    'but not the raw payload');
  perform tests.logout();
  perform tests.login_as(v_staff);
  perform tests.assert_eq((select e.raw ->> 'secret_note' from public.shipment_events_list((select id from public.outbound_issues where carrier_tracking_no = 'T560-C1')) e where e.code = 'in_transit' and e.message = 'Arrived at hub'), 'payload',
    'staff read the raw payload through shipment_events_list');
  perform tests.logout();

  -- the existing stock rules are untouched
  perform tests.assert_ledger_consistent();
end;
$$;
