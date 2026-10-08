-- Phase 3b D6: the value of the stock of one product (the scan lookup card). The sum is made in
-- the database, so the app never adds money. Pools without a cost are not in the value.

create function public.product_value_summary(p_product_id uuid)
returns table (
  total_on_hand bigint,
  value_thb numeric,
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
  return query
  select coalesce(sum(v.on_hand), 0)::bigint,
         coalesce(sum(v.value_thb), 0),
         count(*) filter (where v.unit_cost is null)::bigint
    from public.v_stock_on_hand v
   where v.product_id = p_product_id;
end;
$$;

revoke all on function public.product_value_summary(uuid) from public, anon;
grant execute on function public.product_value_summary(uuid) to authenticated;
