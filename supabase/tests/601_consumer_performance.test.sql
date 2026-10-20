-- Generated fixtures are rolled back, including audit rows, counters and idempotency keys.
update public.app_settings set value='true' where key='feature_consumers';
create temporary table consumer_perf_fixture as select tests.make_customer() customer_id,tests.create_user('staff') user_id;
update public.profiles set consumer_access=true where id=(select user_id from consumer_perf_fixture);
-- Bound fixture setup statements without changing the 145,000-row workload or the 15s check bound.
create function tests.seed_consumer_perf(lo integer,hi integer) returns void language sql as $$
insert into public.consumers(customer_id,member_no,full_name,phone,email,first_channel_type,first_channel)
select f.customer_id,'M-'||lpad(i::text,6,'0'),md5(i::text),'080'||lpad(i::text,7,'0'),null,'online','website'
from consumer_perf_fixture f cross join generate_series(lo,hi) i;
$$;
select tests.seed_consumer_perf(1,5000);
select tests.seed_consumer_perf(5001,10000);
select tests.seed_consumer_perf(10001,15000);
select tests.seed_consumer_perf(15001,20000);
select tests.seed_consumer_perf(20001,25000);
select tests.seed_consumer_perf(25001,30000);
select tests.seed_consumer_perf(30001,35000);
select tests.seed_consumer_perf(35001,40000);
select tests.seed_consumer_perf(40001,45000);
select tests.seed_consumer_perf(45001,50000);
select tests.seed_consumer_perf(50001,55000);
select tests.seed_consumer_perf(55001,60000);
select tests.seed_consumer_perf(60001,65000);
select tests.seed_consumer_perf(65001,70000);
select tests.seed_consumer_perf(70001,75000);
select tests.seed_consumer_perf(75001,80000);
select tests.seed_consumer_perf(80001,85000);
select tests.seed_consumer_perf(85001,90000);
select tests.seed_consumer_perf(90001,95000);
select tests.seed_consumer_perf(95001,100000);
select tests.seed_consumer_perf(100001,105000);
select tests.seed_consumer_perf(105001,110000);
select tests.seed_consumer_perf(110001,115000);
select tests.seed_consumer_perf(115001,120000);
select tests.seed_consumer_perf(120001,125000);
select tests.seed_consumer_perf(125001,130000);
select tests.seed_consumer_perf(130001,135000);
select tests.seed_consumer_perf(135001,140000);
select tests.seed_consumer_perf(140001,145000);
analyze public.consumers;
create temporary table consumer_perf_batch as
select (public.consumer_import_start(f.customer_id,'online','website',null,'generated-perf.csv',null,gen_random_uuid())->>'id')::uuid id
from consumer_perf_fixture f where set_config('request.jwt.claims',json_build_object('sub',f.user_id,'role','authenticated','aal','aal1')::text,true) is not null;
insert into public.consumer_import_rows(batch_id,customer_id,row_no,raw_name,raw_phone)
select b.id,f.customer_id,i,md5((case when i<=18000 then i else i+200000 end)::text),
 '080'||lpad((case when i<=18000 then i else i+200000 end)::text,7,'0')
from consumer_perf_batch b cross join consumer_perf_fixture f cross join generate_series(1,20000) i;
-- Add timing-only notices to this transaction's function copy. No query or predicate changes.
do $$ declare f text; marker text; begin
 f:=pg_get_functiondef('private.consumer_check_rows(uuid)'::regprocedure);
 f:=replace(f,'declare b public.consumer_import_batches; n integer;',
  'declare b public.consumer_import_batches; n integer; perf timestamptz:=clock_timestamp();');
 foreach marker in array array[' -- Earliest VALID row',' with matched as (',' update public.consumer_import_rows r set issues=',' update public.consumer_import_batches set status='] loop
  f:=replace(f,marker,format(E' raise notice ''TIMING consumer stage: %% ms'',extract(epoch from clock_timestamp()-perf)*1000; perf:=clock_timestamp();\n%s',marker));
 end loop;
 execute f;
end $$;
do $$ declare b uuid; plan jsonb; ms numeric; r public.consumer_import_batches; begin
 select id into b from consumer_perf_batch;
 execute format('explain (analyze,buffers,format json) select public.consumer_import_check(%L,gen_random_uuid())',b) into plan;
 ms:=(plan->0->>'Execution Time')::numeric;
 raise notice 'TIMING consumer check 20,000 rows / 145,000 consumers: % ms (bound 15,000 ms)',ms;
 perform tests.assert(ms<15000,'20k indexed matching must finish below 15 seconds');
 select * into r from public.consumer_import_batches where id=b;
 perform tests.assert_eq(r.rows_total,20000,'perf all rows');
 perform tests.assert_eq(r.rows_update,18000,'perf indexed matches');
 perform tests.assert_eq(r.rows_new,2000,'perf new rows');
end $$;
