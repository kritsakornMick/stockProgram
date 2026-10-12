-- Phase 4 / Phase 5 A2: public tracking. track_lookup returns only what a buyer may see, only the
-- server's secret-key role can call it, and the rate limit counts atomically.

do $$
declare
  v_a uuid := tests.make_customer();
  v_w uuid := tests.make_warehouse();
  v_s1 uuid := tests.make_location(v_w, 'TK-S1');
  v_p uuid := tests.make_product(v_a, 'TK-SECRET-SKU');
  v_staff uuid := tests.create_user('staff');
  v_cust uuid := tests.create_user('customer', v_a);
  v_o uuid;
  v_code text;
  v_res jsonb;
  v_text text;
begin
  perform tests.set_tracking(v_p, false, false, false);
  update public.products set selling_price = 777 where id = v_p;
  update public.customers set name = 'ร้านตัวอย่างทดสอบ' where id = v_a;
  perform tests.seed_movement(v_p, v_s1, null, 5);

  perform tests.login_as(v_staff);
  v_o := tests.new_order(v_a, v_w, jsonb_build_array(jsonb_build_object('product_id', v_p, 'qty', 1)), 'INTERNAL-ORDER-NO');
  perform tests.logout();
  select tracking_code into v_code from public.orders where id = v_o;

  set local role service_role;
  v_res := public.track_lookup(v_code);
  perform tests.assert_eq(v_res ->> 'status', 'pending'::text, 'status');
  perform tests.assert_eq(v_res ->> 'merchant_name', 'ร้านตัวอย่างทดสอบ'::text, 'merchant display name');
  perform tests.assert_eq(v_res ->> 'recipient_masked', 'ผ●●●'::text, 'the recipient name is masked after its first character');
  perform tests.assert_eq(
    (select array_agg(k order by k) from jsonb_object_keys(v_res) k),
    array['cancelled_at', 'carrier', 'carrier_other', 'carrier_tracking_no', 'created_at', 'merchant_name', 'packed_at', 'picking_started_at', 'recipient_masked', 'shipped_at', 'status'],
    'exactly these fields and no others');
  v_text := v_res::text;
  perform tests.assert(position('0812345678' in v_text) = 0, 'no phone number');
  perform tests.assert(position('ถนนทดสอบ' in v_text) = 0, 'no address');
  perform tests.assert(position('10110' in v_text) = 0, 'no postcode');
  perform tests.assert(position('INTERNAL-ORDER-NO' in v_text) = 0, 'no order number');
  perform tests.assert(position('TK-SECRET-SKU' in v_text) = 0 and position('777' in v_text) = 0, 'no items or prices');
  perform tests.assert(position(v_o::text in v_text) = 0 and position(v_a::text in v_text) = 0, 'no internal ids');
  perform tests.assert_eq(public.track_lookup(lower('  ' || v_code || ' ')), v_res, 'lower case and spaces are accepted');

  -- not found, malformed and disabled look the same
  perform tests.assert(public.track_lookup('0000000000OO') is null, 'malformed code');
  perform tests.assert(public.track_lookup('ABCDEFGHJKMN') is null, 'unknown code');
  perform tests.assert(public.track_lookup(null) is null, 'null code');
  perform tests.assert(public.track_lookup(v_code || 'X') is null, 'wrong length');
  reset role;
  update public.app_settings set value = 'false'::jsonb where key = 'public_tracking_enabled';
  set local role service_role;
  perform tests.assert(public.track_lookup(v_code) is null, 'disabled: null like an unknown code');
  reset role;
  update public.app_settings set value = 'true'::jsonb where key = 'public_tracking_enabled';

  -- a shipped order shows the carrier and the times
  perform tests.login_as(v_staff);
  perform tests.pick(tests.item_of(v_o, v_p), v_s1, null, 1);
  perform public.mark_packed(v_o, gen_random_uuid());
  perform public.mark_shipped(v_o, 'FLASH', null, 'TH0123456789', gen_random_uuid());
  perform tests.logout();
  set local role service_role;
  v_res := public.track_lookup(v_code);
  perform tests.assert_eq(v_res ->> 'status', 'shipped'::text, 'shipped');
  perform tests.assert_eq(v_res ->> 'carrier', 'FLASH'::text, 'carrier');
  perform tests.assert_eq(v_res ->> 'carrier_tracking_no', 'TH0123456789'::text, 'carrier tracking number');
  perform tests.assert(v_res ->> 'shipped_at' is not null and v_res ->> 'packed_at' is not null and v_res ->> 'picking_started_at' is not null, 'step times');
  reset role;

  -- only the secret-key role may call these
  perform tests.login_as(v_staff);
  perform tests.assert_throws(format('select public.track_lookup(%L)', v_code), 'permission denied for function track_lookup');
  perform tests.assert_throws('select public.rate_limit_hit(''x'', 1, 60)', 'permission denied for function rate_limit_hit');
  perform tests.assert_throws(format('select public.track_gate(%L)', repeat('a', 64)), 'permission denied for function track_gate');
  perform tests.logout();
  perform tests.login_as(v_cust);
  perform tests.assert_throws(format('select public.track_lookup(%L)', v_code), 'permission denied for function track_lookup');
  perform tests.assert_throws('select public.rate_limit_hit(''x'', 1, 60)', 'permission denied for function rate_limit_hit');
  perform tests.logout();
  perform tests.login_anon();
  perform tests.assert_throws(format('select public.track_lookup(%L)', v_code), 'permission denied for function track_lookup');
  perform tests.assert_throws(format('select public.track_gate(%L)', repeat('a', 64)), 'permission denied for function track_gate');
  perform tests.logout();
end;
$$;

-- rate limits ---------------------------------------------------------------------------------------------
do $$
declare
  v_hash text := encode(extensions.digest('rate-test-' || random()::text, 'sha256'), 'hex');
  v_other text := encode(extensions.digest('rate-test-other-' || random()::text, 'sha256'), 'hex');
  v_results boolean[];
  v_i integer;
  v_day timestamptz := to_timestamp((floor(extract(epoch from now()) / 86400) * 86400)::double precision);
  v_trues integer;
begin
  set local role service_role;
  -- the generic counter: 10 allowed, then refused
  v_results := '{}';
  for v_i in 1..13 loop
    v_results := v_results || public.rate_limit_hit('bucket-a', 10, 60);
  end loop;
  perform tests.assert_eq((select count(*) from unnest(v_results) r where r)::integer, 10, 'exactly 10 of 13 hits are allowed');
  perform tests.assert(public.rate_limit_hit('bucket-b', 10, 60), 'another bucket has its own count');
  perform tests.assert_throws('select public.rate_limit_hit('''', 10, 60)', 'VALIDATION_FAILED');
  perform tests.assert_throws('select public.rate_limit_hit(''x'', 0, 60)', 'VALIDATION_FAILED');
  reset role;
  -- a new window starts at zero
  update public.rate_limits set window_start = window_start - interval '10 minutes' where bucket = 'bucket-a';
  set local role service_role;
  perform tests.assert(public.rate_limit_hit('bucket-a', 10, 60), 'a new window counts from 1');
  reset role;
  perform tests.assert_eq((select count from public.rate_limits where bucket = 'bucket-a' and window_start > now() - interval '2 minutes'), 1, 'the new window row');

  -- the tracking gate: 10 per minute for one caller
  set local role service_role;
  perform tests.assert_throws('select public.track_gate(''not-a-hash'')', 'VALIDATION_FAILED');
  v_results := '{}';
  for v_i in 1..12 loop
    v_results := v_results || public.track_gate(v_hash);
  end loop;
  v_trues := (select count(*) from unnest(v_results) r where r)::integer;
  perform tests.assert_eq(v_trues, 10, 'the gate lets 10 per minute through');
  perform tests.assert(public.track_gate(v_other), 'another caller is not affected');
  reset role;
  -- a refused hit does not use up the day or global counters
  perform tests.assert_eq((select count from public.rate_limits where bucket = 'track:day:' || v_hash and window_start = v_day), 10, 'the day counter counts only allowed hits');

  -- 100 per day: preset 99 hits for a new caller, the 100th passes, the 101st does not
  insert into public.rate_limits (bucket, window_start, count) values ('track:day:' || repeat('b', 64), v_day, 99);
  set local role service_role;
  perform tests.assert(public.track_gate(repeat('b', 64)), 'the 100th hit of the day is allowed');
  perform tests.assert(not public.track_gate(repeat('b', 64)), 'the 101st hit of the day is refused');
  reset role;
end;
$$;
