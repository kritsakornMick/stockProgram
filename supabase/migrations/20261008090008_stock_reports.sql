-- Phase 2 / A4: read views and report functions. All security invoker, so RLS applies to the
-- caller; the functions additionally refuse non-staff callers (customers read their data through
-- portal_* functions in Phase 5). Day boundaries are Asia/Bangkok (docs/STANDARDS.md §5.10).

create view public.v_stock_on_hand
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
  sl.on_hand
from public.stock_levels sl
join public.products p on p.id = sl.product_id
join public.customers c on c.id = p.customer_id
join public.locations loc on loc.id = sl.location_id
join public.warehouses w on w.id = loc.warehouse_id
left join public.lots l on l.id = sl.lot_id
where sl.on_hand > 0;

-- One row per product. "reserved" stays 0 until orders reserve stock (Phase 4).
create view public.v_product_stock_summary
with (security_invoker = true) as
select
  p.id as product_id,
  p.sku,
  p.name as product_name,
  p.unit,
  p.reorder_point,
  p.customer_id,
  c.code as customer_code,
  coalesce(sum(sl.on_hand) filter (where loc.kind <> 'damaged'), 0)::integer as on_hand_storage,
  coalesce(sum(sl.on_hand) filter (where loc.kind = 'damaged'), 0)::integer as on_hand_damaged,
  0 as reserved,
  coalesce(sum(sl.on_hand) filter (where loc.kind <> 'damaged'), 0)::integer - 0 as available,
  min(l.expiry_date) filter (where sl.on_hand > 0 and loc.kind <> 'damaged') as nearest_expiry
from public.products p
join public.customers c on c.id = p.customer_id
left join public.stock_levels sl on sl.product_id = p.id
left join public.locations loc on loc.id = sl.location_id
left join public.lots l on l.id = sl.lot_id
group by p.id, c.code;

-- ---------------------------------------------------------------------------------------------
-- report_stock_card: an opening row, the movements with a running balance, a closing row.
-- ---------------------------------------------------------------------------------------------
create function public.report_stock_card(
  p_product_id uuid,
  p_from date,
  p_to date,
  p_warehouse_id uuid default null,
  p_lot_id uuid default null
)
returns table (
  row_type text,
  movement_id bigint,
  created_at timestamptz,
  movement_type public.movement_type,
  warehouse_code text,
  location_code text,
  lot_no text,
  expiry_date date,
  qty_change integer,
  balance integer,
  entered_uom text,
  entered_qty integer,
  reason text,
  reference_type text,
  reference_id uuid,
  reference_no text,
  actor_name text
)
language plpgsql
stable
security invoker
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_start timestamptz;
  v_end timestamptz;
  v_opening integer;
  v_closing integer;
begin
  if auth.uid() is null or not (select private.is_staff()) then
    perform private.raise_error('FORBIDDEN', 'staff only');
  end if;
  if p_from is null or p_to is null or p_from > p_to then
    perform private.raise_error('VALIDATION_FAILED', 'from and to dates are required, from <= to');
  end if;
  if p_to - p_from > 365 then
    perform private.raise_error('RANGE_TOO_LARGE', 'at most 366 days');
  end if;

  v_start := (p_from::timestamp at time zone 'Asia/Bangkok');
  v_end := ((p_to + 1)::timestamp at time zone 'Asia/Bangkok');

  select coalesce(sum(m.qty_change), 0)::integer into v_opening
    from public.stock_movements m
    join public.locations loc on loc.id = m.location_id
   where m.product_id = p_product_id
     and m.created_at < v_start
     and (p_warehouse_id is null or loc.warehouse_id = p_warehouse_id)
     and (p_lot_id is null or m.lot_id = p_lot_id);

  select v_opening + coalesce(sum(m.qty_change), 0)::integer into v_closing
    from public.stock_movements m
    join public.locations loc on loc.id = m.location_id
   where m.product_id = p_product_id
     and m.created_at >= v_start and m.created_at < v_end
     and (p_warehouse_id is null or loc.warehouse_id = p_warehouse_id)
     and (p_lot_id is null or m.lot_id = p_lot_id);

  return query
  select x.row_type, x.movement_id, x.created_at, x.movement_type, x.warehouse_code, x.location_code,
         x.lot_no, x.expiry_date, x.qty_change, x.balance, x.entered_uom, x.entered_qty, x.reason,
         x.reference_type, x.reference_id, x.reference_no, x.actor_name
    from (
      select 'opening'::text as row_type, 0 as ord, null::bigint as movement_id, v_start as created_at,
             null::public.movement_type as movement_type, null::text as warehouse_code,
             null::text as location_code, null::text as lot_no, null::date as expiry_date,
             null::integer as qty_change, v_opening as balance, null::text as entered_uom,
             null::integer as entered_qty, null::text as reason, null::text as reference_type,
             null::uuid as reference_id, null::text as reference_no, null::text as actor_name
      union all
      select 'movement', 1, m.id, m.created_at, m.movement_type, w.code, loc.code, l.lot_no, l.expiry_date,
             m.qty_change,
             (v_opening + sum(m.qty_change) over (order by m.created_at, m.id))::integer,
             m.entered_uom, m.entered_qty, m.reason, m.reference_type, m.reference_id,
             coalesce(r.receipt_no, i.issue_no), pr.full_name
        from public.stock_movements m
        join public.locations loc on loc.id = m.location_id
        join public.warehouses w on w.id = loc.warehouse_id
        left join public.lots l on l.id = m.lot_id
        left join public.inbound_receipts r
               on r.id = m.reference_id and m.reference_type in ('inbound_receipt', 'stock_import')
        left join public.outbound_issues i
               on i.id = m.reference_id and m.reference_type = 'outbound_issue'
        left join public.profiles pr on pr.id = m.actor_id
       where m.product_id = p_product_id
         and m.created_at >= v_start and m.created_at < v_end
         and (p_warehouse_id is null or loc.warehouse_id = p_warehouse_id)
         and (p_lot_id is null or m.lot_id = p_lot_id)
      union all
      select 'closing', 2, null, v_end, null, null, null, null, null, null, v_closing,
             null, null, null, null, null, null, null
    ) x
   order by x.ord, x.created_at, x.movement_id;
end;
$$;

-- ---------------------------------------------------------------------------------------------
-- report_movements: the ledger with filters, keyset pagination on id desc (limit at most 200).
-- Pass the id of the last row as p_cursor to get the next page.
-- ---------------------------------------------------------------------------------------------
create function public.report_movements(
  p_from date,
  p_to date,
  p_customer_id uuid default null,
  p_warehouse_id uuid default null,
  p_types public.movement_type[] default null,
  p_actor_id uuid default null,
  p_cursor bigint default null,
  p_limit integer default 50
)
returns table (
  id bigint,
  created_at timestamptz,
  movement_type public.movement_type,
  product_id uuid,
  sku text,
  product_name text,
  customer_code text,
  warehouse_code text,
  location_code text,
  lot_no text,
  expiry_date date,
  qty_change integer,
  balance_after integer,
  entered_uom text,
  entered_qty integer,
  reason text,
  reference_type text,
  reference_id uuid,
  reference_no text,
  actor_id uuid,
  actor_name text
)
language plpgsql
stable
security invoker
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_start timestamptz;
  v_end timestamptz;
  v_limit integer := least(greatest(coalesce(p_limit, 50), 1), 200);
begin
  if auth.uid() is null or not (select private.is_staff()) then
    perform private.raise_error('FORBIDDEN', 'staff only');
  end if;
  if p_from is null or p_to is null or p_from > p_to then
    perform private.raise_error('VALIDATION_FAILED', 'from and to dates are required, from <= to');
  end if;
  if p_to - p_from > 365 then
    perform private.raise_error('RANGE_TOO_LARGE', 'at most 366 days');
  end if;

  v_start := (p_from::timestamp at time zone 'Asia/Bangkok');
  v_end := ((p_to + 1)::timestamp at time zone 'Asia/Bangkok');

  return query
  select m.id, m.created_at, m.movement_type, m.product_id, p.sku, p.name, c.code, w.code, loc.code,
         l.lot_no, l.expiry_date, m.qty_change, m.balance_after, m.entered_uom, m.entered_qty, m.reason,
         m.reference_type, m.reference_id, coalesce(r.receipt_no, i.issue_no), m.actor_id, pr.full_name
    from public.stock_movements m
    join public.products p on p.id = m.product_id
    join public.customers c on c.id = p.customer_id
    join public.locations loc on loc.id = m.location_id
    join public.warehouses w on w.id = loc.warehouse_id
    left join public.lots l on l.id = m.lot_id
    left join public.inbound_receipts r
           on r.id = m.reference_id and m.reference_type in ('inbound_receipt', 'stock_import')
    left join public.outbound_issues i
           on i.id = m.reference_id and m.reference_type = 'outbound_issue'
    left join public.profiles pr on pr.id = m.actor_id
   where m.created_at >= v_start and m.created_at < v_end
     and (p_customer_id is null or p.customer_id = p_customer_id)
     and (p_warehouse_id is null or loc.warehouse_id = p_warehouse_id)
     and (p_types is null or m.movement_type = any (p_types))
     and (p_actor_id is null or m.actor_id = p_actor_id)
     and (p_cursor is null or m.id < p_cursor)
   order by m.id desc
   limit v_limit;
end;
$$;

-- ---------------------------------------------------------------------------------------------
-- report_client_movements: the first client's stock movement format [T].
-- One row per receipt / issue line aggregated per (document, product, lot); adjustments are
-- grouped per (adjustment, product, lot, location) so a damaged pair does not cancel out.
-- The date of a row is the receipt date (receive/import), the delivery date (issue, once set)
-- or the day of the movement (otherwise), in Bangkok time. qty_ea is positive for goods in and
-- negative for goods out.
-- ---------------------------------------------------------------------------------------------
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
  actor_name text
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
  if auth.uid() is null or not (select private.is_staff()) then
    perform private.raise_error('FORBIDDEN', 'staff only');
  end if;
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
         g.location_code, g.actor_name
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
        string_agg(distinct pr.full_name, ', ') as actor_name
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
   order by g.movement_date, g.doc_no nulls last, g.sku, g.bbd nulls last;
end;
$$;

-- ---------------------------------------------------------------------------------------------
-- report_client_stock: stock per material code and lot as of the end of p_as_of (Bangkok time),
-- from the ledger and not from stock_levels. qty_ea excludes the damaged location; damaged stock
-- is reported separately. pack_uom / pack_qty_per_unit is the largest active pack size, so the
-- app can show "12 CS + 5 EA".
-- ---------------------------------------------------------------------------------------------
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
  pack_qty_per_unit integer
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
         p.unit, u.uom, u.qty_per_unit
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

-- ---------------------------------------------------------------------------------------------
-- serial_lookup: where a serial number is and everything that happened to it.
-- A serial number can exist for several products (manufacturer numbers), so it returns a row
-- per match.
-- ---------------------------------------------------------------------------------------------
create function public.serial_lookup(p_serial_no text)
returns table (
  serial_id uuid,
  product_id uuid,
  sku text,
  product_name text,
  customer_code text,
  serial_no text,
  source text,
  status public.serial_status,
  location_code text,
  lot_no text,
  expiry_date date,
  history jsonb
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
  if p_serial_no is null or char_length(btrim(p_serial_no)) not between 1 and 100 then
    perform private.raise_error('VALIDATION_FAILED', 'serial number');
  end if;

  return query
  select s.id, p.id, p.sku, p.name, c.code, s.serial_no, s.source, s.status, loc.code, l.lot_no, l.expiry_date,
         coalesce((
           select jsonb_agg(
                    jsonb_build_object(
                      'event', e.event,
                      'at', e.created_at,
                      'from_location', fl.code,
                      'to_location', tl.code,
                      'movement_id', e.movement_id,
                      'actor_name', pr.full_name
                    ) order by e.created_at, e.id)
             from public.serial_events e
             left join public.locations fl on fl.id = e.from_location_id
             left join public.locations tl on tl.id = e.to_location_id
             left join public.profiles pr on pr.id = e.actor_id
            where e.serial_id = s.id
         ), '[]'::jsonb)
    from public.serials s
    join public.products p on p.id = s.product_id
    join public.customers c on c.id = p.customer_id
    left join public.locations loc on loc.id = s.location_id
    left join public.lots l on l.id = s.lot_id
   where s.serial_no = btrim(p_serial_no)
   order by p.sku;
end;
$$;

revoke all on table public.v_stock_on_hand from anon, authenticated;
revoke all on table public.v_product_stock_summary from anon, authenticated;
grant select on table public.v_stock_on_hand to authenticated;
grant select on table public.v_product_stock_summary to authenticated;

revoke all on function public.report_stock_card(uuid, date, date, uuid, uuid) from public, anon;
revoke all on function public.report_movements(date, date, uuid, uuid, public.movement_type[], uuid, bigint, integer) from public, anon;
revoke all on function public.report_client_movements(uuid, date, date, text, text) from public, anon;
revoke all on function public.report_client_stock(uuid, date) from public, anon;
revoke all on function public.serial_lookup(text) from public, anon;
grant execute on function public.report_stock_card(uuid, date, date, uuid, uuid) to authenticated;
grant execute on function public.report_movements(date, date, uuid, uuid, public.movement_type[], uuid, bigint, integer) to authenticated;
grant execute on function public.report_client_movements(uuid, date, date, text, text) to authenticated;
grant execute on function public.report_client_stock(uuid, date) to authenticated;
grant execute on function public.serial_lookup(text) to authenticated;
