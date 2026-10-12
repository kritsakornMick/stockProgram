-- Phase 5 / C: rate cards, invoice computation from the ledger and the orders, a mid-month rate
-- change, the monthly minimum, rounding, manual charges, finalize / void / regenerate and the
-- invoice numbers.

create function tests.bkk(p_day date, p_hour integer)
returns timestamptz
language sql
as $$
  select (p_day::timestamp + p_hour * interval '1 hour') at time zone 'Asia/Bangkok';
$$;

-- Moves the rows of a shipped order to a past moment (the ledger is immutable, so the triggers are
-- switched off for these updates only).
create function tests.backdate_order(p_order uuid, p_shipped_at timestamptz)
returns void
language plpgsql
as $$
begin
  set local session_replication_role = replica;
  update public.orders
     set created_at = p_shipped_at - interval '3 hours',
         picking_started_at = p_shipped_at - interval '2 hours',
         packed_at = p_shipped_at - interval '1 hour',
         shipped_at = p_shipped_at
   where id = p_order;
  update public.stock_movements
     set created_at = p_shipped_at - interval '2 hours'
   where reference_type = 'order' and reference_id = p_order;
  set local session_replication_role = origin;
end;
$$;

-- Replaces the placeholder card of a customer by one with a single receive rate (and, if given, a
-- monthly minimum). Called as the superuser.
create function tests.set_rates(p_customer uuid, p_receive text, p_minimum text default null)
returns void
language plpgsql
as $$
declare
  v_card uuid;
begin
  select id into v_card from public.rate_cards where customer_id = p_customer and effective_from = date '2026-01-01';
  delete from public.rate_card_lines where rate_card_id = v_card;
  insert into public.rate_card_lines (rate_card_id, activity, unit_price) values (v_card, 'receive_unit', p_receive::numeric);
  if p_minimum is not null then
    insert into public.rate_card_lines (rate_card_id, activity, unit_price) values (v_card, 'monthly_minimum', p_minimum::numeric);
  end if;
  update public.rate_cards set is_sample = false where id = v_card;
end;
$$;

do $$
declare
  v_today date := (now() at time zone 'Asia/Bangkok')::date;
  v_month date := (date_trunc('month', now() at time zone 'Asia/Bangkok') - interval '1 month')::date;
  v_days integer := ((date_trunc('month', now() at time zone 'Asia/Bangkok'))::date - ((date_trunc('month', now() at time zone 'Asia/Bangkok') - interval '1 month')::date));
  v_a uuid := tests.make_customer();
  v_b uuid := tests.make_customer();
  v_c uuid := tests.make_customer();
  v_d uuid := tests.make_customer();
  v_w uuid := tests.make_warehouse();
  v_s1 uuid := tests.make_location(v_w, 'BL-S1');
  v_p1 uuid := tests.make_product(v_a, 'BL-P1');
  v_p2 uuid := tests.make_product(v_a, 'BL-P2');
  v_pb uuid := tests.make_product(v_b, 'BL-PB');
  v_pc uuid := tests.make_product(v_c, 'BL-PC');
  v_pd uuid := tests.make_product(v_d, 'BL-PD');
  v_staff uuid := tests.create_user('staff');
  v_admin uuid := tests.create_user('admin');
  v_key uuid;
  v_res jsonb;
  v_inv uuid;
  v_inv_b uuid;
  v_inv_c uuid;
  v_inv_d uuid;
  v_order_a uuid;
  v_order_b uuid;
  v_adj uuid;
  v_adj2 uuid;
  v_subtotal numeric;
  v_before numeric;
  v_storage_after_units integer;
  v_expected_subtotal numeric;
  v_expected_vat numeric;
  v_no text;
  v_no2 text;
  v_old_profile jsonb;
begin
  perform tests.set_tracking(v_p1, false, false, false);
  perform tests.set_tracking(v_p2, false, false, false);
  perform tests.set_tracking(v_pb, false, false, false);
  perform tests.set_tracking(v_pc, false, false, false);
  perform tests.set_tracking(v_pd, false, false, false);

  -- ---- every customer starts with the placeholder rates ----------------------------------------
  perform tests.assert_eq((select count(*) from public.rate_cards where customer_id = v_a), 1::bigint, 'a new customer gets one rate card');
  perform tests.assert((select rc.is_sample and rc.effective_from = date '2026-01-01' and rc.note like '%ตัวอย่าง%' from public.rate_cards rc where rc.customer_id = v_a), 'it is marked as a sample');
  perform tests.assert_eq((select count(*) from public.rate_card_lines l join public.rate_cards rc on rc.id = l.rate_card_id where rc.customer_id = v_a), 7::bigint, 'with a rate for each of the seven activities');
  perform tests.assert((select vat = 7 from (select (value #>> '{}')::numeric as vat from public.app_settings where key = 'vat_rate') s), 'the VAT rate setting is 7');
  perform tests.assert((select (value ->> 'sample')::boolean from public.app_settings where key = 'company_profile'), 'the company profile is a placeholder');

  -- ---- the real rates of customer A: two cards, the second one from the 16th of the month ------------
  perform tests.login_as(v_admin, 'aal2');
  v_res := public.save_rate_card(v_a, date '2026-01-01', jsonb_build_array(
    jsonb_build_object('activity', 'receive_unit', 'unit_price', '2.00'),
    jsonb_build_object('activity', 'issue_unit', 'unit_price', 3),
    jsonb_build_object('activity', 'order_pick_pack', 'unit_price', '10'),
    jsonb_build_object('activity', 'order_extra_item', 'unit_price', '4'),
    jsonb_build_object('activity', 'return_unit', 'unit_price', '5'),
    jsonb_build_object('activity', 'storage_unit_day', 'unit_price', '0.50'),
    jsonb_build_object('activity', 'monthly_minimum', 'unit_price', '100')), 'อัตราจริงรอบแรก', gen_random_uuid());
  perform tests.assert((v_res ->> 'replaced')::boolean, 'the placeholder card was replaced');
  perform tests.assert((select not rc.is_sample and rc.note = 'อัตราจริงรอบแรก' from public.rate_cards rc where rc.customer_id = v_a and rc.effective_from = date '2026-01-01'), 'and is not a sample any more');
  v_res := public.save_rate_card(v_a, v_month + 15, jsonb_build_array(
    jsonb_build_object('activity', 'receive_unit', 'unit_price', '3'),
    jsonb_build_object('activity', 'issue_unit', 'unit_price', '3'),
    jsonb_build_object('activity', 'order_pick_pack', 'unit_price', '10'),
    jsonb_build_object('activity', 'order_extra_item', 'unit_price', '4'),
    jsonb_build_object('activity', 'return_unit', 'unit_price', '5'),
    jsonb_build_object('activity', 'storage_unit_day', 'unit_price', '1'),
    jsonb_build_object('activity', 'monthly_minimum', 'unit_price', '100')), null, gen_random_uuid());
  perform tests.assert(not (v_res ->> 'replaced')::boolean, 'a card with a new date is a new card');
  perform tests.assert_eq((select count(*) from public.rate_cards where customer_id = v_a), 2::bigint, 'two cards');
  perform tests.logout();

  -- ---- last month of customer A (the ledger is backdated) ---------------------------------------------
  perform tests.seed_movement(v_p1, v_s1, null, 100, 'receive', tests.bkk(v_month, 9));
  perform tests.seed_movement(v_p2, v_s1, null, 50, 'receive', tests.bkk(v_month + 4, 10));
  perform tests.seed_movement(v_p1, v_s1, null, -20, 'issue', tests.bkk(v_month + 9, 11));
  perform tests.login_as(v_staff);
  v_order_a := tests.ship_order(v_a, v_w,
    jsonb_build_array(jsonb_build_object('product_id', v_p1, 'qty', 4), jsonb_build_object('product_id', v_p2, 'qty', 1)),
    jsonb_build_array(jsonb_build_object('product_id', v_p1, 'location_id', v_s1, 'qty', 4), jsonb_build_object('product_id', v_p2, 'location_id', v_s1, 'qty', 1)));
  v_order_b := tests.ship_order(v_a, v_w,
    jsonb_build_array(jsonb_build_object('product_id', v_p1, 'qty', 1)),
    jsonb_build_array(jsonb_build_object('product_id', v_p1, 'location_id', v_s1, 'qty', 1)));
  perform tests.logout();
  perform tests.backdate_order(v_order_a, tests.bkk(v_month + 11, 14));
  perform tests.backdate_order(v_order_b, tests.bkk(v_month + 11, 16));
  perform tests.seed_movement(v_p1, v_s1, null, 10, 'receive', tests.bkk(v_month + 17, 9));
  perform tests.seed_movement(v_p1, v_s1, null, 2, 'return', tests.bkk(v_month + 19, 9));
  -- activity of another month and of another customer does not count
  perform tests.seed_movement(v_p1, v_s1, null, 500, 'receive', tests.bkk(v_month - 3, 9));
  perform tests.assert_ledger_consistent();

  -- end-of-day stock of A: opening 500 (the earlier month) + the month's movements
  --   days 1-4: 600, 5-9: 650, 10-11: 630, 12-17: 624, 18-19: 634, 20-end: 636

  -- ---- generate the draft ---------------------------------------------------------------------------------
  perform tests.login_as(v_staff);
  perform tests.assert_throws(format('select public.generate_invoice_draft(%L, %L, gen_random_uuid())', v_a, v_month), 'FORBIDDEN');
  perform tests.logout();
  perform tests.login_as(v_admin, 'aal1');
  perform tests.assert_throws(format('select public.generate_invoice_draft(%L, %L, gen_random_uuid())', v_a, v_month), 'FORBIDDEN');
  perform tests.logout();

  perform tests.login_as(v_admin, 'aal2');
  v_key := gen_random_uuid();
  v_res := public.generate_invoice_draft(v_a, v_month + 6, v_key);
  v_inv := (v_res ->> 'id')::uuid;
  perform tests.assert_eq(public.generate_invoice_draft(v_a, v_month + 6, v_key), v_res, 'a replay answers the same');
  perform tests.assert((v_res ->> 'status') = 'draft' and not (v_res ->> 'is_preview')::boolean and not (v_res ->> 'replaced')::boolean, 'a draft of a closed month is not a preview');
  perform tests.logout();

  -- the amounts, line by line
  perform tests.assert_eq((select period_month from public.invoices where id = v_inv), v_month, 'any day of the month is accepted; the month is stored');
  perform tests.assert_eq((select count(*) from public.invoice_lines where invoice_id = v_inv), 8::bigint, 'eight lines: 2 storage, 2 receive, issue, pick, extra, return');
  perform tests.assert((select l.quantity = 150 and l.unit_price = 2 and l.amount = 300.00 and l.unit_th = 'ชิ้น' from public.invoice_lines l where l.invoice_id = v_inv and l.line_type = 'receive' and l.unit_price = 2), 'receive before the 16th: 150 x 2.00');
  perform tests.assert((select l.quantity = 10 and l.amount = 30.00 from public.invoice_lines l where l.invoice_id = v_inv and l.line_type = 'receive' and l.unit_price = 3), 'receive from the 16th: 10 x 3.00 (a second line)');
  perform tests.assert((select l.quantity = 20 and l.unit_price = 3 and l.amount = 60.00 from public.invoice_lines l where l.invoice_id = v_inv and l.line_type = 'issue'), 'issue: 20 x 3.00');
  perform tests.assert((select l.quantity = 2 and l.unit_price = 10 and l.amount = 20.00 and l.unit_th = 'ออเดอร์' from public.invoice_lines l where l.invoice_id = v_inv and l.line_type = 'pick_order'), 'two shipped orders x 10.00');
  perform tests.assert((select l.quantity = 4 and l.unit_price = 4 and l.amount = 16.00 from public.invoice_lines l where l.invoice_id = v_inv and l.line_type = 'pick_extra_item'), 'units beyond the first: (5 - 1) + (1 - 1) = 4, x 4.00');
  perform tests.assert((select l.quantity = 2 and l.amount = 10.00 from public.invoice_lines l where l.invoice_id = v_inv and l.line_type = 'return'), 'return: 2 x 5.00');
  -- storage: 1st-15th and 16th-end at different prices
  -- 1-4: 4 x 600, 5-9: 5 x 650, 10-11: 2 x 630, 12-15: 4 x 624 = 2400 + 3250 + 1260 + 2496 = 9406 unit-days x 0.50
  perform tests.assert((select l.quantity = 9406 and l.amount = 4703.00 and l.unit_th = 'ชิ้น-วัน' from public.invoice_lines l where l.invoice_id = v_inv and l.line_type = 'storage' and l.unit_price = 0.5), 'storage before the 16th');
  -- 16-17: 2 x 624, 18-19: 2 x 634, 20-end: (days - 19) x 636
  v_storage_after_units := 2 * 624 + 2 * 634 + (v_days - 19) * 636;
  perform tests.assert((select l.quantity = v_storage_after_units and l.amount = v_storage_after_units * 1.00 from public.invoice_lines l where l.invoice_id = v_inv and l.line_type = 'storage' and l.unit_price = 1), 'storage from the 16th at 1.00');
  perform tests.assert((select l.description_th like '%(01/%–15/%)' from public.invoice_lines l where l.invoice_id = v_inv and l.line_type = 'storage' and l.unit_price = 0.5), 'a line that covers part of the month names its days');
  perform tests.assert((select l.description_th = 'ค่าหยิบและแพ็กออเดอร์' from public.invoice_lines l where l.invoice_id = v_inv and l.line_type = 'pick_order'), 'a line with one price has no day range');
  -- the day-by-day detail
  perform tests.assert((select jsonb_array_length(l.detail) = 2 and (l.detail -> 0 ->> 'quantity')::integer = 100 and (l.detail -> 0 ->> 'day') = to_char(v_month, 'YYYY-MM-DD')
                          from public.invoice_lines l where l.invoice_id = v_inv and l.line_type = 'receive' and l.unit_price = 2), 'the detail lists the days behind a line');
  perform tests.assert((select jsonb_array_length(l.detail) = 15 from public.invoice_lines l where l.invoice_id = v_inv and l.line_type = 'storage' and l.unit_price = 0.5), 'one storage entry per day');
  -- totals
  v_expected_subtotal := 300 + 30 + 60 + 20 + 16 + 10 + 4703.00 + v_storage_after_units;
  v_expected_vat := round(v_expected_subtotal * 7 / 100, 2);
  perform tests.assert_eq((select subtotal from public.invoices where id = v_inv), v_expected_subtotal, 'subtotal = sum of the lines');
  perform tests.assert_eq((select vat_amount from public.invoices where id = v_inv), v_expected_vat, 'VAT 7 % rounded to 2 decimals');
  perform tests.assert_eq((select total from public.invoices where id = v_inv), v_expected_subtotal + v_expected_vat, 'total = subtotal + VAT');
  perform tests.assert((select vat_rate = 7 and seller_profile ->> 'name' like 'Pinnacle%' and buyer_profile ->> 'name' = 'Test customer' and invoice_no is null from public.invoices where id = v_inv), 'the blocks are snapshots; no number yet');
  perform tests.assert_eq((select sum(amount) from public.invoice_lines where invoice_id = v_inv), v_expected_subtotal, 'lines add up');
  perform tests.assert_eq((select count(*) from public.invoice_lines where invoice_id = v_inv and line_type = 'minimum_topup'), 0::bigint, 'the minimum of 100 is reached: no top-up');
  perform tests.assert_eq((select count(*) from public.invoices where customer_id = v_a), 1::bigint, 'one invoice');

  -- ---- manual charges ------------------------------------------------------------------------------------------
  perform tests.login_as(v_admin, 'aal2');
  v_res := public.add_invoice_adjustment(v_inv, 'ค่าฉลากติดกล่อง', 3, 25.50, 'ลูกค้าขอติดฉลากพิเศษ', gen_random_uuid());
  v_adj := (v_res ->> 'id')::uuid;
  perform tests.assert_eq((select count(*) from public.invoice_lines where invoice_id = v_inv), 9::bigint, 'a manual charge is a line');
  perform tests.assert((select l.line_type = 'adjustment' and l.quantity = 3 and l.unit_price = 25.5 and l.amount = 76.50 and l.adjustment_id = v_adj and l.sort_order > 1000
                          from public.invoice_lines l where l.invoice_id = v_inv and l.line_type = 'adjustment'), 'the line of a manual charge');
  perform tests.assert_eq((select subtotal from public.invoices where id = v_inv), v_expected_subtotal + 76.50, 'the subtotal follows');
  perform tests.assert_eq((select vat_amount from public.invoices where id = v_inv), round((v_expected_subtotal + 76.50) * 7 / 100, 2), 'and the VAT');
  -- a credit (negative price)
  v_res := public.add_invoice_adjustment(v_inv, 'ส่วนลดตกลงพิเศษ', 1, -100, 'ส่วนลดตามที่ตกลงกับลูกค้า', gen_random_uuid());
  v_adj2 := (v_res ->> 'id')::uuid;
  perform tests.assert_eq((select subtotal from public.invoices where id = v_inv), v_expected_subtotal + 76.50 - 100, 'a credit lowers the subtotal');
  perform tests.assert_throws(format($q$select public.add_invoice_adjustment(%L, 'ส่วนลดมากเกินไป', 1, -9999999, 'ทดสอบเครดิตเกินยอด', gen_random_uuid())$q$, v_inv), 'INVOICE_NEGATIVE');
  perform tests.assert_eq((select count(*) from public.invoice_adjustments where invoice_id = v_inv), 2::bigint, 'the refused charge was not kept');
  -- validation
  perform tests.assert_throws(format($q$select public.add_invoice_adjustment(%L, '', 1, 10, 'ทดสอบข้อมูล', gen_random_uuid())$q$, v_inv), 'VALIDATION_FAILED');
  perform tests.assert_throws(format($q$select public.add_invoice_adjustment(%L, 'x', 0, 10, 'ทดสอบข้อมูล', gen_random_uuid())$q$, v_inv), 'VALIDATION_FAILED');
  perform tests.assert_throws(format($q$select public.add_invoice_adjustment(%L, 'x', 1.005, 10, 'ทดสอบข้อมูล', gen_random_uuid())$q$, v_inv), 'VALIDATION_FAILED');
  perform tests.assert_throws(format($q$select public.add_invoice_adjustment(%L, 'x', 1, 0, 'ทดสอบข้อมูล', gen_random_uuid())$q$, v_inv), 'VALIDATION_FAILED');
  perform tests.assert_throws(format($q$select public.add_invoice_adjustment(%L, 'x', 1, 10, 'สั้น', gen_random_uuid())$q$, v_inv), 'REASON_REQUIRED');
  perform tests.assert_throws($q$select public.add_invoice_adjustment(gen_random_uuid(), 'x', 1, 10, 'ทดสอบข้อมูล', gen_random_uuid())$q$, 'NOT_FOUND');
  -- remove one
  perform public.remove_invoice_adjustment(v_adj2, gen_random_uuid());
  perform tests.assert_eq((select subtotal from public.invoices where id = v_inv), v_expected_subtotal + 76.50, 'removing a charge takes its line away');
  perform tests.assert_eq((select count(*) from public.invoice_adjustments where invoice_id = v_inv), 1::bigint, 'one charge is left');
  perform tests.assert_throws($q$select public.remove_invoice_adjustment(gen_random_uuid(), gen_random_uuid())$q$, 'NOT_FOUND');

  -- regenerate replaces the draft (same invoice), the manual charge stays
  v_res := public.generate_invoice_draft(v_a, v_month, gen_random_uuid());
  perform tests.assert(((v_res ->> 'id')::uuid = v_inv) and (v_res ->> 'replaced')::boolean, 'regenerating replaces the draft');
  perform tests.assert_eq((select count(*) from public.invoices where customer_id = v_a), 1::bigint, 'still one invoice');
  perform tests.assert_eq((select count(*) from public.invoice_lines where invoice_id = v_inv), 9::bigint, 'same lines, the charge included');
  perform tests.assert_eq((select subtotal from public.invoices where id = v_inv), v_expected_subtotal + 76.50, 'same totals');
  perform public.remove_invoice_adjustment(v_adj, gen_random_uuid());
  perform tests.assert_eq((select subtotal from public.invoices where id = v_inv), v_expected_subtotal, 'back to the computed amount');

  -- ---- the monthly minimum (customer B: 10 units received at 1.00, minimum 500) ----------------------------------------
  perform tests.logout();
  perform tests.seed_movement(v_pb, v_s1, null, 10, 'receive', tests.bkk(v_month + 2, 9));
  perform tests.seed_movement(v_pc, v_s1, null, 10, 'receive', tests.bkk(v_month + 2, 9));
  perform tests.seed_movement(v_pd, v_s1, null, 10, 'receive', tests.bkk(v_month + 2, 9));
  perform tests.set_rates(v_b, '1.00', '500');
  perform tests.set_rates(v_c, '0.05');
  perform tests.set_rates(v_d, '0.0125');
  perform tests.login_as(v_admin, 'aal2');
  v_res := public.generate_invoice_draft(v_b, v_month, gen_random_uuid());
  v_inv_b := (v_res ->> 'id')::uuid;
  perform tests.assert((select l.quantity = 10 and l.amount = 10.00 from public.invoice_lines l where l.invoice_id = v_inv_b and l.line_type = 'receive'), 'B: 10 units x 1.00');
  perform tests.assert((select l.quantity = 1 and l.amount = 490.00 and l.unit_price = 490 from public.invoice_lines l where l.invoice_id = v_inv_b and l.line_type = 'minimum_topup'), 'the top-up brings 10.00 to the minimum of 500');
  perform tests.assert_eq((select subtotal from public.invoices where id = v_inv_b), 500.00, 'B subtotal = the minimum');
  perform tests.assert_eq((select vat_amount from public.invoices where id = v_inv_b), 35.00, 'B VAT');
  perform tests.assert_eq((select total from public.invoices where id = v_inv_b), 535.00, 'B total');

  -- ---- rounding (C: 10 x 0.05 = 0.50 -> VAT 0.035 rounds up; D: 10 x 0.0125 = 0.125 rounds up) ------------------------------
  v_inv_c := (public.generate_invoice_draft(v_c, v_month, gen_random_uuid()) ->> 'id')::uuid;
  v_inv_d := (public.generate_invoice_draft(v_d, v_month, gen_random_uuid()) ->> 'id')::uuid;
  perform tests.assert((select i.subtotal = 0.50 and i.vat_amount = 0.04 and i.total = 0.54 from public.invoices i where i.id = v_inv_c), 'VAT 0.035 rounds half up to 0.04');
  perform tests.assert((select l.amount = 0.13 and l.unit_price = 0.0125 and l.quantity = 10 from public.invoice_lines l where l.invoice_id = v_inv_d and l.line_type = 'receive'), 'a line of 0.125 rounds half up to 0.13');
  perform tests.assert((select i.subtotal = 0.13 and i.vat_amount = 0.01 and i.total = 0.14 from public.invoices i where i.id = v_inv_d), 'D totals');

  -- ---- a zero-rate activity is not charged, a missing card line neither -----------------------------------------------------
  perform tests.assert_eq((select count(*) from public.invoice_lines where invoice_id = v_inv_c and line_type <> 'receive'), 0::bigint, 'C is charged for receiving only');

  -- ---- preview, future month ---------------------------------------------------------------------------------------------------
  perform tests.login_as(v_admin, 'aal2');
  v_res := public.generate_invoice_draft(v_a, v_today, gen_random_uuid());
  perform tests.assert((v_res ->> 'is_preview')::boolean, 'the current month is a preview');
  perform tests.assert_throws(format('select public.finalize_invoice(%L, gen_random_uuid())', (v_res ->> 'id')::uuid), 'PERIOD_NOT_CLOSED');
  perform tests.assert_throws(format('select public.generate_invoice_draft(%L, %L, gen_random_uuid())', v_a, (date_trunc('month', now() at time zone 'Asia/Bangkok') + interval '1 month')::date), 'PERIOD_NOT_STARTED');
  perform tests.assert_throws(format('select public.generate_invoice_draft(%L, null, gen_random_uuid())', v_a), 'VALIDATION_FAILED');
  perform tests.assert_throws(format('select public.generate_invoice_draft(gen_random_uuid(), %L, gen_random_uuid())', v_month), 'NOT_FOUND');
  perform tests.logout();

  -- ---- stale drafts -------------------------------------------------------------------------------------------------------------
  -- a draft computed while the month was still open (simulated) cannot be finalized
  update public.invoices set is_preview = true where id = v_inv;
  perform tests.login_as(v_admin, 'aal2');
  perform tests.assert_throws(format('select public.finalize_invoice(%L, gen_random_uuid())', v_inv), 'INVOICE_STALE');
  perform tests.logout();
  update public.invoices set is_preview = false where id = v_inv;
  -- a change of the VAT rate or of the company profile after the draft makes it stale
  update public.app_settings set value = '10'::jsonb where key = 'vat_rate';
  perform tests.login_as(v_admin, 'aal2');
  perform tests.assert_throws(format('select public.finalize_invoice(%L, gen_random_uuid())', v_inv), 'INVOICE_STALE');
  perform public.generate_invoice_draft(v_a, v_month, gen_random_uuid());
  perform tests.assert((select vat_rate = 10 and vat_amount = round(subtotal * 10 / 100, 2) from public.invoices where id = v_inv), 'the new draft uses the new VAT rate');
  perform tests.logout();
  update public.app_settings set value = '7'::jsonb where key = 'vat_rate';
  perform tests.login_as(v_admin, 'aal2');
  perform tests.assert_throws(format('select public.finalize_invoice(%L, gen_random_uuid())', v_inv), 'INVOICE_STALE');
  perform public.generate_invoice_draft(v_a, v_month, gen_random_uuid());
  perform tests.logout();
  select value into v_old_profile from public.app_settings where key = 'company_profile';
  update public.app_settings set value = v_old_profile || '{"name": "บริษัท ทดสอบ จำกัด", "sample": false}'::jsonb where key = 'company_profile';
  perform tests.login_as(v_admin, 'aal2');
  perform tests.assert_throws(format('select public.finalize_invoice(%L, gen_random_uuid())', v_inv), 'INVOICE_STALE');
  perform public.generate_invoice_draft(v_a, v_month, gen_random_uuid());
  perform tests.assert((select seller_profile ->> 'name' = 'บริษัท ทดสอบ จำกัด' from public.invoices where id = v_inv), 'the draft carries the new company profile');
  perform tests.logout();
  -- the demo data of this dev database may have used numbers of this month already: count from 1 (the test rolls back)
  delete from private.document_counters where prefix = 'INV' and day = v_month;

  -- ---- finalize ----------------------------------------------------------------------------------------------------------------------
  perform tests.login_as(v_staff);
  perform tests.assert_throws(format('select public.finalize_invoice(%L, gen_random_uuid())', v_inv), 'FORBIDDEN');
  perform tests.logout();
  perform tests.login_as(v_admin, 'aal2');
  v_key := gen_random_uuid();
  v_res := public.finalize_invoice(v_inv, v_key);
  v_no := v_res ->> 'invoice_no';
  perform tests.assert(v_no = 'INV-' || to_char(v_month, 'YYYYMM') || '-0001', 'the first number of the month');
  perform tests.assert_eq(public.finalize_invoice(v_inv, v_key), v_res, 'finalize replay');
  perform tests.assert_throws(format('select public.finalize_invoice(%L, gen_random_uuid())', v_inv), 'INVOICE_FINALIZED');
  perform tests.assert_throws(format('select public.generate_invoice_draft(%L, %L, gen_random_uuid())', v_a, v_month), 'INVOICE_FINALIZED');
  perform tests.assert_throws(format($q$select public.add_invoice_adjustment(%L, 'x', 1, 10, 'ทดสอบข้อมูล', gen_random_uuid())$q$, v_inv), 'INVOICE_NOT_DRAFT');
  -- the company profile changed since B, C and D were computed: compute them again
  perform public.generate_invoice_draft(v_b, v_month, gen_random_uuid());
  perform public.generate_invoice_draft(v_c, v_month, gen_random_uuid());
  -- B gets the next number
  v_no2 := public.finalize_invoice(v_inv_b, gen_random_uuid()) ->> 'invoice_no';
  perform tests.assert_eq(v_no2, 'INV-' || to_char(v_month, 'YYYYMM') || '-0002', 'numbers run on');
  v_no2 := public.finalize_invoice(v_inv_c, gen_random_uuid()) ->> 'invoice_no';
  perform tests.assert_eq(v_no2, 'INV-' || to_char(v_month, 'YYYYMM') || '-0003', 'and on');
  perform tests.assert_throws(format('select public.remove_invoice_adjustment(%L, gen_random_uuid())', gen_random_uuid()), 'NOT_FOUND');
  perform tests.logout();

  -- finalized invoices never change (also not for the owner role)
  perform tests.assert_throws(format($q$update public.invoices set subtotal = 1 where id = %L$q$, v_inv), 'IMMUTABLE_RECORD');
  perform tests.assert_throws(format($q$update public.invoices set status = 'draft' where id = %L$q$, v_inv), 'IMMUTABLE_RECORD');
  perform tests.assert_throws(format($q$delete from public.invoices where id = %L$q$, v_inv), 'IMMUTABLE_RECORD');
  perform tests.assert_throws(format($q$update public.invoice_lines set amount = 1 where invoice_id = %L$q$, v_inv), 'IMMUTABLE_RECORD');
  perform tests.assert_throws(format($q$delete from public.invoice_lines where invoice_id = %L$q$, v_inv), 'IMMUTABLE_RECORD');
  perform tests.assert_throws(format($q$insert into public.invoice_lines (invoice_id, sort_order, line_type, description_th, quantity, unit_price, amount) values (%L, 99999, 'adjustment', 'x', 1, 1, 1)$q$, v_inv), 'IMMUTABLE_RECORD');
  perform tests.assert_throws(format($q$insert into public.invoice_adjustments (invoice_id, description_th, quantity, unit_price, reason, created_by) values (%L, 'x', 1, 1, 'ทดสอบข้อมูล', %L)$q$, v_inv, v_admin), 'IMMUTABLE_RECORD');
  -- a rate card that a finalized invoice used cannot be rewritten; a later one can be added
  perform tests.login_as(v_admin, 'aal2');
  perform tests.assert_throws(format($q$select public.save_rate_card(%L, date '2026-01-01', '[]'::jsonb, null, gen_random_uuid())$q$, v_a), 'RATE_CARD_IN_USE');
  perform tests.assert_throws(format($q$select public.save_rate_card(%L, %L, '[]'::jsonb, null, gen_random_uuid())$q$, v_a, v_month + 15), 'RATE_CARD_IN_USE');
  perform public.save_rate_card(v_a, v_today, jsonb_build_array(jsonb_build_object('activity', 'receive_unit', 'unit_price', '9')), 'อัตราใหม่ของเดือนนี้', gen_random_uuid());
  perform tests.assert_eq((select count(*) from public.rate_cards where customer_id = v_a), 3::bigint, 'a card that starts later is allowed');
  perform tests.assert_eq((select amount from public.invoice_lines where invoice_id = v_inv and line_type = 'receive' and unit_price = 2), 300.00, 'and the finalized invoice is untouched');
  perform tests.logout();

  -- ---- void, then generate again --------------------------------------------------------------------------------------------------------
  perform tests.login_as(v_admin, 'aal2');
  perform tests.assert_throws(format($q$select public.void_invoice(%L, 'สั้น', gen_random_uuid())$q$, v_inv), 'REASON_REQUIRED');
  perform tests.assert_throws(format($q$select public.void_invoice(%L, null, gen_random_uuid())$q$, v_inv), 'REASON_REQUIRED');
  perform tests.assert_throws(format($q$select public.void_invoice(%L, 'ยกเลิกใบที่ยังเป็นฉบับร่าง', gen_random_uuid())$q$, v_inv_d), 'INVOICE_NOT_FINALIZED');
  perform tests.assert_throws($q$select public.void_invoice(gen_random_uuid(), 'ไม่มีใบนี้ในระบบ', gen_random_uuid())$q$, 'NOT_FOUND');
  perform tests.logout();
  perform tests.login_as(v_staff);
  perform tests.assert_throws(format($q$select public.void_invoice(%L, 'ไม่ใช่แอดมิน', gen_random_uuid())$q$, v_inv), 'FORBIDDEN');
  perform tests.logout();
  perform tests.login_as(v_admin, 'aal2');
  v_key := gen_random_uuid();
  v_res := public.void_invoice(v_inv, 'ออกผิดเดือน ต้องออกใหม่', v_key);
  perform tests.assert_eq(public.void_invoice(v_inv, 'ออกผิดเดือน ต้องออกใหม่', v_key), v_res, 'void replay');
  perform tests.assert_throws(format($q$select public.void_invoice(%L, 'ยกเลิกซ้ำอีกครั้ง', gen_random_uuid())$q$, v_inv), 'INVOICE_NOT_FINALIZED');
  perform tests.logout();
  perform tests.assert((select status = 'void' and voided_by = v_admin and voided_at is not null and void_reason = 'ออกผิดเดือน ต้องออกใหม่' and invoice_no = v_no from public.invoices where id = v_inv), 'voided, with the reason; it keeps its number');
  perform tests.assert_eq((select amount from public.invoice_lines where invoice_id = v_inv and line_type = 'receive' and unit_price = 2), 300.00, 'its lines are kept');
  perform tests.assert_throws(format($q$update public.invoices set void_reason = 'แก้เหตุผลย้อนหลัง' where id = %L$q$, v_inv), 'IMMUTABLE_RECORD');
  perform tests.assert_throws(format($q$update public.invoices set status = 'finalized' where id = %L$q$, v_inv), 'IMMUTABLE_RECORD');

  -- a new draft can be generated for the month, and gets a new number when finalized
  perform tests.login_as(v_admin, 'aal2');
  v_res := public.generate_invoice_draft(v_a, v_month, gen_random_uuid());
  perform tests.assert(((v_res ->> 'id')::uuid <> v_inv) and not (v_res ->> 'replaced')::boolean, 'a new invoice, not the void one');
  perform tests.assert_eq((select count(*) from public.invoices where customer_id = v_a and period_month = v_month), 2::bigint, 'the void one and the new draft');
  v_no2 := public.finalize_invoice((v_res ->> 'id')::uuid, gen_random_uuid()) ->> 'invoice_no';
  perform tests.assert_eq(v_no2, 'INV-' || to_char(v_month, 'YYYYMM') || '-0004', 'the number is new: the void number is never used again');
  perform tests.assert(v_no2 <> v_no, 'numbers are unique');
  perform tests.assert_eq((select count(distinct invoice_no) from public.invoices where invoice_no is not null and customer_id in (v_a, v_b, v_c)), 4::bigint, 'four different numbers');
  perform tests.logout();

  -- the audit trail has the invoices and the rate cards
  perform tests.assert((select count(*) >= 3 from public.audit_log where table_name = 'invoices' and record_id = v_inv::text), 'invoice changes are in audit_log (insert, update, void)');
  perform tests.assert((select count(*) >= 2 from public.audit_log where table_name = 'rate_cards' and new_data ->> 'customer_id' = v_a::text), 'rate card changes are in audit_log');
  perform tests.assert_ledger_consistent();
  perform tests.assert_orders_consistent();
end;
$$;
