-- Phase 3b / A, C: product cost, cost pools, revaluations.
-- Costing method: one pool per (product, lot); weighted average on receive/import; goods out at the
-- pool average; transfers and the damaged move keep the same pool and average.

create function tests.new_receipt3(p_customer uuid, p_warehouse uuid)
returns uuid
language sql
as $$
  select (public.create_inbound_receipt(p_customer, p_warehouse, 'INV-C', null, null, null, gen_random_uuid()) ->> 'id')::uuid;
$$;

-- Receives p_qty (in p_uom, default EA) with a cost typed per p_cost_uom (default EA).
create function tests.recv_cost(
  p_receipt uuid, p_product uuid, p_location uuid, p_qty integer, p_cost numeric default null,
  p_cost_uom text default null, p_uom text default null, p_lot text default null, p_expiry date default null
)
returns jsonb
language sql
as $$
  select public.receive_stock(p_receipt, p_product, p_location, p_qty, p_uom, p_lot, p_expiry, null,
                              gen_random_uuid(), null, false, p_cost, p_cost_uom);
$$;

create function tests.new_issue3(p_customer uuid, p_warehouse uuid)
returns uuid
language sql
as $$
  select (public.create_outbound_issue(p_customer, p_warehouse, null, 'Cost test', null, null, null, gen_random_uuid()) ->> 'id')::uuid;
$$;

create function tests.pool_avg(p_product uuid, p_lot uuid default null)
returns numeric
language sql
as $$
  select avg_unit_cost from public.cost_pools where product_id = p_product and lot_id is not distinct from p_lot;
$$;

create function tests.pool_qty(p_product uuid, p_lot uuid default null)
returns integer
language sql
as $$
  select qty from public.cost_pools where product_id = p_product and lot_id is not distinct from p_lot;
$$;

-- Weighted average, issue at the average, units, standard cost ---------------------------------------
do $$
declare
  v_c uuid := tests.make_customer();
  v_w uuid := tests.make_warehouse();
  v_recv uuid := tests.special_location(v_w, 'receiving');
  v_p uuid := tests.make_product(v_c, 'COST-1');
  v_pstd uuid := tests.make_product(v_c, 'COST-STD');
  v_pcs uuid := tests.make_product(v_c, 'COST-CS');
  v_staff uuid := tests.create_user('staff');
  v_r uuid;
  v_i uuid;
  v_res jsonb;
begin
  perform tests.set_tracking(v_p, false, false, false);
  perform tests.set_tracking(v_pstd, false, false, false);
  perform tests.set_tracking(v_pcs, false, false, false);
  update public.products set standard_cost = 8.5 where id = v_pstd;
  perform tests.add_pack(v_pcs, 'CS', 24);

  perform tests.login_as(v_staff);
  v_r := tests.new_receipt3(v_c, v_w);

  -- 10 EA at 20, then 30 EA at 24: the average is 23
  v_res := tests.recv_cost(v_r, v_p, v_recv, 10, 20);
  perform tests.assert_eq((v_res ->> 'unit_cost')::numeric, 20::numeric, 'the response carries the unit cost');
  perform tests.assert_eq((v_res ->> 'value_change')::numeric, 200.00::numeric, 'the response carries the value');
  perform tests.assert_eq(tests.pool_avg(v_p), 20::numeric, 'first receipt sets the average');
  perform tests.assert(
    (select unit_cost = 20 and value_change = 200.00 and avg_cost_after = 20 from public.stock_movements where id = (v_res ->> 'movement_id')::bigint),
    'the movement records unit cost, value and the average after it');
  perform tests.recv_cost(v_r, v_p, v_recv, 30, 24);
  perform tests.assert_eq(tests.pool_avg(v_p), 23::numeric, 'weighted average of 10@20 and 30@24 is 23');
  perform tests.assert_eq(tests.pool_qty(v_p), 40, 'pool quantity');

  -- an issue of 15 EA is worth -345.00 and leaves the average at 23
  v_i := tests.new_issue3(v_c, v_w);
  perform public.issue_stock(v_i, v_p, 15, null, null, null, gen_random_uuid());
  perform tests.assert(
    (select value_change = -345.00 and unit_cost = 23 and avg_cost_after = 23
       from public.stock_movements where product_id = v_p and movement_type = 'issue'),
    'issue of 15 at the average 23 = -345.00');
  perform tests.assert_eq(tests.pool_avg(v_p), 23::numeric, 'the average stays after an issue');
  perform tests.assert_eq(tests.pool_qty(v_p), 25, 'pool quantity after the issue');
  perform tests.logout();
  perform tests.assert_ledger_consistent();
  perform tests.assert_cost_consistent();

  -- no cost typed: the standard cost is used
  perform tests.login_as(v_staff);
  v_res := tests.recv_cost(v_r, v_pstd, v_recv, 4);
  perform tests.assert_eq((v_res ->> 'unit_cost')::numeric, 8.5::numeric, 'no cost typed: the standard cost');
  perform tests.assert_eq((v_res ->> 'value_change')::numeric, 34.00::numeric, '4 x 8.50');
  -- a typed cost wins over the standard cost
  perform tests.recv_cost(v_r, v_pstd, v_recv, 4, 9.5);
  perform tests.assert_eq(tests.pool_avg(v_pstd), 9::numeric, 'average of 4@8.5 and 4@9.5');

  -- a cost per CS becomes a cost per EA (480 / 24 = 20), the quantity may be typed in CS too
  v_res := tests.recv_cost(v_r, v_pcs, v_recv, 2, 480, 'CS', 'CS');
  perform tests.assert_eq((v_res ->> 'qty_ea')::integer, 48, '2 CS = 48 EA');
  perform tests.assert_eq((v_res ->> 'unit_cost')::numeric, 20::numeric, 'cost per CS 480 = 20 per EA');
  perform tests.assert_eq((v_res ->> 'value_change')::numeric, 960.00::numeric, '48 x 20.00');
  -- a cost per EA with the quantity typed in CS
  v_res := tests.recv_cost(v_r, v_pcs, v_recv, 1, 25, null, 'CS');
  perform tests.assert_eq((v_res ->> 'value_change')::numeric, 600.00::numeric, '24 EA x 25.00');
  -- a division that does not end: rounded to 4 decimals
  v_res := tests.recv_cost(v_r, v_pcs, v_recv, 1, 100, 'CS', 'CS');
  perform tests.assert_eq((v_res ->> 'unit_cost')::numeric, 4.1667::numeric, '100 per CS = 4.1667 per EA');
  perform tests.assert_throws(format('select tests.recv_cost(%L, %L, %L, 1, 10, ''XX'')', v_r, v_pcs, v_recv), 'UOM_NOT_FOUND');
  perform tests.logout();
  perform tests.assert_cost_consistent();
end;
$$;

-- Unknown costs and revaluation ----------------------------------------------------------------------
do $$
declare
  v_c uuid := tests.make_customer();
  v_w uuid := tests.make_warehouse();
  v_recv uuid := tests.special_location(v_w, 'receiving');
  v_p uuid := tests.make_product(v_c, 'COST-UNK');
  v_lotp uuid := tests.make_product(v_c, 'COST-UNKLOT');
  v_lot uuid;
  v_staff uuid := tests.create_user('staff');
  v_admin uuid := tests.create_user('admin');
  v_cust uuid := tests.create_user('customer', v_c);
  v_r uuid;
  v_res jsonb;
  v_key uuid := gen_random_uuid();
begin
  perform tests.set_tracking(v_p, false, false, false);
  perform tests.set_tracking(v_lotp, true, false, false);
  perform tests.login_as(v_staff);
  v_r := tests.new_receipt3(v_c, v_w);
  perform tests.recv_cost(v_r, v_p, v_recv, 10, 20);

  -- a receipt without any cost (no standard cost either) makes the pool unknown; receiving is not blocked
  v_res := tests.recv_cost(v_r, v_p, v_recv, 5);
  perform tests.assert_eq(tests.pool_avg(v_p), null::numeric, 'a receipt without cost makes the pool unknown');
  perform tests.assert_eq(tests.pool_qty(v_p), 15, 'the stock was received');
  perform tests.assert(
    (select unit_cost is null and value_change is null and avg_cost_after is null from public.stock_movements where id = (v_res ->> 'movement_id')::bigint),
    'the movement has no cost');
  -- it stays unknown even when a later receipt has a cost
  perform tests.recv_cost(v_r, v_p, v_recv, 5, 30);
  perform tests.assert_eq(tests.pool_avg(v_p), null::numeric, 'an unknown pool stays unknown after a costed receipt');
  perform tests.logout();
  perform tests.assert_cost_consistent();

  -- only an admin with aal2 can revalue
  perform tests.login_as(v_staff);
  perform tests.assert_throws(format('select public.revalue_cost_pool(%L, null, 22, ''supplier invoice checked'', gen_random_uuid())', v_p), 'FORBIDDEN');
  perform tests.logout();
  perform tests.login_as(v_admin, 'aal1');
  perform tests.assert_throws(format('select public.revalue_cost_pool(%L, null, 22, ''supplier invoice checked'', gen_random_uuid())', v_p), 'FORBIDDEN');
  perform tests.logout();
  perform tests.login_as(v_cust);
  perform tests.assert_throws(format('select public.revalue_cost_pool(%L, null, 22, ''supplier invoice checked'', gen_random_uuid())', v_p), 'FORBIDDEN');
  perform tests.logout();
  perform tests.login_anon();
  perform tests.assert_throws(format('select public.revalue_cost_pool(%L, null, 22, ''supplier invoice checked'', gen_random_uuid())', v_p), 'permission denied for function revalue_cost_pool');
  perform tests.logout();

  perform tests.login_as(v_admin, 'aal2');
  perform tests.assert_throws(format('select public.revalue_cost_pool(%L, null, 22, ''abc'', gen_random_uuid())', v_p), 'REASON_REQUIRED');
  perform tests.assert_throws(format('select public.revalue_cost_pool(%L, null, 22, null, gen_random_uuid())', v_p), 'REASON_REQUIRED');
  perform tests.assert_throws(format('select public.revalue_cost_pool(%L, null, -1, ''supplier invoice checked'', gen_random_uuid())', v_p), 'INVALID_COST');
  perform tests.assert_throws(format('select public.revalue_cost_pool(%L, null, 1.00001, ''supplier invoice checked'', gen_random_uuid())', v_p), 'INVALID_COST');
  perform tests.assert_throws(format('select public.revalue_cost_pool(%L, null, null, ''supplier invoice checked'', gen_random_uuid())', v_p), 'INVALID_COST');
  perform tests.assert_throws(format('select public.revalue_cost_pool(%L, %L, 22, ''supplier invoice checked'', gen_random_uuid())', v_p, gen_random_uuid()), 'LOT_NOT_ALLOWED');
  perform tests.assert_throws(format('select public.revalue_cost_pool(%L, null, 22, ''supplier invoice checked'', gen_random_uuid())', v_lotp), 'LOT_REQUIRED');
  perform tests.assert_throws(format('select public.revalue_cost_pool(%L, %L, 22, ''supplier invoice checked'', gen_random_uuid())', v_lotp, gen_random_uuid()), 'LOT_NOT_FOUND');
  perform tests.assert_throws('select public.revalue_cost_pool(gen_random_uuid(), null, 22, ''supplier invoice checked'', gen_random_uuid())', 'NOT_FOUND');

  -- the revaluation fixes the unknown pool: 20 EA at 22 = 440.00; the ledger held 200.00 + 150.00
  v_res := public.revalue_cost_pool(v_p, null, 22, '  supplier invoice checked ', v_key);
  perform tests.assert_eq((v_res ->> 'value_change')::numeric, 90.00::numeric, 'value change = 20 x 22 minus the 350.00 the ledger already holds (200.00 + 150.00)');
  perform tests.assert_eq(public.revalue_cost_pool(v_p, null, 22, '  supplier invoice checked ', v_key), v_res, 'replay returns the stored response');
  perform tests.assert_eq((select count(*) from public.cost_revaluations where product_id = v_p), 1::bigint, 'the replay wrote no second record');
  perform tests.assert_throws(format('select public.revalue_cost_pool(%L, null, 23, ''supplier invoice checked'', %L)', v_p, v_key), 'IDEMPOTENCY_CONFLICT');
  perform tests.logout();
  perform tests.assert_eq(tests.pool_avg(v_p), 22::numeric, 'the pool average is the new one');
  perform tests.assert(
    (select old_avg is null and new_avg = 22 and qty_at_time = 20 and value_change = 90.00
            and reason = 'supplier invoice checked' and actor_id = v_admin
       from public.cost_revaluations where product_id = v_p),
    'the revaluation record');
  perform tests.assert_cost_consistent();

  -- a second revaluation from a known average: value change = qty x (new - old)
  perform tests.login_as(v_admin, 'aal2');
  v_res := public.revalue_cost_pool(v_p, null, 21.5, 'second correction', gen_random_uuid());
  perform tests.assert_eq((v_res ->> 'value_change')::numeric, -10.00::numeric, '20 x (21.5 - 22)');
  perform tests.assert_eq((v_res ->> 'old_avg')::numeric, 22::numeric, 'the old average is recorded');
  perform tests.logout();
  perform tests.assert_cost_consistent();

  -- the records are append only
  perform tests.assert_throws(format('update public.cost_revaluations set reason = ''changed it'' where product_id = %L', v_p), 'IMMUTABLE_RECORD');
  perform tests.assert_throws(format('delete from public.cost_revaluations where product_id = %L', v_p), 'IMMUTABLE_RECORD');

  -- a lot: the pool is per lot
  insert into public.lots (product_id, lot_no) values (v_lotp, 'L1') returning id into v_lot;
  perform tests.login_as(v_staff);
  perform tests.recv_cost(v_r, v_lotp, v_recv, 10, 10, null, null, 'L1');
  perform tests.recv_cost(v_r, v_lotp, v_recv, 10, 30, null, null, 'L2');
  perform tests.logout();
  perform tests.assert_eq(tests.pool_avg(v_lotp, v_lot), 10::numeric, 'lot L1 has its own average');
  perform tests.assert_eq((select avg_unit_cost from public.cost_pools cp join public.lots l on l.id = cp.lot_id where cp.product_id = v_lotp and l.lot_no = 'L2'), 30::numeric, 'lot L2 has its own average');
  perform tests.assert_cost_consistent();
end;
$$;

-- Transfers, the damaged move and found stock ----------------------------------------------------------
do $$
declare
  v_c uuid := tests.make_customer();
  v_w uuid := tests.make_warehouse();
  v_recv uuid := tests.special_location(v_w, 'receiving');
  v_dmg uuid := tests.special_location(v_w, 'damaged');
  v_s1 uuid := tests.make_location(v_w, 'CT-S1');
  v_s2 uuid := tests.make_location(v_w, 'CT-S2');
  v_p uuid := tests.make_product(v_c, 'COST-MOVE');
  v_empty uuid := tests.make_product(v_c, 'COST-EMPTY');
  v_staff uuid := tests.create_user('staff');
  v_admin uuid := tests.create_user('admin');
  v_r uuid;
  v_ref uuid;
  v_value numeric;
begin
  perform tests.set_tracking(v_p, false, false, false);
  perform tests.set_tracking(v_empty, false, false, false);
  update public.products set standard_cost = 8 where id = v_empty;

  perform tests.login_as(v_staff);
  v_r := tests.new_receipt3(v_c, v_w);
  perform tests.recv_cost(v_r, v_p, v_s1, 10, 20);
  select coalesce(sum(value_change), 0) into v_value from public.stock_movements where product_id = v_p;
  perform tests.assert_eq(v_value, 200.00::numeric, 'value before the moves');

  -- a transfer does not change the total value: the two legs cancel out
  perform public.transfer_stock(v_p, null, v_s1, v_s2, 4, gen_random_uuid());
  perform tests.assert_eq(
    (select sum(value_change) from public.stock_movements where product_id = v_p and movement_type in ('transfer_out', 'transfer_in')),
    0.00::numeric, 'the legs of a transfer cancel out');
  perform tests.assert(
    (select bool_and(unit_cost = 20) from public.stock_movements where product_id = v_p and movement_type in ('transfer_out', 'transfer_in')),
    'both legs are written at the pool average');
  perform tests.assert_eq(tests.pool_avg(v_p), 20::numeric, 'the average is unchanged by a transfer');
  perform tests.assert_eq(tests.pool_qty(v_p), 10, 'the pool quantity is unchanged by a transfer');

  -- moving the whole stock (the pool is empty between the legs) keeps the value too
  perform public.transfer_stock(v_p, null, v_s1, v_s2, 6, gen_random_uuid());
  perform public.transfer_stock(v_p, null, v_s2, v_recv, 10, gen_random_uuid());
  perform tests.assert_eq(tests.pool_avg(v_p), 20::numeric, 'the average survives moving all the stock');
  perform tests.assert_eq(
    (select sum(value_change) from public.stock_movements where product_id = v_p), 200.00::numeric,
    'the total value is still 200.00 after the transfers');

  -- the damaged move: the stock stays in the same pool, the value is unchanged
  perform public.adjust_stock(v_p, v_recv, null, -3, 'damaged', null, gen_random_uuid());
  perform tests.assert_eq(
    (select sum(value_change) from public.stock_movements where product_id = v_p), 200.00::numeric,
    'the damaged move keeps the total value');
  perform tests.assert(
    (select value_change = -60.00 from public.stock_movements where product_id = v_p and movement_type = 'adjust' and qty_change = -3),
    'the loss leg is worth -3 x 20');
  perform tests.assert(
    (select value_change = 60.00 from public.stock_movements where product_id = v_p and movement_type = 'adjust' and qty_change = 3 and location_id = v_dmg),
    'the damaged leg is worth +3 x 20');
  perform tests.assert_eq(tests.pool_avg(v_p), 20::numeric, 'the average is unchanged by the damaged move');
  perform tests.assert_eq(tests.pool_qty(v_p), 10, 'the damaged stock is still in the pool');

  -- moving the whole pool into the damaged location also keeps the value
  perform public.adjust_stock(v_p, v_recv, null, -7, 'damaged', null, gen_random_uuid());
  perform tests.assert_eq(tests.pool_avg(v_p), 20::numeric, 'the average survives moving all stock to damaged');
  perform tests.assert_eq(
    (select sum(value_change) from public.stock_movements where product_id = v_p), 200.00::numeric,
    'the total value is unchanged after everything is damaged');

  -- found stock is valued at the pool average
  perform public.adjust_stock(v_p, v_recv, null, 2, 'found', null, gen_random_uuid());
  perform tests.assert(
    (select unit_cost = 20 and value_change = 40.00 and avg_cost_after = 20
       from public.stock_movements where product_id = v_p and movement_type = 'adjust' and qty_change = 2),
    'found stock is valued at the average');
  perform tests.assert_eq(tests.pool_avg(v_p), 20::numeric, 'found stock does not change the average');

  -- a loss is an issue at the average
  perform public.adjust_stock(v_p, v_recv, null, -2, 'lost', null, gen_random_uuid());
  perform tests.assert(
    (select value_change = -40.00 from public.stock_movements where product_id = v_p and movement_type = 'adjust' and qty_change = -2 and reason like 'lost%'),
    'a loss leaves at the average');

  -- found stock into an empty pool: the standard cost
  perform public.adjust_stock(v_empty, v_recv, null, 5, 'found', null, gen_random_uuid());
  perform tests.assert(
    (select unit_cost = 8 and value_change = 40.00 and avg_cost_after = 8 from public.stock_movements where product_id = v_empty),
    'found stock in an empty pool uses the standard cost');
  perform tests.assert_eq(tests.pool_avg(v_empty), 8::numeric, 'the standard cost starts the pool');
  perform tests.logout();
  perform tests.assert_ledger_consistent();
  perform tests.assert_cost_consistent();

  -- a cost may only be given on receive and import
  perform tests.assert_throws(
    format('select private.apply_movement(%L, %L, null, 1, ''adjust'', null, null, null, null, null, 5)', v_p, v_recv),
    'VALIDATION_FAILED');
  perform tests.assert_throws(
    format('select private.apply_movement(%L, %L, null, -1, ''receive'', null, null, null, null, null, 5)', v_p, v_recv),
    'VALIDATION_FAILED');
  perform tests.assert_throws(
    format('select private.apply_movement(%L, %L, null, 1, ''receive'', null, null, null, null, null, -5)', v_p, v_recv),
    'INVALID_COST');
end;
$$;

-- Input rules: INVALID_COST, expected-list cost, standard cost on import --------------------------------
do $$
declare
  v_c uuid := tests.make_customer();
  v_w uuid := tests.make_warehouse();
  v_recv uuid := tests.special_location(v_w, 'receiving');
  v_p uuid := tests.make_product(v_c, 'COST-IN');
  v_pcs uuid := tests.make_product(v_c, 'COST-INCS');
  v_staff uuid := tests.create_user('staff');
  v_r uuid;
  v_res jsonb;
begin
  perform tests.set_tracking(v_p, false, false, false);
  perform tests.set_tracking(v_pcs, false, false, false);
  perform tests.add_pack(v_pcs, 'CS', 24);
  perform tests.login_as(v_staff);
  v_r := tests.new_receipt3(v_c, v_w);

  perform tests.assert_throws(format('select tests.recv_cost(%L, %L, %L, 1, -1)', v_r, v_p, v_recv), 'INVALID_COST');
  perform tests.assert_throws(format('select tests.recv_cost(%L, %L, %L, 1, 1.00001)', v_r, v_p, v_recv), 'INVALID_COST');
  perform tests.assert_throws(format('select tests.recv_cost(%L, %L, %L, 1, 99999999999)', v_r, v_p, v_recv), 'INVALID_COST');
  perform tests.assert_eq(tests.recv_cost(v_r, v_p, v_recv, 1, 0) ->> 'value_change', '0.00', 'a cost of 0 is allowed (free goods)');
  perform tests.assert_eq(tests.pool_avg(v_p), 0::numeric, 'the average of free goods is 0, not unknown');
  perform tests.assert_eq(tests.recv_cost(v_r, v_p, v_recv, 1, 0.0001) ->> 'unit_cost', '0.0001', 'four decimals are kept');

  -- the expected list carries a cost; receiving prefills from it, a typed cost wins
  perform tests.logout();
  v_r := null;
  perform tests.login_as(v_staff);
  v_r := tests.new_receipt3(v_c, v_w);
  perform public.set_receipt_expected(
    v_r,
    format('[{"sku": "COST-IN", "qty": 10, "unit_cost": 12.5}, {"sku": "COST-INCS", "qty": 2, "uom": "CS", "unit_cost": 480, "cost_uom": "CS"}]')::jsonb,
    gen_random_uuid());
  -- nobody reads that column through the API (a customer must not see costs), so the table owner checks it
  perform tests.logout();
  perform tests.assert_eq(
    (select unit_cost from public.inbound_receipt_expected where receipt_id = v_r and product_id = v_p), 12.5::numeric,
    'the expected line stores the cost per EA');
  perform tests.assert_eq(
    (select unit_cost from public.inbound_receipt_expected where receipt_id = v_r and product_id = v_pcs), 20::numeric,
    'a cost per CS on the expected line is stored per EA');
  perform tests.login_as(v_staff);
  perform tests.assert_eq(tests.recv_cost(v_r, v_pcs, v_recv, 2, null, null, 'CS') ->> 'unit_cost', '20.0000', 'receiving takes the cost of the expected line');
  v_res := tests.recv_cost(v_r, v_p, v_recv, 5, 15);
  perform tests.assert_eq(v_res ->> 'unit_cost', '15.0000', 'a typed cost wins over the expected line');
  perform tests.assert_throws(
    format('select public.set_receipt_expected(%L, ''[{"sku": "COST-IN", "qty": 1, "unit_cost": -2}]''::jsonb, gen_random_uuid())', tests.new_receipt3(v_c, v_w)),
    'INVALID_COST');
  perform tests.assert_throws(
    format('select public.set_receipt_expected(%L, ''[{"sku": "COST-IN", "qty": 1, "unit_cost": "abc"}]''::jsonb, gen_random_uuid())', tests.new_receipt3(v_c, v_w)),
    'INVALID_COST');

  -- stock import: a cost per row, a cost per CS, a bad cost names the row
  v_res := public.import_stock(
    v_c, v_w, 'OPEN-1', null, null,
    '[{"sku": "COST-IN", "qty": 10, "unit_cost": 5}, {"sku": "COST-INCS", "qty": 1, "uom": "CS", "unit_cost": 240, "cost_uom": "CS"}]'::jsonb,
    gen_random_uuid());
  perform tests.assert_eq((v_res ->> 'value_thb')::numeric, 290.00::numeric, 'the import reports its value: 10 x 5 + 24 x 10');
  perform tests.assert(
    (select unit_cost = 5 and value_change = 50.00 from public.stock_movements where product_id = v_p and movement_type = 'import'),
    'import movement cost');
  perform tests.assert_eq(
    tests.error_detail(format('select public.import_stock(%L, %L, null, null, null, ''[{"sku": "COST-IN", "qty": 1}, {"sku": "COST-IN", "qty": 1, "unit_cost": -3}]''::jsonb, gen_random_uuid())', v_c, v_w)),
    'row 2: unit_cost', 'a bad cost names its row');
  perform tests.assert_throws(
    format('select public.import_stock(%L, %L, null, null, null, ''[{"sku": "COST-IN", "qty": 1, "unit_cost": -3}]''::jsonb, gen_random_uuid())', v_c, v_w),
    'INVALID_COST');
  perform tests.logout();
  perform tests.assert_cost_consistent();
end;
$$;

-- import_products: standard_cost ---------------------------------------------------------------------
do $$
declare
  v_c uuid := tests.make_customer();
  v_staff uuid := tests.create_user('staff');
begin
  perform tests.login_as(v_staff);
  perform public.import_products(v_c, '[{"sku": "STD-1", "name": "One", "standard_cost": "12.3456"}, {"sku": "STD-2", "name": "Two"}]'::jsonb, false, gen_random_uuid());
  perform tests.logout();
  perform tests.assert_eq((select standard_cost from public.products where customer_id = v_c and sku = 'STD-1'), 12.3456::numeric, 'standard cost imported');
  perform tests.assert_eq((select standard_cost from public.products where customer_id = v_c and sku = 'STD-2'), null::numeric, 'no standard cost stays null');

  perform tests.login_as(v_staff);
  -- an update with a blank cost keeps the old one, a new value replaces it
  perform public.import_products(v_c, '[{"sku": "STD-1", "name": "One"}, {"sku": "STD-2", "name": "Two", "standard_cost": "7"}]'::jsonb, true, gen_random_uuid());
  perform tests.logout();
  perform tests.assert_eq((select standard_cost from public.products where customer_id = v_c and sku = 'STD-1'), 12.3456::numeric, 'blank cost keeps the old one');
  perform tests.assert_eq((select standard_cost from public.products where customer_id = v_c and sku = 'STD-2'), 7::numeric, 'a new cost replaces it');

  perform tests.login_as(v_staff);
  perform tests.assert_throws(format('select public.import_products(%L, ''[{"sku": "STD-3", "name": "Three", "standard_cost": "abc"}]''::jsonb, false, gen_random_uuid())', v_c), 'VALIDATION_FAILED');
  perform tests.assert_throws(format('select public.import_products(%L, ''[{"sku": "STD-3", "name": "Three", "standard_cost": "-1"}]''::jsonb, false, gen_random_uuid())', v_c), 'VALIDATION_FAILED');
  perform tests.assert_throws(format('select public.import_products(%L, ''[{"sku": "STD-3", "name": "Three", "standard_cost": "1.23456"}]''::jsonb, false, gen_random_uuid())', v_c), 'VALIDATION_FAILED');
  -- a staff user can edit the standard cost, and it is audited
  update public.products set standard_cost = 9 where customer_id = v_c and sku = 'STD-1';
  perform tests.logout();
  perform tests.assert(
    exists (select 1 from public.audit_log where table_name = 'products' and action = 'UPDATE'
              and (new_data ->> 'standard_cost')::numeric = 9 and (old_data ->> 'standard_cost')::numeric = 12.3456),
    'a change of the standard cost is in the audit log');
  -- a negative standard cost is refused by the table
  perform tests.assert_throws(format('update public.products set standard_cost = -1 where customer_id = %L', v_c), 'new row for relation "products" violates check constraint "products_standard_cost_check"');
end;
$$;

-- Access: RLS on cost_pools and cost_revaluations ----------------------------------------------------
do $$
declare
  v_a uuid := tests.make_customer();
  v_b uuid := tests.make_customer();
  v_w uuid := tests.make_warehouse();
  v_recv uuid := tests.special_location(v_w, 'receiving');
  v_pa uuid := tests.make_product(v_a, 'ACC-A');
  v_pb uuid := tests.make_product(v_b, 'ACC-B');
  v_staff uuid := tests.create_user('staff');
  v_admin uuid := tests.create_user('admin');
  v_ca uuid := tests.create_user('customer', v_a);
  v_cb uuid := tests.create_user('customer', v_b);
  v_ra uuid;
  v_rb uuid;
begin
  perform tests.set_tracking(v_pa, false, false, false);
  perform tests.set_tracking(v_pb, false, false, false);
  perform tests.login_as(v_staff);
  v_ra := tests.new_receipt3(v_a, v_w);
  v_rb := tests.new_receipt3(v_b, v_w);
  perform tests.recv_cost(v_ra, v_pa, v_recv, 5, 11);
  perform tests.recv_cost(v_rb, v_pb, v_recv, 5, 99);
  perform tests.logout();
  perform tests.login_as(v_admin, 'aal2');
  perform public.revalue_cost_pool(v_pa, null, 12, 'invoice corrected', gen_random_uuid());
  perform tests.logout();

  perform tests.login_as(v_staff);
  perform tests.assert_eq(tests.visible(format('select 1 from public.cost_pools where product_id in (%L, %L)', v_pa, v_pb)), 2::bigint, 'staff see every pool');
  perform tests.assert_eq(tests.visible(format('select 1 from public.cost_revaluations where product_id = %L', v_pa)), 1::bigint, 'staff see revaluations');
  perform tests.logout();

  perform tests.login_as(v_ca);
  -- owner decision 2026-10-14: a customer sees no money, not even for its own products
  perform tests.assert_eq(tests.visible(format('select 1 from public.cost_pools where product_id = %L', v_pa)), 0::bigint, 'customer A does not see the pool of its own product');
  perform tests.assert_eq(tests.visible(format('select 1 from public.cost_pools where product_id = %L', v_pb)), 0::bigint, 'customer A cannot see the pool of B');
  perform tests.assert_eq(tests.visible(format('select 1 from public.cost_revaluations where product_id = %L', v_pa)), 0::bigint, 'the reasons of corrections are internal');
  perform tests.assert_eq(tests.visible(format('select 1 from public.products where id = %L', v_pa)), 1::bigint, 'customer A still reads the product row of its own product');
  perform tests.assert_throws(format('select standard_cost from public.products where id = %L', v_pa), 'permission denied for table products');
  perform tests.assert_eq(tests.visible(format('select 1 from public.products where id = %L', v_pb)), 0::bigint, 'customer A cannot see the product of B');
  perform tests.logout();

  perform tests.login_as(v_cb);
  perform tests.assert_eq(tests.visible(format('select 1 from public.cost_pools where product_id = %L', v_pa)), 0::bigint, 'customer B cannot see the pool of A');
  perform tests.assert_eq(tests.visible(format('select 1 from public.cost_pools where product_id = %L', v_pb)), 0::bigint, 'customer B does not see the pool of its own product either');
  perform tests.logout();

  perform tests.login_anon();
  perform tests.assert_throws('select 1 from public.cost_pools', 'permission denied for table cost_pools');
  perform tests.assert_throws('select 1 from public.cost_revaluations', 'permission denied for table cost_revaluations');
  perform tests.logout();

  -- nobody writes to the tables directly
  foreach v_ra in array array[v_staff, v_admin, v_ca] loop
    perform tests.login_as(v_ra, 'aal2');
    perform tests.assert_write_blocked(format('insert into public.cost_pools (product_id, qty, avg_unit_cost) values (%L, 1, 1)', v_pa), 'insert into cost_pools');
    perform tests.assert_write_blocked(format('update public.cost_pools set avg_unit_cost = 1 where product_id = %L', v_pa), 'update cost_pools');
    perform tests.assert_write_blocked(format('delete from public.cost_pools where product_id = %L', v_pa), 'delete from cost_pools');
    perform tests.assert_write_blocked(format('insert into public.cost_revaluations (product_id, new_avg, qty_at_time, value_change, reason, actor_id) values (%L, 1, 1, 1, ''abcdef'', %L)', v_pa, v_ra), 'insert into cost_revaluations');
    perform tests.assert_write_blocked(format('update public.stock_movements set value_change = 0 where product_id = %L', v_pa), 'update stock_movements');
    perform tests.logout();
  end loop;
  perform tests.assert_cost_consistent();
end;
$$;

-- FEFO issue over two lots: each lot has its own pool and its own average ---------------------------------
do $$
declare
  v_c uuid := tests.make_customer();
  v_w uuid := tests.make_warehouse();
  v_recv uuid := tests.special_location(v_w, 'receiving');
  v_p uuid := tests.make_product(v_c, 'COST-FEFO');
  v_staff uuid := tests.create_user('staff');
  v_r uuid;
  v_i uuid;
  v_la uuid;
  v_lb uuid;
  v_today date := (now() at time zone 'Asia/Bangkok')::date;
begin
  perform tests.set_tracking(v_p, true, true, false);
  perform tests.login_as(v_staff);
  v_r := tests.new_receipt3(v_c, v_w);
  perform tests.recv_cost(v_r, v_p, v_recv, 10, 10, null, null, 'LOT-A', v_today + 60);
  perform tests.recv_cost(v_r, v_p, v_recv, 10, 30, null, null, 'LOT-B', v_today + 120);
  select id into v_la from public.lots where product_id = v_p and lot_no = 'LOT-A';
  select id into v_lb from public.lots where product_id = v_p and lot_no = 'LOT-B';

  -- 15 EA by FEFO: 10 from LOT-A at 10 and 5 from LOT-B at 30
  v_i := tests.new_issue3(v_c, v_w);
  perform public.issue_stock(v_i, v_p, 15, null, null, null, gen_random_uuid());
  perform tests.assert_eq(
    (select sum(value_change) from public.stock_movements where product_id = v_p and movement_type = 'issue' and lot_id = v_la),
    -100.00::numeric, 'LOT-A leaves at its own average');
  perform tests.assert_eq(
    (select sum(value_change) from public.stock_movements where product_id = v_p and movement_type = 'issue' and lot_id = v_lb),
    -150.00::numeric, 'LOT-B leaves at its own average');
  perform tests.assert_eq(tests.pool_qty(v_p, v_la), 0, 'LOT-A is empty');
  perform tests.assert_eq(tests.pool_qty(v_p, v_lb), 5, 'LOT-B has 5 left');
  perform tests.assert_eq(tests.pool_avg(v_p, v_la), 10::numeric, 'an empty pool keeps its last average');

  -- receiving into the emptied lot starts a new average (the old average is not mixed in)
  perform tests.recv_cost(v_r, v_p, v_recv, 4, 12, null, null, 'LOT-A', v_today + 60);
  perform tests.assert_eq(tests.pool_avg(v_p, v_la), 12::numeric, 'an empty pool takes the incoming cost');
  perform tests.logout();
  perform tests.assert_ledger_consistent();
  perform tests.assert_cost_consistent();
end;
$$;
