-- Phase 3b / D8: quick_receive, undo_quick_receive, close_stale_quick_receipts, user_preferences.

create function tests.qr(
  p_product uuid, p_warehouse uuid, p_qty integer, p_location uuid default null, p_uom text default null,
  p_lot text default null, p_expiry date default null, p_cost numeric default null, p_cost_uom text default null
)
returns jsonb
language sql
as $$
  select public.quick_receive(p_product, p_warehouse, p_location, p_qty, p_uom, p_lot, p_expiry, p_cost, gen_random_uuid(), p_cost_uom);
$$;

do $$
declare
  v_a uuid := tests.make_customer();
  v_b uuid := tests.make_customer();
  v_w uuid := tests.make_warehouse();
  v_w2 uuid := tests.make_warehouse();
  v_recv uuid := tests.special_location(v_w, 'receiving');
  v_s1 uuid := tests.make_location(v_w, 'QR-S1');
  v_dmg uuid := tests.special_location(v_w, 'damaged');
  v_p1 uuid := tests.make_product(v_a, 'QR-1');
  v_p2 uuid := tests.make_product(v_a, 'QR-2');
  v_plot uuid := tests.make_product(v_a, 'QR-LOT');
  v_pser uuid := tests.make_product(v_a, 'QR-SER');
  v_pb uuid := tests.make_product(v_b, 'QR-B');
  v_staff uuid := tests.create_user('staff');
  v_staff2 uuid := tests.create_user('staff');
  v_cust uuid := tests.create_user('customer', v_a);
  v_today date := (now() at time zone 'Asia/Bangkok')::date;
  v_r1 jsonb;
  v_r2 jsonb;
  v_r3 jsonb;
  v_undo jsonb;
  v_key uuid := gen_random_uuid();
begin
  perform tests.set_tracking(v_p1, false, false, false);
  perform tests.set_tracking(v_p2, false, false, false);
  perform tests.set_tracking(v_plot, true, true, false);
  perform tests.set_tracking(v_pser, false, false, true);
  perform tests.set_tracking(v_pb, false, false, false);
  perform tests.add_pack(v_p1, 'CS', 12);

  perform tests.login_as(v_staff);
  v_r1 := public.quick_receive(v_p1, v_w, null, 3, 'CS', null, null, 480, v_key, 'CS');
  v_r2 := tests.qr(v_p2, v_w, 5);
  v_r3 := tests.qr(v_pb, v_w, 2);
  perform tests.assert_eq(public.quick_receive(v_p1, v_w, null, 3, 'CS', null, null, 480, v_key, 'CS'), v_r1, 'a replay returns the stored response');
  perform tests.logout();

  -- one open quick receipt per customer, warehouse and day
  perform tests.assert_eq((select count(*) from public.inbound_receipts where customer_id = v_a and warehouse_id = v_w and kind = 'quick'), 1::bigint, 'one daily receipt for customer A');
  perform tests.assert_eq(v_r1 ->> 'receipt_no', v_r2 ->> 'receipt_no', 'the second item goes to the same receipt');
  perform tests.assert(v_r3 ->> 'receipt_no' <> v_r1 ->> 'receipt_no', 'customer B has its own receipt');
  perform tests.assert(
    (select r.status = 'open' and r.received_date = v_today and r.created_by = v_staff
       from public.inbound_receipts r where r.receipt_no = v_r1 ->> 'receipt_no'),
    'open, dated today, by the user');
  perform tests.assert_eq((select count(*) from public.stock_movements where product_id = v_p1), 1::bigint, 'the replay changed the stock once');
  -- default location RECEIVING, the pack converted, the cost per CS converted
  perform tests.assert(
    (select location_id = v_recv and qty_change = 36 and unit_cost = 40 and value_change = 1440.00
       from public.stock_movements where product_id = v_p1),
    '3 CS = 36 EA at 480 per CS = 40 per EA, in RECEIVING');
  perform tests.assert_eq((v_r1 ->> 'value_change')::numeric, 1440.00::numeric, 'the response carries the value');

  -- a chosen shelf, and the warehouse is remembered
  perform tests.login_as(v_staff);
  perform tests.qr(v_p2, v_w, 1, v_s1);
  perform tests.assert_eq((select on_hand from public.stock_levels where product_id = v_p2 and location_id = v_s1), 1, 'received on the chosen shelf');
  perform tests.assert_eq((select last_warehouse_id from public.user_preferences where user_id = v_staff), v_w, 'the last warehouse is stored per user');
  perform tests.assert_eq((select count(*) from public.user_preferences), 1::bigint, 'a user sees only their own preference');

  -- another warehouse is another receipt
  perform tests.qr(v_p2, v_w2, 1, tests.special_location(v_w2, 'receiving'));
  perform tests.assert_eq((select count(*) from public.inbound_receipts where customer_id = v_a and kind = 'quick'), 2::bigint, 'a second warehouse has its own daily receipt');

  -- rules of receive_stock still apply
  perform tests.assert_throws(format('select tests.qr(%L, %L, 1)', v_plot, v_w), 'LOT_REQUIRED');
  perform tests.assert(tests.qr(v_plot, v_w, 1, null, null, 'L-1', v_today + 100) is not null, 'a lot product with lot and BBD');
  perform tests.assert_throws(format('select tests.qr(%L, %L, 1, null, null, ''L-2'')', v_plot, v_w), 'EXPIRY_REQUIRED');
  perform tests.assert_throws(format('select tests.qr(%L, %L, 1)', v_pser, v_w), 'SERIAL_REQUIRED');
  perform tests.assert_throws(format('select tests.qr(%L, %L, 1, %L)', v_p1, v_w, v_dmg), 'INVALID_LOCATION_KIND');
  perform tests.assert_throws(format('select tests.qr(%L, %L, 0)', v_p1, v_w), 'INVALID_QUANTITY');
  perform tests.assert_throws(format('select tests.qr(%L, %L, 1, null, ''ZZ'')', v_p1, v_w), 'UOM_NOT_FOUND');
  perform tests.assert_throws(format('select tests.qr(%L, %L, 1, null, null, null, null, -1)', v_p1, v_w), 'INVALID_COST');
  perform tests.assert_throws(format('select tests.qr(gen_random_uuid(), %L, 1)', v_w), 'NOT_FOUND');
  perform tests.assert_throws(format('select tests.qr(%L, gen_random_uuid(), 1)', v_p1), 'NOT_FOUND');
  perform tests.logout();

  update public.warehouses set is_active = false where id = v_w2;
  perform tests.login_as(v_staff);
  perform tests.assert_throws(format('select tests.qr(%L, %L, 1)', v_p1, v_w2), 'WAREHOUSE_INACTIVE');
  perform tests.logout();

  -- undo: the same user, within 10 minutes; the ledger gets a reversing adjustment
  perform tests.login_as(v_staff);
  v_undo := public.undo_quick_receive((v_r1 ->> 'movement_id')::bigint, gen_random_uuid());
  perform tests.assert_eq((v_undo ->> 'qty_ea')::integer, -36, 'the reversal is -36 EA');
  perform tests.assert(
    (select movement_type = 'adjust' and qty_change = -36 and reason like 'ยกเลิกการรับ%' and value_change = -1440.00
       from public.stock_movements where id = (v_undo ->> 'movement_id')::bigint),
    'a reversing adjust with the reason, at the pool average');
  perform tests.assert_eq((select on_hand from public.stock_levels where product_id = v_p1 and location_id = v_recv), 0, 'the stock is back');
  perform tests.assert_throws(format('select public.undo_quick_receive(%L, gen_random_uuid())', (v_r1 ->> 'movement_id')::bigint), 'UNDO_NOT_ALLOWED');
  perform tests.assert_throws('select public.undo_quick_receive(-5, gen_random_uuid())', 'NOT_FOUND');
  perform tests.logout();

  -- not another user, not after 10 minutes, not a standard receipt
  perform tests.login_as(v_staff2);
  perform tests.assert_throws(format('select public.undo_quick_receive(%L, gen_random_uuid())', (v_r2 ->> 'movement_id')::bigint), 'UNDO_NOT_ALLOWED');
  perform tests.logout();
  perform tests.seed_movement(
    v_p2, v_recv, null, 4, 'receive', now() - interval '11 minutes', 'inbound_receipt',
    (select id from public.inbound_receipts where receipt_no = v_r2 ->> 'receipt_no'), v_staff);
  perform tests.login_as(v_staff);
  perform tests.assert_throws(
    format('select public.undo_quick_receive(%L, gen_random_uuid())', (select max(id) from public.stock_movements where product_id = v_p2 and qty_change = 4)),
    'UNDO_EXPIRED');
  perform tests.assert_throws(
    format('select public.undo_quick_receive(%L, gen_random_uuid())',
           (select (public.receive_stock(
              (public.create_inbound_receipt(v_a, v_w, 'INV', null, null, null, gen_random_uuid()) ->> 'id')::uuid,
              v_p1, v_recv, 1, null, null, null, null, gen_random_uuid()) ->> 'movement_id')::bigint)),
    'UNDO_NOT_ALLOWED');
  perform tests.logout();

  -- customers and anon
  perform tests.login_as(v_cust);
  perform tests.assert_throws(format('select tests.qr(%L, %L, 1)', v_p1, v_w), 'FORBIDDEN');
  perform tests.assert_throws('select public.undo_quick_receive(1, gen_random_uuid())', 'FORBIDDEN');
  perform tests.assert_throws('select public.close_stale_quick_receipts()', 'FORBIDDEN');
  perform tests.logout();
  perform tests.login_anon();
  perform tests.assert_throws(format('select tests.qr(%L, %L, 1)', v_p1, v_w), 'permission denied for function quick_receive');
  perform tests.assert_throws('select public.undo_quick_receive(1, gen_random_uuid())', 'permission denied for function undo_quick_receive');
  perform tests.logout();

  perform tests.assert_ledger_consistent();
  perform tests.assert_cost_consistent();
end;
$$;

-- close_stale_quick_receipts and the daily receipt of a new day --------------------------------------
do $$
declare
  v_a uuid := tests.make_customer();
  v_w uuid := tests.make_warehouse();
  v_p uuid := tests.make_product(v_a, 'QS-1');
  v_staff uuid := tests.create_user('staff');
  v_old uuid;
  v_res jsonb;
begin
  perform tests.set_tracking(v_p, false, false, false);
  -- an open quick receipt of yesterday
  insert into public.inbound_receipts (receipt_no, customer_id, warehouse_id, received_date, kind, created_by)
  values ('GR-TEST-OLD', v_a, v_w, (now() at time zone 'Asia/Bangkok')::date - 1, 'quick', v_staff)
  returning id into v_old;

  perform tests.login_as(v_staff);
  -- today's first scan opens a new receipt, the old one is not reused
  v_res := public.quick_receive(v_p, v_w, null, 2, null, null, null, null, gen_random_uuid());
  perform tests.assert(v_res ->> 'receipt_no' <> 'GR-TEST-OLD', 'a new day, a new receipt');
  -- (the dev database may hold other stale open quick receipts of real use: count at least ours)
  perform tests.assert(public.close_stale_quick_receipts() >= 1, 'the receipt of yesterday is closed');
  perform tests.assert_eq(public.close_stale_quick_receipts(), 0, 'nothing more to close');
  perform tests.logout();
  perform tests.assert(
    (select status = 'closed' and closed_by = v_staff and closed_at is not null from public.inbound_receipts where id = v_old),
    'closed by the user');
  perform tests.assert_eq((select status from public.inbound_receipts where receipt_no = v_res ->> 'receipt_no'), 'open', 'today stays open');

  -- an open quick receipt can be closed from the receipt page (close_inbound_receipt)
  perform tests.login_as(v_staff);
  perform public.close_inbound_receipt((select id from public.inbound_receipts where receipt_no = v_res ->> 'receipt_no'), null, gen_random_uuid());
  -- and the next scan starts a new open quick receipt for the day
  perform tests.assert(public.quick_receive(v_p, v_w, null, 1, null, null, null, null, gen_random_uuid()) ->> 'receipt_no' <> v_res ->> 'receipt_no', 'after closing, the next scan opens another daily receipt');
  perform tests.logout();

  -- the partial unique index: a second open quick receipt for the same key is impossible
  perform tests.assert_throws(
    format($q$insert into public.inbound_receipts (receipt_no, customer_id, warehouse_id, received_date, kind, created_by)
              values ('GR-TEST-DUP', %L, %L, (now() at time zone 'Asia/Bangkok')::date, 'quick', %L)$q$, v_a, v_w, v_staff),
    'duplicate key value violates unique constraint "inbound_receipts_quick_open_key"');
  perform tests.assert_cost_consistent();
end;
$$;

-- user_preferences: own row only ----------------------------------------------------------------------
do $$
declare
  v_w uuid := tests.make_warehouse();
  v_staff uuid := tests.create_user('staff');
  v_other uuid := tests.create_user('staff');
  v_cust uuid := tests.create_user('customer', tests.make_customer());
begin
  perform tests.login_as(v_staff);
  insert into public.user_preferences (user_id, last_warehouse_id) values (v_staff, v_w);
  perform tests.assert_eq(tests.visible('select 1 from public.user_preferences'), 1::bigint, 'own row');
  perform tests.assert_throws(format('insert into public.user_preferences (user_id) values (%L)', v_other), 'new row violates row-level security policy for table "user_preferences"');
  perform tests.logout();
  perform tests.login_as(v_other);
  perform tests.assert_eq(tests.visible('select 1 from public.user_preferences'), 0::bigint, 'not the row of someone else');
  perform tests.assert_write_blocked(format('update public.user_preferences set last_warehouse_id = null where user_id = %L', v_staff), 'update of another row');
  perform tests.logout();
  perform tests.login_as(v_cust);
  perform tests.assert_throws(format('insert into public.user_preferences (user_id) values (%L)', v_cust), 'new row violates row-level security policy for table "user_preferences"');
  perform tests.logout();
  perform tests.login_anon();
  perform tests.assert_throws('select 1 from public.user_preferences', 'permission denied for table user_preferences');
  perform tests.logout();
end;
$$;
