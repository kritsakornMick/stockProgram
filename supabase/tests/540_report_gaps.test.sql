-- Every fixture, audit entry and idempotency key is rolled back by the SQL runner.
do $$
declare
  a uuid := tests.make_customer();
  b uuid := tests.make_customer();
  w uuid := tests.make_warehouse();
  loc uuid := tests.make_location(w, 'GAPS-S1');
  p uuid := tests.make_product(a, 'GAPS-LOT');
  q uuid := tests.make_product(a, 'GAPS-PLAIN');
  staff uuid := tests.create_user('staff');
  ua uuid := tests.create_user('customer', a);
  ub uuid := tests.create_user('customer', b);
  admin_user uuid := tests.create_user('admin');
  today date := (now() at time zone 'Asia/Bangkok')::date;
  l1 uuid;
  l2 uuid;
  r1 uuid;
  r2 uuid;
  issue uuid;
  cancelled uuid;
  plain uuid;
  proof uuid;
  key uuid := gen_random_uuid();
  answer jsonb;
  uploaded jsonb;
  rows jsonb;
  file_key text;
  cols text[];
  expected text[] := array['sort_key','issue_no','shipped_date','delivery_status','delivered_at',
    'carrier','carrier_tracking_no','delivery_doc_no','recipient_name','recipient_phone','recipient_address',
    'recipient_postcode','activity_ref','customer_code','sku','product_name','product_description','lot_no',
    'expiry_date','received_date','qty_ea','proof_count','note'];
  cursor1 text;
begin
  perform tests.set_tracking(p, true, true, false);
  perform tests.set_tracking(q, false, false, false);
  update public.products set description = 'รายละเอียดสินค้าทดสอบ' where id = p;
  insert into public.lots(product_id,lot_no,expiry_date) values(p,'GAPS-L1',today+20) returning id into l1;
  insert into public.lots(product_id,lot_no,expiry_date) values(p,'GAPS-L2',today+50) returning id into l2;
  perform tests.login_as(staff);
  r1 := (public.create_inbound_receipt(a,w,'GAPS-INV-1',null,today-8,null,gen_random_uuid())->>'id')::uuid;
  r2 := (public.create_inbound_receipt(a,w,'GAPS-INV-2',null,today-3,null,gen_random_uuid())->>'id')::uuid;
  perform public.receive_stock(r1,p,loc,3,null,'GAPS-L1',today+20,null,gen_random_uuid());
  perform public.receive_stock(r2,p,loc,20,null,'GAPS-L2',today+50,null,gen_random_uuid());
  perform public.receive_stock(r2,q,loc,40,null,null,null,null,gen_random_uuid());
  answer := public.ship_out(a,w,tests.recipient(),null,null,tests.lines(p::text,'5'),null,key,'  กิจกรรมทดสอบ  ');
  issue := (answer->>'issue_id')::uuid;
  perform tests.assert_eq((select activity_ref from public.outbound_issues where id=issue),'กิจกรรมทดสอบ','trimmed activity');
  perform tests.assert_eq(public.ship_out(a,w,tests.recipient(),null,null,tests.lines(p::text,'5'),null,key,'กิจกรรมทดสอบ'),answer,'activity retry');
  perform tests.assert_throws(format('select public.ship_out(%L,%L,tests.recipient(),null,null,tests.lines(%L,''5''),null,%L,''different'')',a,w,p,key),'IDEMPOTENCY_CONFLICT');
  perform tests.assert_eq(tests.error_detail(format('select public.ship_out(%L,%L,tests.recipient(),null,null,tests.lines(%L,''1''),null,gen_random_uuid(),repeat(''x'',201))',a,w,q)),'activity_ref','activity length error');
  plain := (public.ship_out(a,w,tests.recipient(),null,null,tests.lines(q::text,'1'),null,gen_random_uuid())->>'issue_id')::uuid;
  perform tests.assert((select activity_ref is null from public.outbound_issues where id=plain),'old signature with omitted activity');
  perform public.set_shipment_activity(plain,'   ',gen_random_uuid());
  perform tests.assert((select activity_ref is null from public.outbound_issues where id=plain),'blank clears activity');
  key := gen_random_uuid();
  answer := public.set_shipment_activity(plain,'แก้กิจกรรม',key);
  perform tests.assert_eq(public.set_shipment_activity(plain,'แก้กิจกรรม',key),answer,'edit retry');
  perform public.set_shipment_activity(plain,null,gen_random_uuid());

  rows := jsonb_build_array(
    jsonb_build_object('ref','GAPS-R1','name','ผู้รับทดสอบ 1','address','1 ถนนทดสอบ','sku','GAPS-PLAIN','qty',1,'activity','A'),
    jsonb_build_object('ref','GAPS-R1','name','ผู้รับทดสอบ 1','address','1 ถนนทดสอบ','sku','GAPS-PLAIN','qty',1,'activity','A'));
  answer := public.import_shipments(a,w,rows,gen_random_uuid());
  perform tests.assert_eq((answer->>'count')::integer,1,'same ref same activity groups');
  perform tests.assert_eq((select activity_ref from public.outbound_issues where id=(answer->'shipments'->0->>'issue_id')::uuid),'A','import saves activity');
  rows := jsonb_set(rows,'{1,activity}','"B"');
  perform tests.assert_eq(tests.error_detail(format('select public.import_shipments(%L,%L,%L,gen_random_uuid())',a,w,rows)),
    'row 2: ref GAPS-R1 has two different activities','conflicting activities name row');
  rows := jsonb_build_array(
    jsonb_build_object('name','ผู้รับทดสอบ 1','address','1 ถนนทดสอบ','sku','GAPS-PLAIN','qty',1,'activity','A'),
    jsonb_build_object('name','ผู้รับทดสอบ 1','address','1 ถนนทดสอบ','sku','GAPS-PLAIN','qty',1,'activity','B'));
  answer := public.import_shipments(a,w,rows,gen_random_uuid());
  perform tests.assert_eq((answer->>'count')::integer,2,'without ref activity splits');
  perform tests.assert_eq(tests.error_detail(format('select public.import_shipments(%L,%L,%L,gen_random_uuid())',a,w,jsonb_set(rows,'{1,activity}',to_jsonb(repeat('x',201))))),'row 2: activity','import activity length');

  cancelled := (public.ship_out(a,w,tests.recipient(),null,null,tests.lines(q::text,'1'),null,gen_random_uuid(),'ยกเลิกทดสอบ')->>'issue_id')::uuid;
  perform public.cancel_shipment(cancelled,'ทดสอบการยกเลิก',gen_random_uuid());
  perform tests.assert_throws(format('select public.set_shipment_activity(%L,''A'',gen_random_uuid())',cancelled),'SHIPMENT_INVALID_TRANSITION');
  perform tests.assert_throws(format('select public.add_shipment_proof(%L,%L,''application/pdf'',8,null,gen_random_uuid())',cancelled,'shipments/'||cancelled||'/'||gen_random_uuid()||'.pdf'),'SHIPMENT_INVALID_TRANSITION');
  perform tests.assert_throws(format('select public.add_shipment_proof(%L,%L,''image/jpeg'',10,null,gen_random_uuid())',issue,'shipments/'||plain||'/'||gen_random_uuid()||'.jpg'),'VALIDATION_FAILED');
  perform tests.assert_throws(format('select public.add_shipment_proof(%L,%L,''image/jpeg'',0,null,gen_random_uuid())',issue,'shipments/'||issue||'/'||gen_random_uuid()||'.jpg'),'VALIDATION_FAILED');
  file_key := 'shipments/'||issue||'/'||gen_random_uuid()||'.jpg';
  key := gen_random_uuid();
  uploaded := public.add_shipment_proof(issue,file_key,'image/jpeg',10,'ทดสอบ',key);
  proof := (uploaded->>'proof_id')::uuid;
  perform tests.assert_eq(public.add_shipment_proof(issue,file_key,'image/jpeg',10,'ทดสอบ',key),uploaded,'proof retry');
  for n in 2..5 loop
    perform public.add_shipment_proof(issue,'shipments/'||issue||'/'||gen_random_uuid()||'.pdf','application/pdf',8,null,gen_random_uuid());
  end loop;
  perform tests.assert_throws(format('select public.add_shipment_proof(%L,%L,''application/pdf'',8,null,gen_random_uuid())',issue,'shipments/'||issue||'/'||gen_random_uuid()||'.pdf'),'PROOF_LIMIT');
  perform tests.assert((select proof_count=5 and activity_ref='กิจกรรมทดสอบ' from public.shipments_list(a,null,null,'กิจกรรมทดสอบ') where issue_id=issue),'list activity search and proof count');

  perform tests.assert_eq((select count(*) from public.report_shipment_lines(a,null,null,null,'กิจกรรมทดสอบ')),2::bigint,'two allocation rows');
  perform tests.assert((select lot_no='GAPS-L1' and expiry_date=today+20 and received_date=today-8 and qty_ea=3 and product_description='รายละเอียดสินค้าทดสอบ' and proof_count=5
    from public.report_shipment_lines(a,null,null,null,'กิจกรรมทดสอบ') where lot_no='GAPS-L1'),'first lot receipt date and quantity');
  perform tests.assert((select expiry_date=today+50 and received_date=today-3 and qty_ea=2
    from public.report_shipment_lines(a,null,null,null,'กิจกรรมทดสอบ') where lot_no='GAPS-L2'),'second lot');
  perform tests.assert(not exists(select 1 from public.report_shipment_lines(a) where issue_no=(select issue_no from public.outbound_issues where id=cancelled)),'cancelled omitted by default');
  perform tests.assert_eq((select count(*) from public.report_shipment_lines(a,null,null,'cancelled')),1::bigint,'explicit cancelled');
  perform tests.assert(not exists(select 1 from public.report_shipment_lines(a) where sku='GAPS-PLAIN' and received_date is not null),'no lot no guessed receipt');
  select sort_key into cursor1 from public.report_shipment_lines(a,null,null,null,'กิจกรรมทดสอบ',null,1);
  perform tests.assert_eq((select count(*) from public.report_shipment_lines(a,null,null,null,'กิจกรรมทดสอบ',cursor1,1)),1::bigint,'allocation keyset advances');
  perform tests.assert_throws('select public.report_shipment_lines(p_cursor => ''bad'')','VALIDATION_FAILED');
  perform tests.assert_throws('select public.report_shipment_lines(p_limit => 201)','VALIDATION_FAILED');
  perform tests.logout();

  select array(select arg from unnest(proargnames,proargmodes) as x(arg,mode) where mode='t') into cols
    from pg_proc where oid='public.report_shipment_lines(uuid,date,date,text,text,text,integer)'::regprocedure;
  perform tests.assert_eq(cols,expected,'exact staff output column list has no money');
  select array(select arg from unnest(proargnames,proargmodes) as x(arg,mode) where mode='t') into cols
    from pg_proc where oid='public.portal_shipment_lines(date,date,text,text,text,integer)'::regprocedure;
  perform tests.assert_eq(cols,array_remove(expected,'customer_code'),'exact portal column list has no customer code or money');

  perform tests.login_as(ua);
  perform tests.assert_eq((select count(*) from public.shipment_proofs where issue_id=issue),5::bigint,'customer A sees own proofs');
  perform tests.assert_eq((select count(*) from public.portal_shipment_lines(null,null,null,'กิจกรรมทดสอบ')),2::bigint,'customer A sees own allocations');
  perform tests.assert((select activity_ref='กิจกรรมทดสอบ' and proof_count=5 from public.portal_shipments(null,null,'กิจกรรมทดสอบ') limit 1),'portal list activity and count');
  perform tests.assert_throws(format('select public.set_shipment_activity(%L,''A'',gen_random_uuid())',issue),'FORBIDDEN');
  perform tests.assert_throws(format('select public.add_shipment_proof(%L,%L,''application/pdf'',8,null,gen_random_uuid())',issue,'shipments/'||issue||'/'||gen_random_uuid()||'.pdf'),'FORBIDDEN');
  perform tests.assert_throws(format('select public.remove_shipment_proof(%L,gen_random_uuid())',proof),'FORBIDDEN');
  perform tests.assert_throws('select public.report_shipment_lines()','FORBIDDEN');
  perform tests.logout();
  perform tests.login_as(ub);
  perform tests.assert_eq((select count(*) from public.shipment_proofs where issue_id=issue),0::bigint,'customer B no proofs');
  perform tests.assert_eq((select count(*) from public.portal_shipment_lines()),0::bigint,'customer B no rows');
  perform tests.logout();
  perform tests.login_anon();
  perform tests.assert_throws('select * from public.shipment_proofs','permission denied for table shipment_proofs');
  perform tests.assert_throws('select public.portal_shipment_lines()','permission denied for function portal_shipment_lines');
  perform tests.assert_throws(format('select public.add_shipment_proof(%L,%L,''application/pdf'',8,null,gen_random_uuid())',issue,'shipments/'||issue||'/'||gen_random_uuid()||'.pdf'),'permission denied for function add_shipment_proof');
  perform tests.assert_throws(format('select public.remove_shipment_proof(%L,gen_random_uuid())',proof),'permission denied for function remove_shipment_proof');
  perform tests.assert_throws(format('select public.set_shipment_activity(%L,''A'',gen_random_uuid())',issue),'permission denied for function set_shipment_activity');
  perform tests.logout();
  perform tests.login_as(admin_user,'aal1');
  -- Existing is_staff() deliberately grants admins staff-level access at aal1; is_admin()
  -- requires MFA for admin-only operations, and the app's auth gate applies the MFA setting.
  perform tests.assert_eq((select count(*) from public.shipment_proofs where issue_id=issue),5::bigint,'admin aal1 retains existing staff-level DB access');
  perform tests.logout();
  perform tests.login_as(admin_user,'aal2');
  perform tests.assert_eq((select count(*) from public.shipment_proofs where issue_id=issue),5::bigint,'admin aal2 sees proofs');
  perform tests.assert_throws(format('insert into public.shipment_proofs(issue_id,customer_id,file_key,content_type,size_bytes) values(%L,%L,%L,''application/pdf'',8)',issue,a,'shipments/'||issue||'/'||gen_random_uuid()||'.pdf'),'permission denied for table shipment_proofs');
  perform tests.assert_throws(format('update public.shipment_proofs set note=''changed'' where id=%L',proof),'permission denied for table shipment_proofs');
  perform tests.assert_throws(format('delete from public.shipment_proofs where id=%L',proof),'permission denied for table shipment_proofs');
  perform tests.logout();
  perform tests.login_as(staff);
  key := gen_random_uuid();
  answer := public.remove_shipment_proof(proof,key);
  perform tests.assert_eq(answer->>'file_key',file_key,'remove returns key');
  perform tests.assert_eq(public.remove_shipment_proof(proof,key),answer,'remove retry');
  perform tests.assert_eq((select count(*) from public.shipment_proofs where id=proof),0::bigint,'removed');
  perform tests.assert_throws('select public.portal_shipment_lines()','FORBIDDEN');
  perform tests.logout();
  perform tests.assert(not has_table_privilege('authenticated','public.shipment_proofs','INSERT')
    and not has_table_privilege('authenticated','public.shipment_proofs','UPDATE')
    and not has_table_privilege('authenticated','public.shipment_proofs','DELETE'),'proof writes RPC only');
  perform tests.assert(exists(select 1 from public.audit_log where table_name='shipment_proofs' and record_id=proof::text and action='DELETE'),'proof deletion audited');
  perform tests.assert_ledger_consistent();
  perform tests.assert_cost_consistent();

  -- The staff report needs no optional switch; the portal report follows feature_portal like
  -- every other portal function. Lots/serials
  -- cannot be disabled while stock uses them (FEATURE_IN_USE), so retain those stock invariants.
  update public.app_settings s set value='false'::jsonb
    where s.key in ('feature_portal','feature_advanced_tools','feature_orders','feature_counts',
      'feature_billing','feature_pack_sizes','feature_invoice_receiving');
  perform tests.login_as(staff);
  perform tests.assert_eq((select count(*) from public.report_shipment_lines(a,null,null,null,'กิจกรรมทดสอบ')),2::bigint,'staff report independent of switches');
  perform tests.logout();
  perform tests.login_as(ua);
  perform tests.assert_throws('select public.portal_shipment_lines()','FEATURE_DISABLED');
  perform tests.logout();
  update public.app_settings s set value='true'::jsonb where s.key='feature_portal';
  perform tests.login_as(ua);
  perform tests.assert_eq((select count(*) from public.portal_shipment_lines(null,null,null,'กิจกรรมทดสอบ')),2::bigint,'portal report needs only the portal switch');
  perform tests.logout();
end;
$$;
