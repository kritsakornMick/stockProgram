-- Phase 3b B: the stock list can show only the rows without a cost; its totals follow the filter.

drop function public.stock_on_hand_totals(uuid, uuid, public.location_kind, text, integer);

create function public.stock_on_hand_totals(
  p_customer_id uuid default null,
  p_warehouse_id uuid default null,
  p_location_kind public.location_kind default null,
  p_search text default null,
  p_within_days integer default null,
  p_no_cost boolean default null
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
     and (p_within_days is null or v.days_to_expiry <= p_within_days)
     and (p_no_cost is not true or v.unit_cost is null);
end;
$$;

revoke all on function public.stock_on_hand_totals(uuid, uuid, public.location_kind, text, integer, boolean) from public, anon;
grant execute on function public.stock_on_hand_totals(uuid, uuid, public.location_kind, text, integer, boolean) to authenticated;
