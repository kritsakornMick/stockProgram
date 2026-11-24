-- Include the scoped brand for staff detail navigation; scrub every matched review candidate on erase.
create or replace function private.consumer_member_json(c public.consumers,p_full boolean default false) returns jsonb
language sql stable set search_path='' as $$
 select jsonb_build_object('id',c.id,'customer_id',c.customer_id,'member_no',c.member_no,
 'full_name',case when p_full then c.full_name else private.consumer_mask(c.full_name,'name') end,
 'phone',case when p_full then c.phone else private.consumer_mask(c.phone,'phone') end,
 'email',case when p_full then c.email else private.consumer_mask(c.email,'email') end,
 'created_at',c.created_at,'updated_at',c.updated_at,'erased_at',c.erased_at,'merged_into',c.merged_into,
 'first_channel_type',c.first_channel_type,'first_channel',c.first_channel,'first_tag_id',c.first_tag_id,
 'channels',coalesce((select jsonb_agg(x.channel order by x.channel) from (select distinct channel from public.consumer_touches where consumer_id=c.id) x),'[]'),
 'tags',coalesce((select jsonb_agg(jsonb_build_object('id',t.id,'name',t.name)) from public.consumer_tag_links l join public.consumer_tags t on t.id=l.tag_id where l.consumer_id=c.id),'[]'),
 'last_seen',coalesce((select max(occurred_at) from public.consumer_touches where consumer_id=c.id),c.updated_at))
$$;
create or replace function private.consumer_erase_one(p_id uuid) returns void
language plpgsql security definer set search_path='' as $$
declare c uuid; ids uuid[];
begin
 select customer_id into c from public.consumers where id=p_id; perform private.consumer_scope(c,true);
 select array_agg(id) into ids from public.consumers where id=p_id or merged_into=p_id;
 update public.consumer_changes set old_value=null,new_value=null,reason=null where consumer_id=any(ids);
 update public.consumer_import_rows set raw_name=null,raw_phone=null,raw_email=null,name=null,phone=null,email=null
 where result_consumer_id=any(ids) or matched_consumer_id=any(ids) or decision_consumer_id=any(ids) or candidate_ids && ids;
 update public.consumers set full_name=null,phone=null,email=null,erased_at=now(),updated_at=now() where id=any(ids);
end $$;
