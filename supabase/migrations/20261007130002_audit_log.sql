-- Phase 1 / A2: audit log, the generic audit trigger and log_export.

create table public.audit_log (
  id bigint generated always as identity primary key,
  table_name text not null,
  record_id text not null,
  action text not null check (action in ('INSERT', 'UPDATE', 'DELETE', 'EXPORT')),
  actor_id uuid,
  old_data jsonb,
  new_data jsonb,
  created_at timestamptz not null default now()
);

create index audit_log_table_record_idx on public.audit_log (table_name, record_id);
create index audit_log_actor_created_idx on public.audit_log (actor_id, created_at);
create index audit_log_created_idx on public.audit_log (created_at);

-- Generic immutability guard, reused for audit_log and later for stock_movements and others.
create function private.prevent_mutation()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  perform private.raise_error('IMMUTABLE_RECORD', tg_table_name);
  return null;
end;
$$;

revoke all on function private.prevent_mutation() from public, anon;
grant execute on function private.prevent_mutation() to authenticated;

create trigger audit_log_immutable
  before update or delete on public.audit_log
  for each row execute function private.prevent_mutation();

-- Row-level audit trigger. The optional trigger argument names the primary key column
-- (default 'id'). UPDATEs that change nothing but updated_at are skipped.
create function private.audit_row()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_key text := coalesce(tg_argv[0], 'id');
  v_old jsonb;
  v_new jsonb;
begin
  if tg_op = 'INSERT' then
    v_new := to_jsonb(new);
  elsif tg_op = 'UPDATE' then
    v_old := to_jsonb(old);
    v_new := to_jsonb(new);
    if (v_old - 'updated_at') = (v_new - 'updated_at') then
      return new;
    end if;
  else
    v_old := to_jsonb(old);
  end if;

  insert into public.audit_log (table_name, record_id, action, actor_id, old_data, new_data)
  values (
    tg_table_name,
    coalesce(v_new, v_old) ->> v_key,
    tg_op,
    auth.uid(),
    v_old,
    v_new
  );

  return coalesce(new, old);
end;
$$;

revoke all on function private.audit_row() from public, anon, authenticated;

create trigger customers_audit
  after insert or update or delete on public.customers
  for each row execute function private.audit_row();
create trigger profiles_audit
  after insert or update or delete on public.profiles
  for each row execute function private.audit_row();
create trigger app_settings_audit
  after insert or update or delete on public.app_settings
  for each row execute function private.audit_row('key');

-- Records that a user exported a report. Used by every export from Phase 2 onward.
create function public.log_export(p_report text, p_params jsonb)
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

  insert into public.audit_log (table_name, record_id, action, actor_id, new_data)
  values ('report', p_report, 'EXPORT', auth.uid(), p_params);
end;
$$;

revoke all on function public.log_export(text, jsonb) from public, anon;
grant execute on function public.log_export(text, jsonb) to authenticated;

-- RLS: only an MFA-verified admin can read the log. Nobody writes to it directly.
alter table public.audit_log enable row level security;
revoke all on table public.audit_log from anon, authenticated;
grant select on table public.audit_log to authenticated;

create policy audit_log_select_admin on public.audit_log
  for select to authenticated
  using ((select private.is_admin()));
