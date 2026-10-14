-- Owner decision 2026-10-14: customers (brand owners, role `customer`) never see any money: no
-- cost, selling price, stock value, sales, revenue, gross profit, service fee, rate card or
-- invoice. Staff and admin keep everything. This replaces the earlier rule that a customer could
-- read its own costs, sales and finalized invoices.
--
-- The rule is enforced here, in the database, so a customer who calls the API directly (not only
-- through the portal screens) gets no money either:
--   1. the portal_* functions return no money; the two functions that only showed money are dropped;
--   2. the money columns have no select grant for `authenticated` (the same way the blind-count
--      columns of stock_count_lines are handled); staff read them through staff-only functions;
--   3. cost_pools, invoices and invoice_lines have no customer select policy any more.
-- Every other table that holds money (stock_movements, cost_revaluations, invoice_adjustments,
-- rate_cards, rate_card_lines) already had a staff-only or admin-only select policy.
--
-- Columns added to products, order_items, return_items or inbound_receipt_expected later need an
-- explicit `grant select (column)` to authenticated; a money column must NOT get one.

-- ---------------------------------------------------------------------------------------------
-- 1. Portal functions
-- ---------------------------------------------------------------------------------------------

-- These two exist only to show money to customers.
drop function public.portal_sales_by_product(date, date);
drop function public.portal_value_by_activity(date, date);

-- portal_kpis: the money numbers (stock value, lots without cost, sales, gross profit) are gone.
-- Two order numbers take their place.
drop function public.portal_kpis();

create function public.portal_kpis()
returns table (
  total_ea_on_hand bigint,
  skus_with_stock bigint,
  lots_near_bbd bigint,
  expired_lots bigint,
  received_week_ea bigint,
  issued_week_ea bigint,
  open_documents bigint,
  orders_in_progress bigint,
  shipped_week bigint
)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_customer uuid := private.portal_customer();
  v_today date := (now() at time zone 'Asia/Bangkok')::date;
  v_week_from timestamptz := ((v_today - (extract(isodow from v_today)::integer - 1))::timestamp at time zone 'Asia/Bangkok');
  v_end timestamptz := ((v_today + 1)::timestamp at time zone 'Asia/Bangkok');
begin
  return query
  select
    (select coalesce(sum(sl.on_hand), 0)
       from public.stock_levels sl
       join public.products p on p.id = sl.product_id and p.customer_id = v_customer
       join public.locations loc on loc.id = sl.location_id and loc.kind <> 'damaged'),
    (select count(distinct sl.product_id)
       from public.stock_levels sl
       join public.products p on p.id = sl.product_id and p.customer_id = v_customer
       join public.locations loc on loc.id = sl.location_id and loc.kind <> 'damaged'
      where sl.on_hand > 0),
    (select count(distinct sl.lot_id)
       from public.stock_levels sl
       join public.products p on p.id = sl.product_id and p.customer_id = v_customer
       join public.locations loc on loc.id = sl.location_id and loc.kind <> 'damaged'
       join public.lots l on l.id = sl.lot_id
      where sl.on_hand > 0 and l.expiry_date between v_today and v_today + 30),
    (select count(distinct sl.lot_id)
       from public.stock_levels sl
       join public.products p on p.id = sl.product_id and p.customer_id = v_customer
       join public.locations loc on loc.id = sl.location_id and loc.kind <> 'damaged'
       join public.lots l on l.id = sl.lot_id
      where sl.on_hand > 0 and l.expiry_date < v_today),
    (select coalesce(sum(m.qty_change), 0)
       from public.stock_movements m
       join public.products p on p.id = m.product_id and p.customer_id = v_customer
      where m.movement_type in ('receive', 'import') and m.created_at >= v_week_from and m.created_at < v_end),
    (select coalesce(-sum(m.qty_change), 0)
       from public.stock_movements m
       join public.products p on p.id = m.product_id and p.customer_id = v_customer
      where m.movement_type in ('issue', 'pick', 'unpick', 'return') and m.created_at >= v_week_from and m.created_at < v_end),
    (select count(*) from public.inbound_receipts r where r.customer_id = v_customer and r.status = 'open')
    + (select count(*) from public.outbound_issues i where i.customer_id = v_customer and i.status = 'open'),
    -- orders that are not shipped or cancelled yet
    (select count(*) from public.orders o
      where o.customer_id = v_customer and o.status in ('pending', 'picking', 'packed')),
    -- orders shipped since Monday (Bangkok time)
    (select count(*) from public.orders o
      where o.customer_id = v_customer and o.status = 'shipped'
        and o.shipped_at >= v_week_from and o.shipped_at < v_end);
end;
$$;

-- portal_stock: no unit cost and no value.
drop function public.portal_stock(text, text, integer);

create function public.portal_stock(
  p_search text default null,
  p_cursor text default null,
  p_limit integer default 50
)
returns table (
  sort_key text,
  material_code text,
  material_description text,
  lot_no text,
  bbd date,
  days_left integer,
  qty_ea bigint,
  qty_damaged_ea bigint,
  pack_display text
)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_customer uuid := private.portal_customer();
  v_today date := (now() at time zone 'Asia/Bangkok')::date;
  v_term text := nullif(btrim(p_search), '');
  v_pattern text;
  v_limit integer := coalesce(p_limit, 50);
begin
  if v_limit < 1 or v_limit > 200 then
    perform private.raise_error('VALIDATION_FAILED', 'limit must be between 1 and 200');
  end if;
  if char_length(p_cursor) > 400 then
    perform private.raise_error('VALIDATION_FAILED', 'cursor');
  end if;
  if v_term is not null then
    v_pattern := '%' || replace(replace(replace(v_term, '\', '\\'), '%', '\%'), '_', '\_') || '%';
  end if;

  return query
  select k.sort_key, k.sku, k.name, k.lot_no, k.expiry_date,
         (k.expiry_date - v_today)::integer,
         k.qty, k.qty_damaged,
         case
           when k.uom is null or k.qty_per_unit < 2 or k.qty < k.qty_per_unit
             then to_char(k.qty, 'FM999,999,999') || ' ' || k.unit
           else to_char(k.qty / k.qty_per_unit, 'FM999,999,999') || ' ' || k.uom
                || case when k.qty % k.qty_per_unit = 0 then ''
                        else ' + ' || to_char(k.qty % k.qty_per_unit, 'FM999,999,999') || ' ' || k.unit end
         end
    from (
      select a.*, u.uom, u.qty_per_unit,
             a.sku || chr(31) || coalesce(to_char(a.expiry_date, 'YYYY-MM-DD'), '9999-12-31') || chr(31) || coalesce(a.lot_no, '') as sort_key
        from (
          select p.id as product_id, p.sku, p.name, p.unit, l.lot_no, l.expiry_date,
                 coalesce(sum(sl.on_hand) filter (where loc.kind <> 'damaged'), 0)::bigint as qty,
                 coalesce(sum(sl.on_hand) filter (where loc.kind = 'damaged'), 0)::bigint as qty_damaged
            from public.stock_levels sl
            join public.products p on p.id = sl.product_id and p.customer_id = v_customer
            join public.locations loc on loc.id = sl.location_id
            left join public.lots l on l.id = sl.lot_id
           where sl.on_hand > 0
             and (v_pattern is null or p.sku ilike v_pattern or p.name ilike v_pattern)
           group by p.id, p.sku, p.name, p.unit, l.id, l.lot_no, l.expiry_date
        ) a
        left join lateral (
          select pu.uom, pu.qty_per_unit
            from public.product_uoms pu
           where pu.product_id = a.product_id and pu.is_active
           order by pu.qty_per_unit desc
           limit 1
        ) u on true
    ) k
   where p_cursor is null or k.sort_key collate "C" > p_cursor collate "C"
   order by k.sort_key collate "C"
   limit v_limit;
end;
$$;

-- portal_client_movements: no unit cost and no value. The location and staff name columns stay
-- (always null for a customer) so the shape of the staff report is kept.
drop function public.portal_client_movements(date, date, text);

create function public.portal_client_movements(
  p_from date,
  p_to date,
  p_activity_ref text default null
)
returns table (
  doc_type text,
  movement_date date,
  material_code text,
  material_description text,
  bbd date,
  qty_ea integer,
  activity text,
  received_date date,
  invoice_no text,
  delivered_date date,
  delivery_doc_no text,
  doc_no text,
  location_code text,
  actor_name text
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_customer uuid := private.portal_customer();
begin
  return query
  select q.doc_type, q.movement_date, q.material_code, q.material_description, q.bbd, q.qty_ea, q.activity,
         q.received_date, q.invoice_no, q.delivered_date, q.delivery_doc_no, q.doc_no,
         null::text, null::text
    from private.client_movements(v_customer, p_from, p_to, p_activity_ref, 'all') q;
end;
$$;

revoke all on function public.portal_kpis() from public, anon;
revoke all on function public.portal_stock(text, text, integer) from public, anon;
revoke all on function public.portal_client_movements(date, date, text) from public, anon;
grant execute on function public.portal_kpis() to authenticated;
grant execute on function public.portal_stock(text, text, integer) to authenticated;
grant execute on function public.portal_client_movements(date, date, text) to authenticated;

-- ---------------------------------------------------------------------------------------------
-- 2. Policies: cost pools, invoices and invoice lines are not readable by a customer
-- ---------------------------------------------------------------------------------------------

drop policy cost_pools_select on public.cost_pools;
create policy cost_pools_select on public.cost_pools
  for select to authenticated
  using ((select private.is_staff()));

drop policy invoices_select_customer on public.invoices;
drop policy invoice_lines_select_customer on public.invoice_lines;

-- ---------------------------------------------------------------------------------------------
-- 3. Money columns: no select grant for authenticated
-- ---------------------------------------------------------------------------------------------
-- Staff and customers share the database role `authenticated`, so a column grant cannot tell them
-- apart. The money columns therefore have no select grant for anyone; staff read them through the
-- staff-only functions product_prices and order_item_prices below. Writing them is unchanged
-- (insert and update grants and the staff-only policies stay). The security definer functions that
-- use these columns run as the table owner and are not affected.

revoke select on table public.products from authenticated;
grant select (
  id, customer_id, sku, name, description, unit, barcode, qr_code, reorder_point,
  track_lots, track_expiry, track_serial, is_active, created_at, updated_at
) on table public.products to authenticated;

revoke select on table public.order_items from authenticated;
grant select (id, order_id, product_id, qty, picked_qty, returned_qty)
  on table public.order_items to authenticated;

revoke select on table public.return_items from authenticated;
grant select (id, return_id, product_id, lot_id, qty, condition, location_id, movement_id)
  on table public.return_items to authenticated;

revoke select on table public.inbound_receipt_expected from authenticated;
grant select (id, receipt_id, product_id, expected_qty, lot_no, expiry_date)
  on table public.inbound_receipt_expected to authenticated;

-- ---------------------------------------------------------------------------------------------
-- 4. Staff-only readers of the hidden columns
-- ---------------------------------------------------------------------------------------------

create function public.product_prices(p_product_ids uuid[])
returns table (product_id uuid, standard_cost numeric, selling_price numeric)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if auth.uid() is null or not (select private.is_staff()) then
    perform private.raise_error('FORBIDDEN', 'staff only');
  end if;
  if p_product_ids is null or cardinality(p_product_ids) > 1000 then
    perform private.raise_error('VALIDATION_FAILED', 'product_ids: at most 1000');
  end if;
  return query
  select p.id, p.standard_cost, p.selling_price
    from public.products p
   where p.id = any (p_product_ids);
end;
$$;

create function public.order_item_prices(p_order_id uuid)
returns table (order_item_id uuid, unit_price numeric)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if auth.uid() is null or not (select private.is_staff()) then
    perform private.raise_error('FORBIDDEN', 'staff only');
  end if;
  return query
  select i.id, i.unit_price
    from public.order_items i
   where i.order_id = p_order_id;
end;
$$;

revoke all on function public.product_prices(uuid[]) from public, anon;
revoke all on function public.order_item_prices(uuid) from public, anon;
grant execute on function public.product_prices(uuid[]) to authenticated;
grant execute on function public.order_item_prices(uuid) to authenticated;
