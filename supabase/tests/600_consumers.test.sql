-- Own, invented fixtures only; the runner wraps everything in BEGIN / ROLLBACK.
update public.app_settings set value='true' where key in ('feature_consumers','feature_portal');
create function tests.consumer_batch(c uuid, rows jsonb, channel text default 'website', kind text default 'online') returns uuid
language plpgsql as $$ declare b uuid; begin
 b:=(public.consumer_import_start(c,kind,channel,null,'invented-fixture.csv',null,gen_random_uuid())->>'id')::uuid;
 perform public.consumer_import_add_rows(b,rows,gen_random_uuid());
 perform public.consumer_import_check(b,gen_random_uuid()); return b;
end $$;
-- The TS mirror reads this exact case table, rather than maintaining separate expectations.
do $$ declare x jsonb; a jsonb; begin
 for x in select * from jsonb_array_elements($cases$[
 {"name":" นาย  สมาชิก   ทดสอบ ","phone":"+66 80 000 0001","email":" TEST1@Example.com ","want":{"name":"สมาชิก ทดสอบ","phone":"0800000001","email":"test1@example.com","issues":[],"valid":true}},
 {"name":"นางสาวสมาชิก","phone":"080-000-0002","want":{"name":"สมาชิก","phone":"0800000002","email":null,"issues":[],"valid":true}},
 {"name":"นาง สมาชิก","phone":"020000001","want":{"name":"สมาชิก","phone":"020000001","email":null,"issues":[],"valid":true}},
 {"name":"น.ส. สมาชิก","phone":"66800000003","want":{"name":"สมาชิก","phone":"0800000003","email":null,"issues":[],"valid":true}},
 {"name":"คุณ สมาชิก","phone":"0600000001","want":{"name":"สมาชิก","phone":"0600000001","email":null,"issues":[],"valid":true}},
 {"name":"ด.ช. สมาชิก","phone":"0900000001","want":{"name":"สมาชิก","phone":"0900000001","email":null,"issues":[],"valid":true}},
 {"name":"ด.ญ. สมาชิก","email":"t@example.com","want":{"name":"สมาชิก","phone":null,"email":"t@example.com","issues":[],"valid":true}},
 {"name":"Mr. Test","email":"t@example.com","want":{"name":"Test","phone":null,"email":"t@example.com","issues":[],"valid":true}},
 {"name":"Mrs Test","email":"t@example.com","want":{"name":"Test","phone":null,"email":"t@example.com","issues":[],"valid":true}},
 {"name":"Ms. Test","email":"t@example.com","want":{"name":"Test","phone":null,"email":"t@example.com","issues":[],"valid":true}},
 {"name":"Miss Test","email":"t@example.com","want":{"name":"Test","phone":null,"email":"t@example.com","issues":[],"valid":true}},
 {"name":" ","phone":"0800000001","want":{"name":null,"phone":"0800000001","email":null,"issues":["name_missing"],"valid":false}},
 {"name":"สมาชิก","phone":"123","email":"a@@example.com","want":{"name":"สมาชิก","phone":null,"email":null,"issues":["phone_invalid","email_invalid"],"valid":false}},
 {"name":"สมาชิก","email":"a@localhost","want":{"name":"สมาชิก","phone":null,"email":null,"issues":["email_invalid"],"valid":false}},
 {"name":"สมาชิก","email":"a b@example.com","want":{"name":"สมาชิก","phone":null,"email":null,"issues":["email_invalid"],"valid":false}},
 {"name":"สมาชิก","phone":"0800000001","email":"bad","want":{"name":"สมาชิก","phone":"0800000001","email":null,"issues":["email_invalid"],"valid":true}},
 {"name":"สมาชิก","phone":"040000001","want":{"name":"สมาชิก","phone":"040000001","email":null,"issues":[],"valid":true}},
 {"name":"สมาชิก","phone":"0500000001","want":{"name":"สมาชิก","phone":null,"email":null,"issues":["phone_invalid"],"valid":false}},
 {"name":"สมาชิก","want":{"name":"สมาชิก","phone":null,"email":null,"issues":[],"valid":false}},
 {"name":"สมาชิก","phone":"bad","email":"t@example.com","want":{"name":"สมาชิก","phone":null,"email":"t@example.com","issues":["phone_invalid"],"valid":true}},
 {"name":"\tนาย  สมาชิก\n","phone":"0800000001","email":"\tTEST@example.com\n","want":{"name":"สมาชิก","phone":"0800000001","email":"test@example.com","issues":[],"valid":true}},
 {"name":"สมาชิก","phone":"\t ","email":"\t ","want":{"name":"สมาชิก","phone":null,"email":null,"issues":[],"valid":false}}
]$cases$::jsonb) loop
  a:=private.consumer_clean(x->>'name',x->>'phone',x->>'email');
  perform tests.assert_eq(a,x->'want','shared cleaning case');
 end loop;
 perform tests.assert_eq(private.consumer_clean(repeat('x',201),'0800000001',null)->'issues','["name_too_long"]'::jsonb,'long name rejected');
end $$;
do $$ declare
 a uuid:=tests.make_customer(); b uuid:=tests.make_customer(); ad uuid:=tests.create_user('admin');
 st uuid:=tests.create_user('staff'); noflag uuid:=tests.create_user('staff'); cu uuid:=tests.create_user('customer',a);
 dem uuid:=tests.create_user('staff'); ca uuid; cb uuid; ce uuid; pair uuid; bat uuid; retry uuid:=gen_random_uuid(); r jsonb; r2 jsonb; k uuid:=gen_random_uuid(); n bigint; brand_code text;
begin
 update public.profiles set consumer_access=true where id in(st,dem);
 update public.profiles set is_demo=true where id=dem;
 perform tests.login_anon();
 perform tests.assert_throws('select public.consumer_capabilities()','permission denied for function consumer_capabilities');
 perform tests.logout(); perform tests.login_as(noflag);
 perform tests.assert_throws(format('select public.consumer_search(%L)',a),'FORBIDDEN');
 perform tests.assert_write_blocked('insert into public.consumers default values','no direct table writes');
 perform tests.logout(); perform tests.login_as(ad,'aal2');
 ca:=(public.consumer_upsert(a,null,'สมาชิกทดสอบ ก','0800000001','a@example.com','{}','สร้างข้อมูลทดสอบ',k)->>'id')::uuid;
 perform tests.assert_eq((public.consumer_upsert(a,null,'สมาชิกทดสอบ ก','0800000001','a@example.com','{}','สร้างข้อมูลทดสอบ',k)->>'id')::uuid,ca,'upsert retry');
 cb:=(public.consumer_upsert(b,null,'สมาชิกทดสอบ ก','0800000001','a@example.com','{}','สร้างข้อมูลทดสอบ',gen_random_uuid())->>'id')::uuid;
 ce:=(public.consumer_upsert(a,null,'สมาชิกทดสอบ ข',null,'b@example.com','{}','สร้างข้อมูลทดสอบ',gen_random_uuid())->>'id')::uuid;
 perform tests.logout(); perform tests.login_as(st);
 bat:=tests.consumer_batch(a,'[
 {"row_no":1,"name":"สมาชิกทดสอบ ก","email":"a@example.com","phone":"0800000010"},
 {"row_no":2,"name":"สมาชิกใหม่ ทดสอบ","phone":"0800000002"},
 {"row_no":3,"name":"สมาชิกทดสอบ ก","phone":"0800000001","email":"b@example.com"},
 {"row_no":4,"name":"","phone":"bad"},
 {"row_no":5,"name":"สมาชิกใหม่ ทดสอบ","phone":"0800000002","email":"new@example.com"},
 {"row_no":7,"name":"สมาชิกทดสอบ ข","phone":"0800000003"}
 ]');
 r:=public.consumer_import_check(bat,gen_random_uuid());
 perform tests.assert_eq(r->>'total','6','all rows');
 perform tests.assert_eq(r->>'new','2','new rows');
 perform tests.assert_eq(r->>'update','1','update by phone');
 perform tests.assert_eq(r->>'review','1','conflicting keys');
 perform tests.assert_eq(r->>'invalid','1','invalid');
 perform tests.assert_eq(r->>'duplicate_in_file','1','file duplicate');
 perform tests.assert_throws(format('select public.consumer_import_commit(%L,gen_random_uuid())',bat),'CONSUMER_REVIEW_PENDING');
 perform public.consumer_import_decide(bat,3,'merge',ca,gen_random_uuid());
 r:=public.consumer_import_commit(bat,retry);
 r2:=public.consumer_import_commit(bat,retry);
 perform tests.assert_eq(r,r2,'commit retry');
 perform tests.assert_throws(format('select public.consumer_import_add_rows(%L,''[]'',gen_random_uuid())',bat),'CONSUMER_BATCH_CLOSED');
 r:=public.consumer_get(ca);
 perform tests.assert_eq(r->'member'->>'phone','08x-xxx-0001','masked get');
 perform tests.assert(r->'member'->>'full_name'<>'สมาชิกทดสอบ ก','name masked');
 perform tests.assert_eq(public.consumer_reveal(ca,'ตรวจสอบข้อมูลทดสอบ')->'member'->>'full_name','สมาชิกทดสอบ ก','reveal reason');
 perform tests.assert_throws(format('select public.consumer_reveal(%L,''xx'')',ca),'VALIDATION_FAILED');
 perform public.consumer_search(a,'0800000001');
 r:=public.consumer_export(a,null,null,current_date-1,current_date+1,'ส่งรายงานทดสอบ');
 perform tests.assert_eq(jsonb_array_length(r->'members'),4,'active export count');
 r:=public.consumer_report(a,current_date-1,current_date+1);
 perform tests.assert_eq(r->'summary'->>'active','4','known total');
 perform tests.assert_eq(r->'summary'->>'with_phone','3','phone count');
 perform tests.assert_eq(r->'summary'->>'multi_channel','1','journey across key-in/website');
 perform tests.assert_eq(r->'campaigns'->0->>'received','6','campaign received');
 perform tests.assert_eq(r->'campaigns'->0->>'duplicates','2','review and file duplicates');
 perform tests.logout();
 perform tests.assert((select full_name='สมาชิกทดสอบ ก' from public.consumers where id=ca),'retain name');
 perform tests.assert((select count(*)=1 from public.consumer_changes where consumer_id=ca and field='phone' and old_value='0800000001' and new_value='0800000010'),'history old/new');
 perform tests.assert((select bool_and(raw_name is null and raw_phone is null and raw_email is null) from public.consumer_import_rows where batch_id=bat),'clear raw at commit');
 perform tests.assert((select 'similar_name'=any(issues) from public.consumer_import_rows where batch_id=bat and row_no=7),'similar name warning');
 perform tests.assert((select count(*)=1 from public.consumers where id=cb and email='a@example.com'),'brand B untouched');
 perform tests.assert((select count(distinct action)=4 from public.consumer_access_log where customer_id=a and user_id=st),'search/view/reveal/export logs');
 perform tests.assert((select bool_and(new_data=jsonb_build_object('customer_id',a,'redacted',true)) from public.audit_log where table_name='consumers' and record_id=ca::text),'audit excludes PII');
 perform tests.login_as(cu);
 perform tests.assert_eq(jsonb_array_length(public.consumer_search(null)->'rows'),4,'portal own brand reads');
 perform tests.assert_throws(format('select public.consumer_search(%L)',b),'FORBIDDEN');
 perform tests.assert_throws(format('select public.consumer_get(%L)',cb),'FORBIDDEN');
 perform tests.assert_throws(format('select public.consumer_import_start(%L,''online'',''website'',null,null,null,gen_random_uuid())',a),'FORBIDDEN');
 perform tests.assert_throws(format('select public.consumer_erase(%L,''คำขอทดสอบ'',gen_random_uuid())',ca),'FORBIDDEN');
 perform tests.assert_throws(format('select public.consumer_access_logs(%L)',a),'FORBIDDEN');
 perform tests.assert_eq(jsonb_array_length(public.consumer_export(null,null,null,current_date-1,current_date+1,'รายงานแบรนด์ทดสอบ')->'members'),4,'portal export own brand');
 perform tests.logout(); perform tests.login_as(dem);
 perform tests.assert_eq(jsonb_array_length(public.consumer_search(a)->'rows'),4,'demo masked read');
 perform tests.assert_throws(format('select public.consumer_reveal(%L,''ตรวจสอบทดสอบ'')',ca),'DEMO_READ_ONLY');
 perform tests.assert_throws(format('select public.consumer_import_start(%L,''online'',''website'',null,null,null,gen_random_uuid())',a),'DEMO_READ_ONLY');
 perform tests.assert_throws(format('select public.consumer_export(%L,null,null,current_date-1,current_date+1,''รายงานทดสอบ'',true)',a),'DEMO_READ_ONLY');
 perform tests.logout();
 perform tests.assert((select count(*)=0 from public.consumer_access_log where user_id=dem),'demo logging no-op');
 perform tests.assert_throws(format('delete from public.consumer_access_log where customer_id=%L',a),'IMMUTABLE_RECORD');
 perform tests.assert_throws(format('update public.consumer_access_log set reason=''changed'' where customer_id=%L',a),'IMMUTABLE_RECORD');
 perform tests.login_as(st);
 pair:=(public.consumer_upsert(a,null,'สมาชิกทดสอบ ข','0800000099',null,'{}','สร้างข้อมูลทดสอบ',gen_random_uuid())->>'id')::uuid;
 perform tests.assert(jsonb_array_length(public.consumer_duplicate_candidates(a))>=1,'name-only duplicate suggestions');
 perform public.consumer_merge(pair,ce,'รวมรายการทดสอบ',gen_random_uuid());
 perform tests.assert_eq(public.consumer_reveal(pair,'ตรวจรายการทดสอบ')->'member'->>'email','b@example.com','merge fills blanks');
 perform public.consumer_erase(pair,'คำขอเจ้าของข้อมูลทดสอบ',gen_random_uuid());
 perform tests.assert_throws(format('select public.consumer_purge_customer(%L,''wrong'',''สิ้นสุดสัญญาทดสอบ'',gen_random_uuid())',a),'FORBIDDEN');
 perform tests.logout();
 perform tests.assert((select bool_and(old_value is null and new_value is null and reason is null) from public.consumer_changes where consumer_id in(pair,ce)),'erase history values');
 perform tests.assert((select bool_and(full_name is null and phone is null and email is null) from public.consumers where id in(pair,ce)),'erase merged identities');
 perform tests.login_as(ad,'aal2');
 perform tests.assert_throws(format('select public.consumer_purge_customer(%L,''wrong'',''สิ้นสุดสัญญาทดสอบ'',gen_random_uuid())',a),'CONSUMER_CONFIRM_REQUIRED');
 perform tests.logout(); select code into brand_code from public.customers where id=a;
 perform tests.login_as(ad,'aal2');
 perform public.consumer_purge_customer(a,brand_code,'สิ้นสุดสัญญาทดสอบ',gen_random_uuid());
 perform tests.logout();
 perform tests.assert((select bool_and(full_name is null and phone is null and email is null) from public.consumers where customer_id=a),'purge all PII');
 perform tests.assert((select bool_and(name is null and phone is null and email is null) from public.consumer_import_rows where customer_id=a),'purge staging');
 select count(*) into n from public.consumer_access_log where customer_id=a;
 perform tests.assert(n>0,'purge preserves access history');
end $$;
