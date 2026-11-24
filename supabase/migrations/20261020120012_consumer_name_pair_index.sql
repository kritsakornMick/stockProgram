-- A stronger exact prefix filter: keep |X|-ceil(0.8*|X|)+2 ordered trigrams.
-- Every >=0.8-similar pair shares its first TWO common trigrams inside both prefixes,
-- since each set contains at most |X|-ceil(0.8*|X|) unshared entries. Indexing all pairs
-- avoids the large candidate unions caused by any single common trigram.
-- Hash collisions create extra candidates only; similarity() still decides every match.
create function private.consumer_name_pairs(p_name text) returns bigint[]
language sql immutable strict set search_path='' as $$
 with grams as materialized(select extensions.show_trgm(p_name) g),
 prefix as materialized(select x,row_number() over(order by md5(x),x) n from grams,unnest(g) x
  order by md5(x),x limit (select greatest(1,cardinality(g)-ceil(0.8*cardinality(g))::integer+2) from grams)),
 pairs as(select ('x'||substr(md5(a.x||'|'||b.x),1,16))::bit(64)::bigint k from prefix a join prefix b on a.n<b.n
  union all select ('x'||substr(md5(x||'|'||x),1,16))::bit(64)::bigint from prefix where (select count(*) from prefix)=1)
 select coalesce(array_agg(distinct k order by k),'{}') from pairs
$$;
revoke all on function private.consumer_name_pairs(text) from public,anon,authenticated;
alter table public.consumers add column name_match_pairs bigint[] generated always as (private.consumer_name_pairs(full_name)) stored;
create index consumers_active_name_pairs on public.consumers using gin(name_match_pairs)
 where merged_into is null and erased_at is null;
create or replace function private.consumer_similar_name(p_customer uuid,p_name text) returns boolean
language sql stable security definer set search_path='' set enable_seqscan=off as $$
 with candidates as materialized (
  select customer_id,full_name from public.consumers
  where merged_into is null and erased_at is null and name_match_pairs && private.consumer_name_pairs(p_name)
 ) select exists(select 1 from candidates where customer_id=p_customer and extensions.similarity(full_name,p_name)>=0.8)
$$;
drop index public.consumers_active_name_prefix;
alter table public.consumers drop column name_match_prefix;
drop function private.consumer_name_prefix(text);
