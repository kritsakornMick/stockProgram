-- Consumer PII is RPC-only: even flagged staff cannot bypass masked reads/reveal logging.
alter table public.profiles add column consumer_access boolean not null default false;
insert into public.app_settings(key,value) values('feature_consumers','true') on conflict do nothing;

create function private.can_access_consumers() returns boolean
language sql stable security definer set search_path='' as $$
  select private.is_admin() or exists(select 1 from public.profiles p
    where p.id=auth.uid() and p.is_active and p.role='staff' and p.consumer_access)
$$;
revoke all on function private.can_access_consumers() from public,anon;
grant execute on function private.can_access_consumers() to authenticated;

create function private.consumer_scope(p_customer_id uuid, p_write boolean default false) returns uuid
language plpgsql stable security definer set search_path='' as $$
declare v uuid;
begin
  if auth.uid() is null then perform private.raise_error('FORBIDDEN','consumer access'); end if;
  perform private.require_feature('feature_consumers');
  if private.can_access_consumers() then v:=p_customer_id;
  elsif not p_write and private.current_app_role()='customer' then
    -- Portal never accepts a brand identifier from the request, including direct RPC requests.
    if p_customer_id is not null then perform private.raise_error('FORBIDDEN','session brand only'); end if;
    perform private.require_feature('feature_portal');
    v:=private.current_customer_id();
  else perform private.raise_error('FORBIDDEN','consumer access'); end if;
  if v is null or not exists(select 1 from public.customers where id=v and is_active) then
    perform private.raise_error('FORBIDDEN','active brand required'); end if;
  return v;
end $$;

create table public.consumer_tags(
 id uuid primary key default gen_random_uuid(), customer_id uuid not null references public.customers(id),
 name text not null check(char_length(btrim(name)) between 1 and 100),
 kind text not null check(kind in ('ces','online_campaign','offline_activation','other')),
 starts_on date, ends_on date, created_at timestamptz not null default now(),
 unique(customer_id,name), unique(id,customer_id), check(ends_on is null or starts_on is null or ends_on>=starts_on)
);
create table public.consumer_import_batches(
 id uuid primary key default gen_random_uuid(), batch_no text not null unique,
 customer_id uuid not null references public.customers(id),
 channel_type text not null check(channel_type in ('online','offline')),
 channel text not null check(channel in ('line_oa','website','online_campaign','offline_activation','ces','key_in','other')),
 source_note text check(char_length(source_note)<=200), file_name text check(char_length(file_name)<=200), tag_id uuid,
 status text not null default 'checking' check(status in ('checking','ready','committed','discarded')),
 rows_total integer not null default 0, rows_new integer not null default 0, rows_update integer not null default 0,
 rows_review integer not null default 0, rows_invalid integer not null default 0,
 rows_duplicate_in_file integer not null default 0, rows_skipped integer not null default 0,
 created_by uuid not null default auth.uid(), created_at timestamptz not null default now(),
 occurred_at timestamptz not null default now(), committed_at timestamptz, committed_by uuid,
 unique(id,customer_id), foreign key(tag_id,customer_id) references public.consumer_tags(id,customer_id)
);
create table public.consumers(
 id uuid primary key default gen_random_uuid(), customer_id uuid not null references public.customers(id),
 member_no text not null, full_name text, phone text, email text,
 merged_into uuid, erased_at timestamptz,
 created_at timestamptz not null default now(), updated_at timestamptz not null default now(), created_batch_id uuid,
 first_channel_type text not null check(first_channel_type in ('online','offline')),
 first_channel text not null check(first_channel in ('line_oa','website','online_campaign','offline_activation','ces','key_in','other')),
 first_tag_id uuid, unique(customer_id,member_no), unique(id,customer_id),
 foreign key(merged_into,customer_id) references public.consumers(id,customer_id),
 foreign key(created_batch_id,customer_id) references public.consumer_import_batches(id,customer_id),
 foreign key(first_tag_id,customer_id) references public.consumer_tags(id,customer_id),
 check(merged_into is not null or erased_at is not null or (full_name is not null and char_length(full_name) between 1 and 200 and (phone is not null or email is not null))),
 check(erased_at is null or (full_name is null and phone is null and email is null)),
 check(merged_into is distinct from id)
);
create unique index consumers_phone_unique on public.consumers(customer_id,phone) where merged_into is null and phone is not null;
create unique index consumers_email_unique on public.consumers(customer_id,email) where merged_into is null and email is not null;
create index consumers_name_trgm on public.consumers using gin(full_name extensions.gin_trgm_ops);
create index consumers_brand_created on public.consumers(customer_id,created_at,id);
create index consumers_merge_idx on public.consumers(merged_into);
create index consumers_batch_idx on public.consumers(created_batch_id);
create index consumers_first_tag_idx on public.consumers(first_tag_id);
create table public.consumer_import_rows(
 batch_id uuid not null, customer_id uuid not null, row_no integer not null check(row_no between 1 and 20000),
 raw_name text, raw_phone text, raw_email text, name text, phone text, email text,
 issues text[] not null default '{}', match text check(match in ('new','update','review','invalid','duplicate_in_file')),
 matched_consumer_id uuid, candidate_ids uuid[] not null default '{}', duplicate_of integer,
 decision text not null default 'auto' check(decision in ('auto','create_new','merge','skip')),
 decision_consumer_id uuid, result_consumer_id uuid,
 primary key(batch_id,row_no),
 foreign key(batch_id,customer_id) references public.consumer_import_batches(id,customer_id),
 foreign key(matched_consumer_id,customer_id) references public.consumers(id,customer_id),
 foreign key(decision_consumer_id,customer_id) references public.consumers(id,customer_id),
 foreign key(result_consumer_id,customer_id) references public.consumers(id,customer_id)
);
create index consumer_rows_brand_idx on public.consumer_import_rows(customer_id);
create index consumer_rows_match_idx on public.consumer_import_rows(matched_consumer_id);
create index consumer_rows_decision_idx on public.consumer_import_rows(decision_consumer_id);
create index consumer_rows_result_idx on public.consumer_import_rows(result_consumer_id);
create table public.consumer_tag_links(
 consumer_id uuid not null, tag_id uuid not null, customer_id uuid not null, batch_id uuid,
 tagged_at timestamptz not null default now(), primary key(consumer_id,tag_id),
 foreign key(consumer_id,customer_id) references public.consumers(id,customer_id),
 foreign key(tag_id,customer_id) references public.consumer_tags(id,customer_id),
 foreign key(batch_id,customer_id) references public.consumer_import_batches(id,customer_id)
);
create index consumer_links_tag_idx on public.consumer_tag_links(tag_id);
create index consumer_links_batch_idx on public.consumer_tag_links(batch_id);
create index consumer_links_brand_idx on public.consumer_tag_links(customer_id);
create table public.consumer_changes(
 id bigint generated always as identity primary key, consumer_id uuid not null, customer_id uuid not null,
 field text not null check(field in ('full_name','phone','email','merge')), old_value text, new_value text, batch_id uuid,
 changed_by uuid not null default auth.uid(), changed_at timestamptz not null default now(), reason text,
 foreign key(consumer_id,customer_id) references public.consumers(id,customer_id),
 foreign key(batch_id,customer_id) references public.consumer_import_batches(id,customer_id)
);
create index consumer_changes_member_idx on public.consumer_changes(consumer_id,changed_at);
create index consumer_changes_batch_idx on public.consumer_changes(batch_id);
create index consumer_changes_brand_idx on public.consumer_changes(customer_id);
create table public.consumer_touches(
 id bigint generated always as identity primary key, consumer_id uuid not null, customer_id uuid not null, batch_id uuid,
 channel_type text not null check(channel_type in ('online','offline')),
 channel text not null check(channel in ('line_oa','website','online_campaign','offline_activation','ces','key_in','other')),
 tag_id uuid, occurred_at timestamptz not null default now(),
 result text not null check(result in ('new','matched_phone','matched_email','review_merge','key_in','edit')),
 changed_fields text[] not null default '{}',
 foreign key(consumer_id,customer_id) references public.consumers(id,customer_id),
 foreign key(batch_id,customer_id) references public.consumer_import_batches(id,customer_id),
 foreign key(tag_id,customer_id) references public.consumer_tags(id,customer_id)
);
create index consumer_touches_member_idx on public.consumer_touches(consumer_id,occurred_at,id);
create index consumer_touches_brand_date_idx on public.consumer_touches(customer_id,occurred_at);
create index consumer_touches_batch_idx on public.consumer_touches(batch_id);
create index consumer_touches_tag_idx on public.consumer_touches(tag_id);
create table public.consumer_access_log(
 id bigint generated always as identity primary key, user_id uuid not null default auth.uid(),
 action text not null check(action in ('search','view','reveal','export','erase','purge')),
 customer_id uuid not null references public.customers(id), consumer_id uuid, batch_id uuid,
 row_count integer not null default 0 check(row_count>=0), reason text, at timestamptz not null default now(),
 foreign key(consumer_id,customer_id) references public.consumers(id,customer_id),
 foreign key(batch_id,customer_id) references public.consumer_import_batches(id,customer_id)
);
create index consumer_access_brand_idx on public.consumer_access_log(customer_id,at desc);
create index consumer_access_user_idx on public.consumer_access_log(user_id,at desc);
create index consumer_access_member_idx on public.consumer_access_log(consumer_id);
create index consumer_access_batch_idx on public.consumer_access_log(batch_id);
create trigger consumer_access_immutable before update or delete on public.consumer_access_log for each row execute function private.prevent_mutation();

-- Unlike generic audit_row(), this trigger NEVER copies PII, file names, history values or reasons
-- into the shared audit log. Detailed field history lives only in the protected module tables.
create function private.consumer_audit_row() returns trigger
language plpgsql security definer set search_path='' as $$
declare j jsonb; k text;
begin
 j:=case when tg_op='DELETE' then to_jsonb(old) else to_jsonb(new) end;
 k:=coalesce(j->>'id',concat_ws(':',j->>'batch_id',j->>'row_no',j->>'consumer_id',j->>'tag_id'));
 insert into public.audit_log(table_name,record_id,action,actor_id,new_data)
 values(tg_table_name,k,tg_op,auth.uid(),jsonb_build_object('customer_id',j->'customer_id','redacted',true));
 return coalesce(new,old);
end $$;
do $$ declare t text; begin
 foreach t in array array['consumers','consumer_tags','consumer_tag_links','consumer_import_batches','consumer_import_rows','consumer_changes','consumer_touches','consumer_access_log'] loop
  execute format('alter table public.%I enable row level security',t);
  execute format('revoke all on public.%I from public,anon,authenticated',t);
  execute format('create policy %I on public.%I for select to authenticated using ((select private.can_access_consumers()))',t||'_staff_read',t);
  execute format('create trigger %I after insert or update or delete on public.%I for each row execute function private.consumer_audit_row()',t||'_audit',t);
 end loop;
end $$;

create function private.consumer_reason(p_reason text) returns text
language plpgsql immutable set search_path='' as $$
begin
 if p_reason is null or char_length(btrim(p_reason)) not between 5 and 200 or p_reason ~ '@|[0-9][0-9 .()+-]{7,}[0-9]' then
  perform private.raise_error('VALIDATION_FAILED','reason: purpose only, no contact data'); end if;
 return btrim(p_reason);
end $$;
create function private.consumer_channel(p_type text,p_channel text) returns void
language plpgsql immutable set search_path='' as $$
begin
 if p_type is null or p_channel is null or not (
  (p_type='online' and p_channel in ('line_oa','website','online_campaign','other')) or
  (p_type='offline' and p_channel in ('offline_activation','ces','key_in','other'))) then
  perform private.raise_error('VALIDATION_FAILED','channel'); end if;
end $$;
create function private.consumer_clean(p_name text,p_phone text,p_email text) returns jsonb
language plpgsql immutable set search_path='' as $$
declare n text; p text; e text; issues text[]:='{}';
begin
 n:=nullif(btrim(regexp_replace(regexp_replace(btrim(coalesce(p_name,'')),
  '^(นางสาว|น\.ส\.?|นาย|นาง|คุณ|ด\.ช\.?|ด\.ญ\.?|Mrs\.?|Miss\.?|Mr\.?|Ms\.?)\s*','','i'),'\s+',' ','g')),'');
 if n is null then issues:=array_append(issues,'name_missing');
 elsif char_length(n)>200 then issues:=array_append(issues,'name_too_long'); end if;
 p:=nullif(regexp_replace(coalesce(p_phone,''),'[^0-9]','','g'),'');
 if p like '66%' then p:='0'||substr(p,3); end if;
 if p is not null and p !~ '^(0[689][0-9]{8}|0[2-7][0-9]{7})$' then p:=null; issues:=array_append(issues,'phone_invalid'); end if;
 e:=nullif(lower(btrim(p_email)),'');
 if e is not null and e !~ '^[^@[:space:]]+@[^@[:space:].]+(\.[^@[:space:].]+)+$' then e:=null; issues:=array_append(issues,'email_invalid'); end if;
 return jsonb_build_object('name',n,'phone',p,'email',e,'issues',to_jsonb(issues),
  'valid',n is not null and char_length(n)<=200 and (p is not null or e is not null));
end $$;
create function private.consumer_log(p_action text,p_customer uuid,p_id uuid default null,p_batch uuid default null,p_count integer default 0,p_reason text default null) returns void
language plpgsql security definer set search_path='' as $$
begin
 if private.is_demo() then return; end if;
 insert into public.consumer_access_log(action,customer_id,consumer_id,batch_id,row_count,reason)
 values(p_action,p_customer,p_id,p_batch,p_count,p_reason);
end $$;
create table private.consumer_member_counters(customer_id uuid primary key references public.customers(id),last_no integer not null);
alter table private.consumer_member_counters enable row level security;
create policy consumer_counters_staff_read on private.consumer_member_counters for select to authenticated using ((select private.can_access_consumers()));
revoke all on private.consumer_member_counters from public,anon,authenticated;
create trigger consumer_member_counters_audit after insert or update on private.consumer_member_counters for each row execute function private.consumer_audit_row();
create function private.consumer_next_member(p_customer uuid) returns text
language plpgsql security definer set search_path='' as $$
declare n integer;
begin
 -- Counter rows are transaction-local writes, not PostgreSQL sequences: retries/rollbacks do
 -- not consume a member number. The caller already holds the per-brand advisory lock.
 update private.consumer_member_counters set last_no=last_no+1 where customer_id=p_customer returning last_no into n;
 if not found then
  select coalesce(max(substring(member_no from 3)::integer),0)+1 into n from public.consumers where customer_id=p_customer;
  insert into private.consumer_member_counters(customer_id,last_no) values(p_customer,n);
 end if;
 return 'M-'||lpad(n::text,greatest(6,length(n::text)),'0');
end $$;
create function private.consumer_mask(p text,p_kind text) returns text
language sql immutable set search_path='' as $$
 select case when p is null then null when p_kind='phone' then left(p,2)||'x-xxx-'||right(p,4)
 when p_kind='email' then left(split_part(p,'@',1),1)||'***@'||split_part(p,'@',2)
 else left(p,2)||'***' end
$$;
create function public.consumer_capabilities() returns jsonb
language plpgsql stable security definer set search_path='' as $$
begin
 if auth.uid() is null then perform private.raise_error('FORBIDDEN','sign in'); end if;
 return jsonb_build_object('staff',private.can_access_consumers(),'enabled',private.feature_enabled('feature_consumers'));
end $$;
create function public.set_consumer_access(p_user_id uuid,p_allowed boolean,p_idempotency_key uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
declare r jsonb;
begin
 if not private.is_admin() then perform private.raise_error('FORBIDDEN','admin only'); end if;
 r:=private.idem_begin(p_idempotency_key,'set_consumer_access',jsonb_build_object('id',p_user_id,'allowed',p_allowed));
 if r is not null then return r; end if;
 if not exists(select 1 from public.profiles where id=p_user_id and role='staff') or p_allowed is null then perform private.raise_error('VALIDATION_FAILED','staff only'); end if;
 update public.profiles set consumer_access=p_allowed where id=p_user_id;
 r:=jsonb_build_object('id',p_user_id,'consumer_access',p_allowed); perform private.idem_finish(p_idempotency_key,r); return r;
end $$;
-- Extend the feature answer while preserving all earlier switches and grants.
do $$ declare d text; begin
 d:=pg_get_functiondef('public.app_features()'::regprocedure);
 d:=replace(d,'''advanced_tools'', private.feature_enabled(''feature_advanced_tools'')',
 '''advanced_tools'', private.feature_enabled(''feature_advanced_tools''), ''consumers'', private.feature_enabled(''feature_consumers'')');
 if position('''consumers''' in d)=0 then raise exception 'app_features shape changed'; end if; execute d;
end $$;
-- Private helpers are callable only by the definer RPCs (the policy helper is the sole exception).
do $$ declare r record; begin
 for r in select p.oid::regprocedure as sig from pg_proc p where p.pronamespace='private'::regnamespace and p.proname like 'consumer_%' loop
  execute format('revoke all on function %s from public,anon,authenticated',r.sig);
 end loop;
end $$;
revoke all on function public.consumer_capabilities() from public,anon;
grant execute on function public.consumer_capabilities() to authenticated;
revoke all on function public.set_consumer_access(uuid,boolean,uuid) from public,anon;
grant execute on function public.set_consumer_access(uuid,boolean,uuid) to authenticated;
