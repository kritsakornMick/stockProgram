-- The private helpers are not executable by clients. Also check authorization inside them,
-- as required for every security-definer entry point, before reading data or creating a document.
do $$
declare
  definition text;
begin
  definition := pg_get_functiondef('private.ship_core(uuid,uuid,text,text,text,text,text,text,text,jsonb,uuid,text)'::regprocedure);
  if position(E'begin\n  v_issue_no :=' in definition) = 0 then raise exception 'Unexpected ship_core shape'; end if;
  execute replace(definition, E'begin\n  v_issue_no :=', E'begin\n  if auth.uid() is null or not (select private.is_staff()) then\n    perform private.raise_error(''FORBIDDEN'', ''staff only'');\n  end if;\n  v_issue_no :=');

  definition := pg_get_functiondef('private.shipment_rows(uuid,text,text,text,date,date,text,integer)'::regprocedure);
  if position(E'begin\n  if v_limit' in definition) = 0 then raise exception 'Unexpected shipment_rows shape'; end if;
  execute replace(definition, E'begin\n  if v_limit', E'begin\n  if auth.uid() is null or not ((select private.is_staff()) or (p_customer_id is not null and p_customer_id = (select private.current_customer_id()))) then\n    perform private.raise_error(''FORBIDDEN'', ''staff or own customer'');\n  end if;\n  if v_limit');
end;
$$;
