-- Phase 4 / A3: sales count issue + pick - unpick - return. A pick is a sale at the price of its order
-- line; an unpick or a return takes it back at the same price (a negative revenue), so the sales
-- reports, the dashboard and the portal stay correct. Units out on the dashboard are counted the
-- same way, and the recent activity names orders and returns. Every function below is the
-- current definition with only that change.

CREATE OR REPLACE FUNCTION private.sales_by_product(p_customer_id uuid, p_from date, p_to date, p_activity_ref text DEFAULT NULL::text)
 RETURNS TABLE(row_kind text, product_id uuid, sku text, product_name text, unit text, qty_ea bigint, revenue_thb numeric, cost_thb numeric, gross_profit_thb numeric, margin_pct numeric, rows_without_price bigint, rows_without_cost bigint)
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
#variable_conflict use_column
declare
  v_activity text := nullif(btrim(p_activity_ref), '');
begin
  if p_customer_id is null or p_from is null or p_to is null or p_from > p_to then
    perform private.raise_error('VALIDATION_FAILED', 'customer, from and to are required, from <= to');
  end if;
  if p_to - p_from > 365 then
    perform private.raise_error('RANGE_TOO_LARGE', 'at most 366 days');
  end if;

  return query
  select case when grouping(s.product_id) = 1 then 'total' else 'row' end,
         s.product_id, s.sku, s.product_name, s.unit,
         coalesce(sum(s.qty), 0)::bigint,
         coalesce(sum(s.revenue), 0),
         coalesce(sum(s.cost), 0),
         coalesce(sum(s.revenue), 0) - coalesce(sum(s.cost), 0),
         case when coalesce(sum(s.revenue), 0) = 0 then null
              else round((coalesce(sum(s.revenue), 0) - coalesce(sum(s.cost), 0)) * 100 / sum(s.revenue), 1) end,
         count(*) filter (where s.unit_price is null)::bigint,
         count(*) filter (where s.cost is null)::bigint
    from (
      select p.id as product_id, p.sku, p.name as product_name, p.unit,
             -m.qty_change as qty, m.revenue, -m.value_change as cost, m.unit_price
        from public.stock_movements m
        join public.outbound_issues i on i.id = m.reference_id and m.reference_type = 'outbound_issue'
        join public.products p on p.id = m.product_id
       where m.movement_type = 'issue'
         and i.customer_id = p_customer_id
         and coalesce(i.delivered_date, (m.created_at at time zone 'Asia/Bangkok')::date) between p_from and p_to
         and (v_activity is null or i.activity_ref ilike '%' || replace(replace(replace(v_activity, '\', '\\'), '%', '\%'), '_', '\_') || '%')
      -- Orders (Phase 4): a pick is a sale, an unpick or a return takes it back at the same price.
      -- Orders have no activity reference, so a filter on one leaves them out.
      union all
      select p.id, p.sku, p.name, p.unit,
             -m.qty_change, m.revenue, -m.value_change, m.unit_price
        from public.stock_movements m
        join public.products p on p.id = m.product_id
       where m.movement_type in ('pick', 'unpick', 'return')
         and p.customer_id = p_customer_id
         and v_activity is null
         and (m.created_at at time zone 'Asia/Bangkok')::date between p_from and p_to
    ) s
   group by grouping sets ((s.product_id, s.sku, s.product_name, s.unit), ())
   order by grouping(s.product_id), 7 desc, s.sku;
end;
$function$
;

CREATE OR REPLACE FUNCTION public.report_sales_daily(p_customer_id uuid, p_from date, p_to date)
 RETURNS TABLE(day date, revenue_thb numeric, cost_thb numeric, gross_profit_thb numeric)
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
#variable_conflict use_column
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
  select d.day::date,
         coalesce(sum(s.revenue), 0),
         coalesce(sum(s.cost), 0),
         coalesce(sum(s.revenue), 0) - coalesce(sum(s.cost), 0)
    from generate_series(p_from::timestamp, p_to::timestamp, interval '1 day') as d(day)
    left join (
      select coalesce(i.delivered_date, (m.created_at at time zone 'Asia/Bangkok')::date) as eff_day,
             m.revenue, -m.value_change as cost
        from public.stock_movements m
        join public.outbound_issues i on i.id = m.reference_id and m.reference_type = 'outbound_issue'
       where m.movement_type = 'issue' and i.customer_id = p_customer_id
         and coalesce(i.delivered_date, (m.created_at at time zone 'Asia/Bangkok')::date) between p_from and p_to
      union all
      select (m.created_at at time zone 'Asia/Bangkok')::date, m.revenue, -m.value_change
        from public.stock_movements m
        join public.products p on p.id = m.product_id
       where m.movement_type in ('pick', 'unpick', 'return') and p.customer_id = p_customer_id
         and (m.created_at at time zone 'Asia/Bangkok')::date between p_from and p_to
    ) s on s.eff_day = d.day::date
   group by d.day
   order by d.day;
end;
$function$
;

CREATE OR REPLACE FUNCTION public.dashboard_sales_daily(p_days integer DEFAULT 30, p_warehouse_id uuid DEFAULT NULL::uuid)
 RETURNS TABLE(day date, revenue_thb numeric)
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
#variable_conflict use_column
declare
  v_today date := (now() at time zone 'Asia/Bangkok')::date;
  v_from date;
begin
  if auth.uid() is null or not (select private.is_staff()) then
    perform private.raise_error('FORBIDDEN', 'staff only');
  end if;
  if p_days is null or p_days < 1 or p_days > 366 then
    perform private.raise_error('VALIDATION_FAILED', 'days must be between 1 and 366');
  end if;
  v_from := v_today - (p_days - 1);

  return query
  select d.day::date, coalesce(sum(s.revenue), 0)
    from generate_series(v_from::timestamp, v_today::timestamp, interval '1 day') as d(day)
    left join (
      select coalesce(i.delivered_date, (m.created_at at time zone 'Asia/Bangkok')::date) as eff_day,
             m.revenue
        from public.stock_movements m
        join public.outbound_issues i on i.id = m.reference_id and m.reference_type = 'outbound_issue'
        join public.locations loc on loc.id = m.location_id
       where m.movement_type = 'issue'
         and (p_warehouse_id is null or loc.warehouse_id = p_warehouse_id)
         and coalesce(i.delivered_date, (m.created_at at time zone 'Asia/Bangkok')::date) between v_from and v_today
      union all
      select (m.created_at at time zone 'Asia/Bangkok')::date, m.revenue
        from public.stock_movements m
        join public.locations loc on loc.id = m.location_id
       where m.movement_type in ('pick', 'unpick', 'return')
         and (p_warehouse_id is null or loc.warehouse_id = p_warehouse_id)
         and (m.created_at at time zone 'Asia/Bangkok')::date between v_from and v_today
    ) s on s.eff_day = d.day::date
   group by d.day
   order by d.day;
end;
$function$
;

CREATE OR REPLACE FUNCTION public.dashboard_movements_daily(p_days integer DEFAULT 30, p_warehouse_id uuid DEFAULT NULL::uuid)
 RETURNS TABLE(day date, qty_in bigint, qty_out bigint)
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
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
         coalesce(-sum(m.qty_change) filter (where m.movement_type in ('issue', 'pick', 'unpick', 'return')), 0)::bigint
    from generate_series(0, p_days - 1) as g (n)
    cross join lateral (select v_first + g.n as day) d
    left join public.stock_movements m
           on m.created_at >= (d.day::timestamp at time zone 'Asia/Bangkok')
          and m.created_at < ((d.day + 1)::timestamp at time zone 'Asia/Bangkok')
          and m.movement_type in ('receive', 'import', 'issue', 'pick', 'unpick', 'return')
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
$function$
;

CREATE OR REPLACE FUNCTION public.dashboard_stock_kpis(p_warehouse_id uuid DEFAULT NULL::uuid)
 RETURNS TABLE(active_skus_with_stock bigint, total_units_ea bigint, low_stock_count bigint, near_expiry_lots bigint, expired_lots_on_hand bigint, receipts_today bigint, units_received_today bigint, units_issued_today bigint, open_receipts_with_discrepancy bigint, open_issues_missing_delivery_info bigint, stock_value_thb numeric, lots_without_cost bigint, sales_month_thb numeric, gross_profit_month_thb numeric)
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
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
      where m.movement_type in ('issue', 'pick', 'unpick', 'return') and m.created_at >= v_start and m.created_at < v_end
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
        and (i.delivery_doc_no is null or i.delivered_date is null)),
    -- the value of all the stock (every location) at the pool averages; pools without an average
    -- are not in the value and are counted in lots_without_cost
    (select coalesce(sum(round(x.qty * x.avg, 2)), 0)
       from (
         select cp.avg_unit_cost as avg, sum(sl.on_hand) as qty
           from public.stock_levels sl
           join public.locations loc on loc.id = sl.location_id
           join public.cost_pools cp on cp.product_id = sl.product_id and cp.lot_id is not distinct from sl.lot_id
          where sl.on_hand > 0 and cp.avg_unit_cost is not null
            and (p_warehouse_id is null or loc.warehouse_id = p_warehouse_id)
          group by cp.id, cp.avg_unit_cost
       ) x),
    (select count(*)
       from (
         select cp.id
           from public.stock_levels sl
           join public.locations loc on loc.id = sl.location_id
           join public.cost_pools cp on cp.product_id = sl.product_id and cp.lot_id is not distinct from sl.lot_id
          where sl.on_hand > 0 and cp.avg_unit_cost is null
            and (p_warehouse_id is null or loc.warehouse_id = p_warehouse_id)
          group by cp.id
       ) y),
    -- sales and gross profit (revenue minus cost) of the goods issues of this month (Bangkok)
    (select coalesce(sum(s.revenue), 0)
       from (
         select m.revenue, m.value_change
           from public.stock_movements m
           join public.outbound_issues i on i.id = m.reference_id and m.reference_type = 'outbound_issue'
          where m.movement_type = 'issue'
            and (p_warehouse_id is null or exists (select 1 from public.locations lw where lw.id = m.location_id and lw.warehouse_id = p_warehouse_id))
            and coalesce(i.delivered_date, (m.created_at at time zone 'Asia/Bangkok')::date)
                between date_trunc('month', v_today::timestamp)::date and v_today
         union all
         select m.revenue, m.value_change
           from public.stock_movements m
          where m.movement_type in ('pick', 'unpick', 'return')
            and (p_warehouse_id is null or exists (select 1 from public.locations lw where lw.id = m.location_id and lw.warehouse_id = p_warehouse_id))
            and (m.created_at at time zone 'Asia/Bangkok')::date
                between date_trunc('month', v_today::timestamp)::date and v_today
       ) s),
    (select coalesce(sum(coalesce(s.revenue, 0) + coalesce(s.value_change, 0)), 0)
       from (
         select m.revenue, m.value_change
           from public.stock_movements m
           join public.outbound_issues i on i.id = m.reference_id and m.reference_type = 'outbound_issue'
          where m.movement_type = 'issue'
            and (p_warehouse_id is null or exists (select 1 from public.locations lw where lw.id = m.location_id and lw.warehouse_id = p_warehouse_id))
            and coalesce(i.delivered_date, (m.created_at at time zone 'Asia/Bangkok')::date)
                between date_trunc('month', v_today::timestamp)::date and v_today
         union all
         select m.revenue, m.value_change
           from public.stock_movements m
          where m.movement_type in ('pick', 'unpick', 'return')
            and (p_warehouse_id is null or exists (select 1 from public.locations lw where lw.id = m.location_id and lw.warehouse_id = p_warehouse_id))
            and (m.created_at at time zone 'Asia/Bangkok')::date
                between date_trunc('month', v_today::timestamp)::date and v_today
       ) s);
end;
$function$
;

CREATE OR REPLACE FUNCTION public.portal_kpis()
 RETURNS TABLE(total_ea_on_hand bigint, skus_with_stock bigint, lots_near_bbd bigint, expired_lots bigint, received_week_ea bigint, issued_week_ea bigint, open_documents bigint, stock_value_thb numeric, lots_without_cost bigint, sales_month_thb numeric, gross_profit_month_thb numeric)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
    -- the value of the sellable stock (without the DAMAGED location) at the pool averages
    (select coalesce(sum(round(x.qty * x.avg, 2)), 0)
       from (
         select cp.avg_unit_cost as avg, sum(sl.on_hand) as qty
           from public.stock_levels sl
           join public.products p on p.id = sl.product_id and p.customer_id = v_customer
           join public.locations loc on loc.id = sl.location_id and loc.kind <> 'damaged'
           join public.cost_pools cp on cp.product_id = sl.product_id and cp.lot_id is not distinct from sl.lot_id
          where sl.on_hand > 0 and cp.avg_unit_cost is not null
          group by cp.id, cp.avg_unit_cost
       ) x),
    (select count(*)
       from (
         select cp.id
           from public.stock_levels sl
           join public.products p on p.id = sl.product_id and p.customer_id = v_customer
           join public.locations loc on loc.id = sl.location_id and loc.kind <> 'damaged'
           join public.cost_pools cp on cp.product_id = sl.product_id and cp.lot_id is not distinct from sl.lot_id
          where sl.on_hand > 0 and cp.avg_unit_cost is null
          group by cp.id
       ) y),
    -- sales and gross profit of this month's goods issues of the caller's own products
    (select coalesce(sum(s.revenue), 0)
       from (
         select m.revenue, m.value_change
           from public.stock_movements m
           join public.outbound_issues i on i.id = m.reference_id and m.reference_type = 'outbound_issue'
          where m.movement_type = 'issue'
            and exists (select 1 from public.products p where p.id = m.product_id and p.customer_id = v_customer)
            and coalesce(i.delivered_date, (m.created_at at time zone 'Asia/Bangkok')::date)
                between date_trunc('month', v_today::timestamp)::date and v_today
         union all
         select m.revenue, m.value_change
           from public.stock_movements m
          where m.movement_type in ('pick', 'unpick', 'return')
            and exists (select 1 from public.products p where p.id = m.product_id and p.customer_id = v_customer)
            and (m.created_at at time zone 'Asia/Bangkok')::date
                between date_trunc('month', v_today::timestamp)::date and v_today
       ) s),
    (select coalesce(sum(coalesce(s.revenue, 0) + coalesce(s.value_change, 0)), 0)
       from (
         select m.revenue, m.value_change
           from public.stock_movements m
           join public.outbound_issues i on i.id = m.reference_id and m.reference_type = 'outbound_issue'
          where m.movement_type = 'issue'
            and exists (select 1 from public.products p where p.id = m.product_id and p.customer_id = v_customer)
            and coalesce(i.delivered_date, (m.created_at at time zone 'Asia/Bangkok')::date)
                between date_trunc('month', v_today::timestamp)::date and v_today
         union all
         select m.revenue, m.value_change
           from public.stock_movements m
          where m.movement_type in ('pick', 'unpick', 'return')
            and exists (select 1 from public.products p where p.id = m.product_id and p.customer_id = v_customer)
            and (m.created_at at time zone 'Asia/Bangkok')::date
                between date_trunc('month', v_today::timestamp)::date and v_today
       ) s);
end;
$function$
;

CREATE OR REPLACE FUNCTION public.dashboard_recent_documents(p_limit integer DEFAULT 8, p_warehouse_id uuid DEFAULT NULL::uuid)
 RETURNS TABLE(doc_kind text, doc_id uuid, doc_no text, customer_code text, line_count bigint, qty_ea bigint, created_at timestamp with time zone)
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
#variable_conflict use_column
begin
  if auth.uid() is null or not (select private.is_staff()) then
    perform private.raise_error('FORBIDDEN', 'staff only');
  end if;
  if p_limit is null or p_limit < 1 or p_limit > 100 then
    perform private.raise_error('VALIDATION_FAILED', 'limit must be between 1 and 100');
  end if;

  return query
  select g.doc_kind, g.reference_id, g.doc_no, g.customer_code, g.line_count, g.qty_ea, g.last_at
    from (
      select case m.reference_type
               when 'inbound_receipt' then 'receipt'
               when 'stock_import' then 'receipt'
               when 'outbound_issue' then 'issue'
               when 'order' then 'order'
               when 'return' then 'return'
               when 'transfer' then 'transfer'
               else 'adjustment'
             end as doc_kind,
             m.reference_id,
             coalesce(max(r.receipt_no), max(i.issue_no), max(o.order_no), max(rt.return_no)) as doc_no,
             min(c.code) as customer_code,
             count(distinct m.product_id) as line_count,
             -- receipts and adjustments: the net change; issues: what left (negative);
             -- transfers: what was moved
             case when m.reference_type = 'transfer'
                  then coalesce(sum(m.qty_change) filter (where m.qty_change > 0), 0)
                  else coalesce(sum(m.qty_change), 0) end::bigint as qty_ea,
             max(m.created_at) as last_at
        from public.stock_movements m
        join public.products p on p.id = m.product_id
        join public.customers c on c.id = p.customer_id
        join public.locations loc on loc.id = m.location_id
        left join public.inbound_receipts r
               on r.id = m.reference_id and m.reference_type in ('inbound_receipt', 'stock_import')
        left join public.outbound_issues i
               on i.id = m.reference_id and m.reference_type = 'outbound_issue'
        left join public.orders o
               on o.id = m.reference_id and m.reference_type = 'order'
        left join public.returns rt
               on rt.id = m.reference_id and m.reference_type = 'return'
       where m.reference_id is not null
         and (p_warehouse_id is null or loc.warehouse_id = p_warehouse_id)
         and m.created_at >= now() - interval '60 days'
       group by m.reference_type, m.reference_id
    ) g
   order by g.last_at desc
   limit p_limit;
end;
$function$
;
