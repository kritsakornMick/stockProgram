-- Owner decision 2026-10-14 (see 20261014090001): inbound_receipt_expected.unit_cost has no select
-- grant for authenticated, so a customer cannot read the costs on its own receipts. Staff read the
-- expected costs of one receipt through this staff-only function.

create function public.receipt_expected_costs(p_receipt_id uuid)
returns table (expected_id uuid, unit_cost numeric)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if auth.uid() is null or not (select private.is_staff()) then
    perform private.raise_error('FORBIDDEN', 'staff only');
  end if;
  return query
  select e.id, e.unit_cost
    from public.inbound_receipt_expected e
   where e.receipt_id = p_receipt_id;
end;
$$;

revoke all on function public.receipt_expected_costs(uuid) from public, anon;
grant execute on function public.receipt_expected_costs(uuid) to authenticated;
