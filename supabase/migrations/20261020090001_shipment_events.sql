-- Shipment events: the history of a parcel (created, shipped, in transit, delivered, ...). Staff
-- actions, file imports and (later) carrier APIs all write here, and the timelines of the staff
-- detail page and the customer portal read from here.
--
--   * public.shipment_events           the table (RLS, audit trigger, no write grant for clients)
--   * private.add_shipment_event       the one place that writes an event from the database functions
--   * public.shipment_events_list      staff read (with the raw carrier payload)
--   * public.portal_shipment_events    customer read (own shipments only, no raw, no actor)
--   * public.ingest_carrier_events     carrier ingestion, service_role only (migration 3 of this
--                                      series wires the existing functions to write events)
-- The backfill below derives events from the fields the shipments already have; it runs before the
-- audit trigger exists on purpose (derived data, not a user action).

create table public.shipment_events (
  id uuid primary key default gen_random_uuid(),
  issue_id uuid not null references public.outbound_issues(id),
  customer_id uuid not null references public.customers(id),
  occurred_at timestamptz not null,
  code text not null check (code in (
    'created', 'shipped', 'in_transit', 'out_for_delivery', 'delivered', 'returned',
    'cancelled', 'exception', 'note')),
  source text not null check (source in ('system', 'staff', 'import', 'carrier')),
  carrier text check (carrier is null or char_length(carrier) between 1 and 60),
  location text check (location is null or char_length(location) between 1 and 200),
  message text check (message is null or char_length(message) between 1 and 500),
  -- The carrier's own payload. Staff only: there is no client grant on this column.
  raw jsonb check (raw is null or octet_length(raw::text) <= 20000),
  created_at timestamptz not null default now(),
  -- Who caused the event; null for the system, a carrier and the backfill. Staff only (no grant).
  created_by uuid
);

create index shipment_events_issue_idx on public.shipment_events (issue_id, occurred_at, id);
create index shipment_events_customer_idx on public.shipment_events (customer_id);
create index shipment_events_code_idx on public.shipment_events (code, occurred_at);
-- Carrier ingestion is idempotent: the same event delivered twice is stored once.
create unique index shipment_events_dedupe_key
  on public.shipment_events (issue_id, code, occurred_at, (coalesce(message, '')));

alter table public.shipment_events enable row level security;
revoke all on public.shipment_events from public, anon, authenticated;
-- Everything but raw and created_by. Staff read those two through shipment_events_list().
grant select (id, issue_id, customer_id, occurred_at, code, source, carrier, location, message, created_at)
  on public.shipment_events to authenticated;
create policy shipment_events_select on public.shipment_events for select to authenticated
  using ((select private.is_staff()) or customer_id = (select private.current_customer_id()));

-- ---------------------------------------------------------------------------------------------
-- Backfill from the current fields of every shipment (an issue with a recipient).
-- ---------------------------------------------------------------------------------------------
insert into public.shipment_events (issue_id, customer_id, occurred_at, code, source, message, created_by)
select i.id, i.customer_id, i.created_at, 'created', 'system', 'สร้างรายการส่ง', i.created_by
  from public.outbound_issues i
 where i.recipient_name is not null;

-- Handed to the carrier: the time the tracking number was first set, read from the audit log, or the
-- creation time when the shipment went out with its tracking number.
insert into public.shipment_events (issue_id, customer_id, occurred_at, code, source, carrier, message, created_by)
select i.id, i.customer_id,
       greatest(i.created_at, coalesce(
         (select min(a.created_at)
            from public.audit_log a
           where a.table_name = 'outbound_issues'
             and a.record_id = i.id::text
             and a.new_data ->> 'delivery_status' = 'shipped'
             and a.new_data ->> 'carrier_tracking_no' is not null),
         i.created_at)),
       'shipped', 'system', i.carrier, 'ส่งให้ขนส่งแล้ว', i.created_by
  from public.outbound_issues i
 where i.recipient_name is not null
   and i.delivery_status in ('shipped', 'delivered', 'returned')
   and i.carrier is not null
   and i.carrier_tracking_no is not null;

insert into public.shipment_events (issue_id, customer_id, occurred_at, code, source, carrier, message, created_by)
select i.id, i.customer_id, i.delivered_at, 'delivered', 'system', i.carrier, 'ถึงผู้รับแล้ว', i.status_changed_by
  from public.outbound_issues i
 where i.recipient_name is not null
   and i.delivery_status = 'delivered'
   and i.delivered_at is not null;

insert into public.shipment_events (issue_id, customer_id, occurred_at, code, source, carrier, message, created_by)
select i.id, i.customer_id, i.status_changed_at, 'returned', 'system', i.carrier, 'พัสดุถูกส่งกลับ', i.status_changed_by
  from public.outbound_issues i
 where i.recipient_name is not null
   and i.delivery_status = 'returned'
   and i.status_changed_at is not null;

insert into public.shipment_events (issue_id, customer_id, occurred_at, code, source, message, created_by)
select i.id, i.customer_id, i.status_changed_at, 'cancelled', 'system', 'ยกเลิกรายการส่ง', i.status_changed_by
  from public.outbound_issues i
 where i.recipient_name is not null
   and i.delivery_status = 'cancelled'
   and i.status_changed_at is not null;

create trigger shipment_events_audit after insert or update or delete on public.shipment_events
  for each row execute function private.audit_row();

-- ---------------------------------------------------------------------------------------------
-- Writing an event from a database function. Not callable by clients.
-- ---------------------------------------------------------------------------------------------
create function private.add_shipment_event(
  p_issue_id uuid,
  p_code text,
  p_source text,
  p_carrier text,
  p_message text,
  p_location text default null,
  p_raw jsonb default null,
  p_occurred_at timestamptz default clock_timestamp()
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_rows integer;
begin
  -- clock_timestamp(), not now(): two events of one transaction must not share a time.
  insert into public.shipment_events (issue_id, customer_id, occurred_at, code, source, carrier, location, message, raw, created_by)
  select i.id, i.customer_id, p_occurred_at, p_code, p_source, p_carrier, p_location, p_message, p_raw, auth.uid()
    from public.outbound_issues i
   where i.id = p_issue_id
  on conflict (issue_id, code, occurred_at, (coalesce(message, ''))) do nothing;
  get diagnostics v_rows = row_count;
  return v_rows > 0;
end;
$$;
revoke all on function private.add_shipment_event(uuid, text, text, text, text, text, jsonb, timestamptz)
  from public, anon, authenticated;

-- ---------------------------------------------------------------------------------------------
-- Reads
-- ---------------------------------------------------------------------------------------------
create function public.shipment_events_list(p_issue_id uuid)
returns table (
  id uuid, occurred_at timestamptz, code text, source text, carrier text, location text,
  message text, raw jsonb, created_at timestamptz, created_by uuid
)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
begin
  if auth.uid() is null or not (select private.is_staff()) then
    perform private.raise_error('FORBIDDEN', 'staff only');
  end if;
  return query
  select e.id, e.occurred_at, e.code, e.source, e.carrier, e.location, e.message, e.raw, e.created_at, e.created_by
    from public.shipment_events e
   where e.issue_id = p_issue_id
   order by e.occurred_at,
            array_position(array['created', 'shipped', 'in_transit', 'out_for_delivery', 'delivered',
                                 'returned', 'cancelled', 'exception', 'note'], e.code),
            e.created_at, e.id;
end;
$$;
revoke all on function public.shipment_events_list(uuid) from public, anon;
grant execute on function public.shipment_events_list(uuid) to authenticated;

-- The customer's view: only own shipments, never the carrier payload or the person who acted.
create function public.portal_shipment_events(p_issue_no text)
returns table (occurred_at timestamptz, code text, carrier text, location text, message text)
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
  select e.occurred_at, e.code, e.carrier, e.location, e.message
    from public.shipment_events e
    join public.outbound_issues i on i.id = e.issue_id
   where i.issue_no = p_issue_no
     and i.recipient_name is not null
     and i.customer_id = v_customer
     and e.customer_id = v_customer
   order by e.occurred_at,
            array_position(array['created', 'shipped', 'in_transit', 'out_for_delivery', 'delivered',
                                 'returned', 'cancelled', 'exception', 'note'], e.code),
            e.created_at, e.id;
end;
$$;
revoke all on function public.portal_shipment_events(text) from public, anon;
grant execute on function public.portal_shipment_events(text) to authenticated;

-- ---------------------------------------------------------------------------------------------
-- Carrier ingestion. Executable by the service role only (the polling route and, later, a webhook
-- use the secret-key client). p_events is a list of
--   { carrier, tracking_no, occurred_at, code, message?, location?, raw? }
-- Each event is matched to a shipment by carrier + tracking number, stored once (the dedupe key),
-- and moves delivery_status forward only:
--   shipped -> delivered on 'delivered'; shipped / delivered -> returned on 'returned'.
-- Pending and cancelled shipments are never touched; a final status never moves back. A bad or
-- unmatched event does not stop the batch: it is counted in the answer.
-- ---------------------------------------------------------------------------------------------
create function public.ingest_carrier_events(p_events jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_el jsonb;
  v_carrier text;
  v_tracking text;
  v_code text;
  v_at timestamptz;
  v_message text;
  v_location text;
  v_raw jsonb;
  v_issue public.outbound_issues%rowtype;
  v_rows integer;
  v_received integer := 0;
  v_inserted integer := 0;
  v_duplicates integer := 0;
  v_unmatched integer := 0;
  v_invalid integer := 0;
  v_delivered integer := 0;
  v_returned integer := 0;
begin
  -- An end user's token always has a user id; the secret key does not. Execute rights already
  -- limit this to service_role, this is the second lock.
  if auth.uid() is not null then
    perform private.raise_error('FORBIDDEN', 'service role only');
  end if;
  if p_events is null or jsonb_typeof(p_events) <> 'array' or jsonb_array_length(p_events) > 5000 then
    perform private.raise_error('VALIDATION_FAILED', 'events must be a list of at most 5000 items');
  end if;

  for v_el in select e.value from jsonb_array_elements(p_events) as e(value)
  loop
    v_received := v_received + 1;
    if jsonb_typeof(v_el) <> 'object' then
      v_invalid := v_invalid + 1;
      continue;
    end if;
    v_carrier := upper(nullif(btrim(v_el ->> 'carrier'), ''));
    v_tracking := upper(nullif(btrim(v_el ->> 'tracking_no'), ''));
    v_code := v_el ->> 'code';
    v_message := nullif(btrim(v_el ->> 'message'), '');
    v_location := nullif(btrim(v_el ->> 'location'), '');
    v_raw := nullif(v_el -> 'raw', 'null'::jsonb);
    begin
      v_at := (v_el ->> 'occurred_at')::timestamptz;
    exception when others then
      v_at := null;
    end;
    if v_carrier is null or char_length(v_carrier) > 60
       or v_tracking is null or v_tracking !~ '^[A-Z0-9-]{3,40}$'
       or v_at is null
       or v_code is null
       or v_code not in ('shipped', 'in_transit', 'out_for_delivery', 'delivered', 'returned', 'exception', 'note')
       or char_length(v_message) > 500
       or char_length(v_location) > 200
       or (v_raw is not null and (jsonb_typeof(v_raw) not in ('object', 'array') or octet_length(v_raw::text) > 20000))
    then
      v_invalid := v_invalid + 1;
      continue;
    end if;

    select * into v_issue
      from public.outbound_issues i
     where i.carrier = v_carrier
       and i.carrier_tracking_no = v_tracking
       and i.recipient_name is not null
       and i.delivery_status in ('shipped', 'delivered', 'returned')
     order by i.created_at desc
     limit 1
       for update;
    if not found then
      v_unmatched := v_unmatched + 1;
      continue;
    end if;

    insert into public.shipment_events (issue_id, customer_id, occurred_at, code, source, carrier, location, message, raw)
    values (v_issue.id, v_issue.customer_id, v_at, v_code, 'carrier', v_carrier, v_location, v_message, v_raw)
    on conflict (issue_id, code, occurred_at, (coalesce(message, ''))) do nothing;
    get diagnostics v_rows = row_count;
    if v_rows > 0 then
      v_inserted := v_inserted + 1;
    else
      v_duplicates := v_duplicates + 1;
    end if;

    if v_code = 'delivered' and v_issue.delivery_status = 'shipped' then
      update public.outbound_issues
         set delivery_status = 'delivered', delivered_at = least(v_at, now()), status_note = null,
             status_changed_at = now(), status_changed_by = null
       where id = v_issue.id;
      v_delivered := v_delivered + 1;
    elsif v_code = 'returned' and v_issue.delivery_status in ('shipped', 'delivered') then
      update public.outbound_issues
         set delivery_status = 'returned', status_note = left(coalesce(v_message, 'ขนส่งแจ้งตีกลับ'), 500),
             status_changed_at = now(), status_changed_by = null
       where id = v_issue.id;
      v_returned := v_returned + 1;
    end if;
  end loop;

  return jsonb_build_object(
    'received', v_received, 'inserted', v_inserted, 'duplicates', v_duplicates,
    'unmatched', v_unmatched, 'invalid', v_invalid, 'delivered', v_delivered, 'returned', v_returned
  );
end;
$$;
revoke all on function public.ingest_carrier_events(jsonb) from public, anon, authenticated;
grant execute on function public.ingest_carrier_events(jsonb) to service_role;
