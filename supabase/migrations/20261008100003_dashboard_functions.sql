-- Phase 3 / A4: read functions for the staff dashboard. All are security invoker (RLS applies to
-- the caller) and refuse non-staff callers. "Today" is the Bangkok date (docs/STANDARDS.md §5.10):
-- a day starts at 00:00 Asia/Bangkok, which is 17:00 UTC of the day before.
--
-- Definitions used by every function here (the low-stock figures are product-wide: a reorder
-- point belongs to the product, not to a warehouse, so they ignore the warehouse selector):
--  * sellable stock = on-hand in storage + receiving locations (the same as the low-stock alert in
--    private.apply_movement). Damaged and shipping locations are not sellable.
--  * "on hand" in the KPIs counts every location, like the totals row of /stock.
--  * An optional warehouse limits everything to the locations of that warehouse.

-- ---------------------------------------------------------------------------------------------
-- dashboard_stock_kpis: one row of numbers for the KPI cards.
-- ---------------------------------------------------------------------------------------------
create function public.dashboard_stock_kpis(p_warehouse_id uuid default null)
returns table (
  active_skus_with_stock bigint,
  total_units_ea bigint,
  low_stock_count bigint,
  near_expiry_lots bigint,
  expired_lots_on_hand bigint,
  receipts_today bigint,
  units_received_today bigint,
  units_issued_today bigint,
  open_receipts_with_discrepancy bigint,
  open_issues_missing_delivery_info bigint
)
language plpgsql
stable
security invoker
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_today date := (now() at time zone 'Asia/Bangkok')::date;
  v_start timestamptz := (v_today::timestamp at time zone 'Asia/Bangkok');
  v_end timestamptz := ((v_today + 1)::timestamp at time zone 'Asia/Bangkok');
begin
  if auth.uid() is null or not (select private.is_staff()) then
    perform private.raise_error('FORBIDDEN', 'staff only');
  end if;

  return query
  select
    (select count(distinct sl.product_id)
       from public.stock_levels sl
       join public.products p on p.id = sl.product_id and p.is_active
       join public.locations loc on loc.id = sl.location_id
      where sl.on_hand > 0 and (p_warehouse_id is null or loc.warehouse_id = p_warehouse_id)),
    (select coalesce(sum(sl.on_hand), 0)
       from public.stock_levels sl
       join public.locations loc on loc.id = sl.location_id
      where sl.on_hand > 0 and (p_warehouse_id is null or loc.warehouse_id = p_warehouse_id)),
    (select count(*)
       from public.products p
      where p.is_active and p.reorder_point > 0
        and coalesce((
          select sum(sl.on_hand)
            from public.stock_levels sl
            join public.locations loc on loc.id = sl.location_id
           where sl.product_id = p.id and loc.kind in ('storage', 'receiving')
        ), 0) <= p.reorder_point),
    (select count(distinct sl.lot_id)
       from public.stock_levels sl
       join public.lots l on l.id = sl.lot_id
       join public.locations loc on loc.id = sl.location_id
      where sl.on_hand > 0 and l.expiry_date between v_today and v_today + 30
        and (p_warehouse_id is null or loc.warehouse_id = p_warehouse_id)),
    (select count(distinct sl.lot_id)
       from public.stock_levels sl
       join public.lots l on l.id = sl.lot_id
       join public.locations loc on loc.id = sl.location_id
      where sl.on_hand > 0 and l.expiry_date < v_today
        and (p_warehouse_id is null or loc.warehouse_id = p_warehouse_id)),
    (select count(*)
       from public.inbound_receipts r
      where r.received_date = v_today and (p_warehouse_id is null or r.warehouse_id = p_warehouse_id)),
    (select coalesce(sum(m.qty_change), 0)
       from public.stock_movements m
       join public.locations loc on loc.id = m.location_id
      where m.movement_type = 'receive' and m.created_at >= v_start and m.created_at < v_end
        and (p_warehouse_id is null or loc.warehouse_id = p_warehouse_id)),
    (select coalesce(-sum(m.qty_change), 0)
       from public.stock_movements m
       join public.locations loc on loc.id = m.location_id
      where m.movement_type = 'issue' and m.created_at >= v_start and m.created_at < v_end
        and (p_warehouse_id is null or loc.warehouse_id = p_warehouse_id)),
    -- An open receipt that has an invoice list, has received something, and does not match yet.
    (select count(*)
       from public.inbound_receipts r
      where r.status = 'open' and (p_warehouse_id is null or r.warehouse_id = p_warehouse_id)
        and exists (select 1 from public.inbound_receipt_expected e where e.receipt_id = r.id)
        and exists (
          select 1 from public.stock_movements m
           where m.reference_type = 'inbound_receipt' and m.reference_id = r.id and m.movement_type = 'receive'
        )
        and exists (select 1 from private.receipt_reconciliation(r.id) x where x.status <> 'ok')),
    (select count(*)
       from public.outbound_issues i
      where i.status = 'open' and (p_warehouse_id is null or i.warehouse_id = p_warehouse_id)
        and (i.delivery_doc_no is null or i.delivered_date is null));
end;
$$;

-- ---------------------------------------------------------------------------------------------
-- dashboard_movements_daily: one row per Bangkok date (zero days included) for the in/out chart.
-- In = receive and import movements, out = issues.
-- ---------------------------------------------------------------------------------------------
create function public.dashboard_movements_daily(
  p_days integer default 30,
  p_warehouse_id uuid default null
)
returns table (
  day date,
  qty_in bigint,
  qty_out bigint
)
language plpgsql
stable
security invoker
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_today date := (now() at time zone 'Asia/Bangkok')::date;
  v_first date;
begin
  if auth.uid() is null or not (select private.is_staff()) then
    perform private.raise_error('FORBIDDEN', 'staff only');
  end if;
  if p_days is null or p_days < 1 or p_days > 366 then
    perform private.raise_error('VALIDATION_FAILED', 'days must be between 1 and 366');
  end if;
  v_first := v_today - (p_days - 1);

  return query
  select d.day,
         coalesce(sum(m.qty_change) filter (where m.movement_type in ('receive', 'import')), 0)::bigint,
         coalesce(-sum(m.qty_change) filter (where m.movement_type = 'issue'), 0)::bigint
    from generate_series(0, p_days - 1) as g (n)
    cross join lateral (select v_first + g.n as day) d
    left join public.stock_movements m
           on m.created_at >= (d.day::timestamp at time zone 'Asia/Bangkok')
          and m.created_at < ((d.day + 1)::timestamp at time zone 'Asia/Bangkok')
          and m.movement_type in ('receive', 'import', 'issue')
          and (
            p_warehouse_id is null
            or exists (
              select 1 from public.locations loc
               where loc.id = m.location_id and loc.warehouse_id = p_warehouse_id
            )
          )
   group by d.day
   order by d.day;
end;
$$;

-- ---------------------------------------------------------------------------------------------
-- low_stock_products: active products with a reorder point whose sellable stock is at or below
-- it, the lowest (relative to the reorder point) first.
-- ---------------------------------------------------------------------------------------------
create function public.low_stock_products(
  p_limit integer default 50
)
returns table (
  product_id uuid,
  sku text,
  product_name text,
  unit text,
  customer_id uuid,
  customer_code text,
  available bigint,
  reorder_point integer
)
language plpgsql
stable
security invoker
set search_path = ''
as $$
#variable_conflict use_column
begin
  if auth.uid() is null or not (select private.is_staff()) then
    perform private.raise_error('FORBIDDEN', 'staff only');
  end if;
  if p_limit is null or p_limit < 1 or p_limit > 500 then
    perform private.raise_error('VALIDATION_FAILED', 'limit must be between 1 and 500');
  end if;

  return query
  select s.product_id, s.sku, s.product_name, s.unit, s.customer_id, s.customer_code, s.available, s.reorder_point
    from (
      select p.id as product_id, p.sku, p.name as product_name, p.unit, p.customer_id,
             c.code as customer_code, p.reorder_point,
             coalesce((
               select sum(sl.on_hand)
                 from public.stock_levels sl
                 join public.locations loc on loc.id = sl.location_id
                where sl.product_id = p.id and loc.kind in ('storage', 'receiving')
             ), 0)::bigint as available
        from public.products p
        join public.customers c on c.id = p.customer_id
       where p.is_active and p.reorder_point > 0
    ) s
   where s.available <= s.reorder_point
   order by s.available - s.reorder_point, s.sku
   limit p_limit;
end;
$$;

-- ---------------------------------------------------------------------------------------------
-- expiring_lots: lots with stock whose BBD is within p_days (already expired lots included, and
-- listed first).
-- ---------------------------------------------------------------------------------------------
create function public.expiring_lots(
  p_days integer default 30,
  p_limit integer default 50,
  p_warehouse_id uuid default null
)
returns table (
  product_id uuid,
  sku text,
  product_name text,
  customer_id uuid,
  customer_code text,
  lot_id uuid,
  lot_no text,
  expiry_date date,
  days_left integer,
  on_hand bigint,
  location_count bigint
)
language plpgsql
stable
security invoker
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_today date := (now() at time zone 'Asia/Bangkok')::date;
begin
  if auth.uid() is null or not (select private.is_staff()) then
    perform private.raise_error('FORBIDDEN', 'staff only');
  end if;
  if p_days is null or p_days < 0 or p_days > 3650 then
    perform private.raise_error('VALIDATION_FAILED', 'days must be between 0 and 3650');
  end if;
  if p_limit is null or p_limit < 1 or p_limit > 500 then
    perform private.raise_error('VALIDATION_FAILED', 'limit must be between 1 and 500');
  end if;

  return query
  select p.id, p.sku, p.name, p.customer_id, c.code, l.id, l.lot_no, l.expiry_date,
         (l.expiry_date - v_today)::integer,
         sum(sl.on_hand)::bigint,
         count(*)::bigint
    from public.stock_levels sl
    join public.lots l on l.id = sl.lot_id
    join public.products p on p.id = sl.product_id
    join public.customers c on c.id = p.customer_id
    join public.locations loc on loc.id = sl.location_id
   where sl.on_hand > 0
     and l.expiry_date is not null
     and l.expiry_date <= v_today + p_days
     and (p_warehouse_id is null or loc.warehouse_id = p_warehouse_id)
   group by p.id, p.sku, p.name, p.customer_id, c.code, l.id, l.lot_no, l.expiry_date
   order by l.expiry_date, p.sku, l.lot_no
   limit p_limit;
end;
$$;

-- ---------------------------------------------------------------------------------------------
-- recent_movements: the newest ledger rows for the activity feed.
-- ---------------------------------------------------------------------------------------------
create function public.recent_movements(
  p_limit integer default 20,
  p_warehouse_id uuid default null
)
returns table (
  id bigint,
  created_at timestamptz,
  movement_type public.movement_type,
  sku text,
  product_name text,
  qty_change integer,
  location_code text,
  doc_no text,
  actor_name text
)
language plpgsql
stable
security invoker
set search_path = ''
as $$
#variable_conflict use_column
begin
  if auth.uid() is null or not (select private.is_staff()) then
    perform private.raise_error('FORBIDDEN', 'staff only');
  end if;
  if p_limit is null or p_limit < 1 or p_limit > 200 then
    perform private.raise_error('VALIDATION_FAILED', 'limit must be between 1 and 200');
  end if;

  return query
  select m.id, m.created_at, m.movement_type, p.sku, p.name, m.qty_change, loc.code,
         coalesce(r.receipt_no, i.issue_no), pr.full_name
    from public.stock_movements m
    join public.products p on p.id = m.product_id
    join public.locations loc on loc.id = m.location_id
    left join public.inbound_receipts r
           on r.id = m.reference_id and m.reference_type in ('inbound_receipt', 'stock_import')
    left join public.outbound_issues i
           on i.id = m.reference_id and m.reference_type = 'outbound_issue'
    left join public.profiles pr on pr.id = m.actor_id
   where p_warehouse_id is null or loc.warehouse_id = p_warehouse_id
   order by m.id desc
   limit p_limit;
end;
$$;

-- ---------------------------------------------------------------------------------------------
-- dashboard_pending_documents: the "documents waiting" list. Open receipts that received goods
-- and still differ from the invoice, and open issues without a delivery document or date.
-- ---------------------------------------------------------------------------------------------
create function public.dashboard_pending_documents(
  p_limit integer default 20,
  p_warehouse_id uuid default null
)
returns table (
  doc_kind text,
  doc_id uuid,
  doc_no text,
  customer_code text,
  reference_no text,
  problem text,
  created_at timestamptz
)
language plpgsql
stable
security invoker
set search_path = ''
as $$
#variable_conflict use_column
begin
  if auth.uid() is null or not (select private.is_staff()) then
    perform private.raise_error('FORBIDDEN', 'staff only');
  end if;
  if p_limit is null or p_limit < 1 or p_limit > 200 then
    perform private.raise_error('VALIDATION_FAILED', 'limit must be between 1 and 200');
  end if;

  return query
  select q.doc_kind, q.doc_id, q.doc_no, q.customer_code, q.reference_no, q.problem, q.created_at
    from (
      select 'receipt'::text as doc_kind, r.id as doc_id, r.receipt_no as doc_no, c.code as customer_code,
             r.supplier_invoice_no as reference_no, 'discrepancy'::text as problem, r.created_at
        from public.inbound_receipts r
        join public.customers c on c.id = r.customer_id
       where r.status = 'open' and (p_warehouse_id is null or r.warehouse_id = p_warehouse_id)
         and exists (select 1 from public.inbound_receipt_expected e where e.receipt_id = r.id)
         and exists (
           select 1 from public.stock_movements m
            where m.reference_type = 'inbound_receipt' and m.reference_id = r.id and m.movement_type = 'receive'
         )
         and exists (select 1 from private.receipt_reconciliation(r.id) x where x.status <> 'ok')
      union all
      select 'issue', i.id, i.issue_no, c.code, i.delivery_doc_no,
             case
               when i.delivery_doc_no is null and i.delivered_date is null then 'missing_delivery_info'
               when i.delivery_doc_no is null then 'missing_delivery_doc'
               else 'missing_delivery_date'
             end,
             i.created_at
        from public.outbound_issues i
        join public.customers c on c.id = i.customer_id
       where i.status = 'open' and (p_warehouse_id is null or i.warehouse_id = p_warehouse_id)
         and (i.delivery_doc_no is null or i.delivered_date is null)
    ) q
   order by q.created_at desc, q.doc_no
   limit p_limit;
end;
$$;

revoke all on function public.dashboard_stock_kpis(uuid) from public, anon;
revoke all on function public.dashboard_movements_daily(integer, uuid) from public, anon;
revoke all on function public.low_stock_products(integer) from public, anon;
revoke all on function public.expiring_lots(integer, integer, uuid) from public, anon;
revoke all on function public.recent_movements(integer, uuid) from public, anon;
revoke all on function public.dashboard_pending_documents(integer, uuid) from public, anon;
grant execute on function public.dashboard_stock_kpis(uuid) to authenticated;
grant execute on function public.dashboard_movements_daily(integer, uuid) to authenticated;
grant execute on function public.low_stock_products(integer) to authenticated;
grant execute on function public.expiring_lots(integer, integer, uuid) to authenticated;
grant execute on function public.recent_movements(integer, uuid) to authenticated;
grant execute on function public.dashboard_pending_documents(integer, uuid) to authenticated;
