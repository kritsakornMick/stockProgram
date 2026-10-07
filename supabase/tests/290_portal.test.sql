-- Phase 3 / A5: brand-owner portal functions. A customer sees only its own data; staff, admin,
-- anon, inactive customers and users without a profile are refused.

do $$
declare
  v_today date := (now() at time zone 'Asia/Bangkok')::date;
  v_a uuid := tests.make_customer();
  v_b uuid := tests.make_customer();
  v_w uuid := tests.make_warehouse();
  v_s1 uuid := tests.make_location(v_w, 'PT-S1');
  v_s2 uuid := tests.make_location(v_w, 'PT-S2');
  v_dmg uuid := tests.special_location(v_w, 'damaged');
  v_pa uuid := tests.make_product(v_a, 'PORTAL-A1');
  v_pa2 uuid := tests.make_product(v_a, 'PORTAL-A2');
  v_pb uuid := tests.make_product(v_b, 'PORTAL-B1');
  v_lot_exp uuid;
  v_lot_soon uuid;
  v_lot_ok uuid;
  v_lot_b uuid;
  v_staff uuid := tests.create_user('staff');
  v_admin uuid := tests.create_user('admin');
  v_ua uuid := tests.create_user('customer', v_a);
  v_ub uuid := tests.create_user('customer', v_b);
  v_ua_off uuid := tests.create_user('customer', v_a);
  v_noprofile uuid := gen_random_uuid();
  v_ra uuid;
  v_rb uuid;
  v_ia uuid;
  v_ib uuid;
  v_k record;
  v_cursor text;
begin
  perform tests.set_tracking(v_pa, true, true, false);
  perform tests.set_tracking(v_pa2, false, false, false);
  perform tests.set_tracking(v_pb, true, true, false);
  perform tests.add_pack(v_pa2, 'CS', 24);
  insert into public.lots (product_id, lot_no, expiry_date) values (v_pa, 'L-EXP', v_today - 3) returning id into v_lot_exp;
  insert into public.lots (product_id, lot_no, expiry_date) values (v_pa, 'L-SOON', v_today + 12) returning id into v_lot_soon;
  insert into public.lots (product_id, lot_no, expiry_date) values (v_pa, 'L-OK', v_today + 300) returning id into v_lot_ok;
  insert into public.lots (product_id, lot_no, expiry_date) values (v_pb, 'L-B', v_today + 5) returning id into v_lot_b;

  -- stock of A: expired 5, near 10 (6 + 4 in two locations), ok 20, 2 damaged of the near lot,
  -- a pack product with 53 EA = 2 CS + 5 EA
  perform tests.seed_movement(v_pa, v_s1, v_lot_exp, 5, 'receive', now() - interval '20 days');
  perform tests.seed_movement(v_pa, v_s1, v_lot_soon, 6, 'receive', now() - interval '20 days');
  perform tests.seed_movement(v_pa, v_s2, v_lot_soon, 4, 'receive', now() - interval '20 days');
  perform tests.seed_movement(v_pa, v_dmg, v_lot_soon, 2, 'receive', now() - interval '20 days');
  perform tests.seed_movement(v_pa, v_s1, v_lot_ok, 20, 'receive', now() - interval '20 days');
  perform tests.seed_movement(v_pa2, v_s1, null, 53, 'receive', now() - interval '20 days');
  -- stock of B (must never show for A)
  perform tests.seed_movement(v_pb, v_s1, v_lot_b, 999, 'receive', now() - interval '20 days');

  -- documents and movements this week
  insert into public.inbound_receipts (receipt_no, customer_id, warehouse_id, supplier_invoice_no, activity_ref, received_date, created_by)
  values ('GR-PT-A1', v_a, v_w, 'INV-A-1', 'Pet Expo', v_today, v_staff) returning id into v_ra;
  insert into public.inbound_receipts (receipt_no, customer_id, warehouse_id, supplier_invoice_no, received_date, created_by)
  values ('GR-PT-B1', v_b, v_w, 'INV-B-1', v_today, v_staff) returning id into v_rb;
  insert into public.outbound_issues (issue_no, customer_id, warehouse_id, delivery_doc_no, delivered_date, activity_ref, created_by)
  values ('GI-PT-A1', v_a, v_w, 'DO-A-1', v_today, 'Pet Expo', v_staff) returning id into v_ia;
  insert into public.outbound_issues (issue_no, customer_id, warehouse_id, delivery_doc_no, delivered_date, created_by)
  values ('GI-PT-B1', v_b, v_w, 'DO-B-1', v_today, v_staff) returning id into v_ib;
  perform tests.seed_movement(v_pa2, v_s1, null, 30, 'receive', now(), 'inbound_receipt', v_ra, v_staff);
  perform tests.seed_movement(v_pa2, v_s1, null, -7, 'issue', now(), 'outbound_issue', v_ia, v_staff);
  perform tests.seed_movement(v_pb, v_s1, v_lot_b, 50, 'receive', now(), 'inbound_receipt', v_rb, v_staff);
  perform tests.seed_movement(v_pb, v_s1, v_lot_b, -40, 'issue', now(), 'outbound_issue', v_ib, v_staff);
  -- A now has pa2 = 53 + 30 - 7 = 76 EA

  -- portal_kpis ------------------------------------------------------------------------------------------
  perform tests.login_as(v_ua);
  select * into v_k from public.portal_kpis();
  -- on hand (damaged excluded): 5 + 6 + 4 + 20 + 76 = 111
  perform tests.assert_eq(v_k.total_ea_on_hand, 111::bigint, 'total EA on hand, without the damaged location, only A');
  perform tests.assert_eq(v_k.skus_with_stock, 2::bigint, 'SKUs with stock');
  perform tests.assert_eq(v_k.lots_near_bbd, 1::bigint, 'one lot within 30 days (two locations count once)');
  perform tests.assert_eq(v_k.expired_lots, 1::bigint, 'one expired lot');
  perform tests.assert_eq(v_k.received_week_ea, 30::bigint, 'received this week (B is not mixed in)');
  perform tests.assert_eq(v_k.issued_week_ea, 7::bigint, 'issued this week');
  perform tests.assert_eq(v_k.open_documents, 2::bigint, 'one open receipt and one open issue');
  perform tests.logout();

  perform tests.login_as(v_ub);
  select * into v_k from public.portal_kpis();
  perform tests.assert_eq(v_k.total_ea_on_hand, 999 + 50 - 40::bigint, 'customer B sees only B');
  perform tests.assert_eq(v_k.received_week_ea, 50::bigint, 'B received');
  perform tests.logout();

  -- portal_stock ---------------------------------------------------------------------------------------------
  perform tests.login_as(v_ua);
  perform tests.assert_eq(
    (select jsonb_agg(jsonb_build_array(s.material_code, s.lot_no, s.qty_ea, s.qty_damaged_ea, s.pack_display) order by s.sort_key collate "C")
       from public.portal_stock() s),
    '[["PORTAL-A1", "L-EXP", 5, 0, "5 EA"], ["PORTAL-A1", "L-SOON", 10, 2, "10 EA"], ["PORTAL-A1", "L-OK", 20, 0, "20 EA"], ["PORTAL-A2", null, 76, 0, "3 CS + 4 EA"]]'::jsonb,
    'A sees its own rows only, by material code and lot, earliest BBD first, with the pack display');
  perform tests.assert_eq(
    (select s.days_left from public.portal_stock() s where s.lot_no = 'L-SOON'), 12, 'days left');
  perform tests.assert_eq(
    (select s.days_left from public.portal_stock() s where s.lot_no = 'L-EXP'), -3, 'negative days left for an expired lot');
  perform tests.assert_eq((select count(*) from public.portal_stock('PORTAL-A2')), 1::bigint, 'search by material code');
  perform tests.assert_eq((select count(*) from public.portal_stock('portal-b')), 0::bigint, 'search never reaches B');
  perform tests.assert_eq((select count(*) from public.portal_stock('100%')), 0::bigint, 'wildcards are escaped');
  -- keyset paging
  perform tests.assert_eq((select count(*) from public.portal_stock(null, null, 2)), 2::bigint, 'page size');
  select s.sort_key into v_cursor from public.portal_stock(null, null, 2) s order by s.sort_key collate "C" desc limit 1;
  perform tests.assert_eq((select count(*) from public.portal_stock(null, v_cursor, 2)), 2::bigint, 'second page');
  perform tests.assert_eq((select count(*) from public.portal_stock(null, 'zzzz', 2)), 0::bigint, 'past the end');
  perform tests.assert_throws('select * from public.portal_stock(null, null, 0)', 'VALIDATION_FAILED');
  perform tests.assert_throws('select * from public.portal_stock(null, null, 201)', 'VALIDATION_FAILED');
  perform tests.logout();

  -- portal_documents ----------------------------------------------------------------------------------------
  perform tests.login_as(v_ua);
  perform tests.assert_eq(
    (select jsonb_agg(jsonb_build_array(d.doc_no, d.doc_type, d.reference_no, d.activity, d.total_ea, d.status) order by d.doc_no)
       from public.portal_documents(v_today - 7, v_today) d),
    '[["GI-PT-A1", "issue", "DO-A-1", "Pet Expo", 7, "open"], ["GR-PT-A1", "receive", "INV-A-1", "Pet Expo", 30, "open"]]'::jsonb,
    'A sees its own receipt and issue with totals');
  perform tests.assert_eq((select count(*) from public.portal_documents(v_today - 7, v_today, 'receive')), 1::bigint, 'receipts only');
  perform tests.assert_eq((select count(*) from public.portal_documents(v_today - 7, v_today, 'issue')), 1::bigint, 'issues only');
  perform tests.assert_eq((select count(*) from public.portal_documents(v_today - 30, v_today - 20)), 0::bigint, 'outside the range');
  perform tests.assert_eq((select count(*) from public.portal_documents(v_today - 7, v_today, 'all', null, 1)), 1::bigint, 'page size');
  select d.sort_key into v_cursor from public.portal_documents(v_today - 7, v_today, 'all', null, 1) d;
  perform tests.assert_eq((select count(*) from public.portal_documents(v_today - 7, v_today, 'all', v_cursor, 1)), 1::bigint, 'second page has the other document');
  perform tests.assert_eq((select count(*) from public.portal_documents(v_today - 7, v_today, 'all', v_cursor, 50)), 1::bigint, 'newest first, the cursor skips what was shown');
  perform tests.assert_throws(format('select * from public.portal_documents(%L, %L, ''bogus'')', v_today - 7, v_today), 'VALIDATION_FAILED');
  perform tests.assert_throws(format('select * from public.portal_documents(%L, %L)', v_today, v_today - 7), 'VALIDATION_FAILED');
  perform tests.assert_throws(format('select * from public.portal_documents(%L, %L)', v_today - 400, v_today), 'RANGE_TOO_LARGE');
  perform tests.logout();

  -- portal_client_movements ---------------------------------------------------------------------------------
  perform tests.login_as(v_ua);
  perform tests.assert_eq(
    (select jsonb_agg(jsonb_build_array(m.doc_type, m.material_code, m.qty_ea, m.invoice_no, m.delivery_doc_no, m.location_code, m.actor_name) order by m.doc_type)
       from public.portal_client_movements(v_today - 7, v_today) m),
    '[["issue", "PORTAL-A2", -7, null, "DO-A-1", null, null], ["receive", "PORTAL-A2", 30, "INV-A-1", null, null, null]]'::jsonb,
    'A gets the client movement rows of its own customer; locations and staff names are blank');
  perform tests.assert_eq((select count(*) from public.portal_client_movements(v_today - 7, v_today, 'zzz')), 0::bigint, 'activity filter');
  perform tests.assert_eq((select count(*) from public.portal_client_movements(v_today - 7, v_today, 'Pet Expo')), 2::bigint, 'activity filter matches');
  perform tests.assert_throws(format('select * from public.portal_client_movements(%L, %L)', v_today, v_today - 1), 'VALIDATION_FAILED');
  perform tests.assert_throws(format('select * from public.portal_client_movements(%L, %L)', v_today - 400, v_today), 'RANGE_TOO_LARGE');
  perform tests.logout();
  -- the same rows as the staff report (the logic is shared)
  perform tests.login_as(v_staff);
  perform tests.assert_eq(
    (select count(*) from public.report_client_movements(v_a, v_today - 7, v_today)), 2::bigint, 'the staff report still returns the same rows');
  perform tests.logout();

  -- nobody else gets in --------------------------------------------------------------------------------------
  perform tests.login_as(v_staff);
  perform tests.assert_throws('select * from public.portal_kpis()', 'FORBIDDEN');
  perform tests.assert_throws('select * from public.portal_stock()', 'FORBIDDEN');
  perform tests.assert_throws(format('select * from public.portal_documents(%L, %L)', v_today - 7, v_today), 'FORBIDDEN');
  perform tests.assert_throws(format('select * from public.portal_client_movements(%L, %L)', v_today - 7, v_today), 'FORBIDDEN');
  perform tests.logout();
  perform tests.login_as(v_admin, 'aal2');
  perform tests.assert_throws('select * from public.portal_kpis()', 'FORBIDDEN');
  perform tests.assert_throws('select * from public.portal_stock()', 'FORBIDDEN');
  perform tests.logout();

  -- a user with no profile at all
  perform tests.login_as(v_noprofile);
  perform tests.assert_throws('select * from public.portal_kpis()', 'FORBIDDEN');
  perform tests.assert_throws('select * from public.portal_stock()', 'FORBIDDEN');
  perform tests.logout();

  -- an inactive customer user, then an inactive customer (all of its users)
  update public.profiles set is_active = false where id = v_ua_off;
  perform tests.login_as(v_ua_off);
  perform tests.assert_throws('select * from public.portal_kpis()', 'FORBIDDEN');
  perform tests.logout();
  update public.customers set is_active = false where id = v_a;
  perform tests.login_as(v_ua);
  perform tests.assert_throws('select * from public.portal_kpis()', 'FORBIDDEN');
  perform tests.assert_throws('select * from public.portal_stock()', 'FORBIDDEN');
  perform tests.assert_throws(format('select * from public.portal_documents(%L, %L)', v_today - 7, v_today), 'FORBIDDEN');
  perform tests.assert_throws(format('select * from public.portal_client_movements(%L, %L)', v_today - 7, v_today), 'FORBIDDEN');
  perform tests.logout();
  update public.customers set is_active = true where id = v_a;

  -- anon cannot even call them
  perform tests.login_anon();
  perform tests.assert_throws('select * from public.portal_kpis()', 'permission denied for function portal_kpis');
  perform tests.assert_throws('select * from public.portal_stock()', 'permission denied for function portal_stock');
  perform tests.assert_throws(format('select * from public.portal_documents(%L, %L)', v_today - 7, v_today), 'permission denied for function portal_documents');
  perform tests.assert_throws(format('select * from public.portal_client_movements(%L, %L)', v_today - 7, v_today), 'permission denied for function portal_client_movements');
  perform tests.logout();

  -- the internal helpers are not callable by clients
  perform tests.login_as(v_ua);
  perform tests.assert_throws('select private.portal_customer()', 'permission denied for function portal_customer');
  perform tests.logout();
end;
$$;
