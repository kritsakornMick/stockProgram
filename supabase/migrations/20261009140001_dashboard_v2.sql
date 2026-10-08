-- Phase 3b / F2: data for the simple dashboard.
--  * dashboard_recent_documents: recent activity grouped per document (a receipt, an issue, a
--    transfer, an adjustment) instead of per movement.
--  * dashboard_sales_daily: revenue per Bangkok day for the sales line of the 30-day chart.
-- Both are security invoker, staff only, and take an optional warehouse like the other dashboard
-- functions.

create function public.dashboard_recent_documents(
  p_limit integer default 8,
  p_warehouse_id uuid default null
)
returns table (
  doc_kind text,
  doc_id uuid,
  doc_no text,
  customer_code text,
  line_count bigint,
  qty_ea bigint,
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
               when 'transfer' then 'transfer'
               else 'adjustment'
             end as doc_kind,
             m.reference_id,
             coalesce(max(r.receipt_no), max(i.issue_no)) as doc_no,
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
       where m.reference_id is not null
         and (p_warehouse_id is null or loc.warehouse_id = p_warehouse_id)
         and m.created_at >= now() - interval '60 days'
       group by m.reference_type, m.reference_id
    ) g
   order by g.last_at desc
   limit p_limit;
end;
$$;

create function public.dashboard_sales_daily(
  p_days integer default 30,
  p_warehouse_id uuid default null
)
returns table (
  day date,
  revenue_thb numeric
)
language plpgsql
stable
security invoker
set search_path = ''
as $$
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
    ) s on s.eff_day = d.day::date
   group by d.day
   order by d.day;
end;
$$;

revoke all on function public.dashboard_recent_documents(integer, uuid) from public, anon;
revoke all on function public.dashboard_sales_daily(integer, uuid) from public, anon;
grant execute on function public.dashboard_recent_documents(integer, uuid) to authenticated;
grant execute on function public.dashboard_sales_daily(integer, uuid) to authenticated;
