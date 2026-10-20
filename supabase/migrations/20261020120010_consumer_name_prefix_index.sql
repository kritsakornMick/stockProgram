-- Exact prefix filtering for the 0.8 trigram threshold. A globally ordered trigram set X
-- needs only |X|-ceil(0.8*|X|)+1 prefix entries. Any pair with similarity >=0.8 MUST share
-- a prefix entry: otherwise its first shared entry lies after a suffix shorter than the
-- required intersection. md5(trigram),trigram provides one fixed total order for all names.
-- This reduces broad bitmap unions; similarity() remains the final, authoritative check.
create function private.consumer_name_prefix(p_name text) returns text[]
language sql immutable strict set search_path='' as $$
 with grams as materialized(select extensions.show_trgm(p_name) g),
 ordered as(select x from grams,unnest(g) x order by md5(x),x
  limit (select greatest(1,cardinality(g)-ceil(0.8*cardinality(g))::integer+1) from grams))
 select coalesce(array_agg(x order by md5(x),x),'{}') from ordered
$$;
revoke all on function private.consumer_name_prefix(text) from public,anon,authenticated;
alter table public.consumers add column name_match_prefix text[] generated always as (private.consumer_name_prefix(full_name)) stored;
create index consumers_active_name_prefix on public.consumers using gin(name_match_prefix)
 where merged_into is null and erased_at is null;
drop index public.consumers_active_name_gist;
create or replace function private.consumer_similar_name(p_customer uuid,p_name text) returns boolean
language sql stable security definer set search_path='' set enable_seqscan=off as $$
 with candidates as materialized (
  select customer_id,full_name from public.consumers
  where merged_into is null and erased_at is null and name_match_prefix && private.consumer_name_prefix(p_name)
 ) select exists(select 1 from candidates where customer_id=p_customer and extensions.similarity(full_name,p_name)>=0.8)
$$;
