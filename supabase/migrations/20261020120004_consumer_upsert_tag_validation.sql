-- Qualify the incoming tag identifier separately from the PL/pgSQL loop variable.
create or replace function public.consumer_upsert(p_customer_id uuid,p_consumer_id uuid,p_full_name text,p_phone text,p_email text,p_tag_ids uuid[],p_reason text,p_idempotency_key uuid,p_channel_type text default 'offline',p_channel text default 'key_in') returns jsonb
language plpgsql security definer set search_path='' as $$
declare c uuid; r jsonb; d jsonb; v uuid; t uuid; reason text;
begin
 c:=private.consumer_scope(p_customer_id,true);
 r:=private.idem_begin(p_idempotency_key,'consumer_upsert',jsonb_build_object('customer',c,'id',p_consumer_id,'name',p_full_name,'phone',p_phone,'email',p_email,'tags',p_tag_ids,'reason',p_reason,'type',p_channel_type,'channel',p_channel)); if r is not null then return r; end if;
 reason:=private.consumer_reason(p_reason); perform private.consumer_channel(p_channel_type,p_channel);
 if coalesce(cardinality(p_tag_ids),0)>50 or exists(select 1 from unnest(p_tag_ids) as incoming(tag_id) where not exists(select 1 from public.consumer_tags g where g.id=incoming.tag_id and g.customer_id=c)) then perform private.raise_error('VALIDATION_FAILED','tags'); end if;
 d:=private.consumer_clean(p_full_name,p_phone,p_email);
 if not (d->>'valid')::boolean then perform private.raise_error('VALIDATION_FAILED','member fields'); end if;
 perform pg_advisory_xact_lock(hashtextextended('consumers:'||c,0));
 v:=private.consumer_save(c,p_consumer_id,d,null,p_channel_type,p_channel,p_tag_ids[1],now(),case when p_consumer_id is null then 'key_in' else 'edit' end,reason,false,true);
 foreach t in array coalesce(p_tag_ids,'{}') loop insert into public.consumer_tag_links(consumer_id,tag_id,customer_id) values(v,t,c) on conflict do nothing; end loop;
 r:=jsonb_build_object('id',v,'member_no',(select member_no from public.consumers where id=v)); perform private.idem_finish(p_idempotency_key,r); return r;
end $$;
