-- Read-only demo accounts (owner request, 2026-10-19).
-- The public demo signs visitors in as two fixed accounts (staff and customer). A visitor holds a
-- real JWT and could call Supabase directly, so "read only" is enforced here, in the database:
--   1. profiles.is_demo marks the demo accounts; private.is_demo() reads it for the caller.
--   2. private.idem_begin (the first call of every mutating RPC) refuses a demo caller.
--   3. The few write functions that do not use idem_begin get an explicit check.
--   4. Every table that grants INSERT/UPDATE/DELETE to authenticated gets a RESTRICTIVE policy
--      per granted command that denies demo callers (supabase/tests/550 fails when a table with
--      such a grant lacks one, so a future table cannot be forgotten).

-- ---------------------------------------------------------------------------------------------
-- 1. The flag. `authenticated` has SELECT only on profiles (no insert/update/delete, no column
--    grants), so no user can change it, not even on their own profile. Only the service role
--    (scripts/demo-users.ts) and the database owner set it.
-- ---------------------------------------------------------------------------------------------
alter table public.profiles add column is_demo boolean not null default false;

create function private.is_demo()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(
    (select p.is_demo from public.profiles p where p.id = (select auth.uid())),
    false
  );
$$;

revoke all on function private.is_demo() from public, anon;
grant execute on function private.is_demo() to authenticated;

-- ---------------------------------------------------------------------------------------------
-- 2. idem_begin: identical to the Phase 0 version, plus the demo refusal right after the sign-in
--    check (before the advisory lock, the replay lookup and the key insert).
-- ---------------------------------------------------------------------------------------------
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
  if (select private.is_demo()) then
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

-- ---------------------------------------------------------------------------------------------
-- 3. Write functions that do not go through idem_begin.
-- ---------------------------------------------------------------------------------------------

-- Called when the quick-receive screen opens. For a demo account it is a no-op that closes nothing
-- (the screen must still open; the receive itself is refused by idem_begin).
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
  if (select private.is_demo()) then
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

-- Every export writes an audit row first ("if the log cannot be written, nothing is exported").
-- A demo account may still export (that is a read), but it must not fill the audit log, so for a
-- demo account this writes nothing and succeeds.
create or replace function public.log_export(p_report text, p_params jsonb)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if auth.uid() is null
     or not ((select private.is_staff()) or (select private.current_customer_id()) is not null) then
    perform private.raise_error('FORBIDDEN', 'staff or customer only');
  end if;
  if p_report is null or char_length(p_report) not between 1 and 100 then
    perform private.raise_error('VALIDATION_FAILED', 'report name must be 1-100 characters');
  end if;
  if (select private.is_demo()) then
    return;
  end if;

  insert into public.audit_log (table_name, record_id, action, actor_id, new_data)
  values ('report', p_report, 'EXPORT', auth.uid(), p_params);
end;
$$;

-- Marks notifications read for the caller (own rows only). A demo account is shared by many
-- visitors, and the table is write-protected for it below, so this is a no-op for a demo account.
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
  if (select private.is_demo()) then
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

-- ---------------------------------------------------------------------------------------------
-- 4. Restrictive policies. A restrictive policy is ANDed with the permissive ones, so it can only
--    take access away. The list is explicit on purpose (no loop over future tables); the SQL test
--    550_demo_readonly fails when a table with a write grant to authenticated lacks its policy.
-- ---------------------------------------------------------------------------------------------
create policy app_settings_demo_no_update on public.app_settings
  as restrictive for update to authenticated
  using (not (select private.is_demo()))
  with check (not (select private.is_demo()));

create policy customers_demo_no_insert on public.customers
  as restrictive for insert to authenticated
  with check (not (select private.is_demo()));
create policy customers_demo_no_update on public.customers
  as restrictive for update to authenticated
  using (not (select private.is_demo()))
  with check (not (select private.is_demo()));

create policy locations_demo_no_insert on public.locations
  as restrictive for insert to authenticated
  with check (not (select private.is_demo()));
create policy locations_demo_no_update on public.locations
  as restrictive for update to authenticated
  using (not (select private.is_demo()))
  with check (not (select private.is_demo()));

create policy lots_demo_no_insert on public.lots
  as restrictive for insert to authenticated
  with check (not (select private.is_demo()));
create policy lots_demo_no_update on public.lots
  as restrictive for update to authenticated
  using (not (select private.is_demo()))
  with check (not (select private.is_demo()));

create policy notification_reads_demo_no_insert on public.notification_reads
  as restrictive for insert to authenticated
  with check (not (select private.is_demo()));
create policy notification_reads_demo_no_delete on public.notification_reads
  as restrictive for delete to authenticated
  using (not (select private.is_demo()));

create policy product_uoms_demo_no_insert on public.product_uoms
  as restrictive for insert to authenticated
  with check (not (select private.is_demo()));
create policy product_uoms_demo_no_update on public.product_uoms
  as restrictive for update to authenticated
  using (not (select private.is_demo()))
  with check (not (select private.is_demo()));

create policy products_demo_no_insert on public.products
  as restrictive for insert to authenticated
  with check (not (select private.is_demo()));
create policy products_demo_no_update on public.products
  as restrictive for update to authenticated
  using (not (select private.is_demo()))
  with check (not (select private.is_demo()));

create policy user_preferences_demo_no_insert on public.user_preferences
  as restrictive for insert to authenticated
  with check (not (select private.is_demo()));
create policy user_preferences_demo_no_update on public.user_preferences
  as restrictive for update to authenticated
  using (not (select private.is_demo()))
  with check (not (select private.is_demo()));

create policy warehouses_demo_no_insert on public.warehouses
  as restrictive for insert to authenticated
  with check (not (select private.is_demo()));
create policy warehouses_demo_no_update on public.warehouses
  as restrictive for update to authenticated
  using (not (select private.is_demo()))
  with check (not (select private.is_demo()));
