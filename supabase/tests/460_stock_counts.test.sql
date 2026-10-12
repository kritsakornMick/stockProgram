-- Phase 5 / A: stock counts. Blind counting, recounts, uncounted lines, the variance rule with
-- movements between the count and the approval, COUNT_CONFLICT, authorization and RLS.

do $$
declare
  v_a uuid := tests.make_customer();
  v_b uuid := tests.make_customer();
  v_w uuid := tests.make_warehouse();
  v_w2 uuid := tests.make_warehouse();
  v_s1 uuid := tests.make_location(v_w, 'CT-S1');
  v_s2 uuid := tests.make_location(v_w, 'CT-S2');
  v_s3 uuid := tests.make_location(v_w, 'CT-S3');
  v_other uuid := tests.make_location(v_w2, 'CT-OTHER');
  v_p uuid := tests.make_product(v_a, 'CT-P');
  v_q uuid := tests.make_product(v_a, 'CT-Q');
  v_r uuid := tests.make_product(v_a, 'CT-R');
  v_lotp uuid := tests.make_product(v_a, 'CT-LOT');
  v_ser uuid := tests.make_product(v_a, 'CT-SER');
  v_pb uuid := tests.make_product(v_b, 'CT-PB');
  v_lot uuid;
  v_lot_b uuid;
  v_staff uuid := tests.create_user('staff');
  v_admin uuid := tests.create_user('admin');
  v_cust uuid := tests.create_user('customer', v_a);
  v_cust_b uuid := tests.create_user('customer', v_b);
  v_count uuid;
  v_count2 uuid;
  v_res jsonb;
  v_no text;
  v_line uuid;
  v_key uuid := gen_random_uuid();
  v_order uuid;
  v_pc uuid;
  v_denied boolean;
  v_text text;
  v_detail text;
begin
  perform tests.set_tracking(v_p, false, false, false);
  perform tests.set_tracking(v_q, false, false, false);
  perform tests.set_tracking(v_r, false, false, false);
  perform tests.set_tracking(v_pb, false, false, false);
  perform tests.set_tracking(v_lotp, true, true, false);
  perform tests.set_tracking(v_ser, false, false, true);
  insert into public.lots (product_id, lot_no, expiry_date) values (v_lotp, 'L1', current_date + 200) returning id into v_lot;
  insert into public.lots (product_id, lot_no, expiry_date) values (v_pb, 'LB', current_date + 200) returning id into v_lot_b;

  -- stock: P 12 at S1 and 4 at S2; Q 5 at S1; LOT/L1 8 at S1; the serial product has stock too
  perform tests.seed_movement(v_p, v_s1, null, 12, 'receive', now(), null, null, null, 10);
  perform tests.seed_movement(v_p, v_s2, null, 4, 'receive', now(), null, null, null, 10);
  perform tests.seed_movement(v_q, v_s1, null, 5, 'receive', now(), null, null, null, 10);
  perform tests.seed_movement(v_lotp, v_s1, v_lot, 8, 'receive', now(), null, null, null, 10);
  perform tests.seed_movement(v_ser, v_s1, null, 2, 'receive');

  -- ---- creating a count ------------------------------------------------------------------
  perform tests.login_as(v_staff);
  v_res := public.create_stock_count(v_w, jsonb_build_object('type', 'locations', 'location_ids', jsonb_build_array(v_s1, v_s2)), true, 'รอบทดสอบ', v_key);
  v_count := (v_res ->> 'id')::uuid;
  v_no := v_res ->> 'count_no';
  perform tests.assert(v_no ~ '^SC-[0-9]{8}-[0-9]{4,}$', 'count number format');
  perform tests.assert_eq((v_res ->> 'locations')::integer, 2, 'two locations in scope');
  perform tests.assert_eq(
    public.create_stock_count(v_w, jsonb_build_object('type', 'locations', 'location_ids', jsonb_build_array(v_s1, v_s2)), true, 'รอบทดสอบ', v_key),
    v_res, 'a replay returns the same response');
  perform tests.logout();
  perform tests.assert_eq((select count(*) from public.stock_counts where warehouse_id = v_w), 1::bigint, 'the replay made no second count');
  perform tests.assert((select status = 'open' and blind and product_ids is null and created_by = v_staff from public.stock_counts where id = v_count), 'count header');

  -- another count over a location of the first is refused, also a whole-warehouse count and a product count
  perform tests.login_as(v_staff);
  perform tests.assert_throws(format($q$select public.create_stock_count(%L, '{"type":"all"}', true, null, gen_random_uuid())$q$, v_w), 'COUNT_ALREADY_OPEN');
  perform tests.assert_throws(format($q$select public.create_stock_count(%L, %L, true, null, gen_random_uuid())$q$, v_w,
    jsonb_build_object('type', 'locations', 'location_ids', jsonb_build_array(v_s2))), 'COUNT_ALREADY_OPEN');
  perform tests.assert_throws(format($q$select public.create_stock_count(%L, %L, true, null, gen_random_uuid())$q$, v_w,
    jsonb_build_object('type', 'products', 'product_ids', jsonb_build_array(v_p))), 'COUNT_ALREADY_OPEN');
  -- the detail names the blocking count
  perform tests.assert(
    tests.error_detail(format($q$select public.create_stock_count(%L, '{"type":"all"}', true, null, gen_random_uuid())$q$, v_w)) like v_no || '%',
    'the detail names the open count');
  -- a location nobody counts is free
  v_res := public.create_stock_count(v_w, jsonb_build_object('type', 'locations', 'location_ids', jsonb_build_array(v_s3)), false, null, gen_random_uuid());
  v_count2 := (v_res ->> 'id')::uuid;
  -- validation
  perform tests.assert_throws(format($q$select public.create_stock_count(%L, '{"type":"bogus"}', true, null, gen_random_uuid())$q$, v_w), 'VALIDATION_FAILED');
  perform tests.assert_throws(format($q$select public.create_stock_count(%L, '[]', true, null, gen_random_uuid())$q$, v_w), 'VALIDATION_FAILED');
  perform tests.assert_throws(format($q$select public.create_stock_count(%L, '{"type":"locations","location_ids":[]}', true, null, gen_random_uuid())$q$, v_w), 'VALIDATION_FAILED');
  perform tests.assert_throws(format($q$select public.create_stock_count(%L, '{"type":"locations","location_ids":["not-an-id"]}', true, null, gen_random_uuid())$q$, v_w), 'VALIDATION_FAILED');
  perform tests.assert_throws(format($q$select public.create_stock_count(%L, '{"type":"products"}', true, null, gen_random_uuid())$q$, v_w), 'VALIDATION_FAILED');
  perform tests.assert_throws(format($q$select public.create_stock_count(%L, %L, true, null, gen_random_uuid())$q$, v_w,
    jsonb_build_object('type', 'locations', 'location_ids', jsonb_build_array(v_other))), 'WRONG_WAREHOUSE');
  perform tests.assert_throws(format($q$select public.create_stock_count(%L, %L, true, null, gen_random_uuid())$q$, v_w,
    jsonb_build_object('type', 'locations', 'location_ids', jsonb_build_array(gen_random_uuid()))), 'NOT_FOUND');
  perform tests.assert_throws(format($q$select public.create_stock_count(%L, %L, true, null, gen_random_uuid())$q$, v_w,
    jsonb_build_object('type', 'products', 'product_ids', jsonb_build_array(gen_random_uuid()))), 'NOT_FOUND');
  perform tests.assert_throws($q$select public.create_stock_count(gen_random_uuid(), '{"type":"all"}', true, null, gen_random_uuid())$q$, 'NOT_FOUND');
  perform tests.logout();

  -- ---- counting lines (blind) ---------------------------------------------------------------
  perform tests.login_as(v_staff);
  v_res := public.submit_count_line(v_count, v_p, v_s1, null, 10, gen_random_uuid());
  v_line := (v_res ->> 'line_id')::uuid;
  perform tests.assert((v_res ->> 'recount')::boolean = false and (v_res ->> 'counted_qty')::integer = 10, 'first count of a line');
  perform tests.assert(not (v_res ? 'system_qty') and not (v_res ? 'delta'), 'a blind count never answers with the system quantity');
  -- a replay with the same key answers the same and adds nothing
  v_key := gen_random_uuid();
  v_res := public.submit_count_line(v_count, v_q, v_s1, null, 5, v_key);
  perform tests.assert_eq(public.submit_count_line(v_count, v_q, v_s1, null, 5, v_key), v_res, 'line replay');
  perform tests.logout();
  perform tests.assert_eq((select count(*) from public.stock_count_lines where count_id = v_count and product_id = v_q), 1::bigint, 'the replay made no second line');
  perform tests.assert_eq((select system_qty_at_count from public.stock_count_lines where id = v_line), 12, 'the system quantity at the time of counting was recorded');

  -- blind: the column is hidden from staff, from an admin who is not verified, and in the view
  perform tests.login_as(v_staff);
  v_denied := false;
  begin
    perform system_qty_at_count from public.stock_count_lines;
  exception when insufficient_privilege then
    v_denied := true;
  end;
  perform tests.assert(v_denied, 'a direct select of system_qty_at_count is denied for staff');
  v_denied := false;
  begin
    perform * from public.stock_count_lines;
  exception when insufficient_privilege then
    v_denied := true;
  end;
  perform tests.assert(v_denied, 'select * is denied too (the column has no grant)');
  v_denied := false;
  begin
    execute 'select system_qty_at_count from public.v_stock_count_lines';
  exception when undefined_column then
    v_denied := true;
  end;
  perform tests.assert(v_denied, 'the view has no system quantity column');
  perform tests.assert_eq((select count(*) from public.v_stock_count_lines where count_id = v_count), 2::bigint, 'staff read the lines through the view');
  perform tests.assert_eq((select count(*) from (select id, counted_qty, location_id from public.stock_count_lines where count_id = v_count) x), 2::bigint, 'the granted columns are readable');
  perform tests.assert((select r.system_qty_at_count is null and r.delta is null and r.counted_qty = 10 from public.count_lines_review(v_count) r where r.sku = 'CT-P'), 'review hides the system quantity from staff while the count is open and blind');
  perform tests.logout();
  perform tests.login_as(v_admin, 'aal1');
  perform tests.assert((select r.system_qty_at_count is null from public.count_lines_review(v_count) r where r.sku = 'CT-P'), 'an unverified admin does not see it either');
  perform tests.logout();
  perform tests.login_as(v_admin, 'aal2');
  perform tests.assert((select r.system_qty_at_count = 12 and r.delta = -2 from public.count_lines_review(v_count) r where r.sku = 'CT-P'), 'a verified admin sees system quantity and difference');
  perform tests.logout();

  -- a non-blind count answers with the numbers
  perform tests.login_as(v_staff);
  v_res := public.submit_count_line(v_count2, v_r, v_s3, null, 3, gen_random_uuid());
  perform tests.assert((v_res ->> 'system_qty')::integer = 0 and (v_res ->> 'delta')::integer = 3, 'a non-blind count shows the system quantity and the difference');
  perform tests.logout();
  -- the small count is not needed any more: the admin cancels it, so the whole warehouse can be counted later
  perform tests.login_as(v_admin, 'aal2');
  perform public.cancel_stock_count(v_count2, 'ทดสอบนับแบบไม่ปิดยอด', gen_random_uuid());
  perform tests.logout();
  perform tests.login_as(v_staff);

  -- recount supersedes the old line and keeps it
  v_res := public.submit_count_line(v_count, v_p, v_s1, null, 11, gen_random_uuid());
  perform tests.assert((v_res ->> 'recount')::boolean, 'recount flag');
  perform tests.logout();
  perform tests.assert_eq((select count(*) from public.stock_count_lines where count_id = v_count and product_id = v_p and not superseded), 1::bigint, 'one active line');
  perform tests.assert_eq((select count(*) from public.stock_count_lines where count_id = v_count and product_id = v_p and superseded), 1::bigint, 'one superseded line');
  perform tests.assert((select l.counted_qty = 11 and l.recount_of = v_line from public.stock_count_lines l where l.count_id = v_count and l.product_id = v_p and not l.superseded), 'the new line points at the old one');
  perform tests.assert((select l.counted_qty = 10 and l.superseded and l.superseded_at is not null from public.stock_count_lines l where l.id = v_line), 'the old line keeps what was counted');
  perform tests.login_as(v_staff);
  perform tests.assert_eq((select r.versions from public.count_lines_review(v_count) r where r.sku = 'CT-P'), 2, 'review reports two versions');
  -- back to the real figure for the rest of the test
  perform public.submit_count_line(v_count, v_p, v_s1, null, 10, gen_random_uuid());

  -- the rules for lines
  perform tests.assert_throws(format('select public.submit_count_line(%L, %L, %L, null, 1, gen_random_uuid())', v_count, v_p, v_s3), 'COUNT_OUT_OF_SCOPE');
  perform tests.assert_throws(format('select public.submit_count_line(%L, %L, %L, null, 1, gen_random_uuid())', v_count, v_p, v_other), 'COUNT_OUT_OF_SCOPE');
  perform tests.assert_throws(format('select public.submit_count_line(%L, %L, %L, null, 1, gen_random_uuid())', v_count, v_ser, v_s1), 'COUNT_SERIAL_UNSUPPORTED');
  perform tests.assert_throws(format('select public.submit_count_line(%L, %L, %L, null, 1, gen_random_uuid())', v_count, v_lotp, v_s1), 'LOT_REQUIRED');
  perform tests.assert_throws(format('select public.submit_count_line(%L, %L, %L, %L, 1, gen_random_uuid())', v_count, v_lotp, v_s1, v_lot_b), 'LOT_NOT_FOUND');
  perform tests.assert_throws(format('select public.submit_count_line(%L, %L, %L, %L, 1, gen_random_uuid())', v_count, v_p, v_s1, v_lot), 'LOT_NOT_ALLOWED');
  perform tests.assert_throws(format('select public.submit_count_line(%L, %L, %L, null, -1, gen_random_uuid())', v_count, v_p, v_s1), 'VALIDATION_FAILED');
  perform tests.assert_throws(format('select public.submit_count_line(%L, %L, %L, null, null, gen_random_uuid())', v_count, v_p, v_s1), 'VALIDATION_FAILED');
  perform tests.assert_throws(format('select public.submit_count_line(%L, %L, %L, null, 1000001, gen_random_uuid())', v_count, v_p, v_s1), 'VALIDATION_FAILED');
  perform tests.assert_throws(format('select public.submit_count_line(%L, gen_random_uuid(), %L, null, 1, gen_random_uuid())', v_count, v_s1), 'NOT_FOUND');
  perform tests.assert_throws(format('select public.submit_count_line(gen_random_uuid(), %L, %L, null, 1, gen_random_uuid())', v_p, v_s1), 'NOT_FOUND');
  -- a lot-tracked product is counted per lot
  perform public.submit_count_line(v_count, v_lotp, v_s1, v_lot, 7, gen_random_uuid());
  -- a product scope only takes its products
  v_res := public.create_stock_count(v_w2, jsonb_build_object('type', 'products', 'product_ids', jsonb_build_array(v_pb)), true, null, gen_random_uuid());
  v_pc := (v_res ->> 'id')::uuid;
  perform tests.assert_throws(format('select public.submit_count_line(%L, %L, %L, null, 1, gen_random_uuid())', v_pc, v_p, v_other), 'COUNT_OUT_OF_SCOPE');
  -- same idempotency key for a different request
  v_key := gen_random_uuid();
  perform public.submit_count_line(v_count, v_q, v_s1, null, 5, v_key);
  perform tests.assert_throws(format('select public.submit_count_line(%L, %L, %L, null, 6, %L)', v_count, v_q, v_s1, v_key), 'IDEMPOTENCY_CONFLICT');

  -- ---- not counted yet -----------------------------------------------------------------------
  -- P at S2 (4) was never counted
  perform tests.assert_eq((select count(*) from public.count_uncounted(v_count)), 1::bigint, 'one stock row left to count');
  perform tests.assert((select u.sku = 'CT-P' and u.location_code = 'CT-S2' from public.count_uncounted(v_count) u), 'it is P at S2 (no quantity is shown)');
  perform tests.assert((select pr.lines_counted = 3 and pr.lines_uncounted = 1 and pr.locations_total = 2 and pr.locations_done = 1 from public.count_progress(v_count) pr), 'progress: S1 done, S2 not');
  perform tests.assert_throws(format('select public.submit_stock_count(%L, gen_random_uuid())', v_count), 'UNCOUNTED_LINES');
  perform tests.assert_throws(format('select public.submit_stock_count(%L, gen_random_uuid(), false)', v_count), 'UNCOUNTED_LINES');
  perform tests.assert_eq((select status from public.stock_counts where id = v_count), 'open', 'a refused submit changes nothing');
  perform tests.logout();

  -- ---- submitting -----------------------------------------------------------------------------
  perform tests.login_as(v_staff);
  v_key := gen_random_uuid();
  v_res := public.submit_stock_count(v_count, v_key, true);
  perform tests.assert((v_res ->> 'zeroed')::integer = 1 and (v_res ->> 'lines')::integer = 4, 'the uncounted stock row became a line counted 0');
  perform tests.assert_eq(public.submit_stock_count(v_count, v_key, true), v_res, 'submit replay');
  perform tests.assert_throws(format('select public.submit_stock_count(%L, gen_random_uuid())', v_count), 'COUNT_NOT_OPEN');
  perform tests.assert_throws(format('select public.submit_count_line(%L, %L, %L, null, 1, gen_random_uuid())', v_count, v_p, v_s1), 'COUNT_NOT_OPEN');
  -- after the submit staff see system quantity and difference
  perform tests.assert((select r.system_qty_at_count = 4 and r.counted_qty = 0 and r.delta = -4 and r.zero_confirmed from public.count_lines_review(v_count) r where r.location_code = 'CT-S2'), 'zero-confirmed line with its system quantity');
  perform tests.assert((select r.system_qty_at_count = 12 and r.delta = -2 from public.count_lines_review(v_count) r where r.sku = 'CT-P' and r.location_code = 'CT-S1'), 'staff see the numbers once the count is submitted');
  perform tests.assert((select r.current_on_hand is null from public.count_lines_review(v_count) r where r.sku = 'CT-P' and r.location_code = 'CT-S1'), 'but not the current stock (admin only)');
  perform tests.logout();
  perform tests.assert(
    (select zero_confirmed and system_qty_at_count = 4 and counted_qty = 0 from public.stock_count_lines where count_id = v_count and location_id = v_s2),
    'zero line recorded');

  -- an empty count cannot be submitted
  perform tests.login_as(v_staff);
  perform tests.assert_throws(format('select public.submit_stock_count(%L, gen_random_uuid(), true)', v_pc), 'COUNT_EMPTY');
  perform tests.logout();

  -- ---- approval and the variance rule ----------------------------------------------------------
  -- while the count waits for approval, 3 units of P are picked at S1 (an order): stock 12 -> 9
  perform tests.login_as(v_staff);
  v_order := tests.new_order(v_a, v_w, jsonb_build_array(jsonb_build_object('product_id', v_p, 'qty', 3)));
  perform tests.pick(tests.item_of(v_order, v_p), v_s1, null, 3);
  perform tests.assert_throws(format('select public.approve_stock_count(%L, gen_random_uuid())', v_count), 'FORBIDDEN');
  perform tests.assert_throws(format('select public.cancel_stock_count(%L, %L, gen_random_uuid())', v_count, 'ไม่ใช่แอดมิน'), 'FORBIDDEN');
  perform tests.logout();
  perform tests.login_as(v_admin, 'aal1');
  perform tests.assert_throws(format('select public.approve_stock_count(%L, gen_random_uuid())', v_count), 'FORBIDDEN');
  perform tests.logout();
  perform tests.assert_eq((select on_hand from public.stock_levels where product_id = v_p and location_id = v_s1), 9, 'stock before approval: 12 - 3 picked');

  perform tests.login_as(v_admin, 'aal2');
  perform tests.assert((select r.current_on_hand = 9 and r.after_approval = 7 from public.count_lines_review(v_count) r where r.sku = 'CT-P' and r.location_code = 'CT-S1'), 'the admin review shows the stock now and after approval');
  v_key := gen_random_uuid();
  v_res := public.approve_stock_count(v_count, v_key);
  perform tests.assert_eq(public.approve_stock_count(v_count, v_key), v_res, 'approve replay');
  perform tests.assert((v_res ->> 'lines')::integer = 4 and (v_res ->> 'adjusted_lines')::integer = 3 and (v_res ->> 'units_short')::integer = 7 and (v_res ->> 'units_over')::integer = 0, 'approval summary');
  perform tests.assert_throws(format('select public.approve_stock_count(%L, gen_random_uuid())', v_count), 'COUNT_NOT_SUBMITTED');
  perform tests.logout();

  -- THE rule: system said 12, counted 10 (delta -2), 3 were picked meanwhile: 12 - 3 - 2 = 7
  perform tests.assert_eq((select on_hand from public.stock_levels where product_id = v_p and location_id = v_s1), 7, 'on_hand = 12 - 3 picked - 2 counted short');
  perform tests.assert_eq((select on_hand from public.stock_levels where product_id = v_p and location_id = v_s2), 0, 'the confirmed-zero row is now 0');
  perform tests.assert_eq((select on_hand from public.stock_levels where product_id = v_q and location_id = v_s1), 5, 'a line with no difference is untouched');
  perform tests.assert_eq((select on_hand from public.stock_levels where product_id = v_lotp and location_id = v_s1), 8 - 1, 'lot P: counted 7 of 8');
  perform tests.assert_eq((select count(*) from public.stock_movements where reference_type = 'stock_count' and reference_id = v_count), 3::bigint, 'one ledger row per line with a difference');
  perform tests.assert(
    (select bool_and(m.movement_type = 'count' and m.reason = 'stock count ' || v_no) from public.stock_movements m where m.reference_id = v_count),
    'movement type and reason');
  perform tests.assert_eq(
    (select m.qty_change from public.stock_movements m where m.reference_id = v_count and m.product_id = v_p and m.location_id = v_s1), -2, 'the movement is the difference');
  perform tests.assert(
    (select l.applied_delta = -2 and l.movement_id = m.id from public.stock_count_lines l join public.stock_movements m on m.id = l.movement_id
      where l.count_id = v_count and l.product_id = v_p and l.location_id = v_s1 and not l.superseded),
    'the line points at its movement');
  perform tests.assert((select status = 'approved' and approved_by = v_admin and approved_at is not null from public.stock_counts where id = v_count), 'count approved');
  perform tests.assert_ledger_consistent();
  perform tests.assert_cost_consistent();

  -- an approved count never changes
  perform tests.assert_throws(format($q$update public.stock_counts set note = 'x' where id = %L$q$, v_count), 'IMMUTABLE_RECORD');
  perform tests.assert_throws(format($q$update public.stock_count_lines set counted_qty = 1 where count_id = %L$q$, v_count), 'IMMUTABLE_RECORD');
  perform tests.assert_throws(format($q$delete from public.stock_count_lines where count_id = %L$q$, v_count), 'IMMUTABLE_RECORD');
  perform tests.assert_throws(format($q$delete from public.stock_counts where id = %L$q$, v_count), 'IMMUTABLE_RECORD');
  perform tests.login_as(v_admin, 'aal2');
  perform tests.assert_throws(format('select public.cancel_stock_count(%L, %L, gen_random_uuid())', v_count, 'ยกเลิกหลังอนุมัติ'), 'COUNT_FINISHED');
  perform tests.logout();

  -- the audit trail has the count
  perform tests.assert((select count(*) >= 2 from public.audit_log where table_name = 'stock_counts' and record_id = v_count::text), 'status changes are in audit_log');

  -- the locations are free again
  perform tests.login_as(v_staff);
  v_res := public.create_stock_count(v_w, '{"type":"all"}', true, null, gen_random_uuid());
  v_count := (v_res ->> 'id')::uuid;

  -- ---- an increase, stock the system did not know, COUNT_CONFLICT and cancel ---------------------
  -- found 5 of R at S1 (no stock row yet), counted 4 of P at S1 (system 7: delta -3)
  perform public.submit_count_line(v_count, v_r, v_s1, null, 5, gen_random_uuid());
  perform public.submit_count_line(v_count, v_p, v_s1, null, 4, gen_random_uuid());
  perform public.submit_count_line(v_count, v_q, v_s1, null, 5, gen_random_uuid());
  perform public.submit_count_line(v_count, v_lotp, v_s1, v_lot, 7, gen_random_uuid());
  perform public.submit_stock_count(v_count, gen_random_uuid(), true);
  -- before the approval P is picked down to 2, so applying -3 would take it below zero
  v_order := tests.new_order(v_a, v_w, jsonb_build_array(jsonb_build_object('product_id', v_p, 'qty', 5)));
  perform tests.pick(tests.item_of(v_order, v_p), v_s1, null, 5);
  perform tests.logout();
  perform tests.login_as(v_admin, 'aal2');
  perform tests.assert_throws(format('select public.approve_stock_count(%L, gen_random_uuid())', v_count), 'COUNT_CONFLICT');
  v_detail := tests.error_detail(format('select public.approve_stock_count(%L, gen_random_uuid())', v_count));
  perform tests.assert(v_detail like '%CT-P%' and v_detail like '%CT-S1%', 'the detail names the line');
  perform tests.logout();
  perform tests.assert_eq((select on_hand from public.stock_levels where product_id = v_p and location_id = v_s1), 2, 'nothing was applied');
  perform tests.assert_eq((select count(*) from public.stock_levels where product_id = v_r), 0::bigint, 'not even the stock-found line');
  perform tests.assert_eq((select count(*) from public.stock_movements where reference_id = v_count), 0::bigint, 'no ledger row');
  perform tests.assert_eq((select status from public.stock_counts where id = v_count), 'submitted', 'the count is still waiting');

  -- the admin cancels it (a reason is needed) and counts again
  perform tests.login_as(v_admin, 'aal2');
  perform tests.assert_throws(format('select public.cancel_stock_count(%L, %L, gen_random_uuid())', v_count, 'สั้น'), 'REASON_REQUIRED');
  perform tests.assert_throws(format('select public.cancel_stock_count(%L, null, gen_random_uuid())', v_count), 'REASON_REQUIRED');
  v_key := gen_random_uuid();
  v_res := public.cancel_stock_count(v_count, 'สต็อกเปลี่ยนระหว่างรอ ต้องนับใหม่', v_key);
  perform tests.assert_eq(public.cancel_stock_count(v_count, 'สต็อกเปลี่ยนระหว่างรอ ต้องนับใหม่', v_key), v_res, 'cancel replay');
  perform tests.logout();
  perform tests.assert((select status = 'cancelled' and cancelled_by = v_admin and cancel_reason like 'สต็อก%' from public.stock_counts where id = v_count), 'cancelled');
  perform tests.assert_throws(format($q$update public.stock_counts set status = 'open' where id = %L$q$, v_count), 'IMMUTABLE_RECORD');

  perform tests.login_as(v_staff);
  v_res := public.create_stock_count(v_w, '{"type":"all"}', true, null, gen_random_uuid());
  v_count := (v_res ->> 'id')::uuid;
  perform public.submit_count_line(v_count, v_r, v_s1, null, 5, gen_random_uuid());
  perform public.submit_count_line(v_count, v_p, v_s1, null, 2, gen_random_uuid());
  perform public.submit_count_line(v_count, v_q, v_s1, null, 5, gen_random_uuid());
  perform public.submit_count_line(v_count, v_lotp, v_s1, v_lot, 7, gen_random_uuid());
  perform public.submit_stock_count(v_count, gen_random_uuid(), true);
  perform tests.logout();
  perform tests.login_as(v_admin, 'aal2');
  v_res := public.approve_stock_count(v_count, gen_random_uuid());
  perform tests.assert((v_res ->> 'units_over')::integer = 5 and (v_res ->> 'units_short')::integer = 0, 'found stock is an increase');
  perform tests.logout();
  perform tests.assert_eq((select on_hand from public.stock_levels where product_id = v_r and location_id = v_s1), 5, 'stock the system did not know is created by the count');
  perform tests.assert_eq((select m.qty_change from public.stock_movements m where m.reference_id = v_count and m.product_id = v_r), 5, 'a positive movement');
  perform tests.assert_ledger_consistent();
  perform tests.assert_cost_consistent();

  -- ---- variance report ---------------------------------------------------------------------------
  perform tests.login_as(v_staff);
  perform tests.assert_throws(format('select * from public.report_count_variance(%L)', v_count), 'FORBIDDEN');
  perform tests.assert_throws(format($q$select * from public.report_count_accuracy(current_date - 1, current_date, null)$q$), 'FORBIDDEN');
  perform tests.logout();
  perform tests.login_as(v_admin, 'aal1');
  perform tests.assert_throws(format('select * from public.report_count_variance(%L)', v_count), 'FORBIDDEN');
  perform tests.logout();
  perform tests.login_as(v_admin, 'aal2');
  perform tests.assert_eq((select count(*) from public.report_count_variance(v_count) where row_kind = 'line'), 4::bigint, 'four lines');
  perform tests.assert((select s.lines = 4 and s.zero_variance_lines = 3 and s.accuracy_pct = 75.0 and s.units_over = 5 and s.units_short = 0
                          from public.report_count_variance(v_count) s where s.row_kind = 'summary'), 'summary: 3 of 4 lines have no difference = 75.0 %');
  perform tests.assert((select l.system_qty_at_count = 0 and l.counted_qty = 5 and l.delta = 5 and l.abs_delta = 5 and l.applied_delta = 5
                          from public.report_count_variance(v_count) l where l.sku = 'CT-R'), 'a line of the report');
  -- the first count: 4 lines, 3 differences; the last: 4 lines, 1 difference
  perform tests.assert_eq((select r.lines from public.report_count_accuracy(current_date - 1, current_date + 1, v_w) r where r.row_kind = 'total'), 8::bigint, 'accuracy report total lines (4 + 4)');
  perform tests.assert_eq((select r.zero_variance_lines from public.report_count_accuracy(current_date - 1, current_date + 1, v_w) r where r.row_kind = 'total'), 4::bigint, 'zero-difference lines (1 + 3)');
  perform tests.assert_eq((select r.accuracy_pct from public.report_count_accuracy(current_date - 1, current_date + 1, v_w) r where r.row_kind = 'total'), 50.0, 'accuracy 4 / 8');
  perform tests.assert_eq((select count(*) from public.report_count_accuracy(current_date - 1, current_date + 1, v_w) r where r.row_kind = 'count'), 2::bigint, 'two approved counts (the cancelled one is not listed)');
  perform tests.assert_eq((select count(*) from public.report_count_accuracy(current_date - 1, current_date + 1, v_w2) r where r.row_kind = 'count'), 0::bigint, 'another warehouse has none');
  perform tests.assert_throws($q$select * from public.report_count_accuracy(current_date, current_date - 1, null)$q$, 'VALIDATION_FAILED');
  perform tests.assert_throws($q$select * from public.report_count_accuracy(current_date - 400, current_date, null)$q$, 'RANGE_TOO_LARGE');
  perform tests.assert_throws(format('select * from public.report_count_variance(%L)', gen_random_uuid()), 'NOT_FOUND');
  perform tests.logout();

  -- ---- who may do what -----------------------------------------------------------------------------
  -- customers are refused by every function, anonymous callers have no execute right
  perform tests.login_as(v_cust);
  perform tests.assert_throws(format($q$select public.create_stock_count(%L, '{"type":"all"}', true, null, gen_random_uuid())$q$, v_w), 'FORBIDDEN');
  perform tests.assert_throws(format('select public.submit_count_line(%L, %L, %L, null, 1, gen_random_uuid())', v_count, v_p, v_s1), 'FORBIDDEN');
  perform tests.assert_throws(format('select public.submit_stock_count(%L, gen_random_uuid())', v_count), 'FORBIDDEN');
  perform tests.assert_throws(format('select public.approve_stock_count(%L, gen_random_uuid())', v_count), 'FORBIDDEN');
  perform tests.assert_throws(format('select public.cancel_stock_count(%L, %L, gen_random_uuid())', v_count, 'ไม่มีสิทธิ์ยกเลิก'), 'FORBIDDEN');
  perform tests.assert_throws(format('select * from public.count_uncounted(%L)', v_count), 'FORBIDDEN');
  perform tests.assert_throws(format('select * from public.count_progress(%L)', v_count), 'FORBIDDEN');
  perform tests.assert_throws(format('select * from public.count_lines_review(%L)', v_count), 'FORBIDDEN');
  perform tests.assert_throws(format('select * from public.report_count_variance(%L)', v_count), 'FORBIDDEN');
  perform tests.assert_throws($q$select * from public.report_count_accuracy(current_date - 1, current_date, null)$q$, 'FORBIDDEN');
  perform tests.logout();
  perform tests.login_anon();
  perform tests.assert_throws(format($q$select public.create_stock_count(%L, '{"type":"all"}', true, null, gen_random_uuid())$q$, v_w), 'permission denied for function create_stock_count');
  perform tests.assert_throws(format('select public.submit_count_line(%L, %L, %L, null, 1, gen_random_uuid())', v_count, v_p, v_s1), 'permission denied for function submit_count_line');
  perform tests.assert_throws(format('select public.submit_stock_count(%L, gen_random_uuid())', v_count), 'permission denied for function submit_stock_count');
  perform tests.assert_throws(format('select public.approve_stock_count(%L, gen_random_uuid())', v_count), 'permission denied for function approve_stock_count');
  perform tests.assert_throws(format('select public.cancel_stock_count(%L, %L, gen_random_uuid())', v_count, 'ไม่มีสิทธิ์ยกเลิก'), 'permission denied for function cancel_stock_count');
  perform tests.assert_throws(format('select * from public.count_lines_review(%L)', v_count), 'permission denied for function count_lines_review');
  perform tests.assert_throws(format('select * from public.report_count_variance(%L)', v_count), 'permission denied for function report_count_variance');
  perform tests.logout();
  -- the internal helpers are not callable
  perform tests.login_as(v_staff);
  perform tests.assert_throws(format('select * from private.count_uncounted(%L)', v_count), 'permission denied for function count_uncounted');
  perform tests.logout();

  -- RLS matrix: reads
  perform tests.login_as(v_staff);
  perform tests.assert((select count(*) from public.stock_counts) >= 3, 'staff read the counts');
  perform tests.assert((select count(*) from public.stock_count_locations) > 0, 'staff read the scope locations');
  perform tests.assert((select count(*) from public.v_stock_count_lines) > 0, 'staff read the line view');
  perform tests.logout();
  perform tests.login_as(v_admin, 'aal1');
  perform tests.assert((select count(*) from public.stock_counts) >= 3, 'an admin at aal1 reads the counts');
  perform tests.logout();
  perform tests.login_as(v_admin, 'aal2');
  perform tests.assert((select count(*) from public.stock_counts) >= 3, 'an admin at aal2 reads the counts');
  perform tests.logout();
  perform tests.login_as(v_cust);
  perform tests.assert_eq((select count(*) from public.stock_counts), 0::bigint, 'customer A sees no counts');
  perform tests.assert_eq((select count(*) from public.stock_count_locations), 0::bigint, 'customer A sees no scope rows');
  perform tests.assert_eq((select count(*) from public.v_stock_count_lines), 0::bigint, 'customer A sees no lines');
  perform tests.assert_eq((select count(*) from (select id, counted_qty from public.stock_count_lines) x), 0::bigint, 'customer A sees no lines in the table');
  perform tests.logout();
  perform tests.login_as(v_cust_b);
  perform tests.assert_eq((select count(*) from public.stock_counts), 0::bigint, 'customer B sees no counts');
  perform tests.assert_eq((select count(*) from public.v_stock_count_lines), 0::bigint, 'customer B sees no lines');
  perform tests.logout();
  perform tests.login_anon();
  perform tests.assert_throws('select count(*) from public.stock_counts', 'permission denied for table stock_counts');
  perform tests.assert_throws('select count(*) from public.stock_count_locations', 'permission denied for table stock_count_locations');
  perform tests.assert_throws('select count(*) from public.v_stock_count_lines', 'permission denied for view v_stock_count_lines');
  perform tests.logout();

  -- RLS matrix: writes (nobody writes directly)
  perform tests.login_as(v_staff);
  perform tests.assert_write_blocked(format($q$update public.stock_counts set note = 'x' where id = %L$q$, v_count2), 'staff update stock_counts');
  perform tests.assert_write_blocked(format($q$insert into public.stock_counts (count_no, warehouse_id, scope, created_by) values ('SC-X', %L, '{"type":"all"}', %L)$q$, v_w, v_staff), 'staff insert stock_counts');
  perform tests.assert_write_blocked('delete from public.stock_counts', 'staff delete stock_counts');
  perform tests.assert_write_blocked(format($q$insert into public.stock_count_lines (count_id, product_id, location_id, counted_qty, system_qty_at_count, counted_by) values (%L, %L, %L, 1, 1, %L)$q$, v_count2, v_p, v_s3, v_staff), 'staff insert stock_count_lines');
  perform tests.assert_write_blocked('update public.stock_count_lines set counted_qty = 1', 'staff update stock_count_lines');
  perform tests.assert_write_blocked('delete from public.stock_count_lines', 'staff delete stock_count_lines');
  perform tests.assert_write_blocked('delete from public.stock_count_locations', 'staff delete stock_count_locations');
  perform tests.logout();
  perform tests.login_as(v_admin, 'aal2');
  perform tests.assert_write_blocked(format($q$update public.stock_counts set note = 'x' where id = %L$q$, v_count2), 'admin update stock_counts');
  perform tests.assert_write_blocked('delete from public.stock_counts', 'admin delete stock_counts');
  perform tests.assert_write_blocked('update public.stock_count_lines set counted_qty = 1', 'admin update stock_count_lines');
  perform tests.assert_write_blocked('delete from public.stock_count_lines', 'admin delete stock_count_lines');
  perform tests.logout();
  perform tests.login_as(v_cust);
  perform tests.assert_write_blocked(format($q$update public.stock_counts set note = 'x' where id = %L$q$, v_count2), 'customer update stock_counts');
  perform tests.assert_write_blocked('delete from public.stock_counts', 'customer delete stock_counts');
  perform tests.assert_write_blocked('delete from public.stock_count_lines', 'customer delete stock_count_lines');
  perform tests.logout();
  perform tests.login_anon();
  perform tests.assert_write_blocked('delete from public.stock_counts', 'anon delete stock_counts');
  perform tests.assert_write_blocked('delete from public.stock_count_lines', 'anon delete stock_count_lines');
  perform tests.logout();

  perform tests.assert_ledger_consistent();
  perform tests.assert_cost_consistent();
end;
$$;
