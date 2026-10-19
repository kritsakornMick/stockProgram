-- shipments_list and portal_shipments also search the recipient phone number (the dispatch scan
-- screen finds a waiting shipment by "part of the name, phone or issue number"). Nothing else changes.
CREATE OR REPLACE FUNCTION private.shipment_rows(p_customer_id uuid, p_status text, p_carrier text, p_search text, p_from date, p_to date, p_cursor text, p_limit integer)
 RETURNS TABLE(sort_key text, issue_id uuid, issue_no text, created_at timestamp with time zone, customer_id uuid, customer_code text, customer_name text, recipient_name text, recipient_phone text, recipient_address text, recipient_postcode text, carrier text, carrier_tracking_no text, delivery_status text, delivered_at timestamp with time zone, status_note text, status_changed_at timestamp with time zone, items jsonb, activity_ref text, proof_count integer)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
#variable_conflict use_column
declare
  v_limit integer := coalesce(p_limit, 50);
  v_term text := nullif(btrim(p_search), '');
  v_pattern text;
  v_status text := lower(nullif(btrim(p_status), ''));
  v_carrier text := upper(nullif(btrim(p_carrier), ''));
  v_start timestamptz;
  v_end timestamptz;
begin
  if auth.uid() is null or not ((select private.is_staff()) or (p_customer_id is not null and p_customer_id = (select private.current_customer_id()))) then
    perform private.raise_error('FORBIDDEN', 'staff or own customer');
  end if;
  if v_limit < 1 or v_limit > 200 then
    perform private.raise_error('VALIDATION_FAILED', 'limit must be between 1 and 200');
  end if;
  if char_length(p_cursor) > 400 then
    perform private.raise_error('VALIDATION_FAILED', 'cursor');
  end if;
  if v_status is not null and v_status not in ('pending', 'shipped', 'delivered', 'returned', 'cancelled') then
    perform private.raise_error('VALIDATION_FAILED', 'status');
  end if;
  if p_from is not null and p_to is not null and p_from > p_to then
    perform private.raise_error('VALIDATION_FAILED', 'from must not be after to');
  end if;
  if char_length(v_term) > 100 or char_length(v_carrier) > 60 then
    perform private.raise_error('VALIDATION_FAILED', 'search');
  end if;
  if v_term is not null then
    v_pattern := '%' || replace(replace(replace(v_term, '\', '\\'), '%', '\%'), '_', '\_') || '%';
  end if;
  v_start := (p_from::timestamp at time zone 'Asia/Bangkok');
  v_end := ((p_to + 1)::timestamp at time zone 'Asia/Bangkok');

  return query
  select to_char(i.created_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US') || chr(31) || i.issue_no,
         i.id, i.issue_no, i.created_at, i.customer_id, c.code, c.name,
         i.recipient_name, i.recipient_phone, i.recipient_address, i.recipient_postcode,
         i.carrier, i.carrier_tracking_no, i.delivery_status, i.delivered_at, i.status_note, i.status_changed_at,
         it.items, i.activity_ref,
         (select count(*)::integer from public.shipment_proofs sp where sp.issue_id = i.id)
    from public.outbound_issues i
    join public.customers c on c.id = i.customer_id
    cross join lateral (
      select coalesce(jsonb_agg(jsonb_build_object('sku', x.sku, 'name', x.name, 'qty_ea', x.qty) order by x.sku), '[]'::jsonb) as items
        from (
          select p.sku, p.name, (-sum(m.qty_change))::integer as qty
            from public.stock_movements m
            join public.products p on p.id = m.product_id
           where m.reference_type = 'outbound_issue' and m.reference_id = i.id and m.movement_type = 'issue'
           group by p.id, p.sku, p.name
        ) x
    ) it
   where i.recipient_name is not null
     and (p_customer_id is null or i.customer_id = p_customer_id)
     and (v_status is null or i.delivery_status = v_status)
     and (v_carrier is null or upper(i.carrier) = v_carrier)
     and (p_from is null or i.created_at >= v_start)
     and (p_to is null or i.created_at < v_end)
     and (v_pattern is null
          or i.activity_ref ilike v_pattern
          or i.issue_no ilike v_pattern
          or i.recipient_name ilike v_pattern
          or i.recipient_phone ilike v_pattern
          or i.carrier_tracking_no ilike v_pattern
          or exists (
               select 1
                 from public.stock_movements m
                 join public.products p on p.id = m.product_id
                where m.reference_type = 'outbound_issue' and m.reference_id = i.id and m.movement_type = 'issue'
                  and (p.sku ilike v_pattern or p.name ilike v_pattern)))
     and (p_cursor is null
          or (to_char(i.created_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US') || chr(31) || i.issue_no) collate "C"
             < p_cursor collate "C")
   order by (to_char(i.created_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US') || chr(31) || i.issue_no) collate "C" desc
   limit v_limit;
end;
$function$;
