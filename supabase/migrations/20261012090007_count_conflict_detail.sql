-- Phase 5 / A: COUNT_CONFLICT names at most eight lines and always carries a complete JSON list (the
-- first version cut the text at 1000 characters, which could break the JSON). Otherwise unchanged
-- from 20261012090001_stock_counts.sql.

create or replace function public.approve_stock_count(p_count_id uuid, p_idempotency_key uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_replay jsonb;
  v_count public.stock_counts%rowtype;
  v_line public.stock_count_lines%rowtype;
  v_delta integer;
  v_move public.stock_movements%rowtype;
  v_conflicts jsonb;
  v_product uuid;
  v_lots uuid[];
  v_lines integer := 0;
  v_adjusted integer := 0;
  v_over bigint := 0;
  v_short bigint := 0;
  v_result jsonb;
begin
  if auth.uid() is null or not (select private.is_admin()) then
    perform private.raise_error('FORBIDDEN', 'admin with a verified second step only');
  end if;

  v_replay := private.idem_begin(
    p_idempotency_key, 'approve_stock_count', jsonb_build_object('count_id', p_count_id)
  );
  if v_replay is not null then
    return v_replay;
  end if;

  select * into v_count from public.stock_counts where id = p_count_id for update;
  if not found then
    perform private.raise_error('NOT_FOUND', 'stock count');
  end if;
  if v_count.status <> 'submitted' then
    perform private.raise_error('COUNT_NOT_SUBMITTED', v_count.count_no);
  end if;

  -- Lines with a difference need their stock row (stock the system did not know about has none yet).
  insert into public.stock_levels (product_id, location_id, lot_id)
  select k.product_id, k.location_id, k.lot_id
    from (
      select distinct l.product_id, l.location_id, l.lot_id
        from public.stock_count_lines l
       where l.count_id = p_count_id and not l.superseded and l.counted_qty <> l.system_qty_at_count
    ) k
   order by k.product_id, k.location_id, k.lot_id
  on conflict on constraint stock_levels_key do nothing;

  -- Lock them all in one fixed order.
  perform 1
    from public.stock_levels sl
    join (
      select distinct l.product_id, l.location_id, l.lot_id
        from public.stock_count_lines l
       where l.count_id = p_count_id and not l.superseded and l.counted_qty <> l.system_qty_at_count
    ) k on k.product_id = sl.product_id and k.location_id = sl.location_id and k.lot_id is not distinct from sl.lot_id
   order by sl.product_id, sl.location_id, sl.lot_id
     for update of sl;

  -- Then the cost pools (stock rows first, pools second, product by product).
  for v_product, v_lots in
    select k.product_id, array_agg(k.lot_id order by k.lot_id nulls first)
      from (
        select distinct l.product_id, l.lot_id
          from public.stock_count_lines l
         where l.count_id = p_count_id and not l.superseded and l.counted_qty <> l.system_qty_at_count
      ) k
     group by k.product_id
     order by k.product_id
  loop
    perform private.lock_cost_pools(v_product, v_lots);
  end loop;

  -- No partial approval: if any line would take the stock below zero, nothing is applied.
  -- The first eight lines, so the answer stays a complete JSON document.
  select jsonb_agg(x.item order by x.sku, x.location)
    into v_conflicts
    from (
      select p.sku, loc.code as location,
             jsonb_build_object(
               'sku', p.sku, 'location', loc.code, 'lot_no', lot.lot_no,
               'on_hand', sl.on_hand, 'delta', l.counted_qty - l.system_qty_at_count) as item
        from public.stock_count_lines l
        join public.stock_levels sl
          on sl.product_id = l.product_id and sl.location_id = l.location_id and sl.lot_id is not distinct from l.lot_id
        join public.products p on p.id = l.product_id
        join public.locations loc on loc.id = l.location_id
        left join public.lots lot on lot.id = l.lot_id
       where l.count_id = p_count_id and not l.superseded
         and l.counted_qty <> l.system_qty_at_count
         and sl.on_hand + (l.counted_qty - l.system_qty_at_count) < 0
       order by p.sku, loc.code
       limit 8
    ) x;
  if v_conflicts is not null then
    perform private.raise_error('COUNT_CONFLICT', v_conflicts::text);
  end if;

  for v_line in
    select l.*
      from public.stock_count_lines l
     where l.count_id = p_count_id and not l.superseded
     order by l.product_id, l.location_id, l.lot_id
  loop
    v_lines := v_lines + 1;
    v_delta := v_line.counted_qty - v_line.system_qty_at_count;
    if v_delta = 0 then
      update public.stock_count_lines set applied_delta = 0 where id = v_line.id;
      continue;
    end if;
    v_move := private.apply_movement(
      v_line.product_id, v_line.location_id, v_line.lot_id, v_delta, 'count',
      'stock count ' || v_count.count_no, 'stock_count', p_count_id
    );
    update public.stock_count_lines
       set applied_delta = v_delta, movement_id = v_move.id
     where id = v_line.id;
    v_adjusted := v_adjusted + 1;
    if v_delta > 0 then v_over := v_over + v_delta; else v_short := v_short - v_delta; end if;
  end loop;

  update public.stock_counts
     set status = 'approved', approved_by = auth.uid(), approved_at = now()
   where id = p_count_id;

  v_result := jsonb_build_object(
    'id', p_count_id, 'count_no', v_count.count_no, 'lines', v_lines,
    'adjusted_lines', v_adjusted, 'units_over', v_over, 'units_short', v_short
  );
  perform private.idem_finish(p_idempotency_key, v_result);
  return v_result;
end;
$$;

revoke execute on function public.approve_stock_count(uuid, uuid) from public, anon;
grant execute on function public.approve_stock_count(uuid, uuid) to authenticated;
