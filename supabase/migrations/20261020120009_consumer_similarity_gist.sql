-- GIN remains available for set queries. GiST's longer signatures prune the high-threshold
-- per-name probes without constructing large bitmap unions for common name trigrams.
create index consumers_active_name_gist on public.consumers using gist(full_name extensions.gist_trgm_ops(siglen=256))
 where merged_into is null and erased_at is null;
select extensions.similarity('fixture','fixture');
create or replace function private.consumer_similar_name(p_customer uuid,p_name text) returns boolean
language sql stable security definer set search_path='' set pg_trgm.similarity_threshold='0.8' set enable_seqscan=off set enable_bitmapscan=off as $$
 select coalesce((select extensions.similarity(c.full_name,p_name)>=0.8 from public.consumers c
  where c.customer_id=p_customer and c.merged_into is null and c.erased_at is null
   and c.full_name operator(extensions.%) p_name
  order by c.full_name operator(extensions.<->) p_name limit 1),false)
$$;
