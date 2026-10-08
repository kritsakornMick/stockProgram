-- Phase 3b / A6: views, reports and KPIs with costs. Everything stays security invoker (staff) or
-- security definer without a customer argument (portal_*, the customer comes from the session).
-- Money is computed in SQL (numeric); the app only formats it.
--  * v_stock_on_hand: unit_cost and value_thb (on hand x pool average, null while unknown)
--  * stock_on_hand_totals: total value and the number of rows without a cost
--  * report_client_stock, report_client_movements, portal_client_movements: unit_cost and value_thb
--  * report_stock_valuation (as-of, from the ledger), report_value_by_activity, report_loss_value
--  * dashboard_stock_kpis and portal_kpis: stock_value_thb and lots_without_cost
--  * portal_stock: unit_cost and value_thb; portal_value_by_activity

create or replace view public.v_stock_on_hand
with (security_invoker = true) as
select
  sl.id as stock_level_id,
  p.id as product_id,
  p.sku,
  p.name as product_name,
  p.unit,
  c.id as customer_id,
  c.code as customer_code,
  w.id as warehouse_id,
  w.code as warehouse_code,
  loc.id as location_id,
  loc.code as location_code,
  loc.kind as location_kind,
  sl.lot_id,
  l.lot_no,
  l.expiry_date,
  (l.expiry_date - (now() at time zone 'Asia/Bangkok')::date) as days_to_expiry,
  sl.on_hand,
  cp.avg_unit_cost as unit_cost,
  round(sl.on_hand * cp.avg_unit_cost, 2) as value_thb
from public.stock_levels sl
join public.products p on p.id = sl.product_id
join public.customers c on c.id = p.customer_id
join public.locations loc on loc.id = sl.location_id
join public.warehouses w on w.id = loc.warehouse_id
left join public.lots l on l.id = sl.lot_id
left join public.cost_pools cp on cp.product_id = sl.product_id and cp.lot_id is not distinct from sl.lot_id
where sl.on_hand > 0;


drop function public.stock_on_hand_totals(uuid, uuid, public.location_kind, text, integer);
drop function public.report_client_stock(uuid, date);
drop function public.report_client_movements(uuid, date, date, text, text);
drop function public.portal_client_movements(date, date, text);
drop function private.client_movements(uuid, date, date, text, text);
drop function public.dashboard_stock_kpis(uuid);
drop function public.portal_kpis();
drop function public.portal_stock(text, text, integer);

-- ---------------------------------------------------------------------------------------------
-- private.pool_values: per (product, lot) as of the end of a Bangkok day, rebuilt from the
-- ledger (the movements' value_change plus the revaluations), so a past date is right.
--  * qty_ea / qty_damaged_ea: stock outside / inside the DAMAGED location
--  * value_total: the value of all the stock of the pool (null cost parts count as 0)
--  * avg_unit_cost: the average after the last movement or revaluation up to that day
--  * no_cost: there is stock but the average is unknown
-- security invoker: the caller's row-level security applies.
-- ---------------------------------------------------------------------------------------------
create function private.pool_values(p_customer_id uuid, p_as_of date)
returns table (
  product_id uuid,
  lot_id uuid,
  qty_ea bigint,
  qty_damaged_ea bigint,
  value_total numeric,
  avg_unit_cost numeric,
  no_cost boolean
)
language plpgsql
stable
security invoker
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_cutoff timestamptz := ((coalesce(p_as_of, (now() at time zone 'Asia/Bangkok')::date) + 1)::timestamp at time zone 'Asia/Bangkok');
begin
  return query
  with m as (
    select mv.product_id, mv.lot_id, mv.qty_change, mv.value_change, mv.avg_cost_after,
           mv.created_at, mv.id as seq, loc.kind
      from public.stock_movements mv
      join public.products pr on pr.id = mv.product_id
      join public.locations loc on loc.id = mv.location_id
     where mv.created_at < v_cutoff
       and (p_customer_id is null or pr.customer_id = p_customer_id)
  ),
  r as (
    select rv.product_id, rv.lot_id, rv.value_change, rv.new_avg, rv.created_at
      from public.cost_revaluations rv
      join public.products pr on pr.id = rv.product_id
     where rv.created_at < v_cutoff
       and (p_customer_id is null or pr.customer_id = p_customer_id)
  ),
  agg as (
    select m.product_id, m.lot_id,
           sum(m.qty_change) filter (where m.kind <> 'damaged') as qty,
           sum(m.qty_change) filter (where m.kind = 'damaged') as qty_dmg,
           sum(m.value_change) as v
      from m group by m.product_id, m.lot_id
  ),
  ragg as (
    select r.product_id, r.lot_id, sum(r.value_change) as v from r group by r.product_id, r.lot_id
  ),
  last_m as (
    select distinct on (m.product_id, m.lot_id) m.product_id, m.lot_id, m.created_at, m.avg_cost_after
      from m order by m.product_id, m.lot_id, m.created_at desc, m.seq desc
  ),
  last_r as (
    select distinct on (r.product_id, r.lot_id) r.product_id, r.lot_id, r.created_at, r.new_avg
      from r order by r.product_id, r.lot_id, r.created_at desc
  )
  select a.product_id, a.lot_id,
         coalesce(a.qty, 0)::bigint,
         coalesce(a.qty_dmg, 0)::bigint,
         coalesce(a.v, 0) + coalesce(ra.v, 0),
         x.avg,
         (coalesce(a.qty, 0) + coalesce(a.qty_dmg, 0) > 0 and x.avg is null)
    from agg a
    left join ragg ra on ra.product_id = a.product_id and ra.lot_id is not distinct from a.lot_id
    left join last_m lm on lm.product_id = a.product_id and lm.lot_id is not distinct from a.lot_id
    left join last_r lr on lr.product_id = a.product_id and lr.lot_id is not distinct from a.lot_id
    cross join lateral (
      select case when lr.created_at is not null and (lm.created_at is null or lr.created_at >= lm.created_at)
                  then lr.new_avg else lm.avg_cost_after end as avg
    ) x;
end;
$$;

-- ---------------------------------------------------------------------------------------------
-- report_stock_valuation: per product and lot as of the end of a day (Asia/Bangkok): quantity,
-- average cost, value, a "no cost" flag, and a total row. The value comes from the ledger.
-- p_customer_id null = every customer. Stock in the DAMAGED location is shown separately.
-- ---------------------------------------------------------------------------------------------
create function public.report_stock_valuation(p_customer_id uuid default null, p_as_of date default null)
returns table (
  row_kind text,
  product_id uuid,
  sku text,
  product_name text,
  customer_code text,
  lot_id uuid,
  lot_no text,
  bbd date,
  unit text,
  qty_ea bigint,
  qty_damaged_ea bigint,
  avg_unit_cost numeric,
  value_thb numeric,
  damaged_value_thb numeric,
  total_value_thb numeric,
  no_cost boolean,
  lots_without_cost bigint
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

  return query
  with rows_ as (
    select pv.product_id, p.sku, p.name as product_name, c.code as customer_code,
           pv.lot_id, l.lot_no, l.expiry_date, p.unit, pv.qty_ea, pv.qty_damaged_ea, pv.avg_unit_cost, pv.no_cost,
           case when pv.avg_unit_cost is null then null
                else round(pv.qty_damaged_ea * pv.avg_unit_cost, 2) end as damaged_value,
           case when pv.avg_unit_cost is null then null else round(pv.value_total, 2) end as total_value
      from private.pool_values(p_customer_id, p_as_of) pv
      join public.products p on p.id = pv.product_id
      join public.customers c on c.id = p.customer_id
      left join public.lots l on l.id = pv.lot_id
     where pv.qty_ea <> 0 or pv.qty_damaged_ea <> 0
  )
  select 'row'::text, r.product_id, r.sku, r.product_name, r.customer_code, r.lot_id, r.lot_no, r.expiry_date,
         r.unit, r.qty_ea, r.qty_damaged_ea, r.avg_unit_cost,
         r.total_value - r.damaged_value, r.damaged_value, r.total_value, r.no_cost,
         case when r.no_cost then 1::bigint else 0::bigint end
    from rows_ r
  union all
  select 'total'::text, null::uuid, null::text, null::text, null::text, null::uuid, null::text, null::date,
         null::text, coalesce(sum(r.qty_ea), 0)::bigint, coalesce(sum(r.qty_damaged_ea), 0)::bigint, null::numeric,
         coalesce(sum(r.total_value - r.damaged_value), 0), coalesce(sum(r.damaged_value), 0),
         coalesce(sum(r.total_value), 0), coalesce(bool_or(r.no_cost), false),
         count(*) filter (where r.no_cost)::bigint
    from rows_ r
  order by 1, 3, 5, 8 nulls last, 7;
end;
$$;

-- ---------------------------------------------------------------------------------------------
-- Value issued per activity (the activity reference of the goods issue), and the issue documents
-- behind one activity. Dates are the delivery date, or the Bangkok day of the issue while there is
-- none. Goods leave at the pool average; rows_without_cost counts movements with an unknown cost
-- (their value is not in the sum).
-- ---------------------------------------------------------------------------------------------
create function private.value_by_activity(p_customer_id uuid, p_from date, p_to date)
returns table (
  row_kind text,
  activity text,
  issued_ea bigint,
  value_thb numeric,
  documents bigint,
  rows_without_cost bigint
)
language plpgsql
stable
security invoker
set search_path = ''
as $$
#variable_conflict use_column
begin
  if p_customer_id is null or p_from is null or p_to is null or p_from > p_to then
    perform private.raise_error('VALIDATION_FAILED', 'customer, from and to are required, from <= to');
  end if;
  if p_to - p_from > 365 then
    perform private.raise_error('RANGE_TOO_LARGE', 'at most 366 days');
  end if;

  return query
  select case when grouping(b.activity_ref) = 1 then 'total' else 'row' end,
         b.activity_ref,
         coalesce(sum(-b.qty_change), 0)::bigint,
         coalesce(-sum(b.value_change), 0),
         count(distinct b.issue_id)::bigint,
         count(*) filter (where b.value_change is null)::bigint
    from (
      select m.qty_change, m.value_change, i.activity_ref, i.id as issue_id
        from public.stock_movements m
        join public.outbound_issues i on i.id = m.reference_id and m.reference_type = 'outbound_issue'
       where m.movement_type = 'issue'
         and i.customer_id = p_customer_id
         and coalesce(i.delivered_date, (m.created_at at time zone 'Asia/Bangkok')::date) between p_from and p_to
    ) b
   group by grouping sets ((b.activity_ref), ())
   order by grouping(b.activity_ref), 4 desc, b.activity_ref nulls last;
end;
$$;

create function public.report_value_by_activity(p_customer_id uuid, p_from date, p_to date)
returns table (
  row_kind text,
  activity text,
  issued_ea bigint,
  value_thb numeric,
  documents bigint,
  rows_without_cost bigint
)
language plpgsql
stable
security invoker
set search_path = ''
as $$
begin
  if auth.uid() is null or not (select private.is_staff()) then
    perform private.raise_error('FORBIDDEN', 'staff only');
  end if;
  return query select * from private.value_by_activity(p_customer_id, p_from, p_to);
end;
$$;

create function public.portal_value_by_activity(p_from date, p_to date)
returns table (
  row_kind text,
  activity text,
  issued_ea bigint,
  value_thb numeric,
  documents bigint,
  rows_without_cost bigint
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_customer uuid := private.portal_customer();
begin
  return query select * from private.value_by_activity(v_customer, p_from, p_to);
end;
$$;

-- The issue documents of one activity (p_activity null = documents without an activity).
create function public.report_value_by_activity_documents(
  p_customer_id uuid,
  p_from date,
  p_to date,
  p_activity text default null
)
returns table (
  issue_id uuid,
  issue_no text,
  delivered_date date,
  delivery_doc_no text,
  status text,
  issued_ea bigint,
  value_thb numeric,
  rows_without_cost bigint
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
  if p_customer_id is null or p_from is null or p_to is null or p_from > p_to then
    perform private.raise_error('VALIDATION_FAILED', 'customer, from and to are required, from <= to');
  end if;
  if p_to - p_from > 365 then
    perform private.raise_error('RANGE_TOO_LARGE', 'at most 366 days');
  end if;

  return query
  select i.id, i.issue_no, i.delivered_date, i.delivery_doc_no, i.status,
         coalesce(sum(-m.qty_change), 0)::bigint,
         coalesce(-sum(m.value_change), 0),
         count(*) filter (where m.value_change is null)::bigint
    from public.stock_movements m
    join public.outbound_issues i on i.id = m.reference_id and m.reference_type = 'outbound_issue'
   where m.movement_type = 'issue'
     and i.customer_id = p_customer_id
     and i.activity_ref is not distinct from nullif(btrim(p_activity), '')
     and coalesce(i.delivered_date, (m.created_at at time zone 'Asia/Bangkok')::date) between p_from and p_to
   group by i.id, i.issue_no, i.delivered_date, i.delivery_doc_no, i.status
   order by coalesce(i.delivered_date, (min(m.created_at) at time zone 'Asia/Bangkok')::date) desc, i.issue_no desc;
end;
$$;

-- ---------------------------------------------------------------------------------------------
-- report_loss_value: the value of stock adjustments with the reasons damaged, lost and
-- count_mismatch in a date range (Bangkok days), per reason and product, with a subtotal per
-- reason and a grand total. Positive value = a loss. Damaged counts only what left the sellable
-- stock (the leg into the DAMAGED location is the same stock moved, not a second loss).
-- ---------------------------------------------------------------------------------------------
create function public.report_loss_value(p_customer_id uuid, p_from date, p_to date)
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
      select split_part(m.reason, ':', 1) as reason, m.product_id, p.sku, p.name as product_name,
             m.qty_change, m.value_change
        from public.stock_movements m
        join public.products p on p.id = m.product_id and p.customer_id = p_customer_id
        join public.locations loc on loc.id = m.location_id
       where m.movement_type = 'adjust'
         and m.created_at >= v_start and m.created_at < v_end
         and split_part(m.reason, ':', 1) in ('damaged', 'lost', 'count_mismatch')
         and (split_part(m.reason, ':', 1) <> 'damaged' or (m.qty_change < 0 and loc.kind <> 'damaged'))
    ) b
   group by grouping sets ((b.reason, b.product_id, b.sku, b.product_name), (b.reason), ())
   order by grouping(b.reason), b.reason, grouping(b.product_id), b.sku;
end;
$$;

-- Existing reports and KPI functions, extended (the new columns come last).

create function public.stock_on_hand_totals(
  p_customer_id uuid default null,
  p_warehouse_id uuid default null,
  p_location_kind public.location_kind default null,
  p_search text default null,
  p_within_days integer default null
)
returns table (
  row_count bigint,
  product_count bigint,
  total_on_hand bigint,
  expired_rows bigint,
  soon_rows bigint,
  lot_count bigint,
  expired_lots bigint,
  soon_lots bigint,
  total_value_thb numeric,
  rows_without_cost bigint
)
language plpgsql
stable
security invoker
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_term text := nullif(btrim(p_search), '');
  v_pattern text;
begin
  if auth.uid() is null or not (select private.is_staff()) then
    perform private.raise_error('FORBIDDEN', 'staff only');
  end if;
  if v_term is not null then
    v_pattern := '%' || replace(replace(replace(v_term, '\', '\'), '%', '\%'), '_', '\_') || '%';
  end if;

  return query
  select count(*)::bigint,
         count(distinct v.product_id)::bigint,
         coalesce(sum(v.on_hand), 0)::bigint,
         count(*) filter (where v.days_to_expiry < 0)::bigint,
         count(*) filter (where v.days_to_expiry between 0 and 30)::bigint,
         count(distinct v.lot_id)::bigint,
         count(distinct v.lot_id) filter (where v.days_to_expiry < 0)::bigint,
         count(distinct v.lot_id) filter (where v.days_to_expiry between 0 and 30)::bigint,
         coalesce(sum(v.value_thb), 0),
         count(*) filter (where v.unit_cost is null)::bigint
    from public.v_stock_on_hand v
   where (p_customer_id is null or v.customer_id = p_customer_id)
     and (p_warehouse_id is null or v.warehouse_id = p_warehouse_id)
     and (p_location_kind is null or v.location_kind = p_location_kind)
     and (v_pattern is null or v.sku ilike v_pattern or v.product_name ilike v_pattern)
     and (p_within_days is null or v.days_to_expiry <= p_within_days);
end;
$$;
create function public.report_client_stock(p_customer_id uuid, p_as_of date default null)
returns table (
  material_code text,
  material_description text,
  lot_no text,
  bbd date,
  qty_ea integer,
  qty_damaged_ea integer,
  unit text,
  pack_uom text,
  pack_qty_per_unit integer,
  unit_cost numeric,
  value_thb numeric
)
language plpgsql
stable
security invoker
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_as_of date := coalesce(p_as_of, (now() at time zone 'Asia/Bangkok')::date);
  v_cutoff timestamptz := ((coalesce(p_as_of, (now() at time zone 'Asia/Bangkok')::date) + 1)::timestamp at time zone 'Asia/Bangkok');
begin
  if auth.uid() is null or not (select private.is_staff()) then
    perform private.raise_error('FORBIDDEN', 'staff only');
  end if;
  if p_customer_id is null then
    perform private.raise_error('VALIDATION_FAILED', 'customer is required');
  end if;

  return query
  select p.sku, p.name, l.lot_no, l.expiry_date,
         coalesce(a.qty_ea, 0)::integer, coalesce(a.qty_damaged_ea, 0)::integer,
         p.unit, u.uom, u.qty_per_unit,
         pv.avg_unit_cost,
         -- the value of the sellable stock (without the DAMAGED location), from the ledger
         case when pv.avg_unit_cost is null then null
              else round(pv.value_total - pv.qty_damaged_ea * pv.avg_unit_cost, 2) end
    from (
      select m.product_id, m.lot_id,
             sum(m.qty_change) filter (where loc.kind <> 'damaged') as qty_ea,
             sum(m.qty_change) filter (where loc.kind = 'damaged') as qty_damaged_ea
        from public.stock_movements m
        join public.products pp on pp.id = m.product_id and pp.customer_id = p_customer_id
        join public.locations loc on loc.id = m.location_id
       where m.created_at < v_cutoff
       group by m.product_id, m.lot_id
    ) a
    join public.products p on p.id = a.product_id
    left join public.lots l on l.id = a.lot_id
    left join private.pool_values(p_customer_id, p_as_of) pv
           on pv.product_id = a.product_id and pv.lot_id is not distinct from a.lot_id
    left join lateral (
      select pu.uom, pu.qty_per_unit
        from public.product_uoms pu
       where pu.product_id = p.id and pu.is_active
       order by pu.qty_per_unit desc
       limit 1
    ) u on true
   where coalesce(a.qty_ea, 0) <> 0 or coalesce(a.qty_damaged_ea, 0) <> 0
   order by p.sku, l.expiry_date nulls last, l.lot_no;
end;
$$;
create function private.client_movements(
  p_customer_id uuid,
  p_from date,
  p_to date,
  p_activity_ref text default null,
  p_kind text default 'all'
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
  actor_name text,
  unit_cost numeric,
  value_thb numeric
)
language plpgsql
stable
security invoker
set search_path = ''
as $$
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
  if p_kind is null or p_kind not in ('all', 'receive', 'issue') then
    perform private.raise_error('VALIDATION_FAILED', 'kind must be all, receive or issue');
  end if;

  return query
  select g.doc_type, g.movement_date, g.sku, g.product_name, g.bbd, g.qty_ea, g.activity,
         g.received_date, g.invoice_no, g.delivered_date, g.delivery_doc_no, g.doc_no,
         g.location_code, g.actor_name, g.unit_cost, g.value_thb
    from (
      select
        d.doc_type,
        d.eff_date as movement_date,
        p.sku,
        p.name as product_name,
        l.expiry_date as bbd,
        sum(m.qty_change)::integer as qty_ea,
        coalesce(r.activity_ref, i.activity_ref) as activity,
        r.received_date,
        r.supplier_invoice_no as invoice_no,
        i.delivered_date,
        i.delivery_doc_no,
        coalesce(r.receipt_no, i.issue_no) as doc_no,
        string_agg(distinct loc.code, ', ') as location_code,
        string_agg(distinct pr.full_name, ', ') as actor_name,
        -- THB per EA and the value of the line: positive for goods in, negative for goods out;
        -- null while any movement of the line has no cost
        case when sum(m.qty_change) <> 0 and not bool_or(m.value_change is null)
             then round(sum(m.value_change) / sum(m.qty_change), 4) end as unit_cost,
        case when not bool_or(m.value_change is null) then sum(m.value_change) end as value_thb
      from public.stock_movements m
      join public.products p on p.id = m.product_id and p.customer_id = p_customer_id
      join public.locations loc on loc.id = m.location_id
      left join public.lots l on l.id = m.lot_id
      left join public.inbound_receipts r
             on r.id = m.reference_id and m.reference_type in ('inbound_receipt', 'stock_import')
      left join public.outbound_issues i
             on i.id = m.reference_id and m.reference_type = 'outbound_issue'
      left join public.profiles pr on pr.id = m.actor_id
      cross join lateral (
        select
          case
            when m.reference_type = 'stock_import' then 'import'
            when m.movement_type = 'receive' then 'receive'
            when m.movement_type = 'issue' then 'issue'
            else 'adjust'
          end as doc_type,
          coalesce(r.received_date, i.delivered_date, (m.created_at at time zone 'Asia/Bangkok')::date) as eff_date
      ) d
      where m.movement_type in ('receive', 'issue', 'adjust', 'import')
        and d.eff_date between p_from and p_to
        and (v_activity is null or coalesce(r.activity_ref, i.activity_ref) ilike '%' || v_activity || '%')
        and (
          p_kind = 'all'
          or (p_kind = 'receive' and d.doc_type in ('receive', 'import'))
          or (p_kind = 'issue' and d.doc_type = 'issue')
        )
      group by d.doc_type, d.eff_date, p.id, p.sku, p.name, l.id, l.expiry_date, m.reference_id,
               r.id, i.id,
               case when d.doc_type = 'adjust' then m.location_id end
    ) g
   order by g.movement_date, g.doc_no nulls last, g.sku, g.bbd nulls last,
           g.doc_type, g.location_code, g.qty_ea, g.actor_name;
end;
$$;
create function public.report_client_movements(
  p_customer_id uuid,
  p_from date,
  p_to date,
  p_activity_ref text default null,
  p_kind text default 'all'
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
  actor_name text,
  unit_cost numeric,
  value_thb numeric
)
language plpgsql
stable
security invoker
set search_path = ''
as $$
begin
  if auth.uid() is null or not (select private.is_staff()) then
    perform private.raise_error('FORBIDDEN', 'staff only');
  end if;
  return query select * from private.client_movements(p_customer_id, p_from, p_to, p_activity_ref, p_kind);
end;
$$;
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
  actor_name text,
  unit_cost numeric,
  value_thb numeric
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
         null::text, null::text, q.unit_cost, q.value_thb
    from private.client_movements(v_customer, p_from, p_to, p_activity_ref, 'all') q;
end;
$$;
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
  open_issues_missing_delivery_info bigint,
  stock_value_thb numeric,
  lots_without_cost bigint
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
       ) y);
end;
$$;
create function public.portal_kpis()
returns table (
  total_ea_on_hand bigint,
  skus_with_stock bigint,
  lots_near_bbd bigint,
  expired_lots bigint,
  received_week_ea bigint,
  issued_week_ea bigint,
  open_documents bigint,
  stock_value_thb numeric,
  lots_without_cost bigint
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
      where m.movement_type = 'issue' and m.created_at >= v_week_from and m.created_at < v_end),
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
       ) y);
end;
$$;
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
  pack_display text,
  unit_cost numeric,
  value_thb numeric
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
         end,
         k.avg_cost,
         round(k.qty * k.avg_cost, 2)
    from (
      select a.*, u.uom, u.qty_per_unit,
             a.sku || chr(31) || coalesce(to_char(a.expiry_date, 'YYYY-MM-DD'), '9999-12-31') || chr(31) || coalesce(a.lot_no, '') as sort_key
        from (
          select p.id as product_id, p.sku, p.name, p.unit, l.lot_no, l.expiry_date,
                 coalesce(sum(sl.on_hand) filter (where loc.kind <> 'damaged'), 0)::bigint as qty,
                 coalesce(sum(sl.on_hand) filter (where loc.kind = 'damaged'), 0)::bigint as qty_damaged,
                 cp.avg_unit_cost as avg_cost
            from public.stock_levels sl
            join public.products p on p.id = sl.product_id and p.customer_id = v_customer
            join public.locations loc on loc.id = sl.location_id
            left join public.lots l on l.id = sl.lot_id
            left join public.cost_pools cp on cp.product_id = sl.product_id and cp.lot_id is not distinct from sl.lot_id
           where sl.on_hand > 0
             and (v_pattern is null or p.sku ilike v_pattern or p.name ilike v_pattern)
           group by p.id, p.sku, p.name, p.unit, l.id, l.lot_no, l.expiry_date, cp.avg_unit_cost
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
-- ---------------------------------------------------------------------------------------------
-- Grants
-- ---------------------------------------------------------------------------------------------
revoke all on function private.pool_values(uuid, date) from public, anon;
revoke all on function private.value_by_activity(uuid, date, date) from public, anon;
revoke all on function private.client_movements(uuid, date, date, text, text) from public, anon;
grant execute on function private.pool_values(uuid, date) to authenticated;
grant execute on function private.value_by_activity(uuid, date, date) to authenticated;
grant execute on function private.client_movements(uuid, date, date, text, text) to authenticated;

revoke all on function public.stock_on_hand_totals(uuid, uuid, public.location_kind, text, integer) from public, anon;
revoke all on function public.report_client_stock(uuid, date) from public, anon;
revoke all on function public.report_client_movements(uuid, date, date, text, text) from public, anon;
revoke all on function public.portal_client_movements(date, date, text) from public, anon;
revoke all on function public.dashboard_stock_kpis(uuid) from public, anon;
revoke all on function public.portal_kpis() from public, anon;
revoke all on function public.portal_stock(text, text, integer) from public, anon;
revoke all on function public.report_stock_valuation(uuid, date) from public, anon;
revoke all on function public.report_value_by_activity(uuid, date, date) from public, anon;
revoke all on function public.portal_value_by_activity(date, date) from public, anon;
revoke all on function public.report_value_by_activity_documents(uuid, date, date, text) from public, anon;
revoke all on function public.report_loss_value(uuid, date, date) from public, anon;

grant execute on function public.stock_on_hand_totals(uuid, uuid, public.location_kind, text, integer) to authenticated;
grant execute on function public.report_client_stock(uuid, date) to authenticated;
grant execute on function public.report_client_movements(uuid, date, date, text, text) to authenticated;
grant execute on function public.portal_client_movements(date, date, text) to authenticated;
grant execute on function public.dashboard_stock_kpis(uuid) to authenticated;
grant execute on function public.portal_kpis() to authenticated;
grant execute on function public.portal_stock(text, text, integer) to authenticated;
grant execute on function public.report_stock_valuation(uuid, date) to authenticated;
grant execute on function public.report_value_by_activity(uuid, date, date) to authenticated;
grant execute on function public.portal_value_by_activity(date, date) to authenticated;
grant execute on function public.report_value_by_activity_documents(uuid, date, date, text) to authenticated;
grant execute on function public.report_loss_value(uuid, date, date) to authenticated;
