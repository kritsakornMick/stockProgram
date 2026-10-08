-- Phase 3b / D: barcode uniqueness per customer, link_barcode, quick_create_product.

-- Uniqueness ---------------------------------------------------------------------------------------
do $$
declare
  v_a uuid := tests.make_customer();
  v_b uuid := tests.make_customer();
  v_pa1 uuid := tests.make_product(v_a, 'BC-A1');
  v_pa2 uuid := tests.make_product(v_a, 'BC-A2');
  v_pb uuid := tests.make_product(v_b, 'BC-B1');
begin
  update public.products set barcode = '8850000100011' where id = v_pa1;

  -- the same barcode on another product of the same customer is refused, naming the owner
  perform tests.assert_throws(format($q$update public.products set barcode = '8850000100011' where id = %L$q$, v_pa2), 'BARCODE_TAKEN');
  perform tests.assert_eq(tests.error_detail(format($q$update public.products set barcode = '8850000100011' where id = %L$q$, v_pa2)), 'BC-A1', 'the detail names the product that has it');

  -- another customer may use the same barcode
  update public.products set barcode = '8850000100011' where id = v_pb;
  perform tests.assert_eq((select count(*) from public.products where barcode = '8850000100011'), 2::bigint, 'two customers share a barcode');

  -- a pack barcode and a product barcode share one space within the customer, in both directions
  perform tests.assert_throws(
    format($q$insert into public.product_uoms (product_id, uom, label, qty_per_unit, barcode) values (%L, 'CS', 'CS', 12, '8850000100011')$q$, v_pa2),
    'BARCODE_TAKEN');
  insert into public.product_uoms (product_id, uom, label, qty_per_unit, barcode) values (v_pa2, 'CS', 'CS', 12, '18850000100018');
  perform tests.assert_throws(format($q$update public.products set barcode = '18850000100018' where id = %L$q$, v_pa1), 'BARCODE_TAKEN');
  perform tests.assert_throws(
    format($q$insert into public.product_uoms (product_id, uom, label, qty_per_unit, barcode) values (%L, 'CS', 'CS', 6, '18850000100018')$q$, v_pa1),
    'BARCODE_TAKEN');
  -- the same pack barcode for the other customer is fine
  insert into public.product_uoms (product_id, uom, label, qty_per_unit, barcode) values (v_pb, 'CS', 'CS', 12, '18850000100018');

  -- a pack barcode finds the pack and its product
  perform tests.assert(
    (select u.uom = 'CS' and p.sku = 'BC-A2' from public.product_uoms u join public.products p on p.id = u.product_id
      where u.barcode = '18850000100018' and p.customer_id = v_a),
    'a pack barcode returns the pack size and the product');

  -- keeping a product's own barcode on update is not a conflict
  update public.products set barcode = '8850000100011', name = 'renamed' where id = v_pa1;
end;
$$;

-- link_barcode ---------------------------------------------------------------------------------------
do $$
declare
  v_a uuid := tests.make_customer();
  v_p uuid := tests.make_product(v_a, 'LB-1');
  v_q uuid := tests.make_product(v_a, 'LB-2');
  v_staff uuid := tests.create_user('staff');
  v_admin uuid := tests.create_user('admin');
  v_cust uuid := tests.create_user('customer', v_a);
  v_key uuid := gen_random_uuid();
  v_res jsonb;
begin
  perform tests.add_pack(v_p, 'CS', 12);

  perform tests.login_as(v_staff);
  v_res := public.link_barcode(v_p, ' 8850000200011 ', null, v_key);
  perform tests.assert_eq(v_res ->> 'barcode', '8850000200011', 'the barcode is trimmed and returned');
  perform tests.assert_eq(public.link_barcode(v_p, ' 8850000200011 ', null, v_key), v_res, 'a replay returns the stored response');
  perform tests.assert_eq((select barcode from public.products where id = v_p), '8850000200011', 'saved on the product');
  -- the same barcode again is not a change
  perform public.link_barcode(v_p, '8850000200011', 'EA', gen_random_uuid());
  -- a pack barcode
  perform public.link_barcode(v_p, '18850000200018', 'cs', gen_random_uuid());
  perform tests.assert_eq((select barcode from public.product_uoms where product_id = v_p and uom = 'CS'), '18850000200018', 'saved on the pack size');

  -- replacing a different barcode needs an admin with aal2
  perform tests.assert_throws(format($q$select public.link_barcode(%L, '8850000299999', null, gen_random_uuid())$q$, v_p), 'BARCODE_ALREADY_SET');
  perform tests.assert_throws(format($q$select public.link_barcode(%L, '8850000299999', 'CS', gen_random_uuid())$q$, v_p), 'BARCODE_ALREADY_SET');
  perform tests.assert_throws(format($q$select public.link_barcode(%L, '1234', 'XX', gen_random_uuid())$q$, v_p), 'UOM_NOT_FOUND');
  -- validation: 4 to 64 printable characters, no spaces
  perform tests.assert_throws(format($q$select public.link_barcode(%L, '123', null, gen_random_uuid())$q$, v_q), 'VALIDATION_FAILED');
  perform tests.assert_throws(format($q$select public.link_barcode(%L, '12 34', null, gen_random_uuid())$q$, v_q), 'VALIDATION_FAILED');
  perform tests.assert_throws(format($q$select public.link_barcode(%L, %L, null, gen_random_uuid())$q$, v_q, repeat('9', 65)), 'VALIDATION_FAILED');
  perform tests.assert_throws(format($q$select public.link_barcode(%L, null, null, gen_random_uuid())$q$, v_q), 'VALIDATION_FAILED');
  perform tests.assert_throws(format($q$select public.link_barcode(gen_random_uuid(), '12345', null, gen_random_uuid())$q$), 'NOT_FOUND');
  -- a barcode of another product of the same customer
  perform tests.assert_throws(format($q$select public.link_barcode(%L, '8850000200011', null, gen_random_uuid())$q$, v_q), 'BARCODE_TAKEN');
  perform tests.assert_eq(tests.error_detail(format($q$select public.link_barcode(%L, '8850000200011', null, gen_random_uuid())$q$, v_q)), 'LB-1', 'BARCODE_TAKEN names the product');
  perform tests.logout();

  perform tests.login_as(v_admin, 'aal1');
  perform tests.assert_throws(format($q$select public.link_barcode(%L, '8850000299999', null, gen_random_uuid())$q$, v_p), 'BARCODE_ALREADY_SET');
  perform tests.logout();
  perform tests.login_as(v_admin, 'aal2');
  perform public.link_barcode(v_p, '8850000299999', null, gen_random_uuid());
  perform tests.assert_eq((select barcode from public.products where id = v_p), '8850000299999', 'an admin with aal2 replaces the barcode');
  perform tests.logout();

  -- audited
  perform tests.assert(
    exists (select 1 from public.audit_log where table_name = 'products' and action = 'UPDATE' and record_id = v_p::text
              and new_data ->> 'barcode' = '8850000299999' and old_data ->> 'barcode' = '8850000200011' and actor_id = v_admin),
    'the change is in the audit log');

  perform tests.login_as(v_cust);
  perform tests.assert_throws(format($q$select public.link_barcode(%L, '8850000377777', null, gen_random_uuid())$q$, v_q), 'FORBIDDEN');
  perform tests.logout();
  perform tests.login_anon();
  perform tests.assert_throws(format($q$select public.link_barcode(%L, '8850000377777', null, gen_random_uuid())$q$, v_q), 'permission denied for function link_barcode');
  perform tests.logout();
end;
$$;

-- quick_create_product -----------------------------------------------------------------------------
do $$
declare
  v_a uuid := tests.make_customer();
  v_off uuid := tests.make_customer();
  v_staff uuid := tests.create_user('staff');
  v_cust uuid := tests.create_user('customer', v_a);
  v_key uuid := gen_random_uuid();
  v_res jsonb;
begin
  update public.customers set default_track_lots = true, default_track_expiry = true where id = v_a;
  update public.customers set is_active = false where id = v_off;

  perform tests.login_as(v_staff);
  v_res := public.quick_create_product(v_a, ' QC-1 ', ' Quick one ', null, '8850000400011', 'cs', 24, '18850000400018', 12.5, 30, v_key);
  perform tests.assert_eq(v_res ->> 'sku', 'QC-1', 'sku trimmed');
  perform tests.assert_eq(public.quick_create_product(v_a, ' QC-1 ', ' Quick one ', null, '8850000400011', 'cs', 24, '18850000400018', 12.5, 30, v_key), v_res, 'replay');
  perform tests.logout();
  perform tests.assert(
    (select p.name = 'Quick one' and p.unit = 'EA' and p.barcode = '8850000400011' and p.standard_cost = 12.5
            and p.selling_price = 30 and p.track_lots and p.track_expiry
       from public.products p where p.customer_id = v_a and p.sku = 'QC-1'),
    'fields saved, tracking follows the customer defaults');
  perform tests.assert(
    (select u.uom = 'CS' and u.qty_per_unit = 24 and u.barcode = '18850000400018'
       from public.product_uoms u join public.products p on p.id = u.product_id where p.sku = 'QC-1' and p.customer_id = v_a),
    'the case size and its barcode');

  perform tests.login_as(v_staff);
  perform public.quick_create_product(v_a, 'QC-2', 'Minimal', null, null, null, null, null, null, null, gen_random_uuid());
  perform public.quick_create_product(v_a, 'QC-3', 'Free sample', 'PCS', null, null, null, null, null, 0, gen_random_uuid());
  perform tests.assert_throws(format($q$select public.quick_create_product(%L, 'QC-1', 'again', null, null, null, null, null, null, null, gen_random_uuid())$q$, v_a), 'SKU_EXISTS');
  perform tests.assert_throws(format($q$select public.quick_create_product(%L, '', 'x', null, null, null, null, null, null, null, gen_random_uuid())$q$, v_a), 'VALIDATION_FAILED');
  perform tests.assert_throws(format($q$select public.quick_create_product(%L, 'QC-9', '', null, null, null, null, null, null, null, gen_random_uuid())$q$, v_a), 'VALIDATION_FAILED');
  perform tests.assert_throws(format($q$select public.quick_create_product(%L, 'QC-9', 'x', null, '12', null, null, null, null, null, gen_random_uuid())$q$, v_a), 'VALIDATION_FAILED');
  perform tests.assert_throws(format($q$select public.quick_create_product(%L, 'QC-9', 'x', null, null, 'CS', null, null, null, null, gen_random_uuid())$q$, v_a), 'VALIDATION_FAILED');
  perform tests.assert_throws(format($q$select public.quick_create_product(%L, 'QC-9', 'x', null, null, 'CS', 1, null, null, null, gen_random_uuid())$q$, v_a), 'VALIDATION_FAILED');
  perform tests.assert_throws(format($q$select public.quick_create_product(%L, 'QC-9', 'x', null, null, null, null, '123456', null, null, gen_random_uuid())$q$, v_a), 'VALIDATION_FAILED');
  perform tests.assert_throws(format($q$select public.quick_create_product(%L, 'QC-9', 'x', null, null, null, null, null, -1, null, gen_random_uuid())$q$, v_a), 'INVALID_COST');
  perform tests.assert_throws(format($q$select public.quick_create_product(%L, 'QC-9', 'x', null, null, null, null, null, null, -1, gen_random_uuid())$q$, v_a), 'INVALID_PRICE');
  perform tests.assert_throws(format($q$select public.quick_create_product(%L, 'QC-9', 'x', null, null, null, null, null, null, 1.005, gen_random_uuid())$q$, v_a), 'INVALID_PRICE');
  -- a barcode already used by another product of the customer
  perform tests.assert_throws(format($q$select public.quick_create_product(%L, 'QC-9', 'x', null, '8850000400011', null, null, null, null, null, gen_random_uuid())$q$, v_a), 'BARCODE_TAKEN');
  perform tests.assert_throws(format($q$select public.quick_create_product(%L, 'QC-9', 'x', null, null, null, null, null, null, null, gen_random_uuid())$q$, v_off), 'CUSTOMER_INACTIVE');
  perform tests.assert_throws($q$select public.quick_create_product(gen_random_uuid(), 'QC-9', 'x', null, null, null, null, null, null, null, gen_random_uuid())$q$, 'NOT_FOUND');
  perform tests.logout();
  perform tests.assert_eq((select count(*) from public.products where customer_id = v_a and sku = 'QC-9'), 0::bigint, 'nothing was left by the failed calls');

  perform tests.login_as(v_cust);
  perform tests.assert_throws(format($q$select public.quick_create_product(%L, 'QC-9', 'x', null, null, null, null, null, null, null, gen_random_uuid())$q$, v_a), 'FORBIDDEN');
  perform tests.logout();
  perform tests.login_anon();
  perform tests.assert_throws(format($q$select public.quick_create_product(%L, 'QC-9', 'x', null, null, null, null, null, null, null, gen_random_uuid())$q$, v_a), 'permission denied for function quick_create_product');
  perform tests.logout();
end;
$$;
