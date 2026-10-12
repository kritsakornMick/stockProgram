-- Phase 5 / B: aging (dead stock) and expiring-lot reports, the adjustment report now includes the
-- differences of approved stock counts, and the list of audited tables for the audit viewer.
-- All of them are security invoker (row-level security applies) and staff only.

-- ---------------------------------------------------------------------------------------------
-- report_aging: every product x location with stock, how long it has not moved.
--  * last_inbound_date: the latest receive, import or return of the product in that warehouse;
--  * last_outbound_date: the latest issue or pick of the product in that warehouse (stock leaving
--    for a buyer; moving it to another shelf, a count or an adjustment does not count);
--  * days_since_movement: today (Bangkok) minus the later of the two (the latest movement of any
--    kind when the product has neither);
--  * bucket: 0-30, 31-60, 61-90 or 90+ days.
-- Dates are Bangkok days.
-- ---------------------------------------------------------------------------------------------
create function public.report_aging(p_warehouse_id uuid default null, p_customer_id uuid default null)
returns table (
  product_id uuid,
  sku text,
  product_name text,
  customer_code text,
  warehouse_code text,
  location_id uuid,
  location_code text,
  on_hand bigint,
  last_inbound_date date,
  last_outbound_date date,
  days_since_movement integer,
  bucket text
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

  return query
  with stock as (
    select sl.product_id, sl.location_id, loc.warehouse_id, sum(sl.on_hand)::bigint as on_hand
      from public.stock_levels sl
      join public.locations loc on loc.id = sl.location_id
      join public.products p on p.id = sl.product_id
     where sl.on_hand > 0
       and (p_warehouse_id is null or loc.warehouse_id = p_warehouse_id)
       and (p_customer_id is null or p.customer_id = p_customer_id)
     group by sl.product_id, sl.location_id, loc.warehouse_id
  ), places as (
    select distinct s.product_id, s.warehouse_id from stock s
  ), moves as (
    select pl.product_id, pl.warehouse_id,
           ((max(m.created_at) filter (where m.movement_type in ('receive', 'import', 'return')))
              at time zone 'Asia/Bangkok')::date as last_in,
           ((max(m.created_at) filter (where m.movement_type in ('issue', 'pick')))
              at time zone 'Asia/Bangkok')::date as last_out,
           ((max(m.created_at)) at time zone 'Asia/Bangkok')::date as last_any
      from places pl
      join public.stock_movements m on m.product_id = pl.product_id
      join public.locations ml on ml.id = m.location_id and ml.warehouse_id = pl.warehouse_id
     group by pl.product_id, pl.warehouse_id
  ), aged as (
    select s.*, mv.last_in, mv.last_out,
           greatest(v_today - coalesce(greatest(mv.last_in, mv.last_out), mv.last_any), 0) as days
      from stock s
      left join moves mv on mv.product_id = s.product_id and mv.warehouse_id = s.warehouse_id
  )
  select a.product_id, p.sku, p.name, c.code, w.code, a.location_id, loc.code, a.on_hand,
         a.last_in, a.last_out, a.days::integer,
         case when a.days <= 30 then '0-30'
              when a.days <= 60 then '31-60'
              when a.days <= 90 then '61-90'
              else '90+' end
    from aged a
    join public.products p on p.id = a.product_id
    join public.customers c on c.id = p.customer_id
    join public.locations loc on loc.id = a.location_id
    join public.warehouses w on w.id = a.warehouse_id
   order by a.days desc nulls last, p.sku, loc.code;
end;
$$;

-- The same report added up per bucket: how many products and units sit in each age group. All four
-- buckets are always listed, an empty one with zeros.
create function public.report_aging_summary(p_warehouse_id uuid default null, p_customer_id uuid default null)
returns table (bucket text, skus bigint, units bigint, places bigint)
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

  return query
  select b.bucket,
         count(distinct a.product_id)::bigint,
         coalesce(sum(a.on_hand), 0)::bigint,
         count(a.product_id)::bigint
    from (values ('0-30', 1), ('31-60', 2), ('61-90', 3), ('90+', 4)) as b (bucket, ord)
    left join public.report_aging(p_warehouse_id, p_customer_id) a on a.bucket = b.bucket
   group by b.bucket, b.ord
   order by b.ord;
end;
$$;

-- ---------------------------------------------------------------------------------------------
-- report_expiring: lots with stock whose best-before date is within p_days days from today
-- (Bangkok), lots that have already expired included and flagged. Oldest date first.
-- ---------------------------------------------------------------------------------------------
create function public.report_expiring(
  p_days integer default 30,
  p_warehouse_id uuid default null,
  p_customer_id uuid default null
)
returns table (
  product_id uuid,
  sku text,
  product_name text,
  customer_code text,
  lot_id uuid,
  lot_no text,
  expiry_date date,
  days_left integer,
  expired boolean,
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

  return query
  select p.id, p.sku, p.name, c.code, l.id, l.lot_no, l.expiry_date,
         (l.expiry_date - v_today)::integer,
         l.expiry_date < v_today,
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
     and (p_customer_id is null or p.customer_id = p_customer_id)
   group by p.id, p.sku, p.name, c.code, l.id, l.lot_no, l.expiry_date
   order by l.expiry_date, p.sku, l.lot_no;
end;
$$;

-- ---------------------------------------------------------------------------------------------
-- report_loss_value now also counts the differences of approved stock counts (movement type
-- count) under the reason count_mismatch, next to the adjustments with that reason. Everything
-- else is unchanged from 20261009100001_cost_reports.sql.
-- ---------------------------------------------------------------------------------------------
create or replace function public.report_loss_value(p_customer_id uuid, p_from date, p_to date)
returns table (
  row_kind text,
  reason text,
  product_id uuid,
  sku text,
  product_name text,
  qty_ea bigint,
  value_thb numeric,
  rows_without_cost bigint
)
language plpgsql
stable
security invoker
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_start timestamptz := (p_from::timestamp at time zone 'Asia/Bangkok');
  v_end timestamptz := ((p_to + 1)::timestamp at time zone 'Asia/Bangkok');
begin
  if auth.uid() is null or not (select private.is_staff()) then
    perform private.raise_error('FORBIDDEN', 'staff only');
  end if;
  if p_customer_id is null or p_from is null or p_to is null or p_from > p_to then
    perform private.raise_error('VALIDATION_FAILED', 'customer, from and to are required, from <= to');
  end if;
  if p_to - p_from > 365 then
    perform private.raise_error('RANGE_TOO_LARGE', 'at most 366 days');
  end if;

  return query
  select case
           when grouping(b.reason) = 1 then 'total'
           when grouping(b.product_id) = 1 then 'subtotal'
           else 'row'
         end,
         b.reason, b.product_id, b.sku, b.product_name,
         coalesce(sum(-b.qty_change), 0)::bigint,
         coalesce(-sum(b.value_change), 0),
         count(*) filter (where b.value_change is null)::bigint
    from (
      select case when m.movement_type = 'count' then 'count_mismatch'
                  else split_part(m.reason, ':', 1) end as reason,
             m.product_id, p.sku, p.name as product_name,
             m.qty_change, m.value_change
        from public.stock_movements m
        join public.products p on p.id = m.product_id and p.customer_id = p_customer_id
        join public.locations loc on loc.id = m.location_id
       where m.created_at >= v_start and m.created_at < v_end
         and (
           m.movement_type = 'count'
           or (
             m.movement_type = 'adjust'
             and split_part(m.reason, ':', 1) in ('damaged', 'lost', 'count_mismatch')
             and (split_part(m.reason, ':', 1) <> 'damaged' or (m.qty_change < 0 and loc.kind <> 'damaged'))
           )
         )
    ) b
   group by grouping sets ((b.reason, b.product_id, b.sku, b.product_name), (b.reason), ())
   order by grouping(b.reason), b.reason, grouping(b.product_id), b.sku;
end;
$$;

-- ---------------------------------------------------------------------------------------------
-- audit_log_tables: the table names in the audit log, for the filter of the audit viewer. Admin
-- only (the log itself is readable by an MFA-verified admin only).
-- ---------------------------------------------------------------------------------------------
create function public.audit_log_tables()
returns table (table_name text)
language plpgsql
stable
security invoker
set search_path = ''
as $$
#variable_conflict use_column
begin
  if auth.uid() is null or not (select private.is_admin()) then
    perform private.raise_error('FORBIDDEN', 'admin with a verified second step only');
  end if;

  return query
  select distinct a.table_name from public.audit_log a order by 1;
end;
$$;

revoke execute on function public.report_aging(uuid, uuid) from public, anon;
revoke execute on function public.report_aging_summary(uuid, uuid) from public, anon;
revoke execute on function public.report_expiring(integer, uuid, uuid) from public, anon;
revoke execute on function public.audit_log_tables() from public, anon;
grant execute on function public.report_aging(uuid, uuid) to authenticated;
grant execute on function public.report_aging_summary(uuid, uuid) to authenticated;
grant execute on function public.report_expiring(integer, uuid, uuid) to authenticated;
grant execute on function public.audit_log_tables() to authenticated;
