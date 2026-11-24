-- Fix the switch-independence regression without changing the existing portal helpers.
create or replace function public.portal_shipment_lines(p_from date default null, p_to date default null, p_status text default null,
  p_search text default null, p_cursor text default null, p_limit integer default 200)
returns table (sort_key text, issue_no text, shipped_date date, delivery_status text, delivered_at timestamptz,
  carrier text, carrier_tracking_no text, delivery_doc_no text, recipient_name text, recipient_phone text,
  recipient_address text, recipient_postcode text, activity_ref text,
  sku text, product_name text, product_description text, lot_no text, expiry_date date, received_date date,
  qty_ea integer, proof_count integer, note text)
language plpgsql stable security definer set search_path = '' as $$
declare
  v_customer uuid := private.current_customer_id();
begin
  -- The new allocation report is independent of feature switches. Other portal RPCs keep
  -- their existing feature_portal gate. Still require an active customer from the session.
  if auth.uid() is null or (select private.current_app_role()) is distinct from 'customer'::public.app_role
     or v_customer is null then
    perform private.raise_error('FORBIDDEN', 'active customers only');
  end if;
  return query select r.sort_key, r.issue_no, r.shipped_date, r.delivery_status, r.delivered_at, r.carrier, r.carrier_tracking_no, r.delivery_doc_no, r.recipient_name, r.recipient_phone, r.recipient_address, r.recipient_postcode, r.activity_ref, r.sku, r.product_name, r.product_description, r.lot_no, r.expiry_date, r.received_date, r.qty_ea, r.proof_count, r.note
    from private.shipment_line_rows(v_customer, p_from, p_to, p_status, p_search, p_cursor, p_limit) r;
end;
$$;

revoke all on function public.portal_shipment_lines(date,date,text,text,text,integer) from public, anon;
grant execute on function public.portal_shipment_lines(date,date,text,text,text,integer) to authenticated;
