create index consumers_brand_id_idx on public.consumers(customer_id,id);
create function private.consumer_member_json(c public.consumers,p_full boolean default false) returns jsonb
language sql stable set search_path='' as $$
 select jsonb_build_object('id',c.id,'member_no',c.member_no,
 'full_name',case when p_full then c.full_name else private.consumer_mask(c.full_name,'name') end,
 'phone',case when p_full then c.phone else private.consumer_mask(c.phone,'phone') end,
 'email',case when p_full then c.email else private.consumer_mask(c.email,'email') end,
 'created_at',c.created_at,'updated_at',c.updated_at,'erased_at',c.erased_at,'merged_into',c.merged_into,
 'first_channel_type',c.first_channel_type,'first_channel',c.first_channel,'first_tag_id',c.first_tag_id,
 'channels',coalesce((select jsonb_agg(x.channel order by x.channel) from (select distinct channel from public.consumer_touches where consumer_id=c.id) x),'[]'),
 'tags',coalesce((select jsonb_agg(jsonb_build_object('id',t.id,'name',t.name)) from public.consumer_tag_links l join public.consumer_tags t on t.id=l.tag_id where l.consumer_id=c.id),'[]'),
 'last_seen',coalesce((select max(occurred_at) from public.consumer_touches where consumer_id=c.id),c.updated_at))
$$;
create function private.consumer_read_id(p_id uuid) returns public.consumers
language plpgsql stable security definer set search_path='' as $$
declare c public.consumers; scope_id uuid;
begin
 if auth.uid() is null then perform private.raise_error('FORBIDDEN','consumer access'); end if;
 select * into c from public.consumers where id=p_id;
 if not found then perform private.raise_error('NOT_FOUND','member'); end if;
 scope_id:=private.consumer_scope(case when private.current_app_role()='customer' then null else c.customer_id end);
 if c.customer_id<>scope_id then perform private.raise_error('FORBIDDEN','session brand only'); end if;
 return c;
end $$;
create function public.consumer_tags_list(p_customer_id uuid default null) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare c uuid:=private.consumer_scope(p_customer_id);
begin
 return coalesce((select jsonb_agg(to_jsonb(t) order by t.name) from public.consumer_tags t where customer_id=c),'[]');
end $$;
create function private.consumer_filtered(p_customer uuid,p_from date,p_to date,p_channel text,p_tag uuid) returns setof public.consumers
language sql stable security definer set search_path='' as $$
 select c.* from public.consumers c where c.customer_id=p_customer and auth.uid() is not null
 and (private.can_access_consumers() or private.current_customer_id()=p_customer)
 and (p_from is null or c.created_at>=(p_from::timestamp at time zone 'Asia/Bangkok'))
 and (p_to is null or c.created_at<((p_to+1)::timestamp at time zone 'Asia/Bangkok'))
 and (p_channel is null or exists(select 1 from public.consumer_touches t where t.consumer_id=c.id and t.channel=p_channel))
 and (p_tag is null or exists(select 1 from public.consumer_tag_links l where l.consumer_id=c.id and l.tag_id=p_tag))
$$;
create function private.consumer_filters(p_from date,p_to date,p_channel text,p_tag uuid,p_customer uuid) returns void
language plpgsql stable set search_path='' as $$
begin
 if p_from is null or p_to is null or p_from>p_to or p_to-p_from>365 or
  (p_channel is not null and p_channel not in ('line_oa','website','online_campaign','offline_activation','ces','key_in','other')) or
  (p_tag is not null and not exists(select 1 from public.consumer_tags where id=p_tag and customer_id=p_customer)) then
  perform private.raise_error('VALIDATION_FAILED','consumer filters, maximum 366 days'); end if;
end $$;
create function public.consumer_search(p_customer_id uuid,p_text text default null,p_tag_id uuid default null,p_channel text default null,p_cursor uuid default null,p_limit integer default 50,p_from date default null,p_to date default null) returns jsonb
language plpgsql security definer set search_path='' as $$
declare c uuid:=private.consumer_scope(p_customer_id); term text:=nullif(btrim(p_text),''); pat text; rows jsonb; n integer;
begin
 if p_limit is null or p_limit not between 1 and 200 or length(term)>200 or (p_from is not null and p_to is not null and (p_from>p_to or p_to-p_from>365)) then perform private.raise_error('VALIDATION_FAILED','search filters'); end if;
 pat:='%'||replace(replace(replace(term,'\','\\'),'%','\%'),'_','\_')||'%';
 select coalesce(jsonb_agg(private.consumer_member_json(x) order by x.id),'[]') into rows from (
  select f.* from private.consumer_filtered(c,p_from,p_to,p_channel,p_tag_id) f
  where f.merged_into is null and f.erased_at is null and (p_cursor is null or f.id>p_cursor)
   and (term is null or f.member_no ilike pat or f.phone=(private.consumer_clean('x',term,null)->>'phone') or f.email=lower(term))
  order by f.id limit p_limit
 ) x;
 n:=jsonb_array_length(rows);
 if not private.is_demo() then perform private.consumer_log('search',c,null,null,n); end if;
 return jsonb_build_object('rows',rows,'next_cursor',case when n=p_limit then rows->(n-1)->>'id' end);
end $$;
create function private.consumer_detail(c public.consumers,p_full boolean) returns jsonb
language sql stable set search_path='' as $$
 select jsonb_build_object('member',private.consumer_member_json(c,p_full),
 'touches',coalesce((select jsonb_agg(jsonb_build_object('id',t.id,'occurred_at',t.occurred_at,'channel_type',t.channel_type,'channel',t.channel,'result',t.result,'changed_fields',t.changed_fields,'campaign',g.name) order by t.occurred_at,t.id)
  from public.consumer_touches t left join public.consumer_tags g on g.id=t.tag_id where t.consumer_id=c.id),'[]'),
 'changes',coalesce((select jsonb_agg(jsonb_build_object('field',h.field,'old_value',case when p_full then h.old_value else private.consumer_mask(h.old_value,h.field) end,
  'new_value',case when p_full then h.new_value else private.consumer_mask(h.new_value,h.field) end,'changed_at',h.changed_at) order by h.changed_at,h.id)
  from public.consumer_changes h where h.consumer_id=c.id),'[]'))
$$;
create function public.consumer_get(p_id uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
declare c public.consumers:=private.consumer_read_id(p_id);
begin
 if not private.is_demo() then perform private.consumer_log('view',c.customer_id,c.id,null,1); end if;
 return private.consumer_detail(c,false);
end $$;
create function public.consumer_reveal(p_id uuid,p_reason text) returns jsonb
language plpgsql security definer set search_path='' as $$
declare c public.consumers:=private.consumer_read_id(p_id); reason text;
begin
 if private.is_demo() then perform private.raise_error('DEMO_READ_ONLY','reveal'); end if;
 reason:=private.consumer_reason(p_reason);
 perform private.consumer_log('reveal',c.customer_id,c.id,null,1,reason);
 return private.consumer_detail(c,true);
end $$;
create function public.consumer_import_detail(p_batch_id uuid,p_match text default null,p_after integer default 0,p_limit integer default 200) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare b public.consumer_import_batches; rows jsonb;
begin
 if not private.can_access_consumers() then perform private.raise_error('FORBIDDEN','processing only'); end if;
 select * into b from public.consumer_import_batches where id=p_batch_id; perform private.consumer_scope(b.customer_id,true);
 if p_limit not between 1 and 200 or p_after<0 or (p_match is not null and p_match not in ('review','invalid','new','update','duplicate_in_file')) then perform private.raise_error('VALIDATION_FAILED','preview filters'); end if;
 select coalesce(jsonb_agg(jsonb_build_object('row_no',r.row_no,'name',private.consumer_mask(r.name,'name'),
  'phone',private.consumer_mask(r.phone,'phone'),'email',private.consumer_mask(r.email,'email'),'issues',r.issues,'match',r.match,'decision',r.decision,'decision_consumer_id',r.decision_consumer_id,
  'candidates',coalesce((select jsonb_agg(private.consumer_member_json(c)) from public.consumers c where c.id=any(r.candidate_ids)),'[]')) order by r.row_no),'[]')
 into rows from (select * from public.consumer_import_rows where batch_id=p_batch_id and row_no>p_after and (p_match is null or match=p_match) order by row_no limit p_limit) r;
 return jsonb_build_object('batch',to_jsonb(b)-'file_name'-'source_note','rows',rows);
end $$;
create function public.consumer_duplicate_candidates(p_customer_id uuid,p_limit integer default 50) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare c uuid:=private.consumer_scope(p_customer_id,true);
begin
 if p_limit is null or p_limit not between 1 and 200 then perform private.raise_error('VALIDATION_FAILED','limit'); end if;
 return coalesce((select jsonb_agg(jsonb_build_object('keep',private.consumer_member_json(a),'merge',private.consumer_member_json(b),'similarity',s)) from (
  select a.id aid,b.id bid,extensions.similarity(a.full_name,b.full_name) s from public.consumers a join public.consumers b
   on b.customer_id=a.customer_id and b.id>a.id and b.full_name operator(extensions.%) a.full_name
  where a.customer_id=c and a.merged_into is null and b.merged_into is null and a.erased_at is null and b.erased_at is null
   and ((a.phone is not null and a.email is null and b.phone is null and b.email is not null) or (b.phone is not null and b.email is null and a.phone is null and a.email is not null))
   and extensions.similarity(a.full_name,b.full_name)>=0.8 order by a.id,b.id limit p_limit
 ) pairs join public.consumers a on a.id=pairs.aid join public.consumers b on b.id=pairs.bid),'[]');
end $$;
create function public.consumer_report(p_customer_id uuid,p_from date,p_to date,p_channel text default null,p_tag_id uuid default null) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare c uuid:=private.consumer_scope(p_customer_id); answer jsonb;
begin
 perform private.consumer_filters(p_from,p_to,p_channel,p_tag_id,c);
 with cohort as materialized(select * from private.consumer_filtered(c,null,p_to,p_channel,p_tag_id)),
 active as materialized(select * from cohort where merged_into is null and erased_at is null),
 bm as materialized(
  select b.*,coalesce(s.merged,0) merged,coalesce(s.bad_phone,0) bad_phone,coalesce(s.bad_email,0) bad_email,coalesce(s.missing_name,0) missing_name,coalesce(s.similar_name,0) similar_name
  from public.consumer_import_batches b left join lateral(
   select count(*) filter(where r.result_consumer_id is not null and (r.match='duplicate_in_file' or (r.match='review' and r.decision='merge'))) merged,
    count(*) filter(where 'phone_invalid'=any(r.issues)) bad_phone,count(*) filter(where 'email_invalid'=any(r.issues)) bad_email,
    count(*) filter(where 'name_missing'=any(r.issues)) missing_name,count(*) filter(where 'similar_name'=any(r.issues)) similar_name
   from public.consumer_import_rows r where r.batch_id=b.id
  ) s on true
  where b.customer_id=c and b.status='committed' and b.occurred_at>=(p_from::timestamp at time zone 'Asia/Bangkok') and b.occurred_at<((p_to+1)::timestamp at time zone 'Asia/Bangkok')
   and (p_channel is null or b.channel=p_channel) and (p_tag_id is null or b.tag_id=p_tag_id)
 ), monthly as(
  select to_char(d,'YYYY-MM') as month,
   (select count(*) from active a where date_trunc('month',a.created_at at time zone 'Asia/Bangkok')=d and a.created_at>=(p_from::timestamp at time zone 'Asia/Bangkok') and a.first_channel_type='online') online,
   (select count(*) from active a where date_trunc('month',a.created_at at time zone 'Asia/Bangkok')=d and a.created_at>=(p_from::timestamp at time zone 'Asia/Bangkok') and a.first_channel_type='offline') offline
  from generate_series(date_trunc('month',p_from::timestamp),date_trunc('month',p_to::timestamp),'1 month') d
 ), campaigns as(
  select b.tag_id,coalesce(t.name,'ไม่ระบุแคมเปญ') name,b.channel_type,b.channel,t.starts_on,t.ends_on,
   sum(b.rows_total) received,sum(b.rows_new) new,sum(b.rows_update) updated,sum(b.merged) duplicates,sum(b.rows_invalid) invalid,sum(b.rows_skipped) skipped,
   round(100.0*sum(b.rows_total-b.rows_invalid)/nullif(sum(b.rows_total),0),1) valid_percent
  from bm b left join public.consumer_tags t on t.id=b.tag_id group by b.tag_id,t.name,b.channel_type,b.channel,t.starts_on,t.ends_on
 ), keyins as materialized(
  select t.* from public.consumer_touches t where t.customer_id=c and t.batch_id is null and t.occurred_at>=(p_from::timestamp at time zone 'Asia/Bangkok') and t.occurred_at<((p_to+1)::timestamp at time zone 'Asia/Bangkok')
   and (p_channel is null or t.channel=p_channel) and (p_tag_id is null or t.tag_id=p_tag_id)
 )
 select jsonb_build_object('summary',jsonb_build_object(
  'active',(select count(*) from active),'with_phone',(select count(*) from active where phone is not null),
  'with_email',(select count(*) from active where email is not null),'with_both',(select count(*) from active where phone is not null and email is not null),
  'erased',(select count(*) from cohort where erased_at is not null),'merged',(select count(*) from cohort where merged_into is not null),
  'new',(select count(*) from active where created_at>=(p_from::timestamp at time zone 'Asia/Bangkok')),
  'updated',coalesce((select sum(rows_update) from bm),0)+(select count(*) from keyins where result='edit'),
  'duplicates',coalesce((select sum(merged) from bm),0)+(select count(*) from keyins where result='review_merge'),
  'multi_channel',(select count(*) from active a where (select count(distinct channel) from public.consumer_touches where consumer_id=a.id)>1),
  'key_in_added',(select count(*) from keyins where result='key_in'),'key_in_edited',(select count(*) from keyins where result='edit')),
 'channels',coalesce((select jsonb_agg(x order by x.channel_type,x.channel) from(select first_channel_type channel_type,first_channel channel,count(*) members from active group by 1,2) x),'[]'),
 'months',coalesce((select jsonb_agg(x order by x.month) from monthly x),'[]'),
 'campaigns',coalesce((select jsonb_agg(x order by x.name) from campaigns x),'[]'),
 'batches',coalesce((select jsonb_agg(jsonb_build_object('id',b.id,'batch_no',b.batch_no,'occurred_at',b.occurred_at,'channel_type',b.channel_type,'channel',b.channel,'received',b.rows_total,'new',b.rows_new,'updated',b.rows_update,'duplicates',b.merged,'invalid',b.rows_invalid,'skipped',b.rows_skipped,'phone_invalid',b.bad_phone,'email_invalid',b.bad_email,'name_missing',b.missing_name,'similar_name',b.similar_name) order by b.occurred_at desc) from bm b),'[]'),
 'tags',coalesce((select jsonb_agg(x) from(select t.id,t.name,count(*) members from public.consumer_tag_links l join public.consumer_tags t on t.id=l.tag_id join active a on a.id=l.consumer_id group by t.id,t.name) x),'[]'),
 'processing',coalesce((select jsonb_agg(x order by x.month) from(
  select m.month,coalesce(b.received,0) received,coalesce(b.new,0) new,coalesce(b.updated,0) updated,
   coalesce(b.duplicates,0) duplicates,coalesce(b.invalid,0) invalid,coalesce(b.skipped,0) skipped,
   (select count(*) from keyins k where to_char(k.occurred_at at time zone 'Asia/Bangkok','YYYY-MM')=m.month and k.result='key_in') key_in_added,
   (select count(*) from keyins k where to_char(k.occurred_at at time zone 'Asia/Bangkok','YYYY-MM')=m.month and k.result='edit') key_in_edited
  from monthly m left join (
   select to_char(b.occurred_at at time zone 'Asia/Bangkok','YYYY-MM') as month,sum(rows_total) received,sum(rows_new) new,sum(rows_update) updated,sum(merged) duplicates,sum(rows_invalid) invalid,sum(rows_skipped) skipped
   from bm b group by 1) b on b.month=m.month) x),'[]')) into answer;
 return answer;
end $$;
create function public.consumer_export(p_customer_id uuid,p_tag_id uuid,p_channel text,p_from date,p_to date,p_reason text,p_reveal boolean default false) returns jsonb
language plpgsql security definer set search_path='' as $$
declare c uuid:=private.consumer_scope(p_customer_id); reason text; members jsonb; journey jsonb; n integer;
begin
 perform private.consumer_filters(p_from,p_to,p_channel,p_tag_id,c); reason:=private.consumer_reason(p_reason);
 if private.is_demo() and p_reveal then perform private.raise_error('DEMO_READ_ONLY','full export'); end if;
 select count(*) into n from private.consumer_filtered(c,p_from,p_to,p_channel,p_tag_id) f where f.merged_into is null and f.erased_at is null;
 if n>50000 then perform private.raise_error('CONSUMER_EXPORT_LIMIT','50000 members'); end if;
 select coalesce(jsonb_agg(private.consumer_member_json(f,p_reveal) order by f.member_no),'[]') into members
 from private.consumer_filtered(c,p_from,p_to,p_channel,p_tag_id) f where f.merged_into is null and f.erased_at is null;
 select coalesce(jsonb_agg(x order by x.member_no,x.occurred_at,x.id),'[]') into journey from (
  select t.id,f.member_no,t.occurred_at,t.channel_type,t.channel,g.name campaign,t.result,t.changed_fields
  from private.consumer_filtered(c,p_from,p_to,p_channel,p_tag_id) f join public.consumer_touches t on t.consumer_id=f.id
  left join public.consumer_tags g on g.id=t.tag_id where f.merged_into is null and f.erased_at is null
  order by f.member_no,t.occurred_at,t.id limit 50001
 ) x;
 if jsonb_array_length(journey)>50000 then perform private.raise_error('CONSUMER_EXPORT_LIMIT','50000 touches'); end if;
 if p_reveal then perform private.consumer_log('reveal',c,null,null,n,reason); end if;
 perform private.consumer_log('export',c,null,null,n,reason);
 return jsonb_build_object('report',public.consumer_report(p_customer_id,p_from,p_to,p_channel,p_tag_id),'members',members,'journey',journey);
end $$;
create function public.consumer_access_logs(p_customer_id uuid,p_limit integer default 100) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare c uuid:=private.consumer_scope(p_customer_id,true);
begin
 if p_limit is null or p_limit not between 1 and 200 then perform private.raise_error('VALIDATION_FAILED','limit'); end if;
 return coalesce((select jsonb_agg(to_jsonb(x) order by x.at desc,x.id desc) from (
  select * from public.consumer_access_log where customer_id=c and (private.is_admin() or user_id=auth.uid()) order by at desc,id desc limit p_limit
 ) x),'[]');
end $$;
do $$ declare r record; begin
 for r in select p.oid::regprocedure sig,n.nspname from pg_proc p join pg_namespace n on n.oid=p.pronamespace where p.proname like 'consumer_%' and n.nspname in ('public','private') loop
  execute format('revoke all on function %s from public,anon,authenticated',r.sig);
  if r.nspname='public' then execute format('grant execute on function %s to authenticated',r.sig); end if;
 end loop;
end $$;
