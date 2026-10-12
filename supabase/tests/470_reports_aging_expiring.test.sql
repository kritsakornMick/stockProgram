-- Phase 5 / B: aging, expiring, the loss report with stock counts, and the audit table list.

do $$
declare
  v_a uuid := tests.make_customer();
  v_b uuid := tests.make_customer();
  v_w uuid := tests.make_warehouse();
  v_w2 uuid := tests.make_warehouse();
  v_s1 uuid := tests.make_location(v_w, 'AG-S1');
  v_s2 uuid := tests.make_location(v_w, 'AG-S2');
  v_t1 uuid := tests.make_location(v_w2, 'AG-T1');
  v_staff uuid := tests.create_user('staff');
  v_admin uuid := tests.create_user('admin');
  v_cust uuid := tests.create_user('customer', v_a);
  v_p30 uuid := tests.make_product(v_a, 'AG-30');
  v_p31 uuid := tests.make_product(v_a, 'AG-31');
  v_p60 uuid := tests.make_product(v_a, 'AG-60');
  v_p61 uuid := tests.make_product(v_a, 'AG-61');
  v_p90 uuid := tests.make_product(v_a, 'AG-90');
  v_p91 uuid := tests.make_product(v_a, 'AG-91');
  v_pissue uuid := tests.make_product(v_a, 'AG-ISSUE');
  v_pmove uuid := tests.make_product(v_a, 'AG-MOVE');
  v_pret uuid := tests.make_product(v_a, 'AG-RET');
  v_pgone uuid := tests.make_product(v_a, 'AG-GONE');
  v_pother uuid := tests.make_product(v_b, 'AG-OTHER');
  v_pwh uuid := tests.make_product(v_a, 'AG-WH2');
  v_pcount uuid := tests.make_product(v_a, 'AG-COUNT');
  v_e0 uuid := tests.make_product(v_a, 'EX-ALL');
  v_lot_old uuid;
  v_lot_today uuid;
  v_lot_soon uuid;
  v_lot_late uuid;
  v_lot_none uuid;
  v_lot_other uuid;
  v_count uuid;
  v_n integer;
  v_res jsonb;
begin
  perform tests.set_tracking(v_p30, false, false, false);
  perform tests.set_tracking(v_p31, false, false, false);
  perform tests.set_tracking(v_p60, false, false, false);
  perform tests.set_tracking(v_p61, false, false, false);
  perform tests.set_tracking(v_p90, false, false, false);
  perform tests.set_tracking(v_p91, false, false, false);
  perform tests.set_tracking(v_pissue, false, false, false);
  perform tests.set_tracking(v_pmove, false, false, false);
  perform tests.set_tracking(v_pret, false, false, false);
  perform tests.set_tracking(v_pgone, false, false, false);
  perform tests.set_tracking(v_pother, false, false, false);
  perform tests.set_tracking(v_pwh, false, false, false);
  perform tests.set_tracking(v_pcount, false, false, false);
  perform tests.set_tracking(v_e0, true, true, false);

  -- ---- aging: the boundaries of the buckets (a receive N days ago) --------------------------------
  perform tests.seed_movement(v_p30, v_s1, null, 10, 'receive', now() - interval '30 days');
  perform tests.seed_movement(v_p31, v_s1, null, 10, 'receive', now() - interval '31 days');
  perform tests.seed_movement(v_p60, v_s1, null, 10, 'receive', now() - interval '60 days');
  perform tests.seed_movement(v_p61, v_s1, null, 10, 'receive', now() - interval '61 days');
  perform tests.seed_movement(v_p90, v_s1, null, 10, 'receive', now() - interval '90 days');
  perform tests.seed_movement(v_p91, v_s1, null, 10, 'receive', now() - interval '91 days');
  -- an old receive and a recent pick (issue) of the same product: the recent outbound counts
  perform tests.seed_movement(v_pissue, v_s1, null, 10, 'receive', now() - interval '100 days');
  perform tests.seed_movement(v_pissue, v_s1, null, -2, 'issue', now() - interval '10 days');
  -- moving stock to another shelf does not make it young
  perform tests.seed_movement(v_pmove, v_s1, null, 10, 'receive', now() - interval '100 days');
  perform tests.seed_movement(v_pmove, v_s1, null, -4, 'transfer_out', now() - interval '5 days');
  perform tests.seed_movement(v_pmove, v_s2, null, 4, 'transfer_in', now() - interval '5 days');
  perform tests.seed_movement(v_pmove, v_s2, null, 1, 'adjust', now() - interval '2 days');
  -- a return is an inbound
  perform tests.seed_movement(v_pret, v_s1, null, 10, 'receive', now() - interval '100 days');
  perform tests.seed_movement(v_pret, v_s1, null, 1, 'return', now() - interval '20 days');
  -- no stock left: not in the report
  perform tests.seed_movement(v_pgone, v_s1, null, 5, 'receive', now() - interval '200 days');
  perform tests.seed_movement(v_pgone, v_s1, null, -5, 'issue', now() - interval '199 days');
  -- another customer and another warehouse
  perform tests.seed_movement(v_pother, v_s1, null, 7, 'receive', now() - interval '45 days');
  perform tests.seed_movement(v_pwh, v_t1, null, 3, 'receive', now() - interval '45 days');

  perform tests.login_as(v_staff);
  perform tests.assert_eq((select r.bucket from public.report_aging(v_w, v_a) r where r.sku = 'AG-30'), '0-30', '30 days is in 0-30');
  perform tests.assert_eq((select r.bucket from public.report_aging(v_w, v_a) r where r.sku = 'AG-31'), '31-60', '31 days is in 31-60');
  perform tests.assert_eq((select r.bucket from public.report_aging(v_w, v_a) r where r.sku = 'AG-60'), '31-60', '60 days is in 31-60');
  perform tests.assert_eq((select r.bucket from public.report_aging(v_w, v_a) r where r.sku = 'AG-61'), '61-90', '61 days is in 61-90');
  perform tests.assert_eq((select r.bucket from public.report_aging(v_w, v_a) r where r.sku = 'AG-90'), '61-90', '90 days is in 61-90');
  perform tests.assert_eq((select r.bucket from public.report_aging(v_w, v_a) r where r.sku = 'AG-91'), '90+', '91 days is in 90+');
  perform tests.assert_eq((select r.days_since_movement from public.report_aging(v_w, v_a) r where r.sku = 'AG-31'), 31, 'days since movement');
  perform tests.assert((select r.on_hand = 10 and r.last_inbound_date = (now() at time zone 'Asia/Bangkok')::date - 31 and r.last_outbound_date is null and r.location_code = 'AG-S1' and r.warehouse_code is not null
                          from public.report_aging(v_w, v_a) r where r.sku = 'AG-31'), 'row fields');
  perform tests.assert((select r.last_outbound_date = (now() at time zone 'Asia/Bangkok')::date - 10 and r.days_since_movement = 10 and r.bucket = '0-30'
                          from public.report_aging(v_w, v_a) r where r.sku = 'AG-ISSUE'), 'a recent issue makes the stock young');
  perform tests.assert_eq((select r.days_since_movement from public.report_aging(v_w, v_a) r where r.sku = 'AG-MOVE' and r.location_code = 'AG-S1'), 100, 'a transfer out does not reset the age');
  perform tests.assert_eq((select r.days_since_movement from public.report_aging(v_w, v_a) r where r.sku = 'AG-MOVE' and r.location_code = 'AG-S2'), 100, 'neither does a transfer in, an adjustment');
  perform tests.assert_eq((select count(*) from public.report_aging(v_w, v_a) r where r.sku = 'AG-MOVE'), 2::bigint, 'one row per location');
  perform tests.assert_eq((select r.days_since_movement from public.report_aging(v_w, v_a) r where r.sku = 'AG-RET'), 20, 'a return counts as inbound');
  perform tests.assert_eq((select count(*) from public.report_aging(v_w, v_a) r where r.sku = 'AG-GONE'), 0::bigint, 'products without stock are not listed');
  perform tests.assert_eq((select count(*) from public.report_aging(v_w, v_a) r where r.sku = 'AG-OTHER'), 0::bigint, 'the customer filter');
  perform tests.assert_eq((select count(*) from public.report_aging(v_w, v_a) r where r.sku = 'AG-WH2'), 0::bigint, 'the warehouse filter');
  perform tests.assert_eq((select count(*) from public.report_aging(v_w2, null) r where r.sku = 'AG-WH2'), 1::bigint, 'the other warehouse has it');
  perform tests.assert_eq((select count(*) from public.report_aging(v_w, null) r where r.sku = 'AG-OTHER'), 1::bigint, 'no customer filter lists every customer');
  -- oldest first
  perform tests.assert_eq((select r.sku from public.report_aging(v_w, v_a) r limit 1), 'AG-MOVE', 'sorted by age, oldest first (100 days)');

  -- the summary: 6 products at the boundaries + issue, move, ret
  perform tests.assert_eq((select count(*) from public.report_aging_summary(v_w, v_a)), 4::bigint, 'all four buckets are listed');
  perform tests.assert((select s.skus = 3 and s.units = 10 + 8 + 11 from public.report_aging_summary(v_w, v_a) s where s.bucket = '0-30'), 'bucket 0-30: AG-30, AG-ISSUE (8), AG-RET (11)');
  perform tests.assert((select s.skus = 2 and s.units = 20 from public.report_aging_summary(v_w, v_a) s where s.bucket = '31-60'), 'bucket 31-60');
  perform tests.assert((select s.skus = 2 and s.units = 20 from public.report_aging_summary(v_w, v_a) s where s.bucket = '61-90'), 'bucket 61-90');
  perform tests.assert((select s.skus = 2 and s.units = 10 + 11 and s.places = 3 from public.report_aging_summary(v_w, v_a) s where s.bucket = '90+'), 'bucket 90+: AG-91 and AG-MOVE (two places, 11 units)');
  perform tests.assert((select s.skus = 0 and s.units = 0 from public.report_aging_summary(v_w2, v_b) s where s.bucket = '90+'), 'an empty bucket has zeros');
  perform tests.logout();

  perform tests.login_as(v_cust);
  perform tests.assert_throws('select * from public.report_aging(null, null)', 'FORBIDDEN');
  perform tests.assert_throws('select * from public.report_aging_summary(null, null)', 'FORBIDDEN');
  perform tests.assert_throws('select * from public.report_expiring(30, null, null)', 'FORBIDDEN');
  perform tests.logout();
  perform tests.login_anon();
  perform tests.assert_throws('select * from public.report_aging(null, null)', 'permission denied for function report_aging');
  perform tests.assert_throws('select * from public.report_aging_summary(null, null)', 'permission denied for function report_aging_summary');
  perform tests.assert_throws('select * from public.report_expiring(30, null, null)', 'permission denied for function report_expiring');
  perform tests.assert_throws('select * from public.audit_log_tables()', 'permission denied for function audit_log_tables');
  perform tests.logout();

  -- ---- expiring --------------------------------------------------------------------------------------
  insert into public.lots (product_id, lot_no, expiry_date) values (v_e0, 'OLD', (now() at time zone 'Asia/Bangkok')::date - 3) returning id into v_lot_old;
  insert into public.lots (product_id, lot_no, expiry_date) values (v_e0, 'TODAY', (now() at time zone 'Asia/Bangkok')::date) returning id into v_lot_today;
  insert into public.lots (product_id, lot_no, expiry_date) values (v_e0, 'SOON', (now() at time zone 'Asia/Bangkok')::date + 10) returning id into v_lot_soon;
  insert into public.lots (product_id, lot_no, expiry_date) values (v_e0, 'LATE', (now() at time zone 'Asia/Bangkok')::date + 31) returning id into v_lot_late;
  insert into public.lots (product_id, lot_no, expiry_date) values (v_e0, 'EMPTY', (now() at time zone 'Asia/Bangkok')::date + 1) returning id into v_lot_none;
  perform tests.seed_movement(v_e0, v_s1, v_lot_old, 2);
  perform tests.seed_movement(v_e0, v_s2, v_lot_old, 3);
  perform tests.seed_movement(v_e0, v_s1, v_lot_today, 4);
  perform tests.seed_movement(v_e0, v_s1, v_lot_soon, 5);
  perform tests.seed_movement(v_e0, v_t1, v_lot_soon, 1);
  perform tests.seed_movement(v_e0, v_s1, v_lot_late, 6);
  perform tests.seed_movement(v_e0, v_s1, v_lot_none, 1);
  perform tests.seed_movement(v_e0, v_s1, v_lot_none, -1, 'issue');
  perform tests.set_tracking(v_pother, true, true, false);
  insert into public.lots (product_id, lot_no, expiry_date) values (v_pother, 'OTHER', (now() at time zone 'Asia/Bangkok')::date + 5) returning id into v_lot_other;
  perform tests.seed_movement(v_pother, v_s1, v_lot_other, 9);

  perform tests.login_as(v_staff);
  perform tests.assert_eq((select count(*) from public.report_expiring(30, v_w, v_a)), 3::bigint, 'expired, today and +10 are in; +31 and the empty lot are out');
  perform tests.assert_eq((select string_agg(r.lot_no, ',' order by r.expiry_date) from public.report_expiring(30, v_w, v_a) r), 'OLD,TODAY,SOON', 'oldest date first');
  perform tests.assert((select r.expired and r.days_left = -3 and r.on_hand = 5 and r.location_count = 2 from public.report_expiring(30, v_w, v_a) r where r.lot_no = 'OLD'), 'an expired lot is flagged; stock and places are added up');
  perform tests.assert((select not r.expired and r.days_left = 0 from public.report_expiring(30, v_w, v_a) r where r.lot_no = 'TODAY'), 'a lot that expires today is not expired yet');
  perform tests.assert((select r.on_hand = 5 and r.location_count = 1 from public.report_expiring(30, v_w, v_a) r where r.lot_no = 'SOON'), 'the warehouse filter leaves out the other warehouse');
  perform tests.assert((select r.on_hand = 6 and r.location_count = 2 from public.report_expiring(30, null, v_a) r where r.lot_no = 'SOON'), 'all warehouses');
  perform tests.assert_eq((select count(*) from public.report_expiring(40, v_w, v_a)), 4::bigint, 'a wider window includes +31');
  perform tests.assert_eq((select count(*) from public.report_expiring(30, v_w, v_b)), 1::bigint, 'the customer filter');
  perform tests.assert_eq((select count(*) from public.report_expiring(0, v_w, v_a)), 2::bigint, 'zero days = expired and today');
  perform tests.assert_throws('select * from public.report_expiring(-1, null, null)', 'VALIDATION_FAILED');
  perform tests.assert_throws('select * from public.report_expiring(3651, null, null)', 'VALIDATION_FAILED');
  perform tests.assert_throws('select * from public.report_expiring(null, null, null)', 'VALIDATION_FAILED');
  perform tests.logout();

  -- ---- the loss report includes the differences of approved counts ------------------------------------
  perform tests.seed_movement(v_pcount, v_s1, null, 10, 'receive', now(), null, null, null, 10);
  perform tests.login_as(v_staff);
  v_res := public.create_stock_count(v_w, jsonb_build_object('type', 'products', 'product_ids', jsonb_build_array(v_pcount)), true, null, gen_random_uuid());
  v_count := (v_res ->> 'id')::uuid;
  perform public.submit_count_line(v_count, v_pcount, v_s1, null, 7, gen_random_uuid());
  perform public.submit_stock_count(v_count, gen_random_uuid(), true);
  perform tests.logout();
  perform tests.login_as(v_admin, 'aal2');
  perform public.approve_stock_count(v_count, gen_random_uuid());
  perform tests.logout();
  perform tests.login_as(v_staff);
  perform tests.assert((select r.qty_ea = 3 and r.value_thb = 30.00 and r.reason = 'count_mismatch'
                          from public.report_loss_value(v_a, current_date - 1, current_date + 1) r where r.row_kind = 'row' and r.sku = 'AG-COUNT'),
    'an approved count appears as count_mismatch: 3 units, 30.00 THB');
  perform tests.assert((select r.qty_ea = 3 and r.value_thb = 30.00 from public.report_loss_value(v_a, current_date - 1, current_date + 1) r where r.row_kind = 'total'),
    'and in the total');
  perform tests.logout();

  -- ---- the audit viewer's table list --------------------------------------------------------------------
  perform tests.login_as(v_staff);
  perform tests.assert_throws('select * from public.audit_log_tables()', 'FORBIDDEN');
  perform tests.logout();
  perform tests.login_as(v_admin, 'aal1');
  perform tests.assert_throws('select * from public.audit_log_tables()', 'FORBIDDEN');
  perform tests.logout();
  perform tests.login_as(v_admin, 'aal2');
  perform tests.assert((select count(*) > 0 and bool_or(t.table_name = 'customers') and bool_or(t.table_name = 'stock_counts') from public.audit_log_tables() t), 'the audited tables are listed');
  perform tests.logout();
  perform tests.login_as(v_cust);
  perform tests.assert_throws('select * from public.audit_log_tables()', 'FORBIDDEN');
  perform tests.logout();

  perform tests.assert_ledger_consistent();
end;
$$;
