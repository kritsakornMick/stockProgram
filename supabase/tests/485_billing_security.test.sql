-- Phase 5 / C: who may see and do what in billing. The RLS matrix of the five billing tables, the
-- authorization of every billing function, and the dashboard list.

do $$
declare
  v_m1 date := (date_trunc('month', now() at time zone 'Asia/Bangkok') - interval '1 month')::date;
  v_m2 date := (date_trunc('month', now() at time zone 'Asia/Bangkok') - interval '2 months')::date;
  v_m3 date := (date_trunc('month', now() at time zone 'Asia/Bangkok') - interval '3 months')::date;
  v_a uuid := tests.make_customer();
  v_b uuid := tests.make_customer();
  v_c uuid := tests.make_customer();
  v_w uuid := tests.make_warehouse();
  v_s1 uuid := tests.make_location(v_w, 'BS-S1');
  v_p uuid := tests.make_product(v_a, 'BS-P');
  v_staff uuid := tests.create_user('staff');
  v_admin uuid := tests.create_user('admin');
  v_cust_a uuid;
  v_cust_b uuid;
  v_fa uuid;
  v_da uuid;
  v_va uuid;
  v_fb uuid;
  v_dc uuid;
  v_adj uuid;
  v_card uuid;
  v_res jsonb;
  v_count uuid;
  v_table text;
  v_n bigint;
begin
  v_cust_a := tests.create_user('customer', v_a);
  v_cust_b := tests.create_user('customer', v_b);
  perform tests.set_tracking(v_p, false, false, false);
  perform tests.seed_movement(v_p, v_s1, null, 10, 'receive', ((v_m1 + 2)::timestamp + interval '9 hours') at time zone 'Asia/Bangkok');

  -- A: a finalized invoice (last month), a draft (two months ago) and a voided one (three months ago)
  perform tests.login_as(v_admin, 'aal2');
  v_fa := (public.generate_invoice_draft(v_a, v_m1, gen_random_uuid()) ->> 'id')::uuid;
  perform public.finalize_invoice(v_fa, gen_random_uuid());
  v_da := (public.generate_invoice_draft(v_a, v_m2, gen_random_uuid()) ->> 'id')::uuid;
  v_adj := (public.add_invoice_adjustment(v_da, 'ค่าฉลาก', 2, 5, 'ฉลากพิเศษตามคำขอ', gen_random_uuid()) ->> 'id')::uuid;
  v_va := (public.generate_invoice_draft(v_a, v_m3, gen_random_uuid()) ->> 'id')::uuid;
  perform public.finalize_invoice(v_va, gen_random_uuid());
  perform public.void_invoice(v_va, 'ออกผิดเดือนทดสอบ', gen_random_uuid());
  -- B: one finalized invoice
  v_fb := (public.generate_invoice_draft(v_b, v_m1, gen_random_uuid()) ->> 'id')::uuid;
  perform public.finalize_invoice(v_fb, gen_random_uuid());
  perform tests.logout();
  select id into v_card from public.rate_cards where customer_id = v_a;

  -- ---- admin with a verified second step sees everything -----------------------------------------------
  perform tests.login_as(v_admin, 'aal2');
  perform tests.assert_eq((select count(*) from public.invoices where customer_id in (v_a, v_b)), 4::bigint, 'admin aal2 sees all four invoices');
  perform tests.assert((select count(*) > 0 from public.invoice_lines where invoice_id = v_da), 'and their lines');
  perform tests.assert_eq((select count(*) from public.invoice_adjustments where invoice_id = v_da), 1::bigint, 'and the manual charges');
  perform tests.assert_eq((select count(*) from public.rate_cards where customer_id in (v_a, v_b)), 2::bigint, 'and the rate cards');
  perform tests.assert((select count(*) > 0 from public.rate_card_lines where rate_card_id = v_card), 'and their lines');
  perform tests.logout();

  -- ---- an admin who has not passed the second step sees nothing --------------------------------------------
  perform tests.login_as(v_admin, 'aal1');
  foreach v_table in array array['invoices', 'invoice_lines', 'invoice_adjustments', 'rate_cards', 'rate_card_lines'] loop
    execute format('select count(*) from public.%I', v_table) into v_n;
    perform tests.assert_eq(v_n, 0::bigint, 'admin aal1 sees no rows of ' || v_table);
  end loop;
  perform tests.logout();

  -- ---- staff see nothing ----------------------------------------------------------------------------------------
  perform tests.login_as(v_staff);
  foreach v_table in array array['invoices', 'invoice_lines', 'invoice_adjustments', 'rate_cards', 'rate_card_lines'] loop
    execute format('select count(*) from public.%I', v_table) into v_n;
    perform tests.assert_eq(v_n, 0::bigint, 'staff see no rows of ' || v_table);
  end loop;
  perform tests.logout();

  -- ---- a customer sees only its own FINALIZED invoices and their lines ----------------------------------------
  perform tests.login_as(v_cust_a);
  perform tests.assert_eq((select count(*) from public.invoices), 1::bigint, 'customer A sees one invoice');
  perform tests.assert_eq((select id from public.invoices), v_fa, 'the finalized one of last month');
  perform tests.assert((select invoice_no is not null and status = 'finalized' and total > 0 from public.invoices), 'with its number and total');
  perform tests.assert_eq((select count(*) from public.invoice_lines), (select count(*) from public.invoice_lines where invoice_id = v_fa), 'only the lines of that invoice');
  perform tests.assert((select count(*) > 0 from public.invoice_lines), 'and it has lines');
  perform tests.assert_eq((select count(*) from public.invoices where id = v_da), 0::bigint, 'A cannot see its own draft');
  perform tests.assert_eq((select count(*) from public.invoices where id = v_va), 0::bigint, 'nor its voided invoice');
  perform tests.assert_eq((select count(*) from public.invoice_lines where invoice_id = v_da), 0::bigint, 'nor the lines of the draft');
  perform tests.assert_eq((select count(*) from public.invoices where id = v_fb), 0::bigint, 'nor the invoice of customer B');
  perform tests.assert_eq((select count(*) from public.invoice_lines where invoice_id = v_fb), 0::bigint, 'nor its lines');
  perform tests.assert_eq((select count(*) from public.invoice_adjustments), 0::bigint, 'no manual-charge rows');
  perform tests.assert_eq((select count(*) from public.rate_cards), 0::bigint, 'no rate cards');
  perform tests.assert_eq((select count(*) from public.rate_card_lines), 0::bigint, 'no rate card lines');
  perform tests.logout();
  perform tests.login_as(v_cust_b);
  perform tests.assert_eq((select count(*) from public.invoices), 1::bigint, 'customer B sees one invoice');
  perform tests.assert_eq((select id from public.invoices), v_fb, 'its own');
  perform tests.assert_eq((select count(*) from public.invoices where customer_id = v_a), 0::bigint, 'nothing of A');
  perform tests.assert_eq((select count(*) from public.invoice_lines where invoice_id = v_fa), 0::bigint, 'none of the lines of A');
  perform tests.logout();

  -- ---- anonymous visitors ------------------------------------------------------------------------------------------
  perform tests.login_anon();
  foreach v_table in array array['invoices', 'invoice_lines', 'invoice_adjustments', 'rate_cards', 'rate_card_lines'] loop
    perform tests.assert_throws(format('select count(*) from public.%I', v_table), 'permission denied for table ' || v_table);
  end loop;
  perform tests.logout();

  -- ---- nobody writes directly ---------------------------------------------------------------------------------------
  perform tests.login_as(v_admin, 'aal2');
  perform tests.assert_write_blocked(format($q$update public.invoices set subtotal = 1 where id = %L$q$, v_da), 'admin update invoices');
  perform tests.assert_write_blocked(format($q$insert into public.invoices (customer_id, period_month, vat_rate, generated_by) values (%L, %L, 7, %L)$q$, v_a, v_m2 - interval '1 month', v_admin), 'admin insert invoices');
  perform tests.assert_write_blocked('delete from public.invoices', 'admin delete invoices');
  perform tests.assert_write_blocked('update public.invoice_lines set amount = 1', 'admin update invoice_lines');
  perform tests.assert_write_blocked('delete from public.invoice_lines', 'admin delete invoice_lines');
  perform tests.assert_write_blocked('update public.invoice_adjustments set quantity = 9', 'admin update invoice_adjustments');
  perform tests.assert_write_blocked('delete from public.invoice_adjustments', 'admin delete invoice_adjustments');
  perform tests.assert_write_blocked('update public.rate_cards set is_sample = true', 'admin update rate_cards');
  perform tests.assert_write_blocked('delete from public.rate_cards', 'admin delete rate_cards');
  perform tests.assert_write_blocked('update public.rate_card_lines set unit_price = 0', 'admin update rate_card_lines');
  perform tests.assert_write_blocked('delete from public.rate_card_lines', 'admin delete rate_card_lines');
  perform tests.logout();
  perform tests.login_as(v_staff);
  perform tests.assert_write_blocked('update public.invoices set subtotal = 1', 'staff update invoices');
  perform tests.assert_write_blocked('delete from public.invoices', 'staff delete invoices');
  perform tests.assert_write_blocked('update public.rate_cards set is_sample = true', 'staff update rate_cards');
  perform tests.assert_write_blocked('delete from public.rate_card_lines', 'staff delete rate_card_lines');
  perform tests.logout();
  perform tests.login_as(v_cust_a);
  perform tests.assert_write_blocked('update public.invoices set total = 0', 'customer update invoices');
  perform tests.assert_write_blocked('delete from public.invoices', 'customer delete invoices');
  perform tests.assert_write_blocked('update public.invoice_lines set amount = 0', 'customer update invoice_lines');
  perform tests.assert_write_blocked('delete from public.invoice_lines', 'customer delete invoice_lines');
  perform tests.assert_write_blocked(format($q$insert into public.invoices (customer_id, period_month, vat_rate, generated_by) values (%L, %L, 7, %L)$q$, v_a, v_m2 - interval '2 months', v_cust_a), 'customer insert invoices');
  perform tests.assert_write_blocked('update public.rate_cards set is_sample = true', 'customer update rate_cards');
  perform tests.logout();
  perform tests.login_anon();
  perform tests.assert_write_blocked('delete from public.invoices', 'anon delete invoices');
  perform tests.assert_write_blocked('delete from public.rate_cards', 'anon delete rate_cards');
  perform tests.logout();

  -- ---- every billing function refuses everybody but a verified admin ---------------------------------------------------
  perform tests.login_as(v_staff);
  perform tests.assert_throws(format('select public.generate_invoice_draft(%L, %L, gen_random_uuid())', v_a, v_m1), 'FORBIDDEN');
  perform tests.assert_throws(format('select public.finalize_invoice(%L, gen_random_uuid())', v_da), 'FORBIDDEN');
  perform tests.assert_throws(format($q$select public.void_invoice(%L, 'ไม่มีสิทธิ์ยกเลิก', gen_random_uuid())$q$, v_fa), 'FORBIDDEN');
  perform tests.assert_throws(format($q$select public.add_invoice_adjustment(%L, 'x', 1, 1, 'ไม่มีสิทธิ์เพิ่ม', gen_random_uuid())$q$, v_da), 'FORBIDDEN');
  perform tests.assert_throws(format('select public.remove_invoice_adjustment(%L, gen_random_uuid())', v_adj), 'FORBIDDEN');
  perform tests.assert_throws(format($q$select public.save_rate_card(%L, date '2026-05-01', '[]'::jsonb, null, gen_random_uuid())$q$, v_a), 'FORBIDDEN');
  perform tests.logout();
  perform tests.login_as(v_admin, 'aal1');
  perform tests.assert_throws(format('select public.generate_invoice_draft(%L, %L, gen_random_uuid())', v_a, v_m1), 'FORBIDDEN');
  perform tests.assert_throws(format('select public.finalize_invoice(%L, gen_random_uuid())', v_da), 'FORBIDDEN');
  perform tests.assert_throws(format($q$select public.void_invoice(%L, 'ยังไม่ยืนยันสองขั้น', gen_random_uuid())$q$, v_fa), 'FORBIDDEN');
  perform tests.assert_throws(format($q$select public.add_invoice_adjustment(%L, 'x', 1, 1, 'ยังไม่ยืนยันสองขั้น', gen_random_uuid())$q$, v_da), 'FORBIDDEN');
  perform tests.assert_throws(format('select public.remove_invoice_adjustment(%L, gen_random_uuid())', v_adj), 'FORBIDDEN');
  perform tests.assert_throws(format($q$select public.save_rate_card(%L, date '2026-05-01', '[]'::jsonb, null, gen_random_uuid())$q$, v_a), 'FORBIDDEN');
  perform tests.logout();
  perform tests.login_as(v_cust_a);
  perform tests.assert_throws(format('select public.generate_invoice_draft(%L, %L, gen_random_uuid())', v_a, v_m1), 'FORBIDDEN');
  perform tests.assert_throws(format('select public.finalize_invoice(%L, gen_random_uuid())', v_da), 'FORBIDDEN');
  perform tests.assert_throws(format($q$select public.void_invoice(%L, 'ลูกค้ายกเลิกเอง', gen_random_uuid())$q$, v_fa), 'FORBIDDEN');
  perform tests.assert_throws(format($q$select public.add_invoice_adjustment(%L, 'x', 1, 1, 'ลูกค้าเพิ่มเอง', gen_random_uuid())$q$, v_da), 'FORBIDDEN');
  perform tests.assert_throws(format('select public.remove_invoice_adjustment(%L, gen_random_uuid())', v_adj), 'FORBIDDEN');
  perform tests.assert_throws(format($q$select public.save_rate_card(%L, date '2026-05-01', '[]'::jsonb, null, gen_random_uuid())$q$, v_a), 'FORBIDDEN');
  perform tests.assert_throws('select * from public.dashboard_billing_actions()', 'FORBIDDEN');
  perform tests.logout();
  perform tests.login_anon();
  perform tests.assert_throws(format('select public.generate_invoice_draft(%L, %L, gen_random_uuid())', v_a, v_m1), 'permission denied for function generate_invoice_draft');
  perform tests.assert_throws(format('select public.finalize_invoice(%L, gen_random_uuid())', v_da), 'permission denied for function finalize_invoice');
  perform tests.assert_throws(format($q$select public.void_invoice(%L, 'ผู้เยี่ยมชม', gen_random_uuid())$q$, v_fa), 'permission denied for function void_invoice');
  perform tests.assert_throws(format($q$select public.add_invoice_adjustment(%L, 'x', 1, 1, 'ผู้เยี่ยมชม', gen_random_uuid())$q$, v_da), 'permission denied for function add_invoice_adjustment');
  perform tests.assert_throws(format('select public.remove_invoice_adjustment(%L, gen_random_uuid())', v_adj), 'permission denied for function remove_invoice_adjustment');
  perform tests.assert_throws(format($q$select public.save_rate_card(%L, date '2026-05-01', '[]'::jsonb, null, gen_random_uuid())$q$, v_a), 'permission denied for function save_rate_card');
  perform tests.assert_throws('select * from public.dashboard_billing_actions()', 'permission denied for function dashboard_billing_actions');
  perform tests.logout();
  -- the internal functions cannot be called by a client at all
  perform tests.login_as(v_admin, 'aal2');
  perform tests.assert_throws(format('select * from private.compute_invoice_lines(%L, %L)', v_a, v_m1), 'permission denied for function compute_invoice_lines');
  perform tests.assert_throws(format('select private.rebuild_invoice(%L)', v_da), 'permission denied for function rebuild_invoice');
  perform tests.assert_throws(format('select private.next_invoice_no(%L)', v_m1), 'permission denied for function next_invoice_no');
  perform tests.assert_throws(format('select private.create_sample_rate_card(%L)', v_a), 'permission denied for function create_sample_rate_card');
  perform tests.logout();

  -- ---- save_rate_card: validation ---------------------------------------------------------------------------------
  perform tests.login_as(v_admin, 'aal2');
  perform tests.assert_throws(format($q$select public.save_rate_card(%L, date '2026-05-01', '[{"activity":"bogus","unit_price":"1"}]'::jsonb, null, gen_random_uuid())$q$, v_b), 'VALIDATION_FAILED');
  perform tests.assert_throws(format($q$select public.save_rate_card(%L, date '2026-05-01', '[{"activity":"receive_unit","unit_price":"1"},{"activity":"receive_unit","unit_price":"2"}]'::jsonb, null, gen_random_uuid())$q$, v_b), 'VALIDATION_FAILED');
  perform tests.assert_throws(format($q$select public.save_rate_card(%L, date '2026-05-01', '[{"activity":"receive_unit","unit_price":"-1"}]'::jsonb, null, gen_random_uuid())$q$, v_b), 'VALIDATION_FAILED');
  perform tests.assert_throws(format($q$select public.save_rate_card(%L, date '2026-05-01', '[{"activity":"receive_unit","unit_price":"1.23456"}]'::jsonb, null, gen_random_uuid())$q$, v_b), 'VALIDATION_FAILED');
  perform tests.assert_throws(format($q$select public.save_rate_card(%L, date '2026-05-01', '[{"activity":"receive_unit"}]'::jsonb, null, gen_random_uuid())$q$, v_b), 'VALIDATION_FAILED');
  perform tests.assert_throws(format($q$select public.save_rate_card(%L, date '2026-05-01', '"x"'::jsonb, null, gen_random_uuid())$q$, v_b), 'VALIDATION_FAILED');
  perform tests.assert_throws(format($q$select public.save_rate_card(%L, null, '[]'::jsonb, null, gen_random_uuid())$q$, v_b), 'VALIDATION_FAILED');
  perform tests.assert_throws(format($q$select public.save_rate_card(%L, date '1999-01-01', '[]'::jsonb, null, gen_random_uuid())$q$, v_b), 'VALIDATION_FAILED');
  perform tests.assert_throws(format($q$select public.save_rate_card(%L, current_date + 1000, '[]'::jsonb, null, gen_random_uuid())$q$, v_b), 'VALIDATION_FAILED');
  perform tests.assert_throws($q$select public.save_rate_card(gen_random_uuid(), date '2026-05-01', '[]'::jsonb, null, gen_random_uuid())$q$, 'NOT_FOUND');
  perform tests.logout();

  -- ---- the dashboard list ---------------------------------------------------------------------------------------------
  perform tests.login_as(v_staff);
  v_res := public.create_stock_count(v_w, '{"type":"all"}', true, null, gen_random_uuid());
  v_count := (v_res ->> 'id')::uuid;
  perform public.submit_count_line(v_count, v_p, v_s1, null, 10, gen_random_uuid());
  perform public.submit_stock_count(v_count, gen_random_uuid(), true);
  perform tests.assert_eq((select count(*) from public.dashboard_billing_actions() where kind = 'count_approval' and ref_id = v_count), 1::bigint, 'staff see the count waiting for approval');
  perform tests.assert_eq((select count(*) from public.dashboard_billing_actions() where kind = 'invoice_draft'), 0::bigint, 'staff do not see invoice drafts');
  perform tests.logout();
  perform tests.login_as(v_admin, 'aal2');
  perform tests.assert_eq((select count(*) from public.dashboard_billing_actions() where kind = 'count_approval' and ref_id = v_count), 1::bigint, 'an admin sees the count too');
  -- a draft for last month is listed for an admin; a draft of an older month is not
  v_dc := (public.generate_invoice_draft(v_c, v_m1, gen_random_uuid()) ->> 'id')::uuid;
  perform tests.assert((select a.label = to_char(v_m1, 'YYYY-MM') and a.customer_code is not null
                          from public.dashboard_billing_actions() a where a.kind = 'invoice_draft' and a.ref_id = v_dc), 'the draft of last month is on the admin list');
  perform tests.assert_eq((select count(*) from public.dashboard_billing_actions() where kind = 'invoice_draft' and ref_id = v_da), 0::bigint, 'the draft of two months ago is not');
  perform tests.logout();
  perform tests.login_as(v_staff);
  perform tests.assert_eq((select count(*) from public.dashboard_billing_actions() where kind = 'invoice_draft'), 0::bigint, 'staff still see no invoice drafts');
  perform tests.logout();
  perform tests.assert_ledger_consistent();
end;
$$;
