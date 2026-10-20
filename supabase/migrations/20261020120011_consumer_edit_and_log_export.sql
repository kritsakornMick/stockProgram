-- Manual edits may explicitly clear one contact while retaining another valid one.
create or replace function private.consumer_save(p_customer uuid,p_id uuid,p_data jsonb,p_batch uuid,p_type text,p_channel text,p_tag uuid,p_at timestamptz,p_result text,p_reason text,p_fill boolean default false,p_edit boolean default false) returns uuid
language plpgsql security definer set search_path='' as $$
declare c public.consumers; v_id uuid:=p_id; n text; p text; e text; f text; old_j jsonb; new_j jsonb; changed text[]:='{}'; other_no text;
begin
 perform private.consumer_scope(p_customer,true);
 if v_id is not null then
  select * into c from public.consumers where id=v_id and customer_id=p_customer and merged_into is null and erased_at is null for update;
  if not found then perform private.raise_error('NOT_FOUND','active member'); end if;
 end if;
 n:=case when p_edit then p_data->>'name' else coalesce(c.full_name,p_data->>'name') end;
 p:=case when p_edit then p_data->>'phone' when p_fill then coalesce(c.phone,p_data->>'phone') else coalesce(p_data->>'phone',c.phone) end;
 e:=case when p_edit then p_data->>'email' when p_fill then coalesce(c.email,p_data->>'email') else coalesce(p_data->>'email',c.email) end;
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
create function public.consumer_access_log_export(p_customer_id uuid,p_reason text) returns jsonb
language plpgsql security definer set search_path='' as $$
declare c uuid:=private.consumer_scope(p_customer_id,true); reason text; rows jsonb; n integer;
begin
 reason:=private.consumer_reason(p_reason);
 select coalesce(jsonb_agg(to_jsonb(x) order by x.at desc,x.id desc),'[]') into rows from (
  select l.id,l.user_id,l.action,l.row_count,l.reason,l.at from public.consumer_access_log l
  where customer_id=c and (private.is_admin() or user_id=auth.uid()) order by at desc,id desc limit 50001
 ) x;
 n:=jsonb_array_length(rows);
 if n>50000 then perform private.raise_error('CONSUMER_EXPORT_LIMIT','50000 log rows'); end if;
 if not private.is_demo() then perform private.consumer_log('export',c,null,null,n,reason); end if;
 return rows;
end $$;
revoke all on function public.consumer_access_log_export(uuid,text) from public,anon;
grant execute on function public.consumer_access_log_export(uuid,text) to authenticated;

