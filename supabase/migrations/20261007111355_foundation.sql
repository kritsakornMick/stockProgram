-- Foundation: private schema, health check, idempotency store and error helper.
-- Rules: docs/STANDARDS.md §5.6, §5.9, §5.11.

-- Schema for internal helpers. It is not exposed through the API.
create schema if not exists private;
revoke all on schema private from public, anon;
grant usage on schema private to authenticated;

-- Raises an application error: the message is the UPPER_SNAKE_CASE code (see src/lib/errors.ts),
-- the detail carries optional context. Used by every RPC and helper.
create or replace function private.raise_error(code text, detail text default null)
returns void
language plpgsql
set search_path = ''
as $$
begin
  raise exception using errcode = 'P0001', message = code, detail = detail;
end;
$$;

revoke all on function private.raise_error(text, text) from public, anon;
grant execute on function private.raise_error(text, text) to authenticated;

-- Public health check: proves the app can reach the database. Returns no data.
create or replace function public.app_health()
returns jsonb
language sql
stable
security invoker
set search_path = ''
as $$
  select jsonb_build_object('ok', true, 'time', now());
$$;

revoke all on function public.app_health() from public;
grant execute on function public.app_health() to anon, authenticated;

-- Idempotency store. Only the security definer helpers below touch it; clients get no access.
create table public.idempotency_keys (
  key uuid primary key,
  rpc_name text not null,
  request_hash text not null,
  response jsonb,
  actor_id uuid,
  created_at timestamptz not null default now()
);

alter table public.idempotency_keys enable row level security;
revoke all on table public.idempotency_keys from anon, authenticated;

-- Starts an idempotent operation. Returns null for a new key (the caller continues and must
-- call idem_finish), or the stored response for a repeat of the same request (the caller
-- returns it unchanged). Raises IDEMPOTENCY_CONFLICT when the key was used for a different
-- request, RPC or user. The advisory lock serialises concurrent calls with the same key until
-- the transaction ends.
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

-- Stores the response for a key started with idem_begin in the same transaction.
create or replace function private.idem_finish(p_key uuid, p_response jsonb)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := auth.uid();
begin
  if v_actor is null then
    perform private.raise_error('FORBIDDEN', 'authentication required');
  end if;

  update public.idempotency_keys
     set response = p_response
   where key = p_key
     and actor_id = v_actor;

  if not found then
    perform private.raise_error('NOT_FOUND', 'idem_begin was not called for this key');
  end if;
end;
$$;

-- Only other security definer RPCs (running as the owner) call these; clients cannot.
revoke all on function private.idem_begin(uuid, text, jsonb) from public, anon, authenticated;
revoke all on function private.idem_finish(uuid, jsonb) from public, anon, authenticated;
