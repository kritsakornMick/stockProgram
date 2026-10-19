-- Import tracking numbers from a file (the label program prints them, the office pastes them here).
--
--   * private.check_tracking_rows     the rules of set_shipment_tracking, applied to a list of rows
--   * public.preview_shipment_tracking(p_rows)               read only: the answer per row
--   * public.import_shipment_tracking(p_rows, p_idempotency_key)
--       all or nothing: when ANY row is bad nothing is saved and the answer lists every row with
--       its error; when every row is good all of them are saved.
-- p_rows: 1 to 2000 of { "issue_no": "GI-...", "carrier": "FLASH", "tracking": "TH123..." }.

create function private.check_tracking_rows(p_rows jsonb)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_out jsonb := '[]'::jsonb;
  v_el jsonb;
  v_n integer;
  v_issue_no text;
  v_carrier text;
  v_tracking text;
  v_issue public.outbound_issues%rowtype;
  v_other text;
  v_err text;
  v_detail text;
  v_action text;
  v_seen_issues text[] := '{}';
  v_seen_tracking jsonb := '{}'::jsonb;
begin
  for v_el, v_n in
    select e.value, e.ordinality::integer from jsonb_array_elements(p_rows) with ordinality as e(value, ordinality)
  loop
    v_err := null;
    v_detail := null;
    v_action := null;
    v_issue_no := null;
    v_carrier := null;
    v_tracking := null;

    if jsonb_typeof(v_el) <> 'object' then
      v_err := 'VALIDATION_FAILED';
      v_detail := 'row is not an object';
    else
      v_issue_no := upper(nullif(btrim(v_el ->> 'issue_no'), ''));
      v_carrier := nullif(btrim(v_el ->> 'carrier'), '');
      v_tracking := upper(nullif(btrim(v_el ->> 'tracking'), ''));
      if v_issue_no is null or v_issue_no !~ '^GI-[0-9]{8}-[0-9]+$' then
        v_err := 'VALIDATION_FAILED';
        v_detail := 'issue_no';
      elsif v_carrier is null or char_length(v_carrier) > 60 then
        v_err := 'VALIDATION_FAILED';
        v_detail := 'carrier is required, at most 60 characters';
      elsif v_tracking is null or v_tracking !~ '^[A-Z0-9-]{3,40}$' then
        v_err := 'VALIDATION_FAILED';
        v_detail := 'tracking number: letters, digits and dashes, 3 to 40 characters';
      end if;
    end if;

    if v_err is null then
      select * into v_issue from public.outbound_issues i
       where i.issue_no = v_issue_no and i.recipient_name is not null;
      if not found then
        v_err := 'NOT_FOUND';
        v_detail := 'shipment';
      elsif v_issue.delivery_status not in ('pending', 'shipped') then
        v_err := 'SHIPMENT_INVALID_TRANSITION';
        v_detail := v_issue.delivery_status || ' -> shipped';
      elsif v_issue_no = any (v_seen_issues) then
        v_err := 'VALIDATION_FAILED';
        v_detail := 'issue_no is repeated in the file';
      elsif (v_seen_tracking ->> v_tracking) is not null and v_seen_tracking ->> v_tracking <> v_issue_no then
        v_err := 'TRACKING_ALREADY_USED';
        v_detail := v_seen_tracking ->> v_tracking;
      else
        select i.issue_no into v_other
          from public.outbound_issues i
         where i.carrier_tracking_no = v_tracking
           and i.delivery_status <> 'cancelled'
           and i.recipient_name is not null
           and i.id <> v_issue.id
         order by i.created_at
         limit 1;
        if found then
          v_err := 'TRACKING_ALREADY_USED';
          v_detail := v_other;
        end if;
      end if;
    end if;

    if v_err is null then
      v_seen_issues := v_seen_issues || v_issue_no;
      v_seen_tracking := v_seen_tracking || jsonb_build_object(v_tracking, v_issue_no);
      v_action := case
        when v_issue.delivery_status = 'pending' then 'shipped'
        when v_issue.carrier is not distinct from v_carrier and v_issue.carrier_tracking_no is not distinct from v_tracking then 'unchanged'
        else 'corrected'
      end;
    end if;

    v_out := v_out || jsonb_strip_nulls(jsonb_build_object(
      'row', v_n,
      'issue_no', v_issue_no,
      'carrier', v_carrier,
      'tracking', v_tracking,
      'status', case when v_err is null then 'ok' else 'error' end,
      'error', v_err,
      'detail', v_detail,
      'action', v_action
    ));
  end loop;
  return v_out;
end;
$$;
revoke all on function private.check_tracking_rows(jsonb) from public, anon, authenticated;

create function public.preview_shipment_tracking(p_rows jsonb)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_checked jsonb;
begin
  if auth.uid() is null or not (select private.is_staff()) then
    perform private.raise_error('FORBIDDEN', 'staff only');
  end if;
  if p_rows is null or jsonb_typeof(p_rows) <> 'array' or jsonb_array_length(p_rows) not between 1 and 2000 then
    perform private.raise_error('VALIDATION_FAILED', 'rows must be a list of 1 to 2000 items');
  end if;
  v_checked := private.check_tracking_rows(p_rows);
  return jsonb_build_object(
    'applied', false,
    'count', jsonb_array_length(v_checked),
    'errors', (select count(*) from jsonb_array_elements(v_checked) r where r.value ->> 'status' = 'error'),
    'rows', v_checked
  );
end;
$$;
revoke all on function public.preview_shipment_tracking(jsonb) from public, anon;
grant execute on function public.preview_shipment_tracking(jsonb) to authenticated;

create function public.import_shipment_tracking(p_rows jsonb, p_idempotency_key uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_replay jsonb;
  v_checked jsonb;
  v_errors integer;
  v_row jsonb;
  v_issue public.outbound_issues%rowtype;
  v_shipped integer := 0;
  v_corrected integer := 0;
  v_unchanged integer := 0;
  v_result jsonb;
begin
  if auth.uid() is null or not (select private.is_staff()) then
    perform private.raise_error('FORBIDDEN', 'staff only');
  end if;

  v_replay := private.idem_begin(
    p_idempotency_key, 'import_shipment_tracking', jsonb_build_object('rows', p_rows)
  );
  if v_replay is not null then
    return v_replay;
  end if;

  if p_rows is null or jsonb_typeof(p_rows) <> 'array' or jsonb_array_length(p_rows) not between 1 and 2000 then
    perform private.raise_error('VALIDATION_FAILED', 'rows must be a list of 1 to 2000 items');
  end if;

  -- Locks first, in a fixed order (tracking numbers, then shipments by id), so the check below is
  -- still true when the rows are saved and two imports cannot wait for each other in a circle.
  perform pg_advisory_xact_lock(hashtextextended('shipment-tracking:' || t.tracking, 0))
    from (
      select distinct upper(btrim(e.value ->> 'tracking')) as tracking
        from jsonb_array_elements(p_rows) as e(value)
       where jsonb_typeof(e.value) = 'object' and nullif(btrim(e.value ->> 'tracking'), '') is not null
       order by 1
    ) t;
  perform 1
     from public.outbound_issues i
    where i.recipient_name is not null
      and i.issue_no in (
        select upper(btrim(e.value ->> 'issue_no'))
          from jsonb_array_elements(p_rows) as e(value)
         where jsonb_typeof(e.value) = 'object')
    order by i.id
      for update of i;

  v_checked := private.check_tracking_rows(p_rows);
  select count(*) into v_errors from jsonb_array_elements(v_checked) r where r.value ->> 'status' = 'error';

  if v_errors > 0 then
    v_result := jsonb_build_object(
      'applied', false, 'count', jsonb_array_length(v_checked), 'errors', v_errors, 'rows', v_checked
    );
    perform private.idem_finish(p_idempotency_key, v_result);
    return v_result;
  end if;

  for v_row in
    select r.value from jsonb_array_elements(v_checked) as r(value) order by (r.value ->> 'row')::integer
  loop
    if v_row ->> 'action' = 'unchanged' then
      v_unchanged := v_unchanged + 1;
      continue;
    end if;
    select * into v_issue from public.outbound_issues i where i.issue_no = v_row ->> 'issue_no';
    update public.outbound_issues
       set delivery_status = 'shipped', carrier = v_row ->> 'carrier', carrier_tracking_no = v_row ->> 'tracking',
           delivery_doc_no = v_row ->> 'tracking'
     where id = v_issue.id;
    if v_row ->> 'action' = 'shipped' then
      perform private.add_shipment_event(v_issue.id, 'shipped', 'import', v_row ->> 'carrier', 'ส่งให้ขนส่งแล้ว');
      v_shipped := v_shipped + 1;
    else
      perform private.add_shipment_event(v_issue.id, 'note', 'import', v_row ->> 'carrier', 'แก้เลขพัสดุ');
      v_corrected := v_corrected + 1;
    end if;
  end loop;

  v_result := jsonb_build_object(
    'applied', true, 'count', jsonb_array_length(v_checked), 'errors', 0,
    'shipped', v_shipped, 'corrected', v_corrected, 'unchanged', v_unchanged, 'rows', v_checked
  );
  perform private.idem_finish(p_idempotency_key, v_result);
  return v_result;
end;
$$;
revoke all on function public.import_shipment_tracking(jsonb, uuid) from public, anon;
grant execute on function public.import_shipment_tracking(jsonb, uuid) to authenticated;
