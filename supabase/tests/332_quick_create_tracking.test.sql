-- quick_create_product (unknown barcode panel) and the tracking defaults: a flag that is not
-- given follows the customer's defaults (then the app setting for serials); a flag that is given
-- wins.

create function tests.qcp(
  p_customer uuid, p_sku text,
  p_lots boolean default null, p_expiry boolean default null, p_serial boolean default null
)
returns jsonb
language sql
as $$
  select public.quick_create_product(
    p_customer, p_sku, 'Quick ' || p_sku, 'EA', null, null, null, null, null, null,
    gen_random_uuid(), p_lots, p_expiry, p_serial);
$$;

do $$
declare
  v_plain uuid := tests.make_customer();
  v_lots uuid := tests.make_customer();
  v_off uuid := tests.make_customer();
  v_staff uuid := tests.create_user('staff');
  v_cust uuid := tests.create_user('customer', v_off);
  v_key uuid := gen_random_uuid();
  v_id uuid;
  v_r jsonb;
begin
  update public.customers set default_track_lots = false, default_track_expiry = false, default_track_serial = false where id = v_plain;
  update public.customers set default_track_lots = true, default_track_expiry = true, default_track_serial = null where id = v_lots;
  update public.customers set default_track_lots = false, default_track_expiry = false, default_track_serial = false where id = v_off;
  update public.app_settings set value = 'true'::jsonb where key in ('feature_lots', 'feature_serials');
  update public.app_settings set value = 'true'::jsonb where key = 'serial_default_new_products';

  perform tests.login_as(v_staff);

  -- nothing given: the customer defaults apply (customer serial=false beats the app setting true)
  v_id := (tests.qcp(v_plain, 'QC-1') ->> 'id')::uuid;
  perform tests.assert(
    (select not track_lots and not track_expiry and not track_serial from public.products where id = v_id),
    'a customer with all defaults off: nothing is tracked, although the app setting says serial');

  -- the customer has no serial default: the app setting decides
  v_id := (tests.qcp(v_lots, 'QC-2') ->> 'id')::uuid;
  perform tests.assert(
    (select track_lots and track_expiry and track_serial from public.products where id = v_id),
    'lots + expiry from the customer, serial from the app setting');
  perform tests.logout();
  update public.app_settings set value = 'false'::jsonb where key = 'serial_default_new_products';
  perform tests.login_as(v_staff);
  v_id := (tests.qcp(v_lots, 'QC-3') ->> 'id')::uuid;
  perform tests.assert(
    (select track_lots and track_expiry and not track_serial from public.products where id = v_id),
    'the app setting off: serial off');

  -- explicit values win over the defaults, a flag left null still follows them
  v_id := (tests.qcp(v_plain, 'QC-4', null, null, true) ->> 'id')::uuid;
  perform tests.assert(
    (select not track_lots and not track_expiry and track_serial from public.products where id = v_id),
    'only serial was given');
  v_id := (tests.qcp(v_lots, 'QC-5', false) ->> 'id')::uuid;
  perform tests.assert(
    (select not track_lots and not track_expiry and not track_serial from public.products where id = v_id),
    'lots off given: expiry cannot stay on');
  v_id := (tests.qcp(v_plain, 'QC-6', true, true, false) ->> 'id')::uuid;
  perform tests.assert(
    (select track_lots and track_expiry and not track_serial from public.products where id = v_id),
    'lots and expiry given on');
  v_id := (tests.qcp(v_plain, 'QC-7', null, true, null) ->> 'id')::uuid;
  perform tests.assert(
    (select track_lots and track_expiry from public.products where id = v_id),
    'expiry given on implies lots');

  perform tests.assert_throws(format('select tests.qcp(%L, ''QC-8'', false, true)', v_plain), 'VALIDATION_FAILED');
  perform tests.assert_throws(format('select tests.qcp(%L, ''QC-1'')', v_plain), 'SKU_EXISTS');

  -- a replay with the same key returns the stored answer; the same key with other flags conflicts
  v_r := public.quick_create_product(v_plain, 'QC-9', 'Quick', 'EA', null, null, null, null, null, null, v_key, null, null, true);
  perform tests.assert_eq(
    public.quick_create_product(v_plain, 'QC-9', 'Quick', 'EA', null, null, null, null, null, null, v_key, null, null, true),
    v_r, 'a replay returns the stored response');
  perform tests.assert_throws(
    format('select public.quick_create_product(%L, ''QC-9'', ''Quick'', ''EA'', null, null, null, null, null, null, %L, null, null, false)', v_plain, v_key),
    'IDEMPOTENCY_CONFLICT');
  -- the old 11-argument call still works
  perform tests.assert(
    (public.quick_create_product(v_plain, 'QC-10', 'Quick', 'EA', null, null, null, null, null, null, gen_random_uuid()) ->> 'id') is not null,
    'the call without tracking flags still works');
  perform tests.logout();

  perform tests.login_as(v_cust);
  perform tests.assert_throws(format('select tests.qcp(%L, ''QC-11'')', v_off), 'FORBIDDEN');
  perform tests.logout();
  perform tests.login_anon();
  perform tests.assert_throws(format('select tests.qcp(%L, ''QC-12'')', v_off), 'permission denied for function quick_create_product');
  perform tests.logout();
end;
$$;
