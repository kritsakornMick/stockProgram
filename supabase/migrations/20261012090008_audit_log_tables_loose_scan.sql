-- audit_log_tables listed the table names with "select distinct" over the whole audit log. That
-- reads every row (about 1 s cold at 13 000 rows, and it grows with the log). The log has an index
-- on (table_name, record_id), so the names are now found by jumping from one name to the next in
-- that index (a loose index scan): one probe per table name instead of one read per log row.
-- Same signature, result and privileges as before.
create or replace function public.audit_log_tables()
returns table (table_name text)
language plpgsql
stable
security invoker
set search_path = ''
as $$
#variable_conflict use_column
begin
  if auth.uid() is null or not (select private.is_admin()) then
    perform private.raise_error('FORBIDDEN', 'admin with a verified second step only');
  end if;

  return query
  with recursive names as (
    (select a.table_name from public.audit_log a order by a.table_name limit 1)
    union all
    select (select a.table_name from public.audit_log a
             where a.table_name > names.table_name order by a.table_name limit 1)
      from names
     where names.table_name is not null
  )
  select names.table_name from names where names.table_name is not null order by 1;
end;
$$;
