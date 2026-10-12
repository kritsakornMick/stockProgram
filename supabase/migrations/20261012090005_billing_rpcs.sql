-- Phase 5 / C: the billing functions. Invoice lines are computed from the stock ledger and the
-- shipped orders on demand (no snapshot table, no scheduled job: the system stays portable to plain
-- PostgreSQL). Everything an admin does here needs a verified second step (private.is_admin()).
--
-- HOW AN INVOICE IS COMPUTED (docs/billing.md has the plain-Thai version)
-- Month boundaries and days are Asia/Bangkok. For each day the rate card with the greatest
-- effective_from <= that day applies; an activity the card does not list is not charged. The
-- quantities are:
--   storage_unit_day   units in stock at the END of the day (all locations, damaged included),
--                      summed over the days: sum of qty_change of the customer's products up to
--                      the end of the day
--   receive_unit       units received (movement types receive and import)
--   issue_unit         units issued on goods issues (movement type issue)
--   return_unit        units returned (movement type return)
--   order_pick_pack    orders SHIPPED that day
--   order_extra_item   for each order shipped that day: units in the order beyond the first
--   monthly_minimum    tops the invoice up to the minimum when the lines above add up to less
--                      (the rate in effect on the last billed day; manual charges are not counted)
-- Lines are grouped by activity and price, so a price change in the middle of a month gives two
-- lines. Each line: amount = round(quantity x unit price, 2). Subtotal = sum of the lines (manual
-- charges included), VAT = round(subtotal x vat_rate / 100, 2), total = subtotal + VAT.

-- ---------------------------------------------------------------------------------------------
-- Invoice numbers: INV-YYYYMM-#### per billed month, from the same counter table as the other
-- document numbers (the upsert locks the counter row, so two finalizations never get one number).
-- ---------------------------------------------------------------------------------------------
create function private.next_invoice_no(p_month date)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_no integer;
begin
  insert into private.document_counters as c (prefix, day, last_no)
  values ('INV', p_month, 1)
  on conflict (prefix, day) do update set last_no = c.last_no + 1
  returning c.last_no into v_no;
  return 'INV-' || to_char(p_month, 'YYYYMM') || '-' || lpad(v_no::text, 4, '0');
end;
$$;

-- ---------------------------------------------------------------------------------------------
-- The automatic lines of an invoice for one customer and month (manual charges are not here).
-- ---------------------------------------------------------------------------------------------
create function private.compute_invoice_lines(p_customer_id uuid, p_month date)
returns table (
  sort_base integer,
  line_type text,
  description_th text,
  unit_th text,
  quantity numeric,
  unit_price numeric,
  amount numeric,
  detail jsonb,
  first_day date
)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_first date := date_trunc('month', p_month)::date;
  v_next date := (date_trunc('month', p_month) + interval '1 month')::date;
  v_today date := (now() at time zone 'Asia/Bangkok')::date;
  v_last date;
  v_start timestamptz;
  v_end timestamptz;
begin
  -- A month that has not ended yet is billed up to today.
  v_last := least(v_next - 1, v_today);
  if v_last < v_first then
    return;
  end if;
  v_start := v_first::timestamp at time zone 'Asia/Bangkok';
  v_end := (v_last + 1)::timestamp at time zone 'Asia/Bangkok';

  return query
  with days as (
    select g.d::date as day
      from generate_series(v_first::timestamp, v_last::timestamp, interval '1 day') as g (d)
  ), card as (
    select d.day,
           (select rc.id from public.rate_cards rc
             where rc.customer_id = p_customer_id and rc.effective_from <= d.day
             order by rc.effective_from desc limit 1) as card_id
      from days d
  ), rates as (
    select c.day, l.activity, l.unit_price
      from card c
      join public.rate_card_lines l on l.rate_card_id = c.card_id
  ), prods as (
    select p.id from public.products p where p.customer_id = p_customer_id
  ), opening as (
    -- stock before the first day of the month, straight from the ledger
    select coalesce(sum(m.qty_change), 0)::numeric as units
      from public.stock_movements m
     where m.product_id in (select id from prods) and m.created_at < v_start
  ), moves as (
    select (m.created_at at time zone 'Asia/Bangkok')::date as day, m.movement_type, m.qty_change
      from public.stock_movements m
     where m.product_id in (select id from prods) and m.created_at >= v_start and m.created_at < v_end
  ), daily as (
    select mv.day, sum(mv.qty_change)::numeric as delta from moves mv group by mv.day
  ), stock_day as (
    -- end-of-day stock: the opening stock plus every movement up to and including that day
    select d.day, (select o.units from opening o) + sum(coalesce(dd.delta, 0)) over (order by d.day) as units
      from days d
      left join daily dd on dd.day = d.day
  ), shipped as (
    select (o.shipped_at at time zone 'Asia/Bangkok')::date as day,
           greatest(coalesce((select sum(oi.qty) from public.order_items oi where oi.order_id = o.id), 0) - 1, 0)::numeric as extra
      from public.orders o
     where o.customer_id = p_customer_id and o.status = 'shipped'
       and o.shipped_at >= v_start and o.shipped_at < v_end
  ), qty as (
    select mv.day, 'receive_unit'::text as activity, sum(mv.qty_change)::numeric as q
      from moves mv where mv.movement_type in ('receive', 'import') and mv.qty_change > 0 group by mv.day
    union all
    select mv.day, 'issue_unit', sum(-mv.qty_change)::numeric
      from moves mv where mv.movement_type = 'issue' and mv.qty_change < 0 group by mv.day
    union all
    select mv.day, 'return_unit', sum(mv.qty_change)::numeric
      from moves mv where mv.movement_type = 'return' and mv.qty_change > 0 group by mv.day
    union all
    select s.day, 'storage_unit_day', s.units from stock_day s
    union all
    select sh.day, 'order_pick_pack', count(*)::numeric from shipped sh group by sh.day
    union all
    select sh.day, 'order_extra_item', sum(sh.extra) from shipped sh group by sh.day
  ), priced as (
    select q.day, q.activity, q.q, r.unit_price
      from qty q
      join rates r on r.day = q.day and r.activity = q.activity
     where q.q > 0 and r.unit_price > 0
  ), grouped as (
    select p.activity, p.unit_price,
           sum(p.q) as quantity,
           min(p.day) as first_day,
           max(p.day) as last_day,
           jsonb_agg(jsonb_build_object('day', p.day, 'quantity', p.q) order by p.day) as detail,
           count(*) over (partition by p.activity) as prices
      from priced p
     group by p.activity, p.unit_price
  ), built as (
    select case g.activity
             when 'storage_unit_day' then 10 when 'receive_unit' then 20 when 'issue_unit' then 30
             when 'order_pick_pack' then 40 when 'order_extra_item' then 50 else 60 end as sort_base,
           case g.activity
             when 'storage_unit_day' then 'storage' when 'receive_unit' then 'receive'
             when 'issue_unit' then 'issue' when 'order_pick_pack' then 'pick_order'
             when 'order_extra_item' then 'pick_extra_item' else 'return' end as line_type,
           (case g.activity
              when 'storage_unit_day' then 'ค่าฝากสินค้า'
              when 'receive_unit' then 'ค่ารับสินค้าเข้า'
              when 'issue_unit' then 'ค่าเบิกสินค้าออก'
              when 'order_pick_pack' then 'ค่าหยิบและแพ็กออเดอร์'
              when 'order_extra_item' then 'ค่าหยิบสินค้าชิ้นที่ 2 ขึ้นไปในออเดอร์'
              else 'ค่ารับสินค้าคืน' end)
             || case when g.prices > 1
                     then ' (' || to_char(g.first_day, 'DD/MM') || '–' || to_char(g.last_day, 'DD/MM') || ')'
                     else '' end as description_th,
           case g.activity
             when 'storage_unit_day' then 'ชิ้น-วัน' when 'order_pick_pack' then 'ออเดอร์' else 'ชิ้น' end as unit_th,
           g.quantity,
           g.unit_price,
           round(g.quantity * g.unit_price, 2) as amount,
           g.detail,
           g.first_day
      from grouped g
  ), min_rate as (
    select r.unit_price from rates r where r.activity = 'monthly_minimum' and r.day = v_last
  )
  select b.sort_base, b.line_type, b.description_th, b.unit_th, b.quantity, b.unit_price, b.amount, b.detail, b.first_day
    from built b
  union all
  select 90, 'minimum_topup', 'ปรับให้ครบค่าบริการขั้นต่ำรายเดือน', 'เดือน', 1::numeric, t.amount, t.amount, '[]'::jsonb, v_last
    from (
      select round(m.unit_price - coalesce((select sum(b2.amount) from built b2), 0), 2) as amount
        from min_rate m
    ) t
   where t.amount > 0;
end;
$$;

-- ---------------------------------------------------------------------------------------------
-- Recomputes a draft: its automatic lines, its manual charges as lines, the totals and the
-- snapshots of the seller and buyer blocks. Used by generate_invoice_draft and by the manual
-- charge functions.
-- ---------------------------------------------------------------------------------------------
create function private.rebuild_invoice(p_invoice_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_inv public.invoices%rowtype;
  v_today date := (now() at time zone 'Asia/Bangkok')::date;
  v_vat numeric;
  v_subtotal numeric;
  v_vat_amount numeric;
  v_buyer jsonb;
begin
  select * into v_inv from public.invoices where id = p_invoice_id for update;
  if not found then
    perform private.raise_error('NOT_FOUND', 'invoice');
  end if;
  if v_inv.status <> 'draft' then
    perform private.raise_error('INVOICE_NOT_DRAFT', coalesce(v_inv.invoice_no, p_invoice_id::text));
  end if;

  delete from public.invoice_lines where invoice_id = p_invoice_id;

  insert into public.invoice_lines (
    invoice_id, sort_order, line_type, description_th, unit_th, quantity, unit_price, amount, detail
  )
  select p_invoice_id,
         (row_number() over (order by c.sort_base, c.first_day, c.unit_price))::integer,
         c.line_type, c.description_th, c.unit_th, c.quantity, c.unit_price, c.amount, c.detail
    from private.compute_invoice_lines(v_inv.customer_id, v_inv.period_month) c;

  insert into public.invoice_lines (
    invoice_id, sort_order, line_type, description_th, unit_th, quantity, unit_price, amount, detail, adjustment_id
  )
  select p_invoice_id,
         1000 + (row_number() over (order by a.created_at, a.id))::integer,
         'adjustment', a.description_th, '', a.quantity, a.unit_price,
         round(a.quantity * a.unit_price, 2), '[]'::jsonb, a.id
    from public.invoice_adjustments a
   where a.invoice_id = p_invoice_id;

  select coalesce(sum(l.amount), 0) into v_subtotal from public.invoice_lines l where l.invoice_id = p_invoice_id;
  if v_subtotal < 0 then
    perform private.raise_error('INVOICE_NEGATIVE', v_subtotal::text);
  end if;

  select coalesce((select (s.value #>> '{}')::numeric from public.app_settings s where s.key = 'vat_rate'), 7)
    into v_vat;
  v_vat_amount := round(v_subtotal * v_vat / 100, 2);

  select jsonb_build_object(
           'code', c.code, 'name', c.name, 'address', c.address,
           'contact_name', c.contact_name, 'phone', c.phone, 'email', c.email)
    into v_buyer
    from public.customers c where c.id = v_inv.customer_id;

  update public.invoices
     set subtotal = v_subtotal,
         vat_rate = v_vat,
         vat_amount = v_vat_amount,
         total = v_subtotal + v_vat_amount,
         is_preview = v_today < (date_trunc('month', v_inv.period_month) + interval '1 month')::date,
         seller_profile = coalesce((select s.value from public.app_settings s where s.key = 'company_profile'), '{}'::jsonb),
         buyer_profile = coalesce(v_buyer, '{}'::jsonb),
         generated_at = now(),
         generated_by = auth.uid()
   where id = p_invoice_id;
end;
$$;

revoke all on function private.next_invoice_no(date) from public, anon, authenticated;
revoke all on function private.compute_invoice_lines(uuid, date) from public, anon, authenticated;
revoke all on function private.rebuild_invoice(uuid) from public, anon, authenticated;

-- ---------------------------------------------------------------------------------------------
-- generate_invoice_draft: admin. A draft for the month is created, or the existing draft is
-- recomputed (its manual charges stay). A finalized month fails with INVOICE_FINALIZED (void the
-- invoice first). A month that has not ended yet gives a preview that cannot be finalized.
-- ---------------------------------------------------------------------------------------------
create function public.generate_invoice_draft(p_customer_id uuid, p_month date, p_idempotency_key uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_today date := (now() at time zone 'Asia/Bangkok')::date;
  v_first date;
  v_replay jsonb;
  v_customer public.customers%rowtype;
  v_existing public.invoices%rowtype;
  v_id uuid;
  v_replaced boolean := false;
  v_inv public.invoices%rowtype;
  v_vat numeric;
  v_lines integer;
  v_result jsonb;
begin
  if auth.uid() is null or not (select private.is_admin()) then
    perform private.raise_error('FORBIDDEN', 'admin with a verified second step only');
  end if;

  v_replay := private.idem_begin(
    p_idempotency_key, 'generate_invoice_draft',
    jsonb_build_object('customer_id', p_customer_id, 'month', p_month)
  );
  if v_replay is not null then
    return v_replay;
  end if;

  if p_month is null or p_month < date '2000-01-01' then
    perform private.raise_error('VALIDATION_FAILED', 'month');
  end if;
  v_first := date_trunc('month', p_month)::date;
  if v_first > date_trunc('month', v_today)::date then
    perform private.raise_error('PERIOD_NOT_STARTED', to_char(v_first, 'YYYY-MM'));
  end if;

  select * into v_customer from public.customers where id = p_customer_id;
  if not found then
    perform private.raise_error('NOT_FOUND', 'customer');
  end if;

  -- One generation at a time per customer and month.
  perform pg_advisory_xact_lock(hashtextextended('invoice:' || p_customer_id::text || ':' || v_first::text, 0));

  select * into v_existing
    from public.invoices i
   where i.customer_id = p_customer_id and i.period_month = v_first and i.status <> 'void'
     for update;
  if found then
    if v_existing.status = 'finalized' then
      perform private.raise_error('INVOICE_FINALIZED', v_existing.invoice_no);
    end if;
    v_id := v_existing.id;
    v_replaced := true;
  else
    select coalesce((select (s.value #>> '{}')::numeric from public.app_settings s where s.key = 'vat_rate'), 7)
      into v_vat;
    insert into public.invoices (customer_id, period_month, vat_rate, generated_by)
    values (p_customer_id, v_first, v_vat, auth.uid())
    returning id into v_id;
  end if;

  perform private.rebuild_invoice(v_id);

  select * into v_inv from public.invoices where id = v_id;
  select count(*) into v_lines from public.invoice_lines where invoice_id = v_id;
  v_result := jsonb_build_object(
    'id', v_id, 'status', v_inv.status, 'is_preview', v_inv.is_preview, 'replaced', v_replaced,
    'subtotal', v_inv.subtotal, 'vat_rate', v_inv.vat_rate, 'vat_amount', v_inv.vat_amount,
    'total', v_inv.total, 'lines', v_lines
  );
  perform private.idem_finish(p_idempotency_key, v_result);
  return v_result;
end;
$$;

-- ---------------------------------------------------------------------------------------------
-- finalize_invoice: admin. The month must have ended (PERIOD_NOT_CLOSED); the draft must have
-- been computed after it ended and with the current company profile and VAT rate (INVOICE_STALE,
-- compute it again). The invoice number is assigned here.
-- ---------------------------------------------------------------------------------------------
create function public.finalize_invoice(p_invoice_id uuid, p_idempotency_key uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_today date := (now() at time zone 'Asia/Bangkok')::date;
  v_replay jsonb;
  v_inv public.invoices%rowtype;
  v_profile jsonb;
  v_vat numeric;
  v_no text;
  v_result jsonb;
begin
  if auth.uid() is null or not (select private.is_admin()) then
    perform private.raise_error('FORBIDDEN', 'admin with a verified second step only');
  end if;

  v_replay := private.idem_begin(
    p_idempotency_key, 'finalize_invoice', jsonb_build_object('invoice_id', p_invoice_id)
  );
  if v_replay is not null then
    return v_replay;
  end if;

  select * into v_inv from public.invoices where id = p_invoice_id for update;
  if not found then
    perform private.raise_error('NOT_FOUND', 'invoice');
  end if;
  if v_inv.status = 'finalized' then
    perform private.raise_error('INVOICE_FINALIZED', v_inv.invoice_no);
  end if;
  if v_inv.status <> 'draft' then
    perform private.raise_error('INVOICE_NOT_DRAFT', v_inv.invoice_no);
  end if;
  if v_today < (v_inv.period_month + interval '1 month')::date then
    perform private.raise_error('PERIOD_NOT_CLOSED', to_char(v_inv.period_month, 'YYYY-MM'));
  end if;

  v_profile := coalesce((select s.value from public.app_settings s where s.key = 'company_profile'), '{}'::jsonb);
  select coalesce((select (s.value #>> '{}')::numeric from public.app_settings s where s.key = 'vat_rate'), 7)
    into v_vat;
  if v_inv.is_preview or v_inv.seller_profile is distinct from v_profile or v_inv.vat_rate is distinct from v_vat then
    perform private.raise_error('INVOICE_STALE', to_char(v_inv.period_month, 'YYYY-MM'));
  end if;

  v_no := private.next_invoice_no(v_inv.period_month);
  update public.invoices
     set status = 'finalized', invoice_no = v_no, finalized_at = now(), finalized_by = auth.uid()
   where id = p_invoice_id;

  v_result := jsonb_build_object('id', p_invoice_id, 'invoice_no', v_no, 'total', v_inv.total);
  perform private.idem_finish(p_idempotency_key, v_result);
  return v_result;
end;
$$;

-- ---------------------------------------------------------------------------------------------
-- void_invoice: admin, a finalized invoice, with a reason of at least 5 characters. A new draft
-- can be generated for the month afterwards.
-- ---------------------------------------------------------------------------------------------
create function public.void_invoice(p_invoice_id uuid, p_reason text, p_idempotency_key uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_reason text := nullif(btrim(p_reason), '');
  v_replay jsonb;
  v_inv public.invoices%rowtype;
  v_result jsonb;
begin
  if auth.uid() is null or not (select private.is_admin()) then
    perform private.raise_error('FORBIDDEN', 'admin with a verified second step only');
  end if;

  v_replay := private.idem_begin(
    p_idempotency_key, 'void_invoice', jsonb_build_object('invoice_id', p_invoice_id, 'reason', v_reason)
  );
  if v_replay is not null then
    return v_replay;
  end if;

  if v_reason is null or char_length(v_reason) < 5 then
    perform private.raise_error('REASON_REQUIRED', 'a reason of at least 5 characters is required');
  end if;
  if char_length(v_reason) > 500 then
    perform private.raise_error('VALIDATION_FAILED', 'reason is longer than 500 characters');
  end if;

  select * into v_inv from public.invoices where id = p_invoice_id for update;
  if not found then
    perform private.raise_error('NOT_FOUND', 'invoice');
  end if;
  if v_inv.status <> 'finalized' then
    perform private.raise_error('INVOICE_NOT_FINALIZED', coalesce(v_inv.invoice_no, p_invoice_id::text));
  end if;

  update public.invoices
     set status = 'void', voided_at = now(), voided_by = auth.uid(), void_reason = v_reason
   where id = p_invoice_id;

  v_result := jsonb_build_object('id', p_invoice_id, 'invoice_no', v_inv.invoice_no);
  perform private.idem_finish(p_idempotency_key, v_result);
  return v_result;
end;
$$;

-- ---------------------------------------------------------------------------------------------
-- Manual charges on a draft: add and remove. The draft is recomputed, so its totals follow.
-- ---------------------------------------------------------------------------------------------
create function public.add_invoice_adjustment(
  p_invoice_id uuid,
  p_description_th text,
  p_quantity numeric,
  p_unit_price numeric,
  p_reason text,
  p_idempotency_key uuid
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_description text := nullif(btrim(p_description_th), '');
  v_reason text := nullif(btrim(p_reason), '');
  v_replay jsonb;
  v_inv public.invoices%rowtype;
  v_id uuid;
  v_result jsonb;
begin
  if auth.uid() is null or not (select private.is_admin()) then
    perform private.raise_error('FORBIDDEN', 'admin with a verified second step only');
  end if;

  v_replay := private.idem_begin(
    p_idempotency_key, 'add_invoice_adjustment',
    jsonb_build_object(
      'invoice_id', p_invoice_id, 'description', v_description, 'quantity', p_quantity,
      'unit_price', p_unit_price, 'reason', v_reason)
  );
  if v_replay is not null then
    return v_replay;
  end if;

  if v_description is null or char_length(v_description) > 200 then
    perform private.raise_error('VALIDATION_FAILED', 'description must be 1-200 characters');
  end if;
  if p_quantity is null or p_quantity <= 0 or p_quantity > 99999999 or round(p_quantity, 2) <> p_quantity then
    perform private.raise_error('VALIDATION_FAILED', 'quantity must be above 0, at most 2 decimals');
  end if;
  if p_unit_price is null or p_unit_price = 0 or abs(p_unit_price) > 9999999 or round(p_unit_price, 4) <> p_unit_price then
    perform private.raise_error('VALIDATION_FAILED', 'unit price must not be 0, at most 4 decimals');
  end if;
  if v_reason is null or char_length(v_reason) < 5 then
    perform private.raise_error('REASON_REQUIRED', 'a reason of at least 5 characters is required');
  end if;
  if char_length(v_reason) > 500 then
    perform private.raise_error('VALIDATION_FAILED', 'reason is longer than 500 characters');
  end if;

  select * into v_inv from public.invoices where id = p_invoice_id for update;
  if not found then
    perform private.raise_error('NOT_FOUND', 'invoice');
  end if;
  if v_inv.status <> 'draft' then
    perform private.raise_error('INVOICE_NOT_DRAFT', coalesce(v_inv.invoice_no, p_invoice_id::text));
  end if;

  insert into public.invoice_adjustments (invoice_id, description_th, quantity, unit_price, reason, created_by)
  values (p_invoice_id, v_description, p_quantity, p_unit_price, v_reason, auth.uid())
  returning id into v_id;

  perform private.rebuild_invoice(p_invoice_id);

  v_result := jsonb_build_object('id', v_id, 'invoice_id', p_invoice_id);
  perform private.idem_finish(p_idempotency_key, v_result);
  return v_result;
end;
$$;

create function public.remove_invoice_adjustment(p_adjustment_id uuid, p_idempotency_key uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_replay jsonb;
  v_adjustment public.invoice_adjustments%rowtype;
  v_inv public.invoices%rowtype;
  v_result jsonb;
begin
  if auth.uid() is null or not (select private.is_admin()) then
    perform private.raise_error('FORBIDDEN', 'admin with a verified second step only');
  end if;

  v_replay := private.idem_begin(
    p_idempotency_key, 'remove_invoice_adjustment', jsonb_build_object('adjustment_id', p_adjustment_id)
  );
  if v_replay is not null then
    return v_replay;
  end if;

  select * into v_adjustment from public.invoice_adjustments where id = p_adjustment_id;
  if not found then
    perform private.raise_error('NOT_FOUND', 'adjustment');
  end if;
  select * into v_inv from public.invoices where id = v_adjustment.invoice_id for update;
  if v_inv.status <> 'draft' then
    perform private.raise_error('INVOICE_NOT_DRAFT', coalesce(v_inv.invoice_no, v_inv.id::text));
  end if;

  delete from public.invoice_lines where adjustment_id = p_adjustment_id;
  delete from public.invoice_adjustments where id = p_adjustment_id;
  perform private.rebuild_invoice(v_inv.id);

  v_result := jsonb_build_object('invoice_id', v_inv.id);
  perform private.idem_finish(p_idempotency_key, v_result);
  return v_result;
end;
$$;

-- ---------------------------------------------------------------------------------------------
-- save_rate_card: admin. Sets the rates of a customer from a date on: a new card, or the lines of
-- the card with that date replaced (the placeholder card included). Replacing is refused once a
-- finalized invoice exists for that month or a later one (RATE_CARD_IN_USE): add a new card that
-- starts later instead. p_lines: [{"activity": "receive_unit", "unit_price": "1.50"}, ...]; an
-- activity that is not listed is not charged.
-- ---------------------------------------------------------------------------------------------
create function public.save_rate_card(
  p_customer_id uuid,
  p_effective_from date,
  p_lines jsonb,
  p_note text,
  p_idempotency_key uuid
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_note text := nullif(btrim(p_note), '');
  v_today date := (now() at time zone 'Asia/Bangkok')::date;
  v_replay jsonb;
  v_card public.rate_cards%rowtype;
  v_card_id uuid;
  v_replaced boolean := false;
  v_line jsonb;
  v_activity text;
  v_price text;
  v_seen text[] := '{}';
  v_result jsonb;
begin
  if auth.uid() is null or not (select private.is_admin()) then
    perform private.raise_error('FORBIDDEN', 'admin with a verified second step only');
  end if;

  v_replay := private.idem_begin(
    p_idempotency_key, 'save_rate_card',
    jsonb_build_object('customer_id', p_customer_id, 'effective_from', p_effective_from, 'lines', p_lines, 'note', v_note)
  );
  if v_replay is not null then
    return v_replay;
  end if;

  if p_effective_from is null or p_effective_from < date '2000-01-01' or p_effective_from > v_today + 366 then
    perform private.raise_error('VALIDATION_FAILED', 'effective date');
  end if;
  if char_length(v_note) > 500 then
    perform private.raise_error('VALIDATION_FAILED', 'note is longer than 500 characters');
  end if;
  if p_lines is null or jsonb_typeof(p_lines) <> 'array' or jsonb_array_length(p_lines) > 7 then
    perform private.raise_error('VALIDATION_FAILED', 'lines must be a list of at most 7 rates');
  end if;
  for v_line in select e.value from jsonb_array_elements(p_lines) as e loop
    if jsonb_typeof(v_line) <> 'object' then
      perform private.raise_error('VALIDATION_FAILED', 'a rate must be an object');
    end if;
    v_activity := v_line ->> 'activity';
    v_price := btrim(v_line ->> 'unit_price');
    if v_activity is null or v_activity <> all (array[
         'receive_unit', 'issue_unit', 'order_pick_pack', 'order_extra_item',
         'return_unit', 'storage_unit_day', 'monthly_minimum']) then
      perform private.raise_error('VALIDATION_FAILED', 'activity');
    end if;
    if v_activity = any (v_seen) then
      perform private.raise_error('VALIDATION_FAILED', 'activity listed twice: ' || v_activity);
    end if;
    v_seen := v_seen || v_activity;
    if v_price is null or v_price !~ '^[0-9]{1,8}(\.[0-9]{1,4})?$' then
      perform private.raise_error('VALIDATION_FAILED', 'unit price of ' || v_activity);
    end if;
  end loop;

  perform pg_advisory_xact_lock(hashtextextended('rate-card:' || p_customer_id::text, 0));
  if not exists (select 1 from public.customers c where c.id = p_customer_id) then
    perform private.raise_error('NOT_FOUND', 'customer');
  end if;

  select * into v_card
    from public.rate_cards rc
   where rc.customer_id = p_customer_id and rc.effective_from = p_effective_from
     for update;
  if found then
    if exists (
      select 1 from public.invoices i
       where i.customer_id = p_customer_id and i.status = 'finalized'
         and i.period_month >= date_trunc('month', p_effective_from)::date
    ) then
      perform private.raise_error('RATE_CARD_IN_USE', to_char(p_effective_from, 'YYYY-MM-DD'));
    end if;
    v_card_id := v_card.id;
    v_replaced := true;
    delete from public.rate_card_lines where rate_card_id = v_card_id;
    update public.rate_cards
       set is_sample = false, note = v_note, updated_by = auth.uid(), updated_at = now()
     where id = v_card_id;
  else
    insert into public.rate_cards (customer_id, effective_from, is_sample, note, created_by, updated_by)
    values (p_customer_id, p_effective_from, false, v_note, auth.uid(), auth.uid())
    returning id into v_card_id;
  end if;

  insert into public.rate_card_lines (rate_card_id, activity, unit_price)
  select v_card_id, e.value ->> 'activity', (btrim(e.value ->> 'unit_price'))::numeric
    from jsonb_array_elements(p_lines) as e;

  v_result := jsonb_build_object('id', v_card_id, 'replaced', v_replaced);
  perform private.idem_finish(p_idempotency_key, v_result);
  return v_result;
end;
$$;

-- ---------------------------------------------------------------------------------------------
-- dashboard_billing_actions: what needs a person, for the "ต้องดำเนินการ" list. Counts waiting for
-- approval (staff and admin) and, for an admin, the draft invoices of last month. Security invoker:
-- row-level security shows invoices to an MFA-verified admin only.
-- ---------------------------------------------------------------------------------------------
create function public.dashboard_billing_actions()
returns table (
  kind text,
  ref_id uuid,
  label text,
  customer_code text,
  at timestamptz
)
language plpgsql
stable
security invoker
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_last_month date := (date_trunc('month', now() at time zone 'Asia/Bangkok') - interval '1 month')::date;
begin
  if auth.uid() is null or not (select private.is_staff()) then
    perform private.raise_error('FORBIDDEN', 'staff only');
  end if;

  return query
  select 'count_approval'::text, sc.id, sc.count_no, w.code, sc.submitted_at
    from public.stock_counts sc
    join public.warehouses w on w.id = sc.warehouse_id
   where sc.status = 'submitted'
  union all
  select 'invoice_draft'::text, i.id, to_char(i.period_month, 'YYYY-MM'), c.code, i.generated_at
    from public.invoices i
    join public.customers c on c.id = i.customer_id
   where i.status = 'draft' and i.period_month = v_last_month
  order by 5;
end;
$$;

-- ---------------------------------------------------------------------------------------------
-- Grants
-- ---------------------------------------------------------------------------------------------
revoke execute on function public.generate_invoice_draft(uuid, date, uuid) from public, anon;
revoke execute on function public.finalize_invoice(uuid, uuid) from public, anon;
revoke execute on function public.void_invoice(uuid, text, uuid) from public, anon;
revoke execute on function public.add_invoice_adjustment(uuid, text, numeric, numeric, text, uuid) from public, anon;
revoke execute on function public.remove_invoice_adjustment(uuid, uuid) from public, anon;
revoke execute on function public.save_rate_card(uuid, date, jsonb, text, uuid) from public, anon;
revoke execute on function public.dashboard_billing_actions() from public, anon;
grant execute on function public.generate_invoice_draft(uuid, date, uuid) to authenticated;
grant execute on function public.finalize_invoice(uuid, uuid) to authenticated;
grant execute on function public.void_invoice(uuid, text, uuid) to authenticated;
grant execute on function public.add_invoice_adjustment(uuid, text, numeric, numeric, text, uuid) to authenticated;
grant execute on function public.remove_invoice_adjustment(uuid, uuid) to authenticated;
grant execute on function public.save_rate_card(uuid, date, jsonb, text, uuid) to authenticated;
grant execute on function public.dashboard_billing_actions() to authenticated;
