-- All writes serialize per brand. Matching uses indexed joins, not a consumer-table scan per row.
create function private.consumer_batch(p_id uuid) returns public.consumer_import_batches
language plpgsql security definer set search_path='' as $$
declare b public.consumer_import_batches;
begin
 if not private.can_access_consumers() then perform private.raise_error('FORBIDDEN','consumer processing'); end if;
 select * into b from public.consumer_import_batches where id=p_id;
 if not found then perform private.raise_error('NOT_FOUND','batch'); end if;
 perform private.consumer_scope(b.customer_id,true);
 perform pg_advisory_xact_lock(hashtextextended('consumers:'||b.customer_id,0));
 select * into b from public.consumer_import_batches where id=p_id for update;
 return b;
end $$;

create function private.consumer_check_rows(p_id uuid) returns void
language plpgsql security definer set search_path='' as $$
declare b public.consumer_import_batches; n integer;
begin
 b:=private.consumer_batch(p_id);
 if b.status not in ('checking','ready') then perform private.raise_error('CONSUMER_BATCH_CLOSED','batch'); end if;
 update public.consumer_import_rows r set
  name=x.j->>'name',phone=x.j->>'phone',email=x.j->>'email',
  issues=array(select jsonb_array_elements_text(x.j->'issues')),
  match=case when (x.j->>'valid')::boolean then 'new' else 'invalid' end,
  duplicate_of=null
 from (select row_no,private.consumer_clean(raw_name,raw_phone,raw_email) j from public.consumer_import_rows where batch_id=p_id) x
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

create function private.consumer_save(p_customer uuid,p_id uuid,p_data jsonb,p_batch uuid,p_type text,p_channel text,p_tag uuid,p_at timestamptz,p_result text,p_reason text,p_fill boolean default false,p_edit boolean default false) returns uuid
language plpgsql security definer set search_path='' as $$
declare c public.consumers; v_id uuid:=p_id; n text; p text; e text; f text; old_j jsonb; new_j jsonb; changed text[]:='{}'; other_no text;
begin
 perform private.consumer_scope(p_customer,true);
 if v_id is not null then
  select * into c from public.consumers where id=v_id and customer_id=p_customer and merged_into is null and erased_at is null for update;
  if not found then perform private.raise_error('NOT_FOUND','active member'); end if;
 end if;
 n:=case when p_edit then p_data->>'name' else coalesce(c.full_name,p_data->>'name') end;
 p:=case when p_fill then coalesce(c.phone,p_data->>'phone') else coalesce(p_data->>'phone',c.phone) end;
 e:=case when p_fill then coalesce(c.email,p_data->>'email') else coalesce(p_data->>'email',c.email) end;
 select member_no into other_no from public.consumers where customer_id=p_customer and merged_into is null and erased_at is null
  and id is distinct from v_id and ((p is not null and phone=p) or (e is not null and email=e)) limit 1;
 if found then perform private.raise_error('CONSUMER_DUPLICATE',other_no); end if;
 old_j:=jsonb_build_object('full_name',c.full_name,'phone',c.phone,'email',c.email);
 new_j:=jsonb_build_object('full_name',n,'phone',p,'email',e);
 if v_id is null then
  insert into public.consumers(customer_id,member_no,full_name,phone,email,created_batch_id,created_at,updated_at,first_channel_type,first_channel,first_tag_id)
  values(p_customer,private.consumer_next_member(p_customer),n,p,e,p_batch,p_at,p_at,p_type,p_channel,p_tag) returning id into v_id;
 else
  update public.consumers set full_name=n,phone=p,email=e,updated_at=greatest(updated_at,p_at) where id=v_id;
 end if;
 foreach f in array array['full_name','phone','email'] loop
  if old_j->f is distinct from new_j->f then
   changed:=array_append(changed,f);
   insert into public.consumer_changes(consumer_id,customer_id,field,old_value,new_value,batch_id,reason)
   values(v_id,p_customer,f,old_j->>f,new_j->>f,p_batch,p_reason);
  end if;
 end loop;
 if p_tag is not null then insert into public.consumer_tag_links(consumer_id,tag_id,customer_id,batch_id,tagged_at)
  values(v_id,p_tag,p_customer,p_batch,p_at) on conflict do nothing; end if;
 insert into public.consumer_touches(consumer_id,customer_id,batch_id,channel_type,channel,tag_id,occurred_at,result,changed_fields)
 values(v_id,p_customer,p_batch,p_type,p_channel,p_tag,p_at,p_result,changed);
 return v_id;
end $$;

create function public.consumer_tag_save(p_customer_id uuid,p_id uuid,p_name text,p_kind text,p_starts_on date,p_ends_on date,p_idempotency_key uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
declare c uuid; r jsonb; v uuid:=p_id;
begin
 c:=private.consumer_scope(p_customer_id,true);
 r:=private.idem_begin(p_idempotency_key,'consumer_tag_save',jsonb_build_object('customer',c,'id',v,'name',p_name,'kind',p_kind,'from',p_starts_on,'to',p_ends_on)); if r is not null then return r; end if;
 if p_name is null or char_length(btrim(p_name)) not between 1 and 100 or p_kind is null or p_kind not in ('ces','online_campaign','offline_activation','other') or p_ends_on<p_starts_on then perform private.raise_error('VALIDATION_FAILED','campaign'); end if;
 if v is null then insert into public.consumer_tags(customer_id,name,kind,starts_on,ends_on) values(c,btrim(p_name),p_kind,p_starts_on,p_ends_on) returning id into v;
 else update public.consumer_tags set name=btrim(p_name),kind=p_kind,starts_on=p_starts_on,ends_on=p_ends_on where id=v and customer_id=c;
  if not found then perform private.raise_error('NOT_FOUND','campaign'); end if; end if;
 r:=jsonb_build_object('id',v); perform private.idem_finish(p_idempotency_key,r); return r;
exception when unique_violation then perform private.raise_error('VALIDATION_FAILED','campaign name exists');
end $$;

create function public.consumer_import_start(p_customer_id uuid,p_channel_type text,p_channel text,p_source_note text,p_file_name text,p_tag_id uuid,p_idempotency_key uuid,p_occurred_at timestamptz default null) returns jsonb
language plpgsql security definer set search_path='' as $$
declare c uuid; r jsonb; v uuid; no text;
begin
 c:=private.consumer_scope(p_customer_id,true);
 r:=private.idem_begin(p_idempotency_key,'consumer_import_start',jsonb_build_object('customer',c,'type',p_channel_type,'channel',p_channel,'note',p_source_note,'file',p_file_name,'tag',p_tag_id,'at',p_occurred_at)); if r is not null then return r; end if;
 perform private.consumer_channel(p_channel_type,p_channel);
 if char_length(p_source_note)>200 or char_length(p_file_name)>200 or p_occurred_at>now() or
  (p_tag_id is not null and not exists(select 1 from public.consumer_tags where id=p_tag_id and customer_id=c)) then perform private.raise_error('VALIDATION_FAILED','batch metadata'); end if;
 no:=private.next_document_no('CI');
 insert into public.consumer_import_batches(batch_no,customer_id,channel_type,channel,source_note,file_name,tag_id,occurred_at)
 values(no,c,p_channel_type,p_channel,nullif(btrim(p_source_note),''),p_file_name,p_tag_id,coalesce(p_occurred_at,now())) returning id into v;
 r:=jsonb_build_object('id',v,'batch_no',no); perform private.idem_finish(p_idempotency_key,r); return r;
end $$;
create function public.consumer_import_add_rows(p_batch_id uuid,p_rows jsonb,p_idempotency_key uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
declare b public.consumer_import_batches; r jsonb;
begin
 b:=private.consumer_batch(p_batch_id);
 r:=private.idem_begin(p_idempotency_key,'consumer_import_add_rows',jsonb_build_object('batch',p_batch_id,'rows',p_rows)); if r is not null then return r; end if;
 if b.status<>'checking' then perform private.raise_error('CONSUMER_BATCH_CLOSED','batch'); end if;
 if jsonb_typeof(p_rows) is distinct from 'array' or jsonb_array_length(p_rows) not between 1 and 2000 then perform private.raise_error('VALIDATION_FAILED','chunk size'); end if;
 if exists(select 1 from jsonb_array_elements(p_rows) x where jsonb_typeof(x) <> 'object' or (x->>'row_no') is null or (x->>'row_no') !~ '^[0-9]{1,5}$'
  or length(x->>'name')>2000 or length(x->>'phone')>200 or length(x->>'email')>500) then perform private.raise_error('VALIDATION_FAILED','row shape'); end if;
 insert into public.consumer_import_rows(batch_id,customer_id,row_no,raw_name,raw_phone,raw_email)
 select p_batch_id,b.customer_id,(x->>'row_no')::integer,x->>'name',x->>'phone',x->>'email' from jsonb_array_elements(p_rows) x;
 r:=jsonb_build_object('added',jsonb_array_length(p_rows)); perform private.idem_finish(p_idempotency_key,r); return r;
exception when unique_violation or check_violation then perform private.raise_error('VALIDATION_FAILED','row number');
end $$;
create function public.consumer_import_check(p_batch_id uuid,p_idempotency_key uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
declare b public.consumer_import_batches; r jsonb;
begin
 b:=private.consumer_batch(p_batch_id);
 r:=private.idem_begin(p_idempotency_key,'consumer_import_check',jsonb_build_object('batch',p_batch_id)); if r is not null then return r; end if;
 perform private.consumer_check_rows(p_batch_id);
 select jsonb_build_object('id',id,'new',rows_new,'update',rows_update,'review',rows_review,'invalid',rows_invalid,'duplicate_in_file',rows_duplicate_in_file,'total',rows_total) into r from public.consumer_import_batches where id=p_batch_id;
 perform private.idem_finish(p_idempotency_key,r); return r;
end $$;
create function public.consumer_import_decide(p_batch_id uuid,p_row_no integer,p_decision text,p_consumer_id uuid,p_idempotency_key uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
declare b public.consumer_import_batches; r jsonb;
begin
 b:=private.consumer_batch(p_batch_id);
 r:=private.idem_begin(p_idempotency_key,'consumer_import_decide',jsonb_build_object('batch',p_batch_id,'row',p_row_no,'decision',p_decision,'consumer',p_consumer_id)); if r is not null then return r; end if;
 if b.status<>'ready' then perform private.raise_error('CONSUMER_BATCH_CLOSED','batch'); end if;
 if p_decision is null or p_decision not in ('create_new','merge','skip') or (p_decision='merge' and not exists(select 1 from public.consumers where id=p_consumer_id and customer_id=b.customer_id and merged_into is null and erased_at is null)) then perform private.raise_error('VALIDATION_FAILED','decision'); end if;
 update public.consumer_import_rows set decision=p_decision,decision_consumer_id=case when p_decision='merge' then p_consumer_id end where batch_id=p_batch_id and row_no=p_row_no and match='review';
 if not found then perform private.raise_error('NOT_FOUND','review row'); end if;
 r:=jsonb_build_object('row_no',p_row_no,'decision',p_decision); perform private.idem_finish(p_idempotency_key,r); return r;
end $$;
create function public.consumer_import_commit(p_batch_id uuid,p_idempotency_key uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
declare b public.consumer_import_batches; r jsonb; x record; target uuid; data jsonb; v_phone text; v_email text; root_id uuid;
begin
 b:=private.consumer_batch(p_batch_id);
 r:=private.idem_begin(p_idempotency_key,'consumer_import_commit',jsonb_build_object('batch',p_batch_id)); if r is not null then return r; end if;
 if b.status<>'ready' then perform private.raise_error('CONSUMER_BATCH_CLOSED','batch'); end if;
 -- Refresh matches under the same per-brand lock as all writes. A stale preview cannot create
 -- a duplicate or silently use an obsolete decision after somebody else imported the person.
 perform private.consumer_check_rows(p_batch_id);
 if exists(select 1 from public.consumer_import_rows where batch_id=p_batch_id and match='review' and decision='auto') then perform private.raise_error('CONSUMER_REVIEW_PENDING','review required'); end if;
 for x in select * from public.consumer_import_rows where batch_id=p_batch_id and match not in ('invalid','duplicate_in_file') and decision<>'skip' order by row_no loop
  target:=case when x.match='update' then x.matched_consumer_id when x.decision='merge' then x.decision_consumer_id end;
  v_phone:=x.phone; v_email:=x.email;
  if x.match='review' and x.decision='create_new' then
   if exists(select 1 from public.consumers where customer_id=b.customer_id and merged_into is null and phone=v_phone) then v_phone:=null; end if;
   if exists(select 1 from public.consumers where customer_id=b.customer_id and merged_into is null and email=v_email) then v_email:=null; end if;
   if v_phone is null and v_email is null then perform private.raise_error('CONSUMER_DUPLICATE','review needs a unique contact or merge/skip'); end if;
  end if;
  if x.decision='merge' then
   -- Resolving an incoming row must not steal a key from a different existing member.
   -- Merging two existing identities is a separate, explicit consumer_merge operation.
   if exists(select 1 from public.consumers where customer_id=b.customer_id and merged_into is null and id<>target and phone=v_phone) then v_phone:=null; end if;
   if exists(select 1 from public.consumers where customer_id=b.customer_id and merged_into is null and id<>target and email=v_email) then v_email:=null; end if;
  end if;
  data:=jsonb_build_object('name',x.name,'phone',v_phone,'email',v_email);
  target:=private.consumer_save(b.customer_id,target,data,p_batch_id,b.channel_type,b.channel,b.tag_id,b.occurred_at,
   case when x.decision='merge' then 'review_merge' when target is null then 'new' when exists(select 1 from public.consumers where id=target and phone=x.phone) then 'matched_phone' else 'matched_email' end,'import');
  update public.consumer_import_rows set result_consumer_id=target where batch_id=p_batch_id and row_no=x.row_no;
 end loop;
 -- A duplicate attaches to the earliest valid row's result, fills blanks only and never
 -- overwrites a contact chosen by that row. Skipping its root skips the duplicate too.
 for x in select * from public.consumer_import_rows where batch_id=p_batch_id and match='duplicate_in_file' order by row_no loop
  select result_consumer_id into root_id from public.consumer_import_rows where batch_id=p_batch_id and row_no=x.duplicate_of;
  if root_id is not null then
   data:=jsonb_build_object('name',x.name,'phone',x.phone,'email',x.email);
   target:=private.consumer_save(b.customer_id,root_id,data,p_batch_id,b.channel_type,b.channel,b.tag_id,b.occurred_at,
    case when x.phone is not null then 'matched_phone' else 'matched_email' end,'duplicate in file',true);
   update public.consumer_import_rows set result_consumer_id=target where batch_id=p_batch_id and row_no=x.row_no;
  end if;
 end loop;
 update public.consumer_import_rows set raw_name=null,raw_phone=null,raw_email=null where batch_id=p_batch_id;
 update public.consumer_import_batches set status='committed',committed_at=now(),committed_by=auth.uid(),
  rows_new=(select count(*) from public.consumer_import_rows where batch_id=p_batch_id and (match='new' or decision='create_new') and result_consumer_id is not null),
  rows_skipped=(select count(*) from public.consumer_import_rows where batch_id=p_batch_id and match<>'invalid' and result_consumer_id is null)
 where id=p_batch_id;
 r:=jsonb_build_object('id',p_batch_id,'status','committed'); perform private.idem_finish(p_idempotency_key,r); return r;
end $$;
create function public.consumer_import_discard(p_batch_id uuid,p_idempotency_key uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
declare b public.consumer_import_batches; r jsonb;
begin
 b:=private.consumer_batch(p_batch_id);
 r:=private.idem_begin(p_idempotency_key,'consumer_import_discard',jsonb_build_object('batch',p_batch_id)); if r is not null then return r; end if;
 if b.status not in ('checking','ready') then perform private.raise_error('CONSUMER_BATCH_CLOSED','batch'); end if;
 update public.consumer_import_rows set raw_name=null,raw_phone=null,raw_email=null where batch_id=p_batch_id;
 update public.consumer_import_batches set status='discarded' where id=p_batch_id;
 r:=jsonb_build_object('id',p_batch_id,'status','discarded'); perform private.idem_finish(p_idempotency_key,r); return r;
end $$;
create function public.consumer_upsert(p_customer_id uuid,p_consumer_id uuid,p_full_name text,p_phone text,p_email text,p_tag_ids uuid[],p_reason text,p_idempotency_key uuid,p_channel_type text default 'offline',p_channel text default 'key_in') returns jsonb
language plpgsql security definer set search_path='' as $$
declare c uuid; r jsonb; d jsonb; v uuid; t uuid; reason text;
begin
 c:=private.consumer_scope(p_customer_id,true);
 r:=private.idem_begin(p_idempotency_key,'consumer_upsert',jsonb_build_object('customer',c,'id',p_consumer_id,'name',p_full_name,'phone',p_phone,'email',p_email,'tags',p_tag_ids,'reason',p_reason,'type',p_channel_type,'channel',p_channel)); if r is not null then return r; end if;
 reason:=private.consumer_reason(p_reason); perform private.consumer_channel(p_channel_type,p_channel);
 if coalesce(cardinality(p_tag_ids),0)>50 or exists(select 1 from unnest(p_tag_ids) t where not exists(select 1 from public.consumer_tags where id=t and customer_id=c)) then perform private.raise_error('VALIDATION_FAILED','tags'); end if;
 d:=private.consumer_clean(p_full_name,p_phone,p_email);
 if not (d->>'valid')::boolean then perform private.raise_error('VALIDATION_FAILED','member fields'); end if;
 perform pg_advisory_xact_lock(hashtextextended('consumers:'||c,0));
 v:=private.consumer_save(c,p_consumer_id,d,null,p_channel_type,p_channel,p_tag_ids[1],now(),case when p_consumer_id is null then 'key_in' else 'edit' end,reason,false,true);
 foreach t in array coalesce(p_tag_ids,'{}') loop insert into public.consumer_tag_links(consumer_id,tag_id,customer_id) values(v,t,c) on conflict do nothing; end loop;
 r:=jsonb_build_object('id',v,'member_no',(select member_no from public.consumers where id=v)); perform private.idem_finish(p_idempotency_key,r); return r;
end $$;
create function public.consumer_merge(p_keep_id uuid,p_merge_id uuid,p_reason text,p_idempotency_key uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
declare c uuid; a public.consumers; b public.consumers; r jsonb; reason text; f text;
begin
 if not private.can_access_consumers() then perform private.raise_error('FORBIDDEN','processing only'); end if;
 select customer_id into c from public.consumers where id=p_keep_id; perform private.consumer_scope(c,true);
 r:=private.idem_begin(p_idempotency_key,'consumer_merge',jsonb_build_object('keep',p_keep_id,'merge',p_merge_id,'reason',p_reason)); if r is not null then return r; end if;
 reason:=private.consumer_reason(p_reason);
 if p_keep_id=p_merge_id then perform private.raise_error('VALIDATION_FAILED','different members required'); end if;
 perform pg_advisory_xact_lock(hashtextextended('consumers:'||c,0));
 perform 1 from public.consumers where id in (p_keep_id,p_merge_id) order by id for update;
 select * into a from public.consumers where id=p_keep_id and merged_into is null and erased_at is null;
 select * into b from public.consumers where id=p_merge_id and customer_id=c and merged_into is null and erased_at is null;
 if a.id is null or b.id is null then perform private.raise_error('VALIDATION_FAILED','same brand active members required'); end if;
 update public.consumers set merged_into=p_keep_id,full_name=null,phone=null,email=null,updated_at=now() where id=p_merge_id;
 foreach f in array array['full_name','phone','email'] loop
  if to_jsonb(a)->>f is null and to_jsonb(b)->>f is not null then
   insert into public.consumer_changes(consumer_id,customer_id,field,old_value,new_value,reason) values(a.id,c,f,null,to_jsonb(b)->>f,reason);
  end if;
 end loop;
 update public.consumers set full_name=coalesce(a.full_name,b.full_name),phone=coalesce(a.phone,b.phone),email=coalesce(a.email,b.email),updated_at=now() where id=a.id;
 insert into public.consumer_tag_links(consumer_id,tag_id,customer_id,batch_id,tagged_at) select a.id,tag_id,c,batch_id,tagged_at from public.consumer_tag_links where consumer_id=b.id on conflict do nothing;
 delete from public.consumer_tag_links where consumer_id=b.id;
 update public.consumer_touches set consumer_id=a.id where consumer_id=b.id;
 update public.consumer_changes set consumer_id=a.id where consumer_id=b.id;
 update public.consumers set merged_into=a.id where merged_into=b.id;
 insert into public.consumer_touches(consumer_id,customer_id,channel_type,channel,result,changed_fields) values(a.id,c,'offline','key_in','review_merge',array['merge']);
 insert into public.consumer_changes(consumer_id,customer_id,field,reason) values(a.id,c,'merge',reason);
 r:=jsonb_build_object('id',a.id,'merged_id',b.id); perform private.idem_finish(p_idempotency_key,r); return r;
end $$;
create function private.consumer_erase_one(p_id uuid) returns void
language plpgsql security definer set search_path='' as $$
declare c uuid; ids uuid[];
begin
 select customer_id into c from public.consumers where id=p_id; perform private.consumer_scope(c,true);
 select array_agg(id) into ids from public.consumers where id=p_id or merged_into=p_id;
 update public.consumer_changes set old_value=null,new_value=null,reason=null where consumer_id=any(ids);
 update public.consumer_import_rows set raw_name=null,raw_phone=null,raw_email=null,name=null,phone=null,email=null
 where result_consumer_id=any(ids) or matched_consumer_id=any(ids) or decision_consumer_id=any(ids);
 update public.consumers set full_name=null,phone=null,email=null,erased_at=now(),updated_at=now() where id=any(ids);
end $$;
create function public.consumer_erase(p_id uuid,p_reason text,p_idempotency_key uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
declare c uuid; r jsonb; reason text;
begin
 if not private.can_access_consumers() then perform private.raise_error('FORBIDDEN','processing only'); end if;
 select customer_id into c from public.consumers where id=p_id; perform private.consumer_scope(c,true);
 r:=private.idem_begin(p_idempotency_key,'consumer_erase',jsonb_build_object('id',p_id,'reason',p_reason)); if r is not null then return r; end if;
 reason:=private.consumer_reason(p_reason); perform pg_advisory_xact_lock(hashtextextended('consumers:'||c,0));
 perform private.consumer_erase_one(p_id); perform private.consumer_log('erase',c,p_id,null,1,reason);
 r:=jsonb_build_object('id',p_id,'erased',true); perform private.idem_finish(p_idempotency_key,r); return r;
end $$;
create function public.consumer_purge_customer(p_customer_id uuid,p_confirm_code text,p_reason text,p_idempotency_key uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
declare c uuid; r jsonb; reason text; n integer;
begin
 if not private.is_admin() then perform private.raise_error('FORBIDDEN','admin only'); end if;
 c:=private.consumer_scope(p_customer_id,true);
 r:=private.idem_begin(p_idempotency_key,'consumer_purge_customer',jsonb_build_object('customer',c,'confirm',p_confirm_code,'reason',p_reason)); if r is not null then return r; end if;
 reason:=private.consumer_reason(p_reason);
 if p_confirm_code is distinct from (select code from public.customers where id=c) then perform private.raise_error('CONSUMER_CONFIRM_REQUIRED','brand code'); end if;
 perform pg_advisory_xact_lock(hashtextextended('consumers:'||c,0));
 update public.consumer_changes set old_value=null,new_value=null,reason=null where customer_id=c;
 update public.consumer_import_rows set raw_name=null,raw_phone=null,raw_email=null,name=null,phone=null,email=null where customer_id=c;
 update public.consumers set full_name=null,phone=null,email=null,erased_at=now(),updated_at=now() where customer_id=c;
 get diagnostics n=row_count;
 update public.consumer_import_batches set status='discarded',file_name=null,source_note=null where customer_id=c and status in ('checking','ready');
 perform private.consumer_log('purge',c,null,null,n,reason);
 r:=jsonb_build_object('customer_id',c,'erased',n); perform private.idem_finish(p_idempotency_key,r); return r;
end $$;
do $$ declare r record; begin
 for r in select p.oid::regprocedure sig,n.nspname from pg_proc p join pg_namespace n on n.oid=p.pronamespace where p.proname like 'consumer_%' and n.nspname in ('public','private') loop
  execute format('revoke all on function %s from public,anon,authenticated',r.sig);
  if r.nspname='public' then execute format('grant execute on function %s to authenticated',r.sig); end if;
 end loop;
end $$;
