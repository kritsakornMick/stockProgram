-- Phase 3b / F4: stock per product for the product list (a page of product ids). One query for
-- the whole page: total on hand and the largest active pack. Staff only, security invoker.

create function public.stock_for_products(p_product_ids uuid[])
returns table (
  product_id uuid,
  total_ea bigint,
  pack_uom text,
  pack_qty_per_unit integer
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
  if cardinality(p_product_ids) > 200 then
    perform private.raise_error('VALIDATION_FAILED', 'at most 200 products');
  end if;
  return query
  select p.id,
         coalesce((select sum(v.on_hand) from public.v_stock_on_hand v where v.product_id = p.id), 0)::bigint,
         u.uom,
         u.qty_per_unit
    from unnest(p_product_ids) as ids(id)
    join public.products p on p.id = ids.id
    left join lateral (
      select pu.uom, pu.qty_per_unit
        from public.product_uoms pu
       where pu.product_id = p.id and pu.is_active
       order by pu.qty_per_unit desc
       limit 1
    ) u on true;
end;
$$;

revoke all on function public.stock_for_products(uuid[]) from public, anon;
grant execute on function public.stock_for_products(uuid[]) to authenticated;
