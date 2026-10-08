-- Phase 3b / A: product cost and stock value.
--
-- Costing method (owner decisions 2026-10-08, THB only):
--  * One cost pool per (product, lot) (lot_id null for products without lots). The pool holds the
--    quantity in EA over every location and warehouse and the weighted average cost per EA.
--  * Receive/import: new average = (qty_old*avg_old + qty_in*cost) / (qty_old + qty_in). The cost
--    is the one typed, else the product's standard cost, else unknown. An unknown cost makes the
--    pool unknown (null) until an admin revalues it. An empty pool takes the incoming cost.
--  * Goods out (issue, adjust down, damaged, lost) leave at the pool average; the average stays.
--  * Transfers and the move into the DAMAGED location stay in the same pool at the same average,
--    so their value change is zero overall. Found stock is valued at the average (or at the
--    standard cost while the pool is empty).
--  * stock_movements gets unit_cost and value_change (rounded half up to 2 decimals per
--    movement) plus avg_cost_after (the pool average after the movement, null while unknown), so
--    the value of any past day can be rebuilt from the immutable ledger.
--  * Lock order everywhere: stock_levels rows (location_id, lot_id) first, then cost pools
--    ordered by lot_id with the null lot first.

alter table public.products
  add column standard_cost numeric(14,4) check (standard_cost is null or standard_cost >= 0);

alter table public.stock_movements
  add column unit_cost numeric(14,4),
  add column value_change numeric(16,2),
  add column avg_cost_after numeric(14,4);

-- ---------------------------------------------------------------------------------------------
-- cost_pools: the running quantity and average cost per (product, lot). Written only by the
-- stock functions (no client write grants).
-- ---------------------------------------------------------------------------------------------
create table public.cost_pools (
  id uuid primary key default gen_random_uuid(),
  product_id uuid not null references public.products (id),
  lot_id uuid references public.lots (id),
  qty integer not null default 0 check (qty >= 0),
  avg_unit_cost numeric(14,4) check (avg_unit_cost is null or avg_unit_cost >= 0),
  updated_at timestamptz not null default now(),
  constraint cost_pools_key unique nulls not distinct (product_id, lot_id)
);

create index cost_pools_lot_id_idx on public.cost_pools (lot_id) where lot_id is not null;

-- ---------------------------------------------------------------------------------------------
-- cost_revaluations: an admin's correction of a pool average. Append only.
-- ---------------------------------------------------------------------------------------------
create table public.cost_revaluations (
  id uuid primary key default gen_random_uuid(),
  product_id uuid not null references public.products (id),
  lot_id uuid references public.lots (id),
  old_avg numeric(14,4),
  new_avg numeric(14,4) not null check (new_avg >= 0),
  qty_at_time integer not null check (qty_at_time >= 0),
  value_change numeric(16,2) not null,
  reason text not null check (char_length(btrim(reason)) >= 5),
  actor_id uuid not null,
  created_at timestamptz not null default now()
);

create index cost_revaluations_product_idx on public.cost_revaluations (product_id, lot_id, created_at);
create index cost_revaluations_lot_id_idx on public.cost_revaluations (lot_id) where lot_id is not null;

create trigger cost_revaluations_immutable
  before update or delete on public.cost_revaluations
  for each row execute function private.prevent_mutation();

alter table public.cost_pools enable row level security;
alter table public.cost_revaluations enable row level security;

revoke all on table public.cost_pools from anon, authenticated;
revoke all on table public.cost_revaluations from anon, authenticated;
grant select on table public.cost_pools to authenticated;
grant select on table public.cost_revaluations to authenticated;

-- Staff read every pool; a customer reads the pools of its own products.
create policy cost_pools_select on public.cost_pools
  for select to authenticated
  using (
    (select private.is_staff())
    or exists (
      select 1 from public.products p
       where p.id = cost_pools.product_id
         and p.customer_id = (select private.current_customer_id())
    )
  );

-- The reasons of corrections are internal: staff only.
create policy cost_revaluations_select on public.cost_revaluations
  for select to authenticated
  using ((select private.is_staff()));

-- ---------------------------------------------------------------------------------------------
-- Helpers (not callable by clients)
-- ---------------------------------------------------------------------------------------------

-- A cost must be 0 or more, at most 4 decimals, and fit numeric(14,4).
create function private.check_cost(p_cost numeric)
returns void
language plpgsql
immutable
set search_path = ''
as $$
begin
  if p_cost is null or p_cost < 0 or p_cost > 9999999999.9999 or scale(p_cost) > 4 then
    perform private.raise_error('INVALID_COST', 'a cost must be 0 or more with at most 4 decimals');
  end if;
end;
$$;

-- A cost typed per pack (for example per CS) becomes a cost per base unit (EA).
create function private.cost_per_base(p_product_id uuid, p_cost numeric, p_cost_uom text)
returns numeric
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_unit text;
  v_uom text := upper(nullif(btrim(p_cost_uom), ''));
  v_factor integer;
begin
  perform private.check_cost(p_cost);
  select p.unit into v_unit from public.products p where p.id = p_product_id;
  if not found then
    perform private.raise_error('NOT_FOUND', 'product');
  end if;
  if v_uom is null or v_uom = upper(v_unit) then
    return round(p_cost, 4);
  end if;
  select u.qty_per_unit into v_factor
    from public.product_uoms u
   where u.product_id = p_product_id and u.uom = v_uom and u.is_active;
  if not found then
    perform private.raise_error('UOM_NOT_FOUND', v_uom);
  end if;
  return round(p_cost / v_factor, 4);
end;
$$;

-- Creates the pool row of (product, lot) if it does not exist yet. A new pool starts with the
-- stock that is already there (p_delta_applied is a change to stock_levels that was already made
-- in this transaction and must not count). Call it only after the stock rows are locked.
create function private.ensure_cost_pool(p_product_id uuid, p_lot_id uuid, p_delta_applied integer default 0)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.cost_pools (product_id, lot_id, qty)
  select p_product_id, p_lot_id,
         greatest(coalesce(sum(sl.on_hand), 0) - coalesce(p_delta_applied, 0), 0)::integer
    from public.stock_levels sl
   where sl.product_id = p_product_id and sl.lot_id is not distinct from p_lot_id
  on conflict on constraint cost_pools_key do nothing;
end;
$$;

-- Locks the pools of one product for the given lots, ordered by lot_id with the null lot first
-- (missing pools are created in the same order). Multi-lot paths (FEFO issue, transfers, the
-- damaged move) call this after their stock rows are locked and before the first
-- apply_movement, so two transactions can never wait on each other in a circle.
create function private.lock_cost_pools(p_product_id uuid, p_lot_ids uuid[])
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_lot uuid;
begin
  for v_lot in select distinct l from unnest(p_lot_ids) as l order by l nulls first loop
    perform private.ensure_cost_pool(p_product_id, v_lot, 0);
  end loop;

  perform 1
     from public.cost_pools cp
    where cp.product_id = p_product_id
      and (cp.lot_id = any (p_lot_ids)
           or (cp.lot_id is null and exists (select 1 from unnest(p_lot_ids) as x where x is null)))
    order by cp.lot_id nulls first
      for update;
end;
$$;

-- ---------------------------------------------------------------------------------------------
-- apply_movement with costs. Otherwise identical to the version of 20261008100002. New:
--  * p_unit_cost (THB per EA): only for receive and import, else VALIDATION_FAILED.
--  * p_at_pool_cost: the second leg of a move into the DAMAGED location stays at the pool average.
-- ---------------------------------------------------------------------------------------------
drop function private.apply_movement(uuid, uuid, uuid, integer, public.movement_type, text, text, uuid, text, integer);

create function private.apply_movement(
  p_product_id uuid,
  p_location_id uuid,
  p_lot_id uuid,
  p_qty_change integer,
  p_type public.movement_type,
  p_reason text,
  p_reference_type text,
  p_reference_id uuid,
  p_entered_uom text default null,
  p_entered_qty integer default null,
  p_unit_cost numeric default null,
  p_at_pool_cost boolean default false
)
returns public.stock_movements
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := auth.uid();
  v_product public.products%rowtype;
  v_location public.locations%rowtype;
  v_lot_product uuid;
  v_balance integer;
  v_on_hand integer;
  v_movement public.stock_movements%rowtype;
  v_sellable_delta integer;
  v_after integer;
  v_customer_code text;
  v_pool public.cost_pools%rowtype;
  v_cost numeric;
  v_new_avg numeric;
  v_value numeric;
begin
  if v_actor is null then
    perform private.raise_error('FORBIDDEN', 'authentication required');
  end if;
  if p_qty_change is null or p_qty_change = 0 then
    perform private.raise_error('INVALID_QUANTITY', 'quantity must not be zero');
  end if;
  if p_unit_cost is not null then
    -- A cost is only given when goods come in from outside (receive, import).
    if p_type not in ('receive', 'import') or p_qty_change < 0 then
      perform private.raise_error('VALIDATION_FAILED', 'a unit cost is only allowed on receive and import');
    end if;
    perform private.check_cost(p_unit_cost);
  end if;

  select * into v_product from public.products where id = p_product_id;
  if not found then
    perform private.raise_error('NOT_FOUND', 'product');
  end if;
  if not v_product.is_active and p_qty_change > 0 then
    perform private.raise_error('PRODUCT_INACTIVE', v_product.sku);
  end if;

  select * into v_location from public.locations where id = p_location_id;
  if not found then
    perform private.raise_error('NOT_FOUND', 'location');
  end if;
  if not v_location.is_active and p_qty_change > 0 then
    perform private.raise_error('LOCATION_INACTIVE', v_location.code);
  end if;

  if v_product.track_lots then
    if p_lot_id is null then
      perform private.raise_error('LOT_REQUIRED', v_product.sku);
    end if;
    select l.product_id into v_lot_product from public.lots l where l.id = p_lot_id;
    if not found or v_lot_product <> p_product_id then
      perform private.raise_error('LOT_NOT_FOUND', v_product.sku);
    end if;
  elsif p_lot_id is not null then
    perform private.raise_error('LOT_NOT_ALLOWED', v_product.sku);
  end if;

  insert into public.stock_levels (product_id, location_id, lot_id)
  values (p_product_id, p_location_id, p_lot_id)
  on conflict on constraint stock_levels_key do nothing;

  update public.stock_levels sl
     set on_hand = sl.on_hand + p_qty_change,
         updated_at = now()
   where sl.product_id = p_product_id
     and sl.location_id = p_location_id
     and sl.lot_id is not distinct from p_lot_id
     and sl.on_hand + p_qty_change >= 0
  returning sl.on_hand into v_balance;

  if not found then
    select sl.on_hand into v_on_hand
      from public.stock_levels sl
     where sl.product_id = p_product_id
       and sl.location_id = p_location_id
       and sl.lot_id is not distinct from p_lot_id;
    perform private.raise_error(
      'INSUFFICIENT_STOCK',
      jsonb_build_object(
        'product_id', p_product_id,
        'location_id', p_location_id,
        'lot_id', p_lot_id,
        'requested', -p_qty_change,
        'on_hand', coalesce(v_on_hand, 0)
      )::text
    );
  end if;

  -- Cost (Phase 3b). The stock row is locked above; the cost pool of (product, lot) is locked
  -- here, so the lock order is always stock rows first, then pools (callers that touch several
  -- lots lock all their pools up front with private.lock_cost_pools, null lot first).
  perform private.ensure_cost_pool(p_product_id, p_lot_id, p_qty_change);
  select * into v_pool
    from public.cost_pools cp
   where cp.product_id = p_product_id and cp.lot_id is not distinct from p_lot_id
     for update;

  if p_qty_change > 0 then
    if p_type in ('receive', 'import') then
      -- Goods in: the cost typed, else the standard cost, else unknown.
      v_cost := coalesce(p_unit_cost, v_product.standard_cost);
      if v_pool.qty = 0 then
        v_new_avg := v_cost;
      elsif v_pool.avg_unit_cost is null or v_cost is null then
        v_new_avg := null;
      else
        v_new_avg := round(
          (v_pool.qty::numeric * v_pool.avg_unit_cost + p_qty_change::numeric * v_cost)
            / (v_pool.qty + p_qty_change), 4);
      end if;
    elsif p_type = 'transfer_in' or p_at_pool_cost then
      -- Stock that only changes place stays in the same pool at the same average.
      v_cost := v_pool.avg_unit_cost;
      v_new_avg := v_pool.avg_unit_cost;
    elsif v_pool.qty > 0 and v_pool.avg_unit_cost is not null then
      -- Found stock is valued at the pool average.
      v_cost := v_pool.avg_unit_cost;
      v_new_avg := v_pool.avg_unit_cost;
    elsif v_pool.qty = 0 then
      -- An empty pool has no average: the standard cost (if any) starts it.
      v_cost := v_product.standard_cost;
      v_new_avg := v_cost;
    else
      -- An unknown pool stays unknown until an admin revalues it.
      v_cost := v_product.standard_cost;
      v_new_avg := null;
    end if;
  else
    -- Goods out leave at the pool average, which does not change.
    v_cost := v_pool.avg_unit_cost;
    v_new_avg := v_pool.avg_unit_cost;
  end if;
  v_value := round(p_qty_change::numeric * v_cost, 2);

  update public.cost_pools cp
     set qty = cp.qty + p_qty_change,
         avg_unit_cost = v_new_avg,
         updated_at = now()
   where cp.id = v_pool.id;

  insert into public.stock_movements (
    product_id, location_id, lot_id, movement_type, qty_change, balance_after,
    entered_uom, entered_qty, reason, reference_type, reference_id, actor_id,
    unit_cost, value_change, avg_cost_after
  ) values (
    p_product_id, p_location_id, p_lot_id, p_type, p_qty_change, v_balance,
    p_entered_uom, p_entered_qty, p_reason, p_reference_type, p_reference_id, v_actor,
    v_cost, v_value, v_new_avg
  )
  returning * into v_movement;

  -- Low-stock alert.
  if v_product.reorder_point > 0 and p_type <> 'transfer_out' then
    v_sellable_delta := case when v_location.kind in ('storage', 'receiving') then p_qty_change else 0 end;
    if p_type = 'transfer_in' then
      -- The matching transfer_out of the same transfer (same reference) counts too.
      select v_sellable_delta + coalesce(sum(m.qty_change), 0)::integer into v_sellable_delta
        from public.stock_movements m
        join public.locations l on l.id = m.location_id
       where m.reference_type = 'transfer'
         and m.reference_id = p_reference_id
         and m.product_id = p_product_id
         and m.movement_type = 'transfer_out'
         and l.kind in ('storage', 'receiving');
    end if;

    if v_sellable_delta < 0 then
      select coalesce(sum(sl.on_hand), 0)::integer into v_after
        from public.stock_levels sl
        join public.locations l on l.id = sl.location_id
       where sl.product_id = p_product_id
         and l.kind in ('storage', 'receiving');

      if v_after - v_sellable_delta > v_product.reorder_point and v_after <= v_product.reorder_point then
        select c.code into v_customer_code from public.customers c where c.id = v_product.customer_id;
        insert into public.notifications (audience, customer_id, type, title, body, payload)
        select a.audience,
               case when a.audience = 'customer' then v_product.customer_id end,
               'low_stock',
               'สินค้าใกล้หมด: ' || v_product.sku,
               format('%s (%s) เหลือ %s EA จุดสั่งซื้อ %s EA',
                      v_product.name, v_product.sku, to_char(v_after, 'FM999,999,999'),
                      to_char(v_product.reorder_point, 'FM999,999,999')),
               jsonb_build_object(
                 'product_id', p_product_id,
                 'sku', v_product.sku,
                 'customer_id', v_product.customer_id,
                 'customer_code', v_customer_code,
                 'remaining_ea', v_after,
                 'reorder_point', v_product.reorder_point
               )
          from (values ('staff'), ('customer')) as a (audience);
      end if;
    end if;
  end if;

  return v_movement;
end;
$$;

revoke all on function private.check_cost(numeric) from public, anon, authenticated;
revoke all on function private.cost_per_base(uuid, numeric, text) from public, anon, authenticated;
revoke all on function private.ensure_cost_pool(uuid, uuid, integer) from public, anon, authenticated;
revoke all on function private.lock_cost_pools(uuid, uuid[]) from public, anon, authenticated;
revoke all on function private.apply_movement(uuid, uuid, uuid, integer, public.movement_type, text, text, uuid, text, integer, numeric, boolean) from public, anon, authenticated;

-- Stock that existed before costs: one pool per (product, lot) with the quantity and an unknown
-- average. An admin revalues it, or the next costed receipt into an empty pool starts it.
insert into public.cost_pools (product_id, lot_id, qty)
select sl.product_id, sl.lot_id, sum(sl.on_hand)::integer
  from public.stock_levels sl
 group by sl.product_id, sl.lot_id
having sum(sl.on_hand) > 0
on conflict on constraint cost_pools_key do nothing;
