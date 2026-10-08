-- Phase 2 / A1 + A2: stock tables (RLS matrix), apply_movement, to_base_qty, immutability, serial lock.

-- RLS matrix --------------------------------------------------------------------------------------
do $$
declare
  v_a uuid := tests.make_customer();
  v_b uuid := tests.make_customer();
  v_wh uuid := tests.make_warehouse();
  v_loc uuid := tests.make_location(v_wh);
  v_pa uuid;
  v_pb uuid;
  v_ra uuid;
  v_rb uuid;
  v_ia uuid;
  v_staff uuid := tests.create_user('staff');
  v_admin uuid := tests.create_user('admin');
  v_ua uuid;
  v_ids text;
  v_pids text;
  v_rids text;
  v_tables text[] := array['stock_levels', 'stock_movements', 'inbound_receipts', 'inbound_receipt_expected', 'outbound_issues'];
  v_t text;
begin
  v_ua := tests.create_user('customer', v_a);
  v_pa := tests.make_product(v_a);
  v_pb := tests.make_product(v_b);
  perform tests.seed_movement(v_pa, v_loc, null, 10);
  perform tests.seed_movement(v_pb, v_loc, null, 5);

  insert into public.inbound_receipts (receipt_no, customer_id, warehouse_id, created_by)
  values ('GR-T-' || substr(md5(random()::text), 1, 8), v_a, v_wh, v_staff) returning id into v_ra;
  insert into public.inbound_receipts (receipt_no, customer_id, warehouse_id, created_by)
  values ('GR-T-' || substr(md5(random()::text), 1, 8), v_b, v_wh, v_staff) returning id into v_rb;
  insert into public.inbound_receipt_expected (receipt_id, product_id, expected_qty) values (v_ra, v_pa, 3), (v_rb, v_pb, 4);
  insert into public.outbound_issues (issue_no, customer_id, warehouse_id, created_by)
  values ('GI-T-' || substr(md5(random()::text), 1, 8), v_a, v_wh, v_staff) returning id into v_ia;
  insert into public.outbound_issues (issue_no, customer_id, warehouse_id, created_by)
  values ('GI-T-' || substr(md5(random()::text), 1, 8), v_b, v_wh, v_staff);

  v_pids := format('(%L, %L)', v_pa, v_pb);
  v_rids := format('(%L, %L)', v_ra, v_rb);

  -- anon: no access at all (select and every write)
  perform tests.login_anon();
  foreach v_t in array v_tables loop
    perform tests.assert_throws(format('select * from public.%I', v_t), format('permission denied for table %s', v_t));
    perform tests.assert_throws(format('delete from public.%I', v_t), format('permission denied for table %s', v_t));
  end loop;
  perform tests.logout();

  -- customer A: only rows of their own products / documents; staff-only tables empty
  perform tests.login_as(v_ua);
  perform tests.assert_eq(tests.visible('select 1 from public.stock_levels where product_id in ' || v_pids), 1::bigint, 'customer A sees own stock level');
  perform tests.assert_eq(tests.visible(format('select 1 from public.stock_levels where product_id = %L', v_pb)), 0::bigint, 'customer A cannot see B stock');
  perform tests.assert_eq(tests.visible('select 1 from public.stock_movements where product_id in ' || v_pids), 0::bigint, 'customers read no movements');
  perform tests.assert_eq(tests.visible('select 1 from public.inbound_receipts where id in ' || v_rids), 1::bigint, 'customer A sees own receipt only');
  perform tests.assert_eq(tests.visible('select 1 from public.inbound_receipt_expected where receipt_id in ' || v_rids), 1::bigint, 'customer A sees own expected lines only');
  perform tests.assert_eq(tests.visible(format('select 1 from public.outbound_issues where customer_id in (%L, %L)', v_a, v_b)), 1::bigint, 'customer A sees own issue only');
  perform tests.logout();

  -- staff, admin aal1 and admin aal2: read everything, write nothing directly
  perform tests.login_as(v_staff);
  perform tests.assert_eq(tests.visible('select 1 from public.stock_levels where product_id in ' || v_pids), 2::bigint, 'staff sees all stock levels');
  perform tests.assert_eq(tests.visible('select 1 from public.stock_movements where product_id in ' || v_pids), 2::bigint, 'staff sees movements');
  perform tests.assert_eq(tests.visible('select 1 from public.inbound_receipts where id in ' || v_rids), 2::bigint, 'staff sees all receipts');
  perform tests.assert_eq(tests.visible('select 1 from public.inbound_receipt_expected where receipt_id in ' || v_rids), 2::bigint, 'staff sees expected lines');
  perform tests.logout();
  perform tests.login_as(v_admin, 'aal1');
  perform tests.assert_eq(tests.visible('select 1 from public.stock_movements where product_id in ' || v_pids), 2::bigint, 'admin aal1 sees movements');
  perform tests.logout();
  perform tests.login_as(v_admin, 'aal2');
  perform tests.assert_eq(tests.visible('select 1 from public.stock_movements where product_id in ' || v_pids), 2::bigint, 'admin aal2 sees movements');
  perform tests.logout();

  foreach v_t in array v_tables loop
    perform tests.login_as(v_ua);
    perform tests.assert_throws(format('update public.%I set id = default', v_t), format('permission denied for table %s', v_t));
    perform tests.assert_throws(format('delete from public.%I', v_t), format('permission denied for table %s', v_t));
    perform tests.logout();
    perform tests.login_as(v_staff);
    perform tests.assert_throws(format('update public.%I set id = default', v_t), format('permission denied for table %s', v_t));
    perform tests.assert_throws(format('delete from public.%I', v_t), format('permission denied for table %s', v_t));
    perform tests.logout();
    perform tests.login_as(v_admin, 'aal2');
    perform tests.assert_throws(format('update public.%I set id = default', v_t), format('permission denied for table %s', v_t));
    perform tests.assert_throws(format('delete from public.%I', v_t), format('permission denied for table %s', v_t));
    perform tests.logout();
  end loop;
  -- authenticated cannot insert either (spot checks with real column lists)
  perform tests.login_as(v_staff);
  perform tests.assert_throws(format('insert into public.stock_levels (product_id, location_id, on_hand) values (%L, %L, 99)', v_pa, v_loc), 'permission denied for table stock_levels');
  perform tests.assert_throws(format($q$insert into public.stock_movements (product_id, location_id, movement_type, qty_change, balance_after, actor_id) values (%L, %L, 'receive', 1, 1, %L)$q$, v_pa, v_loc, v_staff), 'permission denied for table stock_movements');
  perform tests.assert_throws(format($q$insert into public.inbound_receipts (receipt_no, customer_id, warehouse_id, created_by) values ('X', %L, %L, %L)$q$, v_a, v_wh, v_staff), 'permission denied for table inbound_receipts');
  perform tests.logout();

  -- the views follow the same RLS (security_invoker)
  perform tests.login_as(v_staff);
  perform tests.assert_eq(tests.visible('select 1 from public.v_stock_on_hand where product_id in ' || v_pids), 2::bigint, 'staff sees the on-hand view');
  perform tests.assert_eq(tests.visible('select 1 from public.v_product_stock_summary where product_id in ' || v_pids), 2::bigint, 'staff sees the summary view');
  perform tests.logout();
  perform tests.login_as(v_ua);
  perform tests.assert_eq(tests.visible('select 1 from public.v_stock_on_hand where product_id in ' || v_pids), 0::bigint, 'customers see no on-hand view rows (locations are staff-only)');
  perform tests.logout();
  perform tests.login_anon();
  perform tests.assert_throws('select * from public.v_stock_on_hand', 'permission denied for view v_stock_on_hand');
  perform tests.logout();

  perform tests.assert_ledger_consistent();
  perform tests.assert_cost_consistent();
end;
$$;

-- to_base_qty and apply_movement are not callable by clients ---------------------------------------
do $$
declare
  v_c uuid := tests.make_customer();
  v_wh uuid := tests.make_warehouse();
  v_loc uuid := tests.make_location(v_wh);
  v_p uuid := tests.make_product(v_c);
  v_staff uuid := tests.create_user('staff');
begin
  perform tests.login_as(v_staff);
  perform tests.assert_throws(format('select private.to_base_qty(%L, null, 1)', v_p), 'permission denied for function to_base_qty');
  perform tests.assert_throws(
    format($q$select private.apply_movement(%L, %L, null, 1, 'receive', null, null, null)$q$, v_p, v_loc),
    'permission denied for function apply_movement');
  perform tests.assert_throws(format('select private.lock_stock_levels(%L, null, array[%L]::uuid[])', v_p, v_loc), 'permission denied for function lock_stock_levels');
  perform tests.logout();
  perform tests.login_anon();
  perform tests.assert_throws(format('select private.to_base_qty(%L, null, 1)', v_p), 'permission denied for schema private');
  perform tests.logout();
end;
$$;

-- to_base_qty --------------------------------------------------------------------------------------
do $$
declare
  v_c uuid := tests.make_customer();
  v_p uuid := tests.make_product(v_c);
begin
  perform tests.add_pack(v_p, 'CS', 24);
  perform tests.assert_eq(private.to_base_qty(v_p, null, 5), 5, 'null uom is x1');
  perform tests.assert_eq(private.to_base_qty(v_p, 'EA', 5), 5, 'the base unit is x1');
  perform tests.assert_eq(private.to_base_qty(v_p, 'ea', 5), 5, 'unit match ignores case');
  perform tests.assert_eq(private.to_base_qty(v_p, 'CS', 3), 72, '3 CS = 72 EA');
  perform tests.assert_eq(private.to_base_qty(v_p, 'cs', 3), 72, 'uom is case-insensitive');
  perform tests.assert_eq(private.to_base_qty(v_p, 'CS', 41666), 999984, 'just under the limit');
  perform tests.assert_throws(format('select private.to_base_qty(%L, ''PK'', 1)', v_p), 'UOM_NOT_FOUND');
  perform tests.assert_throws(format('select private.to_base_qty(%L, ''CS'', 41667)', v_p), 'INVALID_QUANTITY');
  perform tests.assert_throws(format('select private.to_base_qty(%L, null, 0)', v_p), 'INVALID_QUANTITY');
  perform tests.assert_throws(format('select private.to_base_qty(%L, null, -3)', v_p), 'INVALID_QUANTITY');
  perform tests.assert_throws(format('select private.to_base_qty(%L, null, null)', v_p), 'INVALID_QUANTITY');
  perform tests.assert_throws(format('select private.to_base_qty(%L, null, 1000001)', v_p), 'INVALID_QUANTITY');
  perform tests.assert_eq(private.to_base_qty(v_p, null, 1000000), 1000000, 'exactly 1,000,000 is allowed');
  perform tests.assert_throws('select private.to_base_qty(gen_random_uuid(), null, 1)', 'NOT_FOUND');

  update public.product_uoms set is_active = false where product_id = v_p;
  perform tests.assert_throws(format('select private.to_base_qty(%L, ''CS'', 1)', v_p), 'UOM_NOT_FOUND');
end;
$$;

-- apply_movement -----------------------------------------------------------------------------------
do $$
declare
  v_c uuid := tests.make_customer();
  v_wh uuid := tests.make_warehouse();
  v_loc uuid := tests.make_location(v_wh);
  v_loc2 uuid := tests.make_location(v_wh);
  v_p uuid := tests.make_product(v_c);
  v_plot uuid := tests.make_product(v_c);
  v_pother uuid := tests.make_product(v_c);
  v_lot uuid;
  v_lot_other uuid;
  v_staff uuid := tests.create_user('staff');
  v_m public.stock_movements;
  v_m2 public.stock_movements;
begin
  perform tests.set_tracking(v_plot, true, true);
  perform tests.set_tracking(v_pother, true, true);
  insert into public.lots (product_id, lot_no, expiry_date) values (v_plot, 'L1', '2027-01-01') returning id into v_lot;
  insert into public.lots (product_id, lot_no, expiry_date) values (v_pother, 'L1', '2027-01-01') returning id into v_lot_other;

  -- no authenticated user
  perform set_config('request.jwt.claims', '', true);
  perform tests.assert_throws(format($q$select private.apply_movement(%L, %L, null, 1, 'receive', null, null, null)$q$, v_p, v_loc), 'FORBIDDEN');

  perform tests.login_as(v_staff);
  perform tests.logout();

  -- happy path: row, balance, actor
  v_m := private.apply_movement(v_p, v_loc, null, 10, 'receive', 'first', 'inbound_receipt', gen_random_uuid(), 'CS', 1);
  perform tests.assert_eq(v_m.balance_after, 10, 'balance after the first receipt');
  perform tests.assert_eq(v_m.actor_id, v_staff, 'actor is the session user');
  perform tests.assert_eq(v_m.entered_uom, 'CS'::text, 'entered uom is stored');
  perform tests.assert_eq(v_m.movement_type::text, 'receive'::text, 'type is stored');
  v_m2 := private.apply_movement(v_p, v_loc, null, -4, 'issue', null, null, null);
  perform tests.assert_eq(v_m2.balance_after, 6, 'balance after the issue');
  perform tests.assert_eq((select on_hand from public.stock_levels where product_id = v_p and location_id = v_loc and lot_id is null), 6, 'stock level follows');
  perform tests.assert_eq((select count(*) from public.stock_levels where product_id = v_p and location_id = v_loc), 1::bigint, 'one row for a null lot (nulls not distinct)');

  -- INSUFFICIENT_STOCK with detail, and nothing changes
  perform tests.assert_throws(format($q$select private.apply_movement(%L, %L, null, -7, 'issue', null, null, null)$q$, v_p, v_loc), 'INSUFFICIENT_STOCK');
  perform tests.assert(
    tests.error_detail(format($q$select private.apply_movement(%L, %L, null, -7, 'issue', null, null, null)$q$, v_p, v_loc))::jsonb
      @> jsonb_build_object('requested', 7, 'on_hand', 6),
    'INSUFFICIENT_STOCK detail carries requested and on_hand');
  perform tests.assert_throws(format($q$select private.apply_movement(%L, %L, null, -1, 'issue', null, null, null)$q$, v_p, v_loc2), 'INSUFFICIENT_STOCK');
  perform tests.assert_eq((select on_hand from public.stock_levels where product_id = v_p and location_id = v_loc), 6, 'a refused issue changes nothing');

  -- exactly to zero is fine, below zero is not
  perform private.apply_movement(v_p, v_loc, null, -6, 'issue', null, null, null);
  perform tests.assert_eq((select on_hand from public.stock_levels where product_id = v_p and location_id = v_loc), 0, 'down to zero');

  -- validation
  perform tests.assert_throws(format($q$select private.apply_movement(%L, %L, null, 0, 'adjust', null, null, null)$q$, v_p, v_loc), 'INVALID_QUANTITY');
  perform tests.assert_throws(format($q$select private.apply_movement(gen_random_uuid(), %L, null, 1, 'receive', null, null, null)$q$, v_loc), 'NOT_FOUND');
  perform tests.assert_throws(format($q$select private.apply_movement(%L, gen_random_uuid(), null, 1, 'receive', null, null, null)$q$, v_p), 'NOT_FOUND');
  update public.products set is_active = false where id = v_p;
  perform tests.assert_throws(format($q$select private.apply_movement(%L, %L, null, 1, 'receive', null, null, null)$q$, v_p, v_loc), 'PRODUCT_INACTIVE');
  update public.products set is_active = true where id = v_p;
  update public.locations set is_active = false where id = v_loc2;
  perform tests.assert_throws(format($q$select private.apply_movement(%L, %L, null, 1, 'receive', null, null, null)$q$, v_p, v_loc2), 'LOCATION_INACTIVE');

  -- lot rules
  perform tests.assert_throws(format($q$select private.apply_movement(%L, %L, null, 1, 'receive', null, null, null)$q$, v_plot, v_loc), 'LOT_REQUIRED');
  perform tests.assert_throws(format($q$select private.apply_movement(%L, %L, %L, 1, 'receive', null, null, null)$q$, v_plot, v_loc, v_lot_other), 'LOT_NOT_FOUND');
  perform tests.assert_throws(format($q$select private.apply_movement(%L, %L, gen_random_uuid(), 1, 'receive', null, null, null)$q$, v_plot, v_loc), 'LOT_NOT_FOUND');
  perform tests.assert_throws(format($q$select private.apply_movement(%L, %L, %L, 1, 'receive', null, null, null)$q$, v_p, v_loc, v_lot), 'LOT_NOT_ALLOWED');
  v_m := private.apply_movement(v_plot, v_loc, v_lot, 5, 'receive', null, null, null);
  perform tests.assert_eq(v_m.lot_id, v_lot, 'a lot movement keeps its lot');
  perform tests.assert_eq((select count(*) from public.stock_levels where product_id = v_plot), 1::bigint, 'one row per lot');

  -- immutable ledger
  perform tests.assert_throws(format('update public.stock_movements set reason = ''x'' where id = %L', v_m.id), 'IMMUTABLE_RECORD');
  perform tests.assert_throws(format('delete from public.stock_movements where id = %L', v_m.id), 'IMMUTABLE_RECORD');
  -- DB constraints
  perform tests.assert_throws(format($q$update public.stock_levels set on_hand = -1 where product_id = %L$q$, v_plot),
    'new row for relation "stock_levels" violates check constraint "stock_levels_on_hand_check"');

  perform tests.assert_ledger_consistent();
  perform tests.assert_cost_consistent();
end;
$$;

-- Serial lock (Phase 1 MINOR-3): a product with stock cannot switch serial tracking -----------------
do $$
declare
  v_c uuid := tests.make_customer();
  v_wh uuid := tests.make_warehouse();
  v_loc uuid := tests.make_location(v_wh);
  v_p uuid := tests.make_product(v_c);
  v_q uuid := tests.make_product(v_c);
  v_staff uuid := tests.create_user('staff');
begin
  perform tests.set_tracking(v_p, false, false, false);
  perform tests.set_tracking(v_q, false, false, false);
  perform tests.login_as(v_staff);
  perform tests.logout();

  perform private.apply_movement(v_p, v_loc, null, 3, 'receive', null, null, null);
  perform tests.assert_throws(format('update public.products set track_serial = true where id = %L', v_p), 'SERIAL_MODE_LOCKED');

  -- no stock yet: allowed. Emptied stock: allowed again.
  perform tests.set_tracking(v_q, null, null, true);
  perform tests.set_tracking(v_q, null, null, false);
  perform private.apply_movement(v_p, v_loc, null, -3, 'issue', null, null, null);
  perform tests.set_tracking(v_p, null, null, true);
  perform tests.assert((select track_serial from public.products where id = v_p), 'serial mode can change once the stock is gone');

  perform tests.assert_ledger_consistent();
  perform tests.assert_cost_consistent();
end;
$$;

-- Document numbers ---------------------------------------------------------------------------------
do $$
declare
  v_a text;
  v_b text;
begin
  v_a := private.next_document_no('GR');
  v_b := private.next_document_no('GR');
  perform tests.assert(v_a ~ '^GR-[0-9]{8}-[0-9]{4,}$', 'format GR-YYYYMMDD-####');
  perform tests.assert(v_a <> v_b, 'numbers are unique');
  perform tests.assert_eq(split_part(v_a, '-', 2), to_char((now() at time zone 'Asia/Bangkok')::date, 'YYYYMMDD'), 'the day is the Bangkok day');
  perform tests.assert((split_part(v_b, '-', 3)::integer) = split_part(v_a, '-', 3)::integer + 1, 'the counter counts up');
  perform tests.assert(private.next_document_no('GI') ~ '^GI-[0-9]{8}-[0-9]{4,}$', 'format GI-YYYYMMDD-####');
end;
$$;
