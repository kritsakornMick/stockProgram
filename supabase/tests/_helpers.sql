-- Test helpers (docs/STANDARDS.md §8). scripts/run-db-tests.ts prepends this file to every
-- *.test.sql inside BEGIN ... ROLLBACK, so nothing created here or by a test is kept.

create schema tests;
grant usage on schema tests to anon, authenticated;

-- Creates an auth user and returns its id. The role and customer id go into raw_app_meta_data,
-- where the profile trigger added in Phase 1 will read them. Until that phase there is no
-- profiles table, so this only inserts the auth.users row. Call it as the superuser
-- (before login_as or after logout). p_role is text until the app_role enum exists.
create function tests.create_user(p_role text, p_customer_id uuid default null)
returns uuid
language plpgsql
as $$
declare
  v_id uuid := gen_random_uuid();
begin
  insert into auth.users (
    id, instance_id, aud, role, email, raw_app_meta_data, raw_user_meta_data, created_at, updated_at
  ) values (
    v_id,
    '00000000-0000-0000-0000-000000000000',
    'authenticated',
    'authenticated',
    v_id::text || '@test.invalid',
    jsonb_build_object('role', p_role, 'customer_id', p_customer_id),
    '{}'::jsonb,
    now(),
    now()
  );
  return v_id;
end;
$$;

-- Acts as an authenticated user. p_aal is the JWT assurance level ('aal1' or 'aal2').
create function tests.login_as(p_user_id uuid, p_aal text default 'aal1')
returns void
language plpgsql
as $$
begin
  perform set_config(
    'request.jwt.claims',
    json_build_object('sub', p_user_id, 'role', 'authenticated', 'aal', p_aal)::text,
    true
  );
  set local role authenticated;
end;
$$;

create function tests.login_anon()
returns void
language plpgsql
as $$
begin
  perform set_config('request.jwt.claims', json_build_object('role', 'anon')::text, true);
  set local role anon;
end;
$$;

-- Returns to the superuser. The JWT claims stay set, so auth.uid() still returns the last
-- user: this lets a test call security definer helpers (which clients cannot execute) on
-- behalf of that user.
create function tests.logout()
returns void
language plpgsql
as $$
begin
  reset role;
end;
$$;

create function tests.assert(p_condition boolean, p_message text)
returns void
language plpgsql
as $$
begin
  if p_condition is not true then
    raise exception 'ASSERT FAILED: %', p_message;
  end if;
end;
$$;

-- Both arguments need an explicit type (e.g. 'x'::text) or Postgres cannot resolve anyelement.
create function tests.assert_eq(p_actual anyelement, p_expected anyelement, p_message text)
returns void
language plpgsql
as $$
begin
  if p_actual is distinct from p_expected then
    raise exception 'ASSERT FAILED: % (expected %, got %)', p_message, p_expected, p_actual;
  end if;
end;
$$;

-- Runs p_sql and passes only if it raises an error whose message equals p_expected_message.
create function tests.assert_throws(p_sql text, p_expected_message text)
returns void
language plpgsql
as $$
begin
  begin
    execute p_sql;
  exception when others then
    if sqlerrm = p_expected_message then
      return;
    end if;
    raise exception 'ASSERT FAILED: expected error "%" but got "%" for: %',
      p_expected_message, sqlerrm, p_sql;
  end;
  raise exception 'ASSERT FAILED: expected error "%" but nothing was raised for: %',
    p_expected_message, p_sql;
end;
$$;
