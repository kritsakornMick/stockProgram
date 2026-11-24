-- Editable demo (owner decision 2026-11-24): the public one-click demo accounts may change data.
-- One switch, app_settings 'demo_can_edit', turns the read-only rule of 20261019100001 off or on
-- again; it is ON from this migration. Whatever the switch says, a demo account (profiles.is_demo)
-- still may NOT:
--   * touch the end-buyer data (every consumer* RPC, set_consumer_access): personal data must never
--     be open to an anonymous public account. The reveal / full-export guards of the consumer
--     functions keep using private.is_demo() (the account flag) and are unchanged;
--   * change its password (app side, src/features/auth/actions.ts);
--   * write the export audit log or the consumer access log (unchanged, both use is_demo()).
-- private.is_demo() keeps meaning "this is a demo account"; private.demo_read_only() is the new
-- "and the switch keeps it read-only". Safe to run twice (it was first applied through the
-- Supabase API, so `npm run db:push` may run it again).

insert into public.app_settings (key, value) values ('demo_can_edit', 'true'::jsonb)
on conflict (key) do nothing;

create or replace function private.demo_read_only()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select (select private.is_demo())
     and coalesce(
       (select s.value = 'true'::jsonb from public.app_settings s where s.key = 'demo_can_edit'),
       false
     ) is false;
$$;

revoke all on function private.demo_read_only() from public, anon;
grant execute on function private.demo_read_only() to authenticated;

-- For the screens: true when the caller is a demo account that may not write right now.
create or replace function public.demo_read_only()
returns boolean
language sql
stable
set search_path = ''
as $$
  select (select private.demo_read_only());
$$;

revoke all on function public.demo_read_only() from public, anon;
grant execute on function public.demo_read_only() to authenticated;

-- idem_begin: as in 20261019100001, but the demo refusal follows the switch, except for the
-- end-buyer RPCs, which a demo account can never call.
create or replace function private.idem_begin(p_key uuid, p_rpc_name text, p_request jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := auth.uid();
  v_hash text;
  v_existing public.idempotency_keys%rowtype;
begin
  if v_actor is null then
    perform private.raise_error('FORBIDDEN', 'authentication required');
  end if;
  if (select private.demo_read_only())
     or ((select private.is_demo()) and p_rpc_name like '%consumer%') then
    perform private.raise_error('DEMO_READ_ONLY', 'demo accounts cannot change data');
  end if;
  if p_key is null or p_rpc_name is null or p_request is null then
    perform private.raise_error('VALIDATION_FAILED', 'idempotency key, rpc name and request are required');
  end if;

  perform pg_advisory_xact_lock(hashtextextended(p_key::text, 0));

  v_hash := encode(extensions.digest(convert_to(p_request::text, 'utf8'), 'sha256'), 'hex');

  select * into v_existing from public.idempotency_keys where key = p_key;

  if found then
    -- A different user must never receive another user's stored response, so a key owned by
    -- someone else counts as a conflict.
    if v_existing.rpc_name = p_rpc_name
       and v_existing.request_hash = v_hash
       and v_existing.actor_id is not distinct from v_actor then
      return v_existing.response;
    end if;
    perform private.raise_error('IDEMPOTENCY_CONFLICT', 'idempotency key already used for a different request');
  end if;

  insert into public.idempotency_keys (key, rpc_name, request_hash, actor_id)
  values (p_key, p_rpc_name, v_hash, v_actor);

  return null;
end;
$$;

create or replace function public.close_stale_quick_receipts()
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_today date := (now() at time zone 'Asia/Bangkok')::date;
  v_count integer;
begin
  if auth.uid() is null or not (select private.is_staff()) then
    perform private.raise_error('FORBIDDEN', 'staff only');
  end if;
  if (select private.demo_read_only()) then
    return 0;
  end if;
  with closed as (
    update public.inbound_receipts r
       set status = 'closed', closed_by = auth.uid(), closed_at = now()
     where r.kind = 'quick' and r.status = 'open' and r.received_date < v_today
    returning 1
  )
  select count(*) into v_count from closed;
  return v_count;
end;
$$;

create or replace function public.mark_notifications_read(p_ids uuid[] default null)
returns integer
language plpgsql
set search_path = ''
as $$
declare
  v_count integer;
begin
  if auth.uid() is null then
    perform private.raise_error('FORBIDDEN', 'authentication required');
  end if;
  if (select private.demo_read_only()) then
    return 0;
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

-- The restrictive policies follow the switch. app_settings stays closed to demo accounts: a
-- visitor must never be able to change the switches (this one included).
alter policy customers_demo_no_insert on public.customers
  with check (not (select private.demo_read_only()));
alter policy customers_demo_no_update on public.customers
  using (not (select private.demo_read_only()))
  with check (not (select private.demo_read_only()));
alter policy locations_demo_no_insert on public.locations
  with check (not (select private.demo_read_only()));
alter policy locations_demo_no_update on public.locations
  using (not (select private.demo_read_only()))
  with check (not (select private.demo_read_only()));
alter policy lots_demo_no_insert on public.lots
  with check (not (select private.demo_read_only()));
alter policy lots_demo_no_update on public.lots
  using (not (select private.demo_read_only()))
  with check (not (select private.demo_read_only()));
alter policy notification_reads_demo_no_insert on public.notification_reads
  with check (not (select private.demo_read_only()));
alter policy notification_reads_demo_no_delete on public.notification_reads
  using (not (select private.demo_read_only()));
alter policy product_uoms_demo_no_insert on public.product_uoms
  with check (not (select private.demo_read_only()));
alter policy product_uoms_demo_no_update on public.product_uoms
  using (not (select private.demo_read_only()))
  with check (not (select private.demo_read_only()));
alter policy products_demo_no_insert on public.products
  with check (not (select private.demo_read_only()));
alter policy products_demo_no_update on public.products
  using (not (select private.demo_read_only()))
  with check (not (select private.demo_read_only()));
alter policy user_preferences_demo_no_insert on public.user_preferences
  with check (not (select private.demo_read_only()));
alter policy user_preferences_demo_no_update on public.user_preferences
  using (not (select private.demo_read_only()))
  with check (not (select private.demo_read_only()));
alter policy warehouses_demo_no_insert on public.warehouses
  with check (not (select private.demo_read_only()));
alter policy warehouses_demo_no_update on public.warehouses
  using (not (select private.demo_read_only()))
  with check (not (select private.demo_read_only()));

-- The demo accounts' names said "(ดูได้อย่างเดียว)"; they are no longer read-only.
update public.profiles
   set full_name = replace(full_name, ' (ดูได้อย่างเดียว)', '')
 where is_demo and full_name like '% (ดูได้อย่างเดียว)';
