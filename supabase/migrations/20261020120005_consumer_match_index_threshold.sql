-- Apply the exact 0.8 similarity threshold during GIN candidate lookup; clean each row once.
create or replace function private.consumer_check_rows(p_id uuid) returns void
language plpgsql security definer set search_path='' set pg_trgm.similarity_threshold='0.8' as $$
declare b public.consumer_import_batches; n integer;
begin
 b:=private.consumer_batch(p_id);
 if b.status not in ('checking','ready') then perform private.raise_error('CONSUMER_BATCH_CLOSED','batch'); end if;
 with cleaned as materialized (select row_no,private.consumer_clean(raw_name,raw_phone,raw_email) j from public.consumer_import_rows where batch_id=p_id)
 update public.consumer_import_rows r set
  name=x.j->>'name',phone=x.j->>'phone',email=x.j->>'email',
  issues=array(select jsonb_array_elements_text(x.j->'issues')),
  match=case when (x.j->>'valid')::boolean then 'new' else 'invalid' end,
  duplicate_of=null
 from cleaned x
 where r.batch_id=p_id and r.row_no=x.row_no;
 -- Earliest VALID row by either key. Pointer jumping resolves chains in logarithmic rounds;
 -- no quadratic self-join of all rows sharing a key is materialised.
 with roots as (
  select row_no,least(row_no,
   case when phone is not null then min(row_no) over(partition by phone) else row_no end,
   case when email is not null then min(row_no) over(partition by email) else row_no end) first_no
  from public.consumer_import_rows where batch_id=p_id and match<>'invalid'
 ) update public.consumer_import_rows r set duplicate_of=nullif(x.first_no,r.row_no),
   match=case when x.first_no<r.row_no then 'duplicate_in_file' else 'new' end
 from roots x where r.batch_id=p_id and r.row_no=x.row_no;
 loop
  update public.consumer_import_rows r set duplicate_of=p.duplicate_of
  from public.consumer_import_rows p where r.batch_id=p_id and p.batch_id=p_id
   and r.duplicate_of=p.row_no and p.duplicate_of is not null;
  get diagnostics n=row_count; exit when n=0;
 end loop;
 with matched as (
  select r.row_no,ph.id ph_id,em.id em_id,coalesce(ph.id,em.id) target,
   case when ph.id is not null and em.id is not null and ph.id<>em.id then 'review'
    when coalesce(ph.id,em.id) is not null and extensions.similarity(r.name,coalesce(ph.full_name,em.full_name))<0.3 then 'review'
    when coalesce(ph.id,em.id) is not null then 'update' else 'new' end classification,
   array(select distinct x from unnest(array[ph.id,em.id]) x where x is not null order by x) candidates
  from public.consumer_import_rows r
  left join public.consumers ph on ph.customer_id=b.customer_id and ph.phone=r.phone and ph.merged_into is null and ph.erased_at is null
  left join public.consumers em on em.customer_id=b.customer_id and em.email=r.email and em.merged_into is null and em.erased_at is null
  where r.batch_id=p_id and r.match='new'
 ) update public.consumer_import_rows r set match=x.classification,matched_consumer_id=x.target,
  decision=case when r.candidate_ids is distinct from x.candidates then 'auto' else r.decision end,
  decision_consumer_id=case when r.candidate_ids is distinct from x.candidates then null else r.decision_consumer_id end,
  candidate_ids=x.candidates
 from matched x where r.batch_id=p_id and r.row_no=x.row_no;
 update public.consumer_import_rows r set issues=array_append(r.issues,'similar_name')
 where r.batch_id=p_id and r.match='new' and exists(
  select 1 from public.consumers c where c.customer_id=b.customer_id and c.merged_into is null and c.erased_at is null
   and c.full_name operator(extensions.%) r.name and extensions.similarity(c.full_name,r.name)>=0.8);
 update public.consumer_import_batches set status='ready',
  rows_total=(select count(*) from public.consumer_import_rows where batch_id=p_id),
  rows_new=(select count(*) from public.consumer_import_rows where batch_id=p_id and match='new'),
  rows_update=(select count(*) from public.consumer_import_rows where batch_id=p_id and match='update'),
  rows_review=(select count(*) from public.consumer_import_rows where batch_id=p_id and match='review'),
  rows_invalid=(select count(*) from public.consumer_import_rows where batch_id=p_id and match='invalid'),
  rows_duplicate_in_file=(select count(*) from public.consumer_import_rows where batch_id=p_id and match='duplicate_in_file'),
  rows_skipped=(select count(*) from public.consumer_import_rows where batch_id=p_id and decision='skip') where id=p_id;
end $$;

