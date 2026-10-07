-- Phase 3 / A1-A3: realtime publication, notifications and the low-stock alert.

-- ---------------------------------------------------------------------------------------------
-- Realtime. Realtime respects row-level security, so a customer only receives change events for
-- the rows its policies let it select. stock_movements is NOT published: it is high volume, so
-- feeds re-fetch instead.
-- ---------------------------------------------------------------------------------------------
do $$
declare
  v_table text;
begin
  if not exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    create publication supabase_realtime;
  end if;
  foreach v_table in array array['stock_levels', 'inbound_receipts', 'outbound_issues'] loop
    if not exists (
      select 1 from pg_publication_tables
       where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = v_table
    ) then
      execute format('alter publication supabase_realtime add table public.%I', v_table);
    end if;
  end loop;
end;
$$;

-- ---------------------------------------------------------------------------------------------
-- notifications: written only by the database (apply_movement below), read by staff or by the
-- customer the notification is for. notification_reads records who has read what.
-- ---------------------------------------------------------------------------------------------
create table public.notifications (
  id uuid primary key default gen_random_uuid(),
  audience text not null check (audience in ('staff', 'customer')),
  customer_id uuid references public.customers (id),
  type text not null check (type in ('low_stock', 'expired_stock')),
  title text not null check (char_length(title) between 1 and 200),
  body text not null check (char_length(body) between 1 and 1000),
  payload jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  check (audience <> 'customer' or customer_id is not null)
);

create index notifications_audience_created_idx on public.notifications (audience, created_at desc);
create index notifications_customer_created_idx on public.notifications (customer_id, created_at desc)
  where customer_id is not null;

create table public.notification_reads (
  notification_id uuid not null references public.notifications (id) on delete cascade,
  user_id uuid not null references public.profiles (id) on delete cascade,
  read_at timestamptz not null default now(),
  primary key (notification_id, user_id)
);

create index notification_reads_user_idx on public.notification_reads (user_id);

alter table public.notifications enable row level security;
alter table public.notification_reads enable row level security;

revoke all on table public.notifications from anon, authenticated;
revoke all on table public.notification_reads from anon, authenticated;

-- Clients may read notifications and manage only their own read marks; nothing else is granted.
grant select on table public.notifications to authenticated;
grant select, insert, delete on table public.notification_reads to authenticated;

create policy notifications_select on public.notifications
  for select to authenticated
  using (
    (audience = 'staff' and (select private.is_staff()))
    or (audience = 'customer' and customer_id = (select private.current_customer_id()))
  );

create policy notification_reads_select on public.notification_reads
  for select to authenticated
  using (user_id = (select auth.uid()));

-- A user can mark only notifications it is allowed to see (the subquery runs under the caller's
-- own row-level security).
create policy notification_reads_insert on public.notification_reads
  for insert to authenticated
  with check (
    user_id = (select auth.uid())
    and exists (select 1 from public.notifications n where n.id = notification_reads.notification_id)
  );

create policy notification_reads_delete on public.notification_reads
  for delete to authenticated
  using (user_id = (select auth.uid()));

do $$
begin
  if not exists (
    select 1 from pg_publication_tables
     where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'notifications'
  ) then
    alter publication supabase_realtime add table public.notifications;
  end if;
end;
$$;

-- The bell: newest first, with a read flag for the caller. security invoker: RLS decides which
-- notifications the caller sees.
create function public.my_notifications(p_limit integer default 20)
returns table (
  id uuid,
  type text,
  title text,
  body text,
  payload jsonb,
  created_at timestamptz,
  is_read boolean
)
language plpgsql
stable
security invoker
set search_path = ''
as $$
begin
  if auth.uid() is null then
    perform private.raise_error('FORBIDDEN', 'authentication required');
  end if;
  if p_limit is null or p_limit < 1 or p_limit > 100 then
    perform private.raise_error('VALIDATION_FAILED', 'limit must be between 1 and 100');
  end if;
  return query
  select n.id, n.type, n.title, n.body, n.payload, n.created_at,
         exists (
           select 1 from public.notification_reads r
            where r.notification_id = n.id and r.user_id = auth.uid()
         )
    from public.notifications n
   order by n.created_at desc, n.id
   limit p_limit;
end;
$$;

create function public.my_unread_notification_count()
returns integer
language plpgsql
stable
security invoker
set search_path = ''
as $$
declare
  v_count integer;
begin
  if auth.uid() is null then
    perform private.raise_error('FORBIDDEN', 'authentication required');
  end if;
  select count(*)::integer into v_count
    from public.notifications n
   where not exists (
     select 1 from public.notification_reads r
      where r.notification_id = n.id and r.user_id = auth.uid()
   );
  return v_count;
end;
$$;

-- Marks the given notifications (or, with null, every visible one) as read for the caller.
-- security invoker: the insert policy above applies, so nothing foreign can be marked.
create function public.mark_notifications_read(p_ids uuid[] default null)
returns integer
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_count integer;
begin
  if auth.uid() is null then
    perform private.raise_error('FORBIDDEN', 'authentication required');
  end if;
  insert into public.notification_reads (notification_id, user_id)
  select n.id, auth.uid()
    from public.notifications n
   where (p_ids is null or n.id = any (p_ids))
  on conflict (notification_id, user_id) do nothing;
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

revoke all on function public.my_notifications(integer) from public, anon;
revoke all on function public.my_unread_notification_count() from public, anon;
revoke all on function public.mark_notifications_read(uuid[]) from public, anon;
grant execute on function public.my_notifications(integer) to authenticated;
grant execute on function public.my_unread_notification_count() to authenticated;
grant execute on function public.mark_notifications_read(uuid[]) to authenticated;

-- ---------------------------------------------------------------------------------------------
-- apply_movement with the low-stock alert. Behaviour is otherwise identical to the version of
-- 20261008100001. After the update, the product's sellable total (storage + receiving locations)
-- before and after is compared with its reorder point. A downward crossing
-- (before > reorder_point and after <= reorder_point) creates one staff notification and one
-- notification for the product's customer. Staying below creates nothing; going above and below
-- again creates a new one.
--  * transfer_out is skipped and transfer_in judges the whole transfer, so moving stock between
--    two storage locations never raises a false alert.
--  * Known limitation: two movements of the same product that commit at the same instant each see
--    only their own change, so in that rare case an alert can be missed or doubled. The dashboard
--    numbers are computed live and are not affected.
-- ---------------------------------------------------------------------------------------------
create or replace function private.apply_movement(
  p_product_id uuid,
  p_location_id uuid,
  p_lot_id uuid,
  p_qty_change integer,
  p_type public.movement_type,
  p_reason text,
  p_reference_type text,
  p_reference_id uuid,
  p_entered_uom text default null,
  p_entered_qty integer default null
)
returns public.stock_movements
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := auth.uid();
  v_product public.products%rowtype;
  v_location public.locations%rowtype;
  v_lot_product uuid;
  v_balance integer;
  v_on_hand integer;
  v_movement public.stock_movements%rowtype;
  v_sellable_delta integer;
  v_after integer;
  v_customer_code text;
begin
  if v_actor is null then
    perform private.raise_error('FORBIDDEN', 'authentication required');
  end if;
  if p_qty_change is null or p_qty_change = 0 then
    perform private.raise_error('INVALID_QUANTITY', 'quantity must not be zero');
  end if;

  select * into v_product from public.products where id = p_product_id;
  if not found then
    perform private.raise_error('NOT_FOUND', 'product');
  end if;
  if not v_product.is_active and p_qty_change > 0 then
    perform private.raise_error('PRODUCT_INACTIVE', v_product.sku);
  end if;

  select * into v_location from public.locations where id = p_location_id;
  if not found then
    perform private.raise_error('NOT_FOUND', 'location');
  end if;
  if not v_location.is_active and p_qty_change > 0 then
    perform private.raise_error('LOCATION_INACTIVE', v_location.code);
  end if;

  if v_product.track_lots then
    if p_lot_id is null then
      perform private.raise_error('LOT_REQUIRED', v_product.sku);
    end if;
    select l.product_id into v_lot_product from public.lots l where l.id = p_lot_id;
    if not found or v_lot_product <> p_product_id then
      perform private.raise_error('LOT_NOT_FOUND', v_product.sku);
    end if;
  elsif p_lot_id is not null then
    perform private.raise_error('LOT_NOT_ALLOWED', v_product.sku);
  end if;

  insert into public.stock_levels (product_id, location_id, lot_id)
  values (p_product_id, p_location_id, p_lot_id)
  on conflict on constraint stock_levels_key do nothing;

  update public.stock_levels sl
     set on_hand = sl.on_hand + p_qty_change,
         updated_at = now()
   where sl.product_id = p_product_id
     and sl.location_id = p_location_id
     and sl.lot_id is not distinct from p_lot_id
     and sl.on_hand + p_qty_change >= 0
  returning sl.on_hand into v_balance;

  if not found then
    select sl.on_hand into v_on_hand
      from public.stock_levels sl
     where sl.product_id = p_product_id
       and sl.location_id = p_location_id
       and sl.lot_id is not distinct from p_lot_id;
    perform private.raise_error(
      'INSUFFICIENT_STOCK',
      jsonb_build_object(
        'product_id', p_product_id,
        'location_id', p_location_id,
        'lot_id', p_lot_id,
        'requested', -p_qty_change,
        'on_hand', coalesce(v_on_hand, 0)
      )::text
    );
  end if;

  insert into public.stock_movements (
    product_id, location_id, lot_id, movement_type, qty_change, balance_after,
    entered_uom, entered_qty, reason, reference_type, reference_id, actor_id
  ) values (
    p_product_id, p_location_id, p_lot_id, p_type, p_qty_change, v_balance,
    p_entered_uom, p_entered_qty, p_reason, p_reference_type, p_reference_id, v_actor
  )
  returning * into v_movement;

  -- Low-stock alert.
  if v_product.reorder_point > 0 and p_type <> 'transfer_out' then
    v_sellable_delta := case when v_location.kind in ('storage', 'receiving') then p_qty_change else 0 end;
    if p_type = 'transfer_in' then
      -- The matching transfer_out of the same transfer (same reference) counts too.
      select v_sellable_delta + coalesce(sum(m.qty_change), 0)::integer into v_sellable_delta
        from public.stock_movements m
        join public.locations l on l.id = m.location_id
       where m.reference_type = 'transfer'
         and m.reference_id = p_reference_id
         and m.product_id = p_product_id
         and m.movement_type = 'transfer_out'
         and l.kind in ('storage', 'receiving');
    end if;

    if v_sellable_delta < 0 then
      select coalesce(sum(sl.on_hand), 0)::integer into v_after
        from public.stock_levels sl
        join public.locations l on l.id = sl.location_id
       where sl.product_id = p_product_id
         and l.kind in ('storage', 'receiving');

      if v_after - v_sellable_delta > v_product.reorder_point and v_after <= v_product.reorder_point then
        select c.code into v_customer_code from public.customers c where c.id = v_product.customer_id;
        insert into public.notifications (audience, customer_id, type, title, body, payload)
        select a.audience,
               case when a.audience = 'customer' then v_product.customer_id end,
               'low_stock',
               'สินค้าใกล้หมด: ' || v_product.sku,
               format('%s (%s) เหลือ %s EA จุดสั่งซื้อ %s EA',
                      v_product.name, v_product.sku, to_char(v_after, 'FM999,999,999'),
                      to_char(v_product.reorder_point, 'FM999,999,999')),
               jsonb_build_object(
                 'product_id', p_product_id,
                 'sku', v_product.sku,
                 'customer_id', v_product.customer_id,
                 'customer_code', v_customer_code,
                 'remaining_ea', v_after,
                 'reorder_point', v_product.reorder_point
               )
          from (values ('staff'), ('customer')) as a (audience);
      end if;
    end if;
  end if;

  return v_movement;
end;
$$;

revoke all on function private.apply_movement(uuid, uuid, uuid, integer, public.movement_type, text, text, uuid, text, integer) from public, anon, authenticated;
