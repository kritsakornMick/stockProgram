-- Validate the prefix-filter necessary condition on varied near-matching names. This must
-- never drop a pair accepted by the authoritative pg_trgm similarity threshold.
do $$ declare i integer; a text; b text; begin
 for i in 1..1000 loop
  a:=md5(i::text);b:=left(a,30)||'ab';
  if extensions.similarity(a,b)>=0.8 then
   perform tests.assert(private.consumer_name_pairs(a)&&private.consumer_name_pairs(b),'prefix pairs retain positive matches');
  end if;
 end loop;
 foreach a in array array['สมาชิกทดสอบ กิจกรรม','Test consumer surname','คำทดสอบ ชื่อสมาชิก','alpha beta gamma delta'] loop
  b:=a||'x';
  if extensions.similarity(a,b)>=0.8 then perform tests.assert(private.consumer_name_pairs(a)&&private.consumer_name_pairs(b),'word prefix pairs retain matches'); end if;
 end loop;
end $$;
do $$ declare a uuid:=tests.make_customer(); b uuid:=tests.make_customer();
 ad uuid:=tests.create_user('admin'); st uuid:=tests.create_user('staff'); unflagged uuid:=tests.create_user('staff');
 ca uuid:=tests.create_user('customer',a); cb uuid:=tests.create_user('customer',b);
 u uuid; t text; p record; m uuid; other uuid; batch uuid; tag uuid; data jsonb; k uuid:=gen_random_uuid();
begin
 -- RPC-only means no raw table access even for an admin's own browser client.
 foreach u in array array[ad,st,unflagged,ca,cb] loop
  perform tests.login_as(u,case when u=ad then 'aal2' else 'aal1' end);
  foreach t in array array['consumers','consumer_tags','consumer_tag_links','consumer_import_batches','consumer_import_rows','consumer_changes','consumer_touches','consumer_access_log'] loop
   perform tests.assert_throws(format('select * from public.%I limit 1',t),'permission denied for table '||t);
   perform tests.assert_write_blocked(format('insert into public.%I default values',t),'RPC-only insert');
   perform tests.assert_write_blocked(format('update public.%I set customer_id=customer_id',t),'RPC-only update');
   perform tests.assert_write_blocked(format('delete from public.%I',t),'RPC-only delete');
  end loop;
  perform tests.logout();
 end loop;
 for p in select oid,proname,proconfig,prosecdef from pg_proc where pronamespace in ('public'::regnamespace,'private'::regnamespace) and (proname like 'consumer_%' or proname='set_consumer_access') loop
  perform tests.assert(not has_function_privilege('anon',p.oid,'EXECUTE'),'anon cannot execute '||p.proname);
  if p.prosecdef then perform tests.assert('search_path=""'=any(p.proconfig),'empty search_path '||p.proname); end if;
 end loop;
 perform tests.login_as(ad);
 perform tests.assert_throws(format('select public.set_consumer_access(%L,true,gen_random_uuid())',st),'FORBIDDEN');
 perform tests.logout();perform tests.login_as(ad,'aal2');
 perform public.set_consumer_access(st,true,k);
 perform tests.assert_eq(public.set_consumer_access(st,true,k)->>'consumer_access','true','access retry');
 perform tests.assert_throws(format('select public.set_consumer_access(%L,false,%L)',st,k),'IDEMPOTENCY_CONFLICT');
 perform tests.assert_throws(format('select public.set_consumer_access(%L,true,gen_random_uuid())',ca),'VALIDATION_FAILED');
 tag:=(public.consumer_tag_save(b,null,'Boundary campaign','other',current_date,current_date+1,gen_random_uuid())->>'id')::uuid;
 other:=(public.consumer_upsert(b,null,'Brand B Member','0800000005',null,'{}','สร้างรายการทดสอบ',gen_random_uuid())->>'id')::uuid;
 perform tests.logout();perform tests.login_as(st);
 perform tests.assert_throws(format('select public.consumer_import_start(%L,''offline'',''website'',null,null,null,gen_random_uuid())',a),'VALIDATION_FAILED');
 perform tests.assert_throws(format('select public.consumer_import_start(%L,''online'',''website'',null,null,%L,gen_random_uuid())',a,tag),'VALIDATION_FAILED');
 batch:=(public.consumer_import_start(a,'online','website',null,null,null,gen_random_uuid())->>'id')::uuid;
 perform tests.assert_throws(format('select public.consumer_import_add_rows(%L,''{}'',gen_random_uuid())',batch),'VALIDATION_FAILED');
 perform tests.assert_throws(format('select public.consumer_import_add_rows(%L,''[]'',gen_random_uuid())',batch),'VALIDATION_FAILED');
 perform tests.assert_throws(format('select public.consumer_import_add_rows(%L,''[{"row_no":20001}]'',gen_random_uuid())',batch),'VALIDATION_FAILED');
 perform public.consumer_import_add_rows(batch,'[{"row_no":1,"name":"Brand A Member","phone":"0800000005"}]',gen_random_uuid());
 data:=public.consumer_import_check(batch,gen_random_uuid());
 perform tests.assert_eq(data->>'new','1','a brand B phone does not match brand A');
 perform public.consumer_import_commit(batch,gen_random_uuid());
 m:=((public.consumer_search(a)->'rows')->0->>'id')::uuid;
 perform tests.assert_throws(format('select public.consumer_upsert(%L,null,''Duplicated member'',''0800000005'',null,''{}'',''สร้างรายการทดสอบ'',gen_random_uuid())',a),'CONSUMER_DUPLICATE');
 perform tests.assert_throws(format('select public.consumer_merge(%L,%L,''รวมรายการทดสอบ'',gen_random_uuid())',m,other),'VALIDATION_FAILED');
 -- One candidate with a very different name is a review, not a silent update.
 batch:=(public.consumer_import_start(a,'online','line_oa',null,null,null,gen_random_uuid())->>'id')::uuid;
 perform public.consumer_import_add_rows(batch,'[{"row_no":1,"name":"คนละชื่อชัดเจน","phone":"0800000005","email":"unique-new@example.com"}]',gen_random_uuid());
 data:=public.consumer_import_check(batch,gen_random_uuid());
 perform tests.assert_eq(data->>'review','1','dissimilar name review');
 perform public.consumer_import_decide(batch,1,'create_new',null,gen_random_uuid());
 perform public.consumer_import_commit(batch,gen_random_uuid());
 perform tests.assert_eq(jsonb_array_length(public.consumer_search(a)->'rows'),2,'create new with nonconflicting contact');
 -- Discard clears uploader raw values, and cannot later be committed.
 batch:=(public.consumer_import_start(a,'online','website',null,null,null,gen_random_uuid())->>'id')::uuid;
 perform public.consumer_import_add_rows(batch,'[{"row_no":1,"name":"Discarded invented member","phone":"0800000009"}]',gen_random_uuid());
 perform public.consumer_import_discard(batch,gen_random_uuid());
 perform tests.assert_throws(format('select public.consumer_import_check(%L,gen_random_uuid())',batch),'CONSUMER_BATCH_CLOSED');
 perform tests.assert_throws(format('select public.consumer_report(%L,current_date,current_date-1)',a),'VALIDATION_FAILED');
 perform tests.assert_throws(format('select public.consumer_report(%L,current_date-366,current_date)',a),'VALIDATION_FAILED');
 perform tests.assert_throws(format('select public.consumer_report(%L,current_date-1,current_date,null,%L)',a,tag),'VALIDATION_FAILED');
 perform tests.assert_throws(format('select public.consumer_reveal(%L,''ติดต่อ 0800000001'')',m),'VALIDATION_FAILED');
 perform tests.assert_throws(format('select public.consumer_search(%L,null,null,null,null,201)',a),'VALIDATION_FAILED');
 perform public.consumer_upsert(a,m,'Brand A Member',null,'brand-a-contact@example.com','{}','แก้ไขข้อมูลทดสอบ',gen_random_uuid());
 perform tests.assert(public.consumer_reveal(m,'ตรวจการแก้ไขทดสอบ')->'member'->>'phone' is null,'manual edit clears phone');
 perform tests.assert(jsonb_array_length(public.consumer_access_log_export(a,'ส่งบันทึกทดสอบ'))>0,'log export');
 perform tests.logout();
 perform tests.assert((select raw_name is null and raw_phone is null from public.consumer_import_rows where batch_id=batch),'discard raw cleared');
 update public.app_settings set value='false' where key='feature_consumers';
 perform tests.login_as(st);
 perform tests.assert_throws(format('select public.consumer_search(%L)',a),'FEATURE_DISABLED');
 perform tests.logout();
end $$;
