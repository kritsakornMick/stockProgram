-- Test helpers (docs/STANDARDS.md §8). scripts/run-db-tests.ts prepends this file to every
-- *.test.sql inside BEGIN ... ROLLBACK, so nothing created here or by a test is kept.

create schema tests;
grant usage on schema tests to anon, authenticated, service_role;

-- Creates an auth user and returns its id. The role and customer id go into raw_app_meta_data,
-- where the profile trigger added in Phase 1 will read them. Until that phase there is no
-- profiles table, so this only inserts the auth.users row. Call it as the superuser
-- (before login_as or after logout). p_role is text until the app_role enum exists.
create function tests.create_user(p_role text, p_customer_id uuid default null)
returns uuid
language plpgsql
as $$
declare
  v_id uuid := gen_random_uuid();
begin
  insert into auth.users (
    id, instance_id, aud, role, email, raw_app_meta_data, raw_user_meta_data, created_at, updated_at
  ) values (
    v_id,
    '00000000-0000-0000-0000-000000000000',
    'authenticated',
    'authenticated',
    v_id::text || '@test.invalid',
    jsonb_build_object('role', p_role, 'customer_id', p_customer_id),
    '{}'::jsonb,
    now(),
    now()
  );
  return v_id;
end;
$$;

-- Acts as an authenticated user. p_aal is the JWT assurance level ('aal1' or 'aal2').
create function tests.login_as(p_user_id uuid, p_aal text default 'aal1')
returns void
language plpgsql
as $$
begin
  perform set_config(
    'request.jwt.claims',
    json_build_object('sub', p_user_id, 'role', 'authenticated', 'aal', p_aal)::text,
    true
  );
  set local role authenticated;
end;
$$;

create function tests.login_anon()
returns void
language plpgsql
as $$
begin
  perform set_config('request.jwt.claims', json_build_object('role', 'anon')::text, true);
  set local role anon;
end;
$$;

-- Returns to the superuser. The JWT claims stay set, so auth.uid() still returns the last
-- user: this lets a test call security definer helpers (which clients cannot execute) on
-- behalf of that user.
create function tests.logout()
returns void
language plpgsql
as $$
begin
  reset role;
end;
$$;

create function tests.assert(p_condition boolean, p_message text)
returns void
language plpgsql
as $$
begin
  if p_condition is not true then
    raise exception 'ASSERT FAILED: %', p_message;
  end if;
end;
$$;

-- Both arguments need an explicit type (e.g. 'x'::text) or Postgres cannot resolve anyelement.
create function tests.assert_eq(p_actual anyelement, p_expected anyelement, p_message text)
returns void
language plpgsql
as $$
begin
  if p_actual is distinct from p_expected then
    raise exception 'ASSERT FAILED: % (expected %, got %)', p_message, p_expected, p_actual;
  end if;
end;
$$;

-- Runs p_sql and passes only if it raises an error whose message equals p_expected_message.
create function tests.assert_throws(p_sql text, p_expected_message text)
returns void
language plpgsql
as $$
begin
  begin
    execute p_sql;
  exception when others then
    if sqlerrm = p_expected_message then
      return;
    end if;
    raise exception 'ASSERT FAILED: expected error "%" but got "%" for: %',
      p_expected_message, sqlerrm, p_sql;
  end;
  raise exception 'ASSERT FAILED: expected error "%" but nothing was raised for: %',
    p_expected_message, p_sql;
end;
$$;

-- Runs a write (insert/update/delete) and passes only if it is blocked: either an error
-- (permission denied / row-level security violation) or zero affected rows.
create function tests.assert_write_blocked(p_sql text, p_message text)
returns void
language plpgsql
as $$
declare
  v_rows bigint;
begin
  begin
    execute p_sql;
    get diagnostics v_rows = row_count;
  exception
    when insufficient_privilege then
      return;
  end;
  if v_rows <> 0 then
    raise exception 'ASSERT FAILED: write was NOT blocked (% rows): % [%]', v_rows, p_message, p_sql;
  end if;
end;
$$;

-- Runs a write and passes only if it succeeds and affects at least one row.
create function tests.assert_write_allowed(p_sql text, p_message text)
returns void
language plpgsql
as $$
declare
  v_rows bigint;
begin
  execute p_sql;
  get diagnostics v_rows = row_count;
  if v_rows < 1 then
    raise exception 'ASSERT FAILED: write affected no rows: % [%]', p_message, p_sql;
  end if;
end;
$$;

-- Number of rows a select (given as a full query text) returns for the current role.
create function tests.visible(p_query text)
returns bigint
language plpgsql
as $$
declare
  v_count bigint;
begin
  execute 'select count(*) from (' || p_query || ') q' into v_count;
  return v_count;
end;
$$;

-- Fixture builders. Call them as the superuser (before login_as or after logout).
create function tests.make_customer(p_code text default null)
returns uuid
language plpgsql
as $$
declare
  v_id uuid;
begin
  insert into public.customers (code, name)
  values (coalesce(p_code, 'T' || upper(substr(md5(random()::text), 1, 8))), 'Test customer')
  returning id into v_id;
  return v_id;
end;
$$;

create function tests.make_warehouse(p_code text default null)
returns uuid
language plpgsql
as $$
declare
  v_id uuid;
begin
  insert into public.warehouses (code, name)
  values (coalesce(p_code, 'W' || upper(substr(md5(random()::text), 1, 8))), 'Test warehouse')
  returning id into v_id;
  return v_id;
end;
$$;

create function tests.make_product(p_customer_id uuid, p_sku text default null)
returns uuid
language plpgsql
as $$
declare
  v_id uuid;
begin
  insert into public.products (customer_id, sku, name)
  values (p_customer_id, coalesce(p_sku, 'SKU-' || substr(md5(random()::text), 1, 8)), 'Test product')
  returning id into v_id;
  return v_id;
end;
$$;

-- Stock fixtures (Phase 2) ----------------------------------------------------------------------
-- Creates an active storage location in a warehouse. Call as the superuser.
create function tests.make_location(p_warehouse_id uuid, p_code text default null, p_kind text default 'storage')
returns uuid
language plpgsql
as $$
declare
  v_id uuid;
begin
  insert into public.locations (warehouse_id, code, kind)
  values (p_warehouse_id, coalesce(p_code, 'L' || upper(substr(md5(random()::text), 1, 8))), p_kind::public.location_kind)
  returning id into v_id;
  return v_id;
end;
$$;

-- The automatically created RECEIVING or DAMAGED location of a warehouse.
create function tests.special_location(p_warehouse_id uuid, p_kind text)
returns uuid
language sql
as $$
  select id from public.locations where warehouse_id = p_warehouse_id and kind = p_kind::public.location_kind and is_active;
$$;

-- Sets the tracking flags of a product (pass null to keep a flag as it is).
create function tests.set_tracking(p_product_id uuid, p_lots boolean, p_expiry boolean, p_serial boolean default null)
returns void
language plpgsql
as $$
begin
  update public.products
     set track_lots = coalesce(p_lots, track_lots),
         track_expiry = coalesce(p_expiry, track_expiry),
         track_serial = coalesce(p_serial, track_serial)
   where id = p_product_id;
end;
$$;

create function tests.add_pack(p_product_id uuid, p_uom text, p_qty integer)
returns void
language sql
as $$
  insert into public.product_uoms (product_id, uom, label, qty_per_unit) values (p_product_id, p_uom, p_uom, p_qty);
$$;

-- Puts stock directly into the ledger as the superuser, bypassing the RPCs. Only for building a
-- state that a test then reads (reports); p_at sets the movement time.
create function tests.seed_movement(
  p_product_id uuid, p_location_id uuid, p_lot_id uuid, p_qty integer,
  p_type text default 'receive', p_at timestamptz default now(), p_reference_type text default null,
  p_reference_id uuid default null, p_actor uuid default null,
  p_unit_cost numeric default null
)
returns bigint
language plpgsql
as $$
declare
  v_balance integer;
  v_id bigint;
  v_pool_qty integer;
  v_pool_avg numeric;
  v_new_avg numeric;
begin
  insert into public.stock_levels (product_id, location_id, lot_id)
  values (p_product_id, p_location_id, p_lot_id)
  on conflict on constraint stock_levels_key do nothing;
  update public.stock_levels
     set on_hand = on_hand + p_qty
   where product_id = p_product_id and location_id = p_location_id and lot_id is not distinct from p_lot_id
  returning on_hand into v_balance;
  -- With a cost (positive quantities only) the movement is costed and the cost pool follows, with the
  -- same weighted average as private.apply_movement; the pool starts at the quantity before.
  if p_unit_cost is not null then
    insert into public.cost_pools (product_id, lot_id, qty)
    values (p_product_id, p_lot_id, greatest(v_balance - p_qty, 0))
    on conflict on constraint cost_pools_key do nothing;
    select qty, avg_unit_cost into v_pool_qty, v_pool_avg
      from public.cost_pools where product_id = p_product_id and lot_id is not distinct from p_lot_id;
    v_new_avg := case when v_pool_qty = 0 then p_unit_cost
                      when v_pool_avg is null then null
                      else round((v_pool_qty * v_pool_avg + p_qty * p_unit_cost) / (v_pool_qty + p_qty), 4) end;
    update public.cost_pools set qty = qty + p_qty, avg_unit_cost = v_new_avg
     where product_id = p_product_id and lot_id is not distinct from p_lot_id;
  end if;
  insert into public.stock_movements (
    product_id, location_id, lot_id, movement_type, qty_change, balance_after, reference_type, reference_id, actor_id, created_at,
    unit_cost, value_change, avg_cost_after
  ) values (
    p_product_id, p_location_id, p_lot_id, p_type::public.movement_type, p_qty, v_balance,
    p_reference_type, p_reference_id, coalesce(p_actor, gen_random_uuid()), p_at,
    p_unit_cost, round(p_qty * p_unit_cost, 2), v_new_avg
  ) returning id into v_id;
  return v_id;
end;
$$;

-- Ledger rules: the movements of every (product, location, lot) sum to on_hand, and every
-- balance_after equals the running sum. Call at the end of every stock test.
create function tests.assert_ledger_consistent()
returns void
language plpgsql
as $$
declare
  v_bad text;
begin
  select string_agg(format('%s/%s/%s ledger=%s on_hand=%s', k.product_id, k.location_id, k.lot_id, k.s, k.on_hand), '; ')
    into v_bad
    from (
      select coalesce(m.product_id, sl.product_id) as product_id,
             coalesce(m.location_id, sl.location_id) as location_id,
             coalesce(m.lot_id, sl.lot_id) as lot_id,
             coalesce(m.s, 0) as s, coalesce(sl.on_hand, 0) as on_hand
        from (select product_id, location_id, lot_id, sum(qty_change) as s
                from public.stock_movements group by 1, 2, 3) m
        full join public.stock_levels sl
          on sl.product_id = m.product_id and sl.location_id = m.location_id
         and sl.lot_id is not distinct from m.lot_id
    ) k
   where k.s <> k.on_hand;
  if v_bad is not null then
    raise exception 'LEDGER INCONSISTENT: %', v_bad;
  end if;

  select string_agg(format('movement %s balance_after=%s running=%s', x.id, x.balance_after, x.running), '; ')
    into v_bad
    from (
      select id, balance_after,
             sum(qty_change) over (partition by product_id, location_id, lot_id order by id) as running
        from public.stock_movements
    ) x
   where x.balance_after <> x.running;
  if v_bad is not null then
    raise exception 'BALANCE_AFTER INCONSISTENT: %', v_bad;
  end if;
end;
$$;

-- Serial rule: for every serial product, in_stock serials per (product, location, lot) equal on_hand.
create function tests.assert_serials_consistent()
returns void
language plpgsql
as $$
declare
  v_bad text;
begin
  select string_agg(format('%s/%s/%s serials=%s on_hand=%s', k.product_id, k.location_id, k.lot_id, k.n, k.on_hand), '; ')
    into v_bad
    from (
      select coalesce(s.product_id, l.product_id) as product_id,
             coalesce(s.location_id, l.location_id) as location_id,
             coalesce(s.lot_id, l.lot_id) as lot_id,
             coalesce(s.n, 0) as n, coalesce(l.on_hand, 0) as on_hand
        from (select product_id, location_id, lot_id, count(*) as n
                from public.serials where status = 'in_stock' group by 1, 2, 3) s
        full join (select sl.* from public.stock_levels sl
                     join public.products p on p.id = sl.product_id where p.track_serial) l
          on l.product_id = s.product_id and l.location_id = s.location_id
         and l.lot_id is not distinct from s.lot_id
    ) k
   where k.n <> k.on_hand;
  if v_bad is not null then
    raise exception 'SERIALS INCONSISTENT: %', v_bad;
  end if;
end;
$$;

-- Returns the detail of the error raised by running p_sql (null if it raised none).
create function tests.error_detail(p_sql text)
returns text
language plpgsql
as $$
declare
  v_detail text;
begin
  begin
    execute p_sql;
  exception when others then
    get stacked diagnostics v_detail = pg_exception_detail;
    return coalesce(v_detail, '');
  end;
  return null;
end;
$$;

-- Cost rule (Phase 3b): for every cost pool with a known average, the value in the ledger (the
-- value_change of its movements plus its revaluations) equals qty * avg within 0.01 per record
-- (every value_change is rounded to 2 decimals and the average to 4), and the pool quantity
-- equals the stock on hand of the same (product, lot). Pools with an unknown average have no
-- value to check. Call it at the end of every stock test, next to the ledger and serial checks.
create function tests.assert_cost_consistent()
returns void
language plpgsql
as $$
declare
  v_bad text;
begin
  select string_agg(
           format('pool %s/%s qty=%s on_hand=%s avg=%s ledger_value=%s records=%s',
                  x.product_id, x.lot_id, x.qty, x.on_hand, x.avg_unit_cost, x.ledger_value, x.records),
           '; ')
    into v_bad
    from (
      select cp.product_id, cp.lot_id, cp.qty, cp.avg_unit_cost,
             coalesce((select sum(m.value_change) from public.stock_movements m
                        where m.product_id = cp.product_id and m.lot_id is not distinct from cp.lot_id), 0)
             + coalesce((select sum(r.value_change) from public.cost_revaluations r
                          where r.product_id = cp.product_id and r.lot_id is not distinct from cp.lot_id), 0)
               as ledger_value,
             (select count(*) from public.stock_movements m
               where m.product_id = cp.product_id and m.lot_id is not distinct from cp.lot_id)
             + (select count(*) from public.cost_revaluations r
                 where r.product_id = cp.product_id and r.lot_id is not distinct from cp.lot_id)
               as records,
             coalesce((select sum(sl.on_hand) from public.stock_levels sl
                        where sl.product_id = cp.product_id and sl.lot_id is not distinct from cp.lot_id), 0)
               as on_hand
        from public.cost_pools cp
       where cp.avg_unit_cost is not null
    ) x
   where abs(x.ledger_value - x.qty * x.avg_unit_cost) > 0.01 * greatest(x.records, 1)
      or x.qty <> x.on_hand;
  if v_bad is not null then
    raise exception 'COST INCONSISTENT: %', v_bad;
  end if;
end;
$$;

-- Order fixtures (Phase 4) ----------------------------------------------------------------------
create function tests.recipient()
returns jsonb
language sql
as $$
  select '{"name": "ผู้รับทดสอบ", "phone": "0812345678", "address": "1 ถนนทดสอบ เขตทดสอบ กรุงเทพฯ", "postcode": "10110"}'::jsonb;
$$;

-- Creates an order as the logged-in staff user. Items: [{"product_id": "...", "qty": 3}, ...].
create function tests.new_order(p_customer uuid, p_warehouse uuid, p_items jsonb, p_order_no text default null)
returns uuid
language sql
as $$
  select (public.create_order(p_customer, p_warehouse, p_order_no, tests.recipient(), null, p_items, gen_random_uuid()) ->> 'id')::uuid;
$$;

-- Picks as the logged-in staff user.
create function tests.pick(
  p_item uuid, p_location uuid, p_lot uuid, p_qty integer,
  p_reason text default null, p_serials text[] default null, p_key uuid default gen_random_uuid()
)
returns jsonb
language sql
as $$
  select public.pick_item(p_item, p_location, p_lot, p_qty, p_key, p_reason, p_serials);
$$;

create function tests.item_of(p_order uuid, p_product uuid)
returns uuid
language sql
as $$
  select id from public.order_items where order_id = p_order and product_id = p_product;
$$;

-- Order rules: the picked quantity of a line equals its live picks; nothing is picked on a
-- cancelled order; a shipped or packed order is fully picked; returns never pass what was shipped;
-- every serial pick has one serial per unit.
create function tests.assert_orders_consistent()
returns void
language plpgsql
as $$
declare
  v_bad text;
begin
  select string_agg(format('item %s picked_qty=%s picks=%s', oi.id, oi.picked_qty, coalesce(p.s, 0)), '; ')
    into v_bad
    from public.order_items oi
    left join (
      select order_item_id, sum(qty) as s from public.order_picks where not reversed group by 1
    ) p on p.order_item_id = oi.id
   where oi.picked_qty <> coalesce(p.s, 0);
  if v_bad is not null then
    raise exception 'ORDER PICKS INCONSISTENT: %', v_bad;
  end if;

  select string_agg(format('order %s status=%s', o.id, o.status), '; ') into v_bad
    from public.orders o
   where (o.status in ('packed', 'shipped')
          and exists (select 1 from public.order_items oi where oi.order_id = o.id and oi.picked_qty <> oi.qty))
      or (o.status in ('cancelled', 'pending')
          and exists (select 1 from public.order_items oi where oi.order_id = o.id and oi.picked_qty <> 0));
  if v_bad is not null then
    raise exception 'ORDER STATUS INCONSISTENT: %', v_bad;
  end if;

  select string_agg(format('item %s returned=%s picked=%s', oi.id, oi.returned_qty, oi.picked_qty), '; ') into v_bad
    from public.order_items oi
   where oi.returned_qty > oi.picked_qty;
  if v_bad is not null then
    raise exception 'ORDER RETURNS INCONSISTENT: %', v_bad;
  end if;

  select string_agg(format('pick %s qty=%s serials=%s', op.id, op.qty, s.n), '; ') into v_bad
    from public.order_picks op
    join (select order_pick_id, count(*) as n from public.order_pick_serials group by 1) s on s.order_pick_id = op.id
   where op.qty <> s.n;
  if v_bad is not null then
    raise exception 'ORDER SERIAL PICKS INCONSISTENT: %', v_bad;
  end if;
end;
$$;

create function tests.ship_order(p_customer uuid, p_warehouse uuid, p_items jsonb, p_picks jsonb)
returns uuid
language plpgsql
as $$
-- Creates an order, picks it as described and ships it (as the logged-in staff user).
-- p_picks: [{"product_id": "...", "location_id": "...", "lot_id": null, "qty": 3, "serials": ["..."]}]
declare
  v_order uuid := tests.new_order(p_customer, p_warehouse, p_items);
  v_pick jsonb;
begin
  for v_pick in select * from jsonb_array_elements(p_picks) loop
    perform tests.pick(
      tests.item_of(v_order, (v_pick ->> 'product_id')::uuid),
      (v_pick ->> 'location_id')::uuid,
      (v_pick ->> 'lot_id')::uuid,
      (v_pick ->> 'qty')::integer,
      null,
      case when v_pick ? 'serials' then array(select jsonb_array_elements_text(v_pick -> 'serials')) end);
  end loop;
  perform public.mark_packed(v_order, gen_random_uuid());
  perform public.mark_shipped(v_order, 'FLASH', null, 'TH' || upper(substr(md5(random()::text), 1, 8)), gen_random_uuid());
  return v_order;
end;
$$;

-- Shipment fixtures (simple flow) ---------------------------------------------------------------
-- [{product_id, qty}] from alternating product id and quantity arguments.
create function tests.lines(variadic p_pairs text[])
returns jsonb
language sql
as $$
  select coalesce(jsonb_agg(jsonb_build_object('product_id', p_pairs[i], 'qty', p_pairs[i + 1]::integer)), '[]'::jsonb)
    from generate_series(1, cardinality(p_pairs), 2) i;
$$;

-- on_hand of one (product, location, lot), 0 when there is no row.
create function tests.onhand(p_product uuid, p_location uuid, p_lot uuid default null)
returns integer
language sql
as $$
  select coalesce((select on_hand from public.stock_levels
                    where product_id = p_product and location_id = p_location and lot_id is not distinct from p_lot), 0);
$$;

-- Admin MFA switch (owner decision 2026-10-13). The dev database ships with admin_mfa_required =
-- false. Every test file runs under 'true', the strict rule the aal1/aal2 assertions were written
-- for; 105_admin_mfa_switch.test.sql sets it explicitly to cover both values.
update public.app_settings set value = 'true'::jsonb where key = 'admin_mfa_required';

-- Feature switches (owner-editable under /admin/settings). The tests are written for the
-- defaults (everything on) and must not depend on what the owner switched off while trying the
-- app; 350_features.test.sql sets them explicitly to cover both values. The five switches of the
-- simple flow (orders, counts, billing, pack sizes, advanced tools) are OFF in the dev database and in a fresh one,
-- and the tests of those features need them ON, so they are switched on here too.
update public.app_settings set value = 'true'::jsonb
 where key in (
   'feature_lots', 'feature_serials', 'feature_invoice_receiving', 'feature_portal',
   'feature_orders', 'feature_counts', 'feature_billing', 'feature_pack_sizes', 'feature_advanced_tools', 'feature_consumers'
 );

-- The two numeric/boolean settings the owner may edit under /admin/settings are pinned to what
-- the migrations seed, for the same reason (rolled back with the test).
update public.app_settings set value = '10'::jsonb where key = 'adjust_admin_threshold';
update public.app_settings set value = 'true'::jsonb where key = 'serial_default_new_products';
