-- Phase 2 / A2: the core stock function and its helpers. None of these can be called by a
-- client: the public RPCs of the next migrations run as the table owner and call them.

-- Converts a quantity in the unit the user entered (base unit or a pack size such as CS) to the
-- base unit (EA). A null uom or the product's own unit means x1.
create function private.to_base_qty(p_product_id uuid, p_uom text, p_qty integer)
returns integer
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_unit text;
  v_uom text := upper(nullif(btrim(p_uom), ''));
  v_factor integer;
  v_result bigint;
begin
  if p_qty is null or p_qty < 1 then
    perform private.raise_error('INVALID_QUANTITY', 'quantity must be at least 1');
  end if;

  select p.unit into v_unit from public.products p where p.id = p_product_id;
  if not found then
    perform private.raise_error('NOT_FOUND', 'product');
  end if;

  if v_uom is null or v_uom = upper(v_unit) then
    v_factor := 1;
  else
    select u.qty_per_unit into v_factor
      from public.product_uoms u
     where u.product_id = p_product_id and u.uom = v_uom and u.is_active;
    if not found then
      perform private.raise_error('UOM_NOT_FOUND', v_uom);
    end if;
  end if;

  v_result := p_qty::bigint * v_factor;
  if v_result not between 1 and 1000000 then
    perform private.raise_error('INVALID_QUANTITY', 'quantity must be between 1 and 1000000 in the base unit');
  end if;
  return v_result::integer;
end;
$$;

-- Makes sure the stock_levels rows for one product and lot exist at the given locations, then
-- locks them in ascending location_id order. Every code path that touches several rows of one
-- product uses this order (transfers, damaged adjustments, FEFO issue), so two transactions can
-- never wait on each other in a circle (docs/STANDARDS.md §5.8).
create function private.lock_stock_levels(p_product_id uuid, p_lot_id uuid, p_location_ids uuid[])
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_location uuid;
begin
  for v_location in select distinct l from unnest(p_location_ids) as l order by l loop
    insert into public.stock_levels (product_id, location_id, lot_id)
    values (p_product_id, v_location, p_lot_id)
    on conflict on constraint stock_levels_key do nothing;
  end loop;

  perform 1
     from public.stock_levels sl
    where sl.product_id = p_product_id
      and sl.lot_id is not distinct from p_lot_id
      and sl.location_id = any (p_location_ids)
    order by sl.location_id
      for update;
end;
$$;

-- The one place where stock changes. Validates the product, location and lot, applies the change
-- atomically (the update only succeeds while on_hand stays >= 0, so two parallel callers can never
-- take the same unit) and writes the ledger row with the balance after the change.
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
  p_entered_qty integer default null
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
begin
  if v_actor is null then
    perform private.raise_error('FORBIDDEN', 'authentication required');
  end if;
  if p_qty_change is null or p_qty_change = 0 then
    perform private.raise_error('INVALID_QUANTITY', 'quantity must not be zero');
  end if;

  select * into v_product from public.products where id = p_product_id;
  if not found then
    perform private.raise_error('NOT_FOUND', 'product');
  end if;
  if not v_product.is_active then
    perform private.raise_error('PRODUCT_INACTIVE', v_product.sku);
  end if;

  select * into v_location from public.locations where id = p_location_id;
  if not found then
    perform private.raise_error('NOT_FOUND', 'location');
  end if;
  if not v_location.is_active then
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

  insert into public.stock_movements (
    product_id, location_id, lot_id, movement_type, qty_change, balance_after,
    entered_uom, entered_qty, reason, reference_type, reference_id, actor_id
  ) values (
    p_product_id, p_location_id, p_lot_id, p_type, p_qty_change, v_balance,
    p_entered_uom, p_entered_qty, p_reason, p_reference_type, p_reference_id, v_actor
  )
  returning * into v_movement;

  return v_movement;
end;
$$;

-- Lot lookup used by receiving and importing: validates the lot rules of the product and returns
-- the lot id (creating the lot on first receipt). Null for products that do not track lots.
create function private.resolve_lot(p_product_id uuid, p_lot_no text, p_expiry_date date)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_product public.products%rowtype;
  v_lot_no text := nullif(btrim(p_lot_no), '');
  v_lot public.lots%rowtype;
begin
  select * into v_product from public.products where id = p_product_id;
  if not found then
    perform private.raise_error('NOT_FOUND', 'product');
  end if;

  if not v_product.track_lots then
    if v_lot_no is not null or p_expiry_date is not null then
      perform private.raise_error('LOT_NOT_ALLOWED', v_product.sku);
    end if;
    return null;
  end if;

  if v_lot_no is null then
    perform private.raise_error('LOT_REQUIRED', v_product.sku);
  end if;
  if char_length(v_lot_no) > 64 then
    perform private.raise_error('VALIDATION_FAILED', 'lot number is longer than 64 characters');
  end if;
  if v_product.track_expiry and p_expiry_date is null then
    perform private.raise_error('EXPIRY_REQUIRED', v_product.sku);
  end if;

  -- do nothing on conflict: a parallel receipt of the same new lot waits for the first insert
  -- to commit, then both read the same row.
  insert into public.lots (product_id, lot_no, expiry_date)
  values (p_product_id, v_lot_no, p_expiry_date)
  on conflict (product_id, lot_no) do nothing;

  select * into v_lot from public.lots where product_id = p_product_id and lot_no = v_lot_no;

  if p_expiry_date is not null and v_lot.expiry_date is distinct from p_expiry_date then
    perform private.raise_error('LOT_EXPIRY_MISMATCH', v_lot_no);
  end if;
  return v_lot.id;
end;
$$;

-- Not callable by clients (the public RPCs run as the owner).
revoke all on function private.to_base_qty(uuid, text, integer) from public, anon, authenticated;
revoke all on function private.lock_stock_levels(uuid, uuid, uuid[]) from public, anon, authenticated;
revoke all on function private.apply_movement(uuid, uuid, uuid, integer, public.movement_type, text, text, uuid, text, integer) from public, anon, authenticated;
revoke all on function private.resolve_lot(uuid, text, date) from public, anon, authenticated;
