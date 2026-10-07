-- Phase 2 / Task 0: Phase 1 review follow-ups (docs/phase-1-review.md).
--   MAJOR-1: admin user actions made through the secret-key client carry the acting admin.
--   MAJOR-2: deactivating a customer blocks all of its portal users.

-- ---------------------------------------------------------------------------------------------
-- MAJOR-1: public.log_admin_action
-- ---------------------------------------------------------------------------------------------
alter table public.audit_log drop constraint audit_log_action_check;
alter table public.audit_log
  add constraint audit_log_action_check
  check (action in ('INSERT', 'UPDATE', 'DELETE', 'EXPORT', 'ADMIN_ACTION'));

-- Records "admin X did Y to Z" for changes that run through the secret-key client, where the
-- row trigger cannot see the acting user (auth.uid() is null there). The server action calls
-- this through the user-scoped client after the change succeeded. Admin with an MFA-verified
-- session only. p_detail must never carry a password: any top-level key that contains
-- "password" is refused.
create function public.log_admin_action(
  p_action text,
  p_target_table text,
  p_target_id text,
  p_detail jsonb default null
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if auth.uid() is null or not (select private.is_admin()) then
    perform private.raise_error('FORBIDDEN', 'admin with MFA only');
  end if;

  if p_action is null or char_length(p_action) not between 1 and 100
     or p_target_table is null or char_length(p_target_table) not between 1 and 100
     or p_target_id is null or char_length(p_target_id) not between 1 and 200 then
    perform private.raise_error('VALIDATION_FAILED', 'action, target table and target id are required');
  end if;
  if p_detail is not null and jsonb_typeof(p_detail) <> 'object' then
    perform private.raise_error('VALIDATION_FAILED', 'detail must be an object');
  end if;
  if p_detail is not null and exists (
       select 1 from jsonb_object_keys(p_detail) as k where k ilike '%password%') then
    perform private.raise_error('VALIDATION_FAILED', 'detail must not contain a password');
  end if;

  insert into public.audit_log (table_name, record_id, action, actor_id, new_data)
  values (
    p_target_table,
    p_target_id,
    'ADMIN_ACTION',
    auth.uid(),
    jsonb_build_object('action', p_action, 'detail', coalesce(p_detail, '{}'::jsonb))
  );
end;
$$;

revoke all on function public.log_admin_action(text, text, text, jsonb) from public, anon;
grant execute on function public.log_admin_action(text, text, text, jsonb) to authenticated;

-- ---------------------------------------------------------------------------------------------
-- MAJOR-2: a customer-role profile of an inactive customer has no role and no customer id.
-- Every helper (and so every policy and RPC check) then denies. Reactivating the customer
-- restores access, nothing else changes.
-- ---------------------------------------------------------------------------------------------
create or replace function private.current_app_role()
returns public.app_role
language sql
stable
security definer
set search_path = ''
as $$
  select p.role
    from public.profiles p
   where p.id = (select auth.uid())
     and p.is_active
     and (
       p.role <> 'customer'
       or exists (
         select 1 from public.customers c
          where c.id = p.customer_id and c.is_active
       )
     );
$$;

create or replace function private.current_customer_id()
returns uuid
language sql
stable
security definer
set search_path = ''
as $$
  select p.customer_id
    from public.profiles p
    join public.customers c on c.id = p.customer_id
   where p.id = (select auth.uid())
     and p.is_active
     and p.role = 'customer'
     and c.is_active;
$$;
