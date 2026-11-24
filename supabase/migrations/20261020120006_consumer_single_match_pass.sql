-- One staging update per check, with an indexed similarity probe only for genuinely new rows.
-- Load pg_trgm's USERSET configuration before defining a function-local setting.
select extensions.similarity('fixture','fixture');
create function private.consumer_similar_name(p_customer uuid,p_name text) returns boolean
language sql stable security definer set search_path='' set pg_trgm.similarity_threshold='0.8' set enable_seqscan=off as $$
 select exists(select 1 from public.consumers c where c.customer_id=p_customer and c.merged_into is null and c.erased_at is null
  and c.full_name operator(extensions.%) p_name and extensions.similarity(c.full_name,p_name)>=0.8)
$$;
revoke all on function private.consumer_similar_name(uuid,text) from public,anon,authenticated;
create or replace function private.consumer_check_rows(p_id uuid) returns void
language plpgsql security definer set search_path='' as $$
declare b public.consumer_import_batches; n integer;
begin
 b:=private.consumer_batch(p_id);
 if b.status not in ('checking','ready') then perform private.raise_error('CONSUMER_BATCH_CLOSED','batch'); end if;
 with cleaned as materialized (
  select r.*,private.consumer_clean(raw_name,raw_phone,raw_email) j from public.consumer_import_rows r where batch_id=p_id
 ), normalized as materialized (
  select row_no,j->>'name' name,j->>'phone' phone,j->>'email' email,(j->>'valid')::boolean valid,
   array(select jsonb_array_elements_text(j->'issues')) issues,candidate_ids,decision,decision_consumer_id from cleaned
 ), roots as materialized (
  select *,least(row_no,
   case when phone is not null then min(row_no) filter(where valid) over(partition by phone) else row_no end,
   case when email is not null then min(row_no) filter(where valid) over(partition by email) else row_no end) first_no
  from normalized
 ), matched as materialized (
  select r.*,coalesce(ph.id,em.id) target,
   case when not valid then 'invalid' when first_no<row_no then 'duplicate_in_file'
    when ph.id is not null and em.id is not null and ph.id<>em.id then 'review'
    when coalesce(ph.id,em.id) is not null and extensions.similarity(r.name,coalesce(ph.full_name,em.full_name))<0.3 then 'review'
    when coalesce(ph.id,em.id) is not null then 'update' else 'new' end classification,
   array(select distinct x from unnest(array[ph.id,em.id]) x where x is not null order by x) candidates
  from roots r
  left join public.consumers ph on r.valid and r.first_no=r.row_no and ph.customer_id=b.customer_id and ph.phone=r.phone and ph.merged_into is null and ph.erased_at is null
  left join public.consumers em on r.valid and r.first_no=r.row_no and em.customer_id=b.customer_id and em.email=r.email and em.merged_into is null and em.erased_at is null
 ) update public.consumer_import_rows r set name=x.name,phone=x.phone,email=x.email,
  issues=x.issues||case when x.classification='new' and private.consumer_similar_name(b.customer_id,x.name) then array['similar_name'] else '{}'::text[] end,
  match=x.classification,duplicate_of=case when x.valid then nullif(x.first_no,x.row_no) end,matched_consumer_id=x.target,candidate_ids=x.candidates,
  decision=case when r.candidate_ids is distinct from x.candidates then 'auto' else r.decision end,
  decision_consumer_id=case when r.candidate_ids is distinct from x.candidates then null else r.decision_consumer_id end
 from matched x where r.batch_id=p_id and r.row_no=x.row_no;
 loop
  update public.consumer_import_rows r set duplicate_of=p.duplicate_of from public.consumer_import_rows p
  where r.batch_id=p_id and p.batch_id=p_id and r.duplicate_of=p.row_no and p.duplicate_of is not null;
  get diagnostics n=row_count; exit when n=0;
 end loop;
 update public.consumer_import_batches set status='ready',
  rows_total=(select count(*) from public.consumer_import_rows where batch_id=p_id),
  rows_new=(select count(*) from public.consumer_import_rows where batch_id=p_id and match='new'),
  rows_update=(select count(*) from public.consumer_import_rows where batch_id=p_id and match='update'),
  rows_review=(select count(*) from public.consumer_import_rows where batch_id=p_id and match='review'),
  rows_invalid=(select count(*) from public.consumer_import_rows where batch_id=p_id and match='invalid'),
  rows_duplicate_in_file=(select count(*) from public.consumer_import_rows where batch_id=p_id and match='duplicate_in_file'),
  rows_skipped=(select count(*) from public.consumer_import_rows where batch_id=p_id and decision='skip') where id=p_id;
end $$;

