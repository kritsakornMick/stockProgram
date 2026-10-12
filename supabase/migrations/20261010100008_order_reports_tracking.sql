-- Phase 4 / A3 and the public tracking part of Phase 5: order, SLA and return reports, the order
-- numbers on the dashboard, and the database side of public parcel tracking.

-- ---------------------------------------------------------------------------------------------
-- Reports (staff; plain functions, row-level security applies)
-- ---------------------------------------------------------------------------------------------

-- Orders by Bangkok day of creation and current status, with the units ordered and shipped.
create function public.report_orders_summary(
  p_from date,
  p_to date,
  p_customer_id uuid default null,
  p_warehouse_id uuid default null
)
returns table (day date, status public.order_status, orders bigint, units_ordered bigint, units_shipped bigint)
language plpgsql
stable
set search_path = ''
as $$
#variable_conflict use_column
begin
  if auth.uid() is null or not (select private.is_staff()) then
    perform private.raise_error('FORBIDDEN', 'staff only');
  end if;
  if p_from is null or p_to is null or p_from > p_to then
    perform private.raise_error('VALIDATION_FAILED', 'from and to are required, from <= to');
  end if;
  if p_to - p_from > 365 then
    perform private.raise_error('RANGE_TOO_LARGE', 'at most 366 days');
  end if;

  return query
  select (o.created_at at time zone 'Asia/Bangkok')::date,
         o.status,
         count(*)::bigint,
         coalesce(sum(t.units), 0)::bigint,
         coalesce(sum(t.units) filter (where o.status = 'shipped'), 0)::bigint
    from public.orders o
    left join lateral (
      select sum(oi.qty) as units from public.order_items oi where oi.order_id = o.id
    ) t on true
   where o.created_at >= (p_from::timestamp at time zone 'Asia/Bangkok')
     and o.created_at < ((p_to + 1)::timestamp at time zone 'Asia/Bangkok')
     and (p_customer_id is null or o.customer_id = p_customer_id)
     and (p_warehouse_id is null or o.warehouse_id = p_warehouse_id)
   group by 1, 2
   order by 1, 2;
end;
$$;

-- Service level of the orders SHIPPED in the range: on time (shipped by the due time), average and
-- 90th percentile hours from creation to shipping, and how many open orders are overdue right now.
create function public.report_sla(p_from date, p_to date, p_customer_id uuid default null)
returns table (
  orders_shipped bigint,
  on_time bigint,
  on_time_pct numeric,
  avg_hours numeric,
  p90_hours numeric,
  overdue_now bigint
)
language plpgsql
stable
set search_path = ''
as $$
#variable_conflict use_column
begin
  if auth.uid() is null or not (select private.is_staff()) then
    perform private.raise_error('FORBIDDEN', 'staff only');
  end if;
  if p_from is null or p_to is null or p_from > p_to then
    perform private.raise_error('VALIDATION_FAILED', 'from and to are required, from <= to');
  end if;
  if p_to - p_from > 365 then
    perform private.raise_error('RANGE_TOO_LARGE', 'at most 366 days');
  end if;

  return query
  select count(*)::bigint,
         count(*) filter (where s.shipped_at <= s.sla_due_at)::bigint,
         case when count(*) = 0 then null
              else round(count(*) filter (where s.shipped_at <= s.sla_due_at) * 100.0 / count(*), 1) end,
         round(avg(extract(epoch from (s.shipped_at - s.created_at)) / 3600.0)::numeric, 1),
         round((percentile_cont(0.9) within group (order by extract(epoch from (s.shipped_at - s.created_at)) / 3600.0))::numeric, 1),
         (select count(*)::bigint
            from public.orders o
           where o.status in ('pending', 'picking', 'packed')
             and now() > o.sla_due_at
             and (p_customer_id is null or o.customer_id = p_customer_id))
    from public.orders s
   where s.status = 'shipped'
     and s.shipped_at >= (p_from::timestamp at time zone 'Asia/Bangkok')
     and s.shipped_at < ((p_to + 1)::timestamp at time zone 'Asia/Bangkok')
     and (p_customer_id is null or s.customer_id = p_customer_id);
end;
$$;

-- Orders shipped and shipped on time per Bangkok day (the SLA chart).
create function public.report_sla_daily(p_from date, p_to date, p_customer_id uuid default null)
returns table (day date, shipped bigint, on_time bigint)
language plpgsql
stable
set search_path = ''
as $$
#variable_conflict use_column
begin
  if auth.uid() is null or not (select private.is_staff()) then
    perform private.raise_error('FORBIDDEN', 'staff only');
  end if;
  if p_from is null or p_to is null or p_from > p_to then
    perform private.raise_error('VALIDATION_FAILED', 'from and to are required, from <= to');
  end if;
  if p_to - p_from > 365 then
    perform private.raise_error('RANGE_TOO_LARGE', 'at most 366 days');
  end if;

  return query
  select d.day::date,
         count(o.id)::bigint,
         (count(o.id) filter (where o.shipped_at <= o.sla_due_at))::bigint
    from generate_series(p_from::timestamp, p_to::timestamp, interval '1 day') as d(day)
    left join public.orders o
           on o.status = 'shipped'
          and (o.shipped_at at time zone 'Asia/Bangkok')::date = d.day::date
          and (p_customer_id is null or o.customer_id = p_customer_id)
   group by d.day
   order by d.day;
end;
$$;

-- Returns by reason (one row each), then a total row with the return rate: the orders that had a
-- return in the range divided by the orders shipped in the range.
create function public.report_returns(p_from date, p_to date, p_customer_id uuid default null)
returns table (
  row_kind text,
  reason text,
  returns_count bigint,
  units_good bigint,
  units_damaged bigint,
  returned_orders bigint,
  shipped_orders bigint,
  return_rate_pct numeric
)
language plpgsql
stable
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_from timestamptz;
  v_to timestamptz;
  v_shipped bigint;
  v_returned bigint;
begin
  if auth.uid() is null or not (select private.is_staff()) then
    perform private.raise_error('FORBIDDEN', 'staff only');
  end if;
  if p_from is null or p_to is null or p_from > p_to then
    perform private.raise_error('VALIDATION_FAILED', 'from and to are required, from <= to');
  end if;
  if p_to - p_from > 365 then
    perform private.raise_error('RANGE_TOO_LARGE', 'at most 366 days');
  end if;
  v_from := p_from::timestamp at time zone 'Asia/Bangkok';
  v_to := (p_to + 1)::timestamp at time zone 'Asia/Bangkok';

  select count(*) into v_shipped
    from public.orders o
   where o.status = 'shipped' and o.shipped_at >= v_from and o.shipped_at < v_to
     and (p_customer_id is null or o.customer_id = p_customer_id);
  select count(distinct r.order_id) into v_returned
    from public.returns r
   where r.order_id is not null and r.received_at >= v_from and r.received_at < v_to
     and (p_customer_id is null or r.customer_id = p_customer_id);

  return query
  select 'reason'::text, r.reason,
         count(distinct r.id)::bigint,
         coalesce(sum(ri.qty) filter (where ri.condition = 'good'), 0)::bigint,
         coalesce(sum(ri.qty) filter (where ri.condition = 'damaged'), 0)::bigint,
         null::bigint, null::bigint, null::numeric
    from public.returns r
    left join public.return_items ri on ri.return_id = r.id
   where r.received_at >= v_from and r.received_at < v_to
     and (p_customer_id is null or r.customer_id = p_customer_id)
   group by r.reason
   order by r.reason;

  return query
  select 'total'::text, null::text,
         count(distinct r.id)::bigint,
         coalesce(sum(ri.qty) filter (where ri.condition = 'good'), 0)::bigint,
         coalesce(sum(ri.qty) filter (where ri.condition = 'damaged'), 0)::bigint,
         v_returned, v_shipped,
         case when v_shipped = 0 then null else round(v_returned * 100.0 / v_shipped, 1) end
    from public.returns r
    left join public.return_items ri on ri.return_id = r.id
   where r.received_at >= v_from and r.received_at < v_to
     and (p_customer_id is null or r.customer_id = p_customer_id);
end;
$$;

-- ---------------------------------------------------------------------------------------------
-- Dashboard: the numbers and the list of orders that need someone
-- ---------------------------------------------------------------------------------------------
create function public.dashboard_order_kpis(p_warehouse_id uuid default null)
returns table (
  created_today bigint,
  pending bigint,
  picking bigint,
  packed bigint,
  shipped_today bigint,
  overdue bigint
)
language plpgsql
stable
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
  select count(*) filter (where o.created_at >= v_start and o.created_at < v_end)::bigint,
         count(*) filter (where o.status = 'pending')::bigint,
         count(*) filter (where o.status = 'picking')::bigint,
         count(*) filter (where o.status = 'packed')::bigint,
         count(*) filter (where o.status = 'shipped' and o.shipped_at >= v_start and o.shipped_at < v_end)::bigint,
         count(*) filter (where o.status in ('pending', 'picking', 'packed') and now() > o.sla_due_at)::bigint
    from public.orders o
   where (p_warehouse_id is null or o.warehouse_id = p_warehouse_id)
     and (o.status in ('pending', 'picking', 'packed') or o.created_at >= v_start or o.shipped_at >= v_start);
end;
$$;

-- Overdue orders first, then packed orders waiting to be shipped, then orders waiting to be picked.
create function public.dashboard_order_actions(p_limit integer default 20, p_warehouse_id uuid default null)
returns table (
  order_id uuid,
  order_no text,
  customer_code text,
  status public.order_status,
  kind text,
  sla_due_at timestamptz,
  created_at timestamptz
)
language plpgsql
stable
set search_path = ''
as $$
#variable_conflict use_column
begin
  if auth.uid() is null or not (select private.is_staff()) then
    perform private.raise_error('FORBIDDEN', 'staff only');
  end if;
  if p_limit is null or p_limit < 1 or p_limit > 200 then
    perform private.raise_error('VALIDATION_FAILED', 'limit must be between 1 and 200');
  end if;

  return query
  select q.order_id, q.order_no, q.customer_code, q.status, q.kind, q.sla_due_at, q.created_at
    from (
      select o.id as order_id, o.order_no, c.code as customer_code, o.status,
             case
               when now() > o.sla_due_at then 'overdue'
               when o.status = 'packed' then 'to_ship'
               else 'to_pick'
             end as kind,
             o.sla_due_at, o.created_at
        from public.orders o
        join public.customers c on c.id = o.customer_id
       where (o.status in ('pending', 'packed') or (o.status = 'picking' and now() > o.sla_due_at))
         and (p_warehouse_id is null or o.warehouse_id = p_warehouse_id)
    ) q
   order by case q.kind when 'overdue' then 0 when 'to_ship' then 1 else 2 end, q.sla_due_at, q.order_no
   limit p_limit;
end;
$$;

-- ---------------------------------------------------------------------------------------------
-- Public tracking (no login). These functions are for the server's secret-key client only.
-- ---------------------------------------------------------------------------------------------

-- Counts one hit in the current window of a bucket and says whether it is still allowed. The
-- insert-or-update is one atomic statement, so parallel callers never lose a count. Old windows
-- are cleaned up by about one call in a hundred.
create function private.rate_limit_hit(p_bucket text, p_limit integer, p_window_seconds integer)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_window timestamptz;
  v_count integer;
begin
  if p_bucket is null or char_length(p_bucket) not between 1 and 200
     or p_limit is null or p_limit < 1 or p_window_seconds is null or p_window_seconds < 1 then
    perform private.raise_error('VALIDATION_FAILED', 'rate limit arguments');
  end if;
  v_window := to_timestamp((floor(extract(epoch from now()) / p_window_seconds) * p_window_seconds)::double precision);

  insert into public.rate_limits as r (bucket, window_start, count)
  values (p_bucket, v_window, 1)
  on conflict (bucket, window_start) do update set count = r.count + 1
  returning r.count into v_count;

  if random() < 0.01 then
    delete from public.rate_limits where window_start < now() - interval '2 days';
  end if;
  return v_count <= p_limit;
end;
$$;

create function public.rate_limit_hit(p_bucket text, p_limit integer, p_window_seconds integer)
returns boolean
language sql
security definer
set search_path = ''
as $$
  select private.rate_limit_hit(p_bucket, p_limit, p_window_seconds);
$$;

-- The gate of the tracking pages: 10 per minute and 100 per day for one caller (a keyed hash of
-- the address, never the address), and 2000 per minute for everybody. A refused hit counts only
-- against the limit that refused it.
create function public.track_gate(p_ip_hash text)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
begin
  if p_ip_hash is null or p_ip_hash !~ '^[0-9a-f]{64}$' then
    perform private.raise_error('VALIDATION_FAILED', 'caller hash');
  end if;
  if not private.rate_limit_hit('track:min:' || p_ip_hash, 10, 60) then
    return false;
  end if;
  if not private.rate_limit_hit('track:day:' || p_ip_hash, 100, 86400) then
    return false;
  end if;
  return private.rate_limit_hit('track:all', 2000, 60);
end;
$$;

-- What a buyer may see: the status, the times of the steps, the carrier and its tracking number,
-- the merchant's display name and the recipient's name masked after its first character. Never a
-- phone number, an address, the items, a price, an internal id or the merchant's order number.
-- Null for a code that is malformed, unknown, or while public tracking is switched off, so the
-- caller cannot tell those cases apart.
create function public.track_lookup(p_code text)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_code text := upper(btrim(p_code));
  v_enabled boolean;
  v_row record;
begin
  if v_code is null or v_code !~ '^[0-9A-HJKMNP-TV-Z]{12}$' then
    return null;
  end if;
  select coalesce((s.value #>> '{}')::boolean, true) into v_enabled
    from public.app_settings s where s.key = 'public_tracking_enabled';
  if v_enabled is not null and not v_enabled then
    return null;
  end if;

  select o.status, o.created_at, o.picking_started_at, o.packed_at, o.shipped_at, o.cancelled_at,
         o.carrier, o.carrier_other, o.carrier_tracking_no, c.name as merchant, o.recipient_name
    into v_row
    from public.orders o
    join public.customers c on c.id = o.customer_id
   where o.tracking_code = v_code;
  if not found then
    return null;
  end if;

  return jsonb_build_object(
    'status', v_row.status,
    'created_at', v_row.created_at,
    'picking_started_at', v_row.picking_started_at,
    'packed_at', v_row.packed_at,
    'shipped_at', v_row.shipped_at,
    'cancelled_at', v_row.cancelled_at,
    'carrier', v_row.carrier,
    'carrier_other', v_row.carrier_other,
    'carrier_tracking_no', v_row.carrier_tracking_no,
    'merchant_name', v_row.merchant,
    'recipient_masked', left(btrim(v_row.recipient_name), 1) || '●●●'
  );
end;
$$;

-- ---------------------------------------------------------------------------------------------
-- Grants
-- ---------------------------------------------------------------------------------------------
revoke all on function private.rate_limit_hit(text, integer, integer) from public, anon, authenticated;

revoke execute on function public.report_orders_summary(date, date, uuid, uuid) from public, anon;
revoke execute on function public.report_sla(date, date, uuid) from public, anon;
revoke execute on function public.report_sla_daily(date, date, uuid) from public, anon;
revoke execute on function public.report_returns(date, date, uuid) from public, anon;
revoke execute on function public.dashboard_order_kpis(uuid) from public, anon;
revoke execute on function public.dashboard_order_actions(integer, uuid) from public, anon;
grant execute on function public.report_orders_summary(date, date, uuid, uuid) to authenticated;
grant execute on function public.report_sla(date, date, uuid) to authenticated;
grant execute on function public.report_sla_daily(date, date, uuid) to authenticated;
grant execute on function public.report_returns(date, date, uuid) to authenticated;
grant execute on function public.dashboard_order_kpis(uuid) to authenticated;
grant execute on function public.dashboard_order_actions(integer, uuid) to authenticated;

revoke execute on function public.rate_limit_hit(text, integer, integer) from public, anon, authenticated;
revoke execute on function public.track_gate(text) from public, anon, authenticated;
revoke execute on function public.track_lookup(text) from public, anon, authenticated;
grant execute on function public.rate_limit_hit(text, integer, integer) to service_role;
grant execute on function public.track_gate(text) to service_role;
grant execute on function public.track_lookup(text) to service_role;
