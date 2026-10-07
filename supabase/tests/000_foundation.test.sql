-- Foundation: app_health, idempotency store, idem_begin / idem_finish, raise_error.

-- app_health works for anon and authenticated and exposes only ok + time.
do $$
begin
  perform tests.login_anon();
  perform tests.assert((public.app_health() ->> 'ok') = 'true', 'anon: app_health ok is true');
  perform tests.assert(public.app_health() ? 'time', 'anon: app_health has a time');
  perform tests.assert((select count(*) from jsonb_object_keys(public.app_health())) = 2, 'anon: app_health exposes only two keys');
  perform tests.logout();

  perform tests.login_as(tests.create_user('staff'));
  perform tests.assert((public.app_health() ->> 'ok') = 'true', 'authenticated: app_health ok is true');
  perform tests.logout();
end;
$$;

-- idempotency_keys is closed to clients: no select, insert, update or delete.
do $$
declare
  v_user uuid := tests.create_user('staff');
begin
  perform tests.login_anon();
  perform tests.assert_throws('select * from public.idempotency_keys', 'permission denied for table idempotency_keys');
  perform tests.logout();

  perform tests.login_as(v_user);
  perform tests.assert_throws('select * from public.idempotency_keys', 'permission denied for table idempotency_keys');
  perform tests.assert_throws(
    $q$insert into public.idempotency_keys (key, rpc_name, request_hash) values (gen_random_uuid(), 'x', 'y')$q$,
    'permission denied for table idempotency_keys');
  perform tests.assert_throws('update public.idempotency_keys set rpc_name = ''x''', 'permission denied for table idempotency_keys');
  perform tests.assert_throws('delete from public.idempotency_keys', 'permission denied for table idempotency_keys');
  perform tests.logout();
end;
$$;

-- idem_begin / idem_finish: new key, replay, and conflicts.
do $$
declare
  v_user uuid := tests.create_user('staff');
  v_other uuid := tests.create_user('staff');
  v_key uuid := gen_random_uuid();
  v_response jsonb := '{"ok": true, "qty": 5}';
  v_result jsonb;
begin
  perform tests.login_as(v_user);
  perform tests.logout(); -- stay the superuser; auth.uid() keeps returning v_user

  v_result := private.idem_begin(v_key, 'adjust_stock', '{"qty": 5}');
  perform tests.assert(v_result is null, 'new key returns null');
  perform tests.assert(
    (select count(*) from public.idempotency_keys where key = v_key and actor_id = v_user and response is null) = 1,
    'new key is stored with its actor and no response yet');

  perform private.idem_finish(v_key, v_response);
  perform tests.assert_eq(
    (select response from public.idempotency_keys where key = v_key), v_response, 'idem_finish stores the response');

  v_result := private.idem_begin(v_key, 'adjust_stock', '{"qty": 5}');
  perform tests.assert_eq(v_result, v_response, 'same request returns the stored response');

  perform tests.assert_eq(
    (select count(*) from public.idempotency_keys where key = v_key), 1::bigint, 'replay does not add a second row');

  -- JSON key order does not change the request hash.
  perform tests.assert_eq(
    private.idem_begin(v_key, 'adjust_stock', '{"qty":5}'), v_response, 'whitespace and formatting do not matter');

  perform tests.assert_throws(
    format('select private.idem_begin(%L, ''adjust_stock'', ''{"qty": 6}'')', v_key),
    'IDEMPOTENCY_CONFLICT');
  perform tests.assert_throws(
    format('select private.idem_begin(%L, ''other_rpc'', ''{"qty": 5}'')', v_key),
    'IDEMPOTENCY_CONFLICT');

  -- Another user cannot read or reuse this user's key, even with an identical request.
  perform tests.login_as(v_other);
  perform tests.logout();
  perform tests.assert_throws(
    format('select private.idem_begin(%L, ''adjust_stock'', ''{"qty": 5}'')', v_key),
    'IDEMPOTENCY_CONFLICT');
end;
$$;

-- idem_begin / idem_finish error codes and who may call them.
do $$
declare
  v_user uuid := tests.create_user('staff');
begin
  -- anonymous caller (no auth.uid()) is rejected
  perform tests.login_anon();
  perform tests.logout();
  perform tests.assert_throws(
    $q$select private.idem_begin(gen_random_uuid(), 'x', '{}')$q$, 'FORBIDDEN');
  perform tests.assert_throws(
    $q$select private.idem_finish(gen_random_uuid(), '{}')$q$, 'FORBIDDEN');

  perform tests.login_as(v_user);
  perform tests.logout();
  perform tests.assert_throws(
    $q$select private.idem_begin(null, 'x', '{}')$q$, 'VALIDATION_FAILED');
  perform tests.assert_throws(
    $q$select private.idem_begin(gen_random_uuid(), null, '{}')$q$, 'VALIDATION_FAILED');
  perform tests.assert_throws(
    $q$select private.idem_begin(gen_random_uuid(), 'x', null)$q$, 'VALIDATION_FAILED');
  -- finishing a key that was never begun
  perform tests.assert_throws(
    $q$select private.idem_finish(gen_random_uuid(), '{}')$q$, 'NOT_FOUND');

  -- clients cannot execute the helpers directly
  perform tests.login_as(v_user);
  perform tests.assert_throws(
    $q$select private.idem_begin(gen_random_uuid(), 'x', '{}')$q$, 'permission denied for function idem_begin');
  perform tests.assert_throws(
    $q$select private.idem_finish(gen_random_uuid(), '{}')$q$, 'permission denied for function idem_finish');
  perform tests.logout();

  perform tests.login_anon();
  perform tests.assert_throws(
    $q$select private.idem_begin(gen_random_uuid(), 'x', '{}')$q$, 'permission denied for schema private');
  perform tests.logout();
end;
$$;

-- raise_error: message is the code, errcode is P0001, detail is carried through.
do $$
declare
  v_sqlstate text;
  v_message text;
  v_detail text;
begin
  perform tests.assert_throws($q$select private.raise_error('SOME_CODE')$q$, 'SOME_CODE');

  begin
    perform private.raise_error('SOME_CODE', 'some context');
  exception when others then
    get stacked diagnostics v_sqlstate = returned_sqlstate, v_message = message_text, v_detail = pg_exception_detail;
  end;
  perform tests.assert_eq(v_sqlstate, 'P0001'::text, 'raise_error uses errcode P0001');
  perform tests.assert_eq(v_message, 'SOME_CODE'::text, 'raise_error message is the code');
  perform tests.assert_eq(v_detail, 'some context'::text, 'raise_error carries the detail');
end;
$$;

-- The foundation functions have the expected hardening.
do $$
begin
  perform tests.assert(
    (select bool_and(p.proconfig @> array['search_path=""'])
       from pg_proc p join pg_namespace n on n.oid = p.pronamespace
      where (n.nspname, p.proname) in (
        ('public', 'app_health'), ('private', 'raise_error'),
        ('private', 'idem_begin'), ('private', 'idem_finish'))),
    'foundation functions set search_path to empty');
  perform tests.assert(
    not (select p.prosecdef from pg_proc p join pg_namespace n on n.oid = p.pronamespace
          where n.nspname = 'public' and p.proname = 'app_health'),
    'app_health is security invoker');
  perform tests.assert(
    (select c.relrowsecurity from pg_class c join pg_namespace n on n.oid = c.relnamespace
      where n.nspname = 'public' and c.relname = 'idempotency_keys'),
    'idempotency_keys has RLS enabled');
  perform tests.assert(
    not has_function_privilege('anon', 'public.rls_auto_enable()', 'execute')
    and not has_function_privilege('authenticated', 'public.rls_auto_enable()', 'execute'),
    'rls_auto_enable is not callable by API roles');
end;
$$;
