-- Owner decision 2026-10-15: a customer may see the phone number of the recipient of its own
-- shipments (it is the customer's own data). portal_shipments gets one more column,
-- recipient_phone. There is still no money and no internal id.

drop function public.portal_shipments(date, date, text, text, integer);

create function public.portal_shipments(
  p_from date default null,
  p_to date default null,
  p_search text default null,
  p_cursor text default null,
  p_limit integer default 50
)
returns table (
  sort_key text,
  issue_no text,
  created_at timestamptz,
  recipient_name text,
  recipient_phone text,
  recipient_address text,
  recipient_postcode text,
  carrier text,
  carrier_tracking_no text,
  delivery_status text,
  delivered_at timestamptz,
  items jsonb
)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_customer uuid := private.portal_customer();
begin
  return query
  select r.sort_key, r.issue_no, r.created_at, r.recipient_name, r.recipient_phone, r.recipient_address,
         r.recipient_postcode, r.carrier, r.carrier_tracking_no, r.delivery_status, r.delivered_at, r.items
    from private.shipment_rows(v_customer, null, null, p_search, p_from, p_to, p_cursor, p_limit) r
   order by r.sort_key collate "C" desc;
end;
$$;

revoke all on function public.portal_shipments(date, date, text, text, integer) from public, anon;
grant execute on function public.portal_shipments(date, date, text, text, integer) to authenticated;
