-- Phase 3 / A5: the client movement report logic moves into private.client_movements so that the
-- staff report and the brand-owner portal run the very same query (no duplicated logic).
-- private.client_movements has no authorization of its own: both public callers check first.
-- It is security invoker, so the staff caller is still limited by row-level security, and the
-- portal function (security definer) runs it as the table owner for the caller's own customer.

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
   order by g.movement_date, g.doc_no nulls last, g.sku, g.bbd nulls last,
           g.doc_type, g.location_code, g.qty_ea, g.actor_name;
end;
$$;


revoke all on function private.client_movements(uuid, date, date, text, text) from public, anon;
grant execute on function private.client_movements(uuid, date, date, text, text) to authenticated;

-- The staff report keeps its signature and result; it now delegates.
create or replace function public.report_client_movements(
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
begin
  if auth.uid() is null or not (select private.is_staff()) then
    perform private.raise_error('FORBIDDEN', 'staff only');
  end if;
  return query select * from private.client_movements(p_customer_id, p_from, p_to, p_activity_ref, p_kind);
end;
$$;
