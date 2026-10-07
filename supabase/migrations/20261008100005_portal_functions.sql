-- Phase 3 / A5 [T] FR-92: read functions for the brand-owner portal.
--
-- Every function here is security definer, takes NO customer id (the customer always comes from
-- the caller's own profile through private.current_customer_id()) and raises FORBIDDEN for anyone
-- who is not an active customer user: anon, staff, admin, a user without a profile, a deactivated
-- customer. Locations and staff names are never returned. "Today" and "this week" are Bangkok
-- time (weeks start on Monday).

-- The caller's customer, or FORBIDDEN. Used first in every portal function.
create function private.portal_customer()
returns uuid
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_customer uuid;
begin
  if auth.uid() is null or (select private.current_app_role()) is distinct from 'customer'::public.app_role then
    perform private.raise_error('FORBIDDEN', 'customers only');
  end if;
  v_customer := (select private.current_customer_id());
  if v_customer is null then
    perform private.raise_error('FORBIDDEN', 'no active customer');
  end if;
  return v_customer;
end;
$$;

revoke all on function private.portal_customer() from public, anon, authenticated;

-- ---------------------------------------------------------------------------------------------
-- portal_kpis: the numbers on top of the brand-owner dashboard. Stock in the DAMAGED location is
-- not counted as on hand (it is in portal_stock as its own column).
-- ---------------------------------------------------------------------------------------------
create function public.portal_kpis()
returns table (
  total_ea_on_hand bigint,
  skus_with_stock bigint,
  lots_near_bbd bigint,
  expired_lots bigint,
  received_week_ea bigint,
  issued_week_ea bigint,
  open_documents bigint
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
    + (select count(*) from public.outbound_issues i where i.customer_id = v_customer and i.status = 'open');
end;
$$;

-- ---------------------------------------------------------------------------------------------
-- portal_stock: stock per material code and lot, as of now. qty_ea excludes the DAMAGED
-- location, which is shown separately. Keyset paging: pass the last sort_key as p_cursor.
-- ---------------------------------------------------------------------------------------------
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

-- ---------------------------------------------------------------------------------------------
-- portal_documents: the customer's receipts and issues in a date range, newest first.
-- The date of a receipt is its received date; the date of an issue is its delivery date (or the
-- day it was created while no delivery date is set). Keyset paging with sort_key, descending.
-- ---------------------------------------------------------------------------------------------
create function public.portal_documents(
  p_from date,
  p_to date,
  p_kind text default 'all',
  p_cursor text default null,
  p_limit integer default 50
)
returns table (
  sort_key text,
  doc_type text,
  doc_no text,
  reference_no text,
  activity text,
  doc_date date,
  delivered_date date,
  status text,
  total_ea bigint
)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_customer uuid := private.portal_customer();
  v_limit integer := coalesce(p_limit, 50);
begin
  if p_from is null or p_to is null or p_from > p_to then
    perform private.raise_error('VALIDATION_FAILED', 'from and to are required, from <= to');
  end if;
  if p_to - p_from > 365 then
    perform private.raise_error('RANGE_TOO_LARGE', 'at most 366 days');
  end if;
  if p_kind is null or p_kind not in ('all', 'receive', 'issue') then
    perform private.raise_error('VALIDATION_FAILED', 'kind must be all, receive or issue');
  end if;
  if v_limit < 1 or v_limit > 200 then
    perform private.raise_error('VALIDATION_FAILED', 'limit must be between 1 and 200');
  end if;
  if char_length(p_cursor) > 400 then
    perform private.raise_error('VALIDATION_FAILED', 'cursor');
  end if;

  return query
  select d.sort_key, d.doc_type, d.doc_no, d.reference_no, d.activity, d.doc_date, d.delivered_date, d.status, d.total_ea
    from (
      select to_char(x.doc_date, 'YYYY-MM-DD') || chr(31) || x.doc_no as sort_key, x.*
        from (
          select 'receive'::text as doc_type, r.receipt_no as doc_no, r.supplier_invoice_no as reference_no,
                 r.activity_ref as activity, r.received_date as doc_date, null::date as delivered_date,
                 r.status,
                 (select coalesce(sum(m.qty_change), 0)::bigint
                    from public.stock_movements m
                   where m.reference_id = r.id
                     and m.reference_type in ('inbound_receipt', 'stock_import')
                     and m.movement_type in ('receive', 'import')) as total_ea
            from public.inbound_receipts r
           where r.customer_id = v_customer
             and p_kind in ('all', 'receive')
             and r.received_date between p_from and p_to
          union all
          select 'issue', i.issue_no, i.delivery_doc_no, i.activity_ref,
                 coalesce(i.delivered_date, (i.created_at at time zone 'Asia/Bangkok')::date),
                 i.delivered_date, i.status,
                 (select coalesce(-sum(m.qty_change), 0)::bigint
                    from public.stock_movements m
                   where m.reference_id = i.id
                     and m.reference_type = 'outbound_issue'
                     and m.movement_type = 'issue')
            from public.outbound_issues i
           where i.customer_id = v_customer
             and p_kind in ('all', 'issue')
             and coalesce(i.delivered_date, (i.created_at at time zone 'Asia/Bangkok')::date) between p_from and p_to
        ) x
    ) d
   where p_cursor is null or d.sort_key collate "C" < p_cursor collate "C"
   order by d.sort_key collate "C" desc
   limit v_limit;
end;
$$;

-- ---------------------------------------------------------------------------------------------
-- portal_client_movements: the Stock Movement Report of the caller's own customer. The same
-- query as report_client_movements (private.client_movements); staff names and locations are
-- blanked.
-- ---------------------------------------------------------------------------------------------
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
revoke all on function public.portal_documents(date, date, text, text, integer) from public, anon;
revoke all on function public.portal_client_movements(date, date, text) from public, anon;
grant execute on function public.portal_kpis() to authenticated;
grant execute on function public.portal_stock(text, text, integer) to authenticated;
grant execute on function public.portal_documents(date, date, text, text, integer) to authenticated;
grant execute on function public.portal_client_movements(date, date, text) to authenticated;
