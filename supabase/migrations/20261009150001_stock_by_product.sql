-- Phase 3b / F3: the stock list, one row per product (the default view). The same filters as the
-- per-location view (customer, warehouse, search text, BBD within N days, only rows without a
-- cost); the rows of v_stock_on_hand that pass the filters are added up per product. Keyset paging
-- over (material code, product id). security invoker, staff only.

create function public.stock_by_product(
  p_customer_id uuid default null,
  p_warehouse_id uuid default null,
  p_search text default null,
  p_within_days integer default null,
  p_no_cost boolean default null,
  p_cursor text default null,
  p_limit integer default 50
)
returns table (
  sort_key text,
  product_id uuid,
  sku text,
  product_name text,
  unit text,
  customer_code text,
  total_ea bigint,
  damaged_ea bigint,
  value_thb numeric,
  rows_without_cost bigint,
  nearest_expiry date,
  has_expired boolean,
  has_soon boolean,
  is_low boolean,
  lot_count bigint,
  location_count bigint,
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
  v_term text := nullif(btrim(p_search), '');
  v_pattern text;
  v_limit integer := coalesce(p_limit, 50);
begin
  if auth.uid() is null or not (select private.is_staff()) then
    perform private.raise_error('FORBIDDEN', 'staff only');
  end if;
  if v_limit < 1 or v_limit > 200 then
    perform private.raise_error('VALIDATION_FAILED', 'limit must be between 1 and 200');
  end if;
  if char_length(p_cursor) > 400 then
    perform private.raise_error('VALIDATION_FAILED', 'cursor');
  end if;
  if v_term is not null then
    v_pattern := '%' || replace(replace(replace(v_term, '\', '\'), '%', '\%'), '_', '\_') || '%';
  end if;

  return query
  select a.sort_key, a.product_id, a.sku, a.product_name, a.unit, a.customer_code,
         a.total_ea, a.damaged_ea, a.value_thb, a.rows_without_cost, a.nearest_expiry,
         a.has_expired, a.has_soon,
         (p.reorder_point > 0 and a.sellable_ea <= p.reorder_point),
         a.lot_count, a.location_count, u.uom, u.qty_per_unit
    from (
      select v.sku || chr(31) || v.product_id::text as sort_key,
             v.product_id, v.sku, v.product_name, v.unit, v.customer_code,
             sum(v.on_hand)::bigint as total_ea,
             coalesce(sum(v.on_hand) filter (where v.location_kind = 'damaged'), 0)::bigint as damaged_ea,
             coalesce(sum(v.value_thb), 0) as value_thb,
             count(*) filter (where v.unit_cost is null)::bigint as rows_without_cost,
             min(v.expiry_date) as nearest_expiry,
             coalesce(bool_or(v.days_to_expiry < 0), false) as has_expired,
             coalesce(bool_or(v.days_to_expiry between 0 and 30), false) as has_soon,
             coalesce(sum(v.on_hand) filter (where v.location_kind in ('storage', 'receiving')), 0)::bigint as sellable_ea,
             count(distinct v.lot_id)::bigint as lot_count,
             count(distinct v.location_id)::bigint as location_count
        from public.v_stock_on_hand v
       where (p_customer_id is null or v.customer_id = p_customer_id)
         and (p_warehouse_id is null or v.warehouse_id = p_warehouse_id)
         and (v_pattern is null or v.sku ilike v_pattern or v.product_name ilike v_pattern)
         and (p_within_days is null or v.days_to_expiry <= p_within_days)
         and (p_no_cost is not true or v.unit_cost is null)
       group by v.product_id, v.sku, v.product_name, v.unit, v.customer_code
    ) a
    join public.products p on p.id = a.product_id
    left join lateral (
      select pu.uom, pu.qty_per_unit
        from public.product_uoms pu
       where pu.product_id = a.product_id and pu.is_active
       order by pu.qty_per_unit desc
       limit 1
    ) u on true
   where p_cursor is null or a.sort_key collate "C" > p_cursor collate "C"
   order by a.sort_key collate "C"
   limit v_limit;
end;
$$;

revoke all on function public.stock_by_product(uuid, uuid, text, integer, boolean, text, integer) from public, anon;
grant execute on function public.stock_by_product(uuid, uuid, text, integer, boolean, text, integer) to authenticated;
