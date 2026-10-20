-- Materialize the trigram candidates before brand filtering so a generic plan cannot choose
-- a brand-only index and evaluate similarity against every member for each incoming name.
select extensions.similarity('fixture','fixture');
create or replace function private.consumer_similar_name(p_customer uuid,p_name text) returns boolean
language sql stable security definer set search_path='' set pg_trgm.similarity_threshold='0.8' set enable_seqscan=off as $$
 with candidates as materialized (
  select customer_id,full_name,merged_into,erased_at from public.consumers
  where full_name operator(extensions.%) p_name
 ) select exists(select 1 from candidates where customer_id=p_customer and merged_into is null and erased_at is null
  and extensions.similarity(full_name,p_name)>=0.8)
$$;
