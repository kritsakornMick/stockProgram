-- Phase 5 / C: service billing. Rate cards per customer (activity based, effective dated), monthly
-- invoices computed from the ledger and the orders, manual charges while an invoice is a draft,
-- and immutable finalized invoices (void is the only change).
--
-- Money is numeric and is calculated here; the app only formats it. Business days and month
-- boundaries are Asia/Bangkok. Admin tables: rate cards, invoices, their lines and adjustments are
-- readable by an MFA-verified admin only; a customer reads only its own FINALIZED invoices and
-- their lines. Nobody writes directly: the RPCs of the next migration do.

-- ---------------------------------------------------------------------------------------------
-- Settings: the VAT rate and the company profile of the invoice header
-- ---------------------------------------------------------------------------------------------
alter table public.app_settings drop constraint app_settings_value_type;
alter table public.app_settings
  add constraint app_settings_value_type check (
    (key <> 'adjust_admin_threshold' or (jsonb_typeof(value) = 'number' and value::text ~ '^[0-9]{1,9}$'))
    and (key <> 'serial_default_new_products' or jsonb_typeof(value) = 'boolean')
    and (key not like 'feature\_%' or jsonb_typeof(value) = 'boolean')
    and (key <> 'sla_cutoff_hour' or (jsonb_typeof(value) = 'number' and value::text ~ '^([0-9]|1[0-9]|2[0-3])$'))
    and (key <> 'public_tracking_enabled' or jsonb_typeof(value) = 'boolean')
    -- 0 to 100 with up to two decimals
    and (key <> 'vat_rate' or (jsonb_typeof(value) = 'number' and value::text ~ '^(100|[0-9]{1,2}(\.[0-9]{1,2})?)$'))
    and (key <> 'company_profile' or (jsonb_typeof(value) = 'object' and char_length(value::text) <= 4000))
  );

-- The seller block of the invoice. "sample": true means the owner has not filled it in yet; saving
-- it from the settings page clears the flag.
insert into public.app_settings (key, value) values
  ('vat_rate', '7'::jsonb),
  ('company_profile', jsonb_build_object(
    'sample', true,
    'name', 'Pinnacle Express (ตัวอย่าง)',
    'tax_id', '',
    'branch', '',
    'address', 'เลขที่ 1 ถนนตัวอย่าง แขวงตัวอย่าง เขตตัวอย่าง กรุงเทพมหานคร 10000 (ข้อมูลตัวอย่าง)',
    'phone', '',
    'email', '',
    'payment_note', 'ชำระเงินภายใน 30 วัน (ข้อความตัวอย่าง)'
  ))
on conflict (key) do nothing;

-- ---------------------------------------------------------------------------------------------
-- Rate cards: the price of each activity for one customer from a date on. The rate of a day is the
-- card with the greatest effective_from <= that day; an activity missing from the card is not
-- charged. is_sample marks the placeholder rates every customer starts with.
-- ---------------------------------------------------------------------------------------------
create table public.rate_cards (
  id uuid primary key default gen_random_uuid(),
  customer_id uuid not null references public.customers (id),
  effective_from date not null check (effective_from >= date '2000-01-01'),
  is_sample boolean not null default false,
  note text check (note is null or char_length(note) <= 500),
  created_by uuid,
  created_at timestamptz not null default now(),
  updated_by uuid,
  updated_at timestamptz not null default now(),
  constraint rate_cards_customer_date_key unique (customer_id, effective_from)
);

create table public.rate_card_lines (
  rate_card_id uuid not null references public.rate_cards (id),
  activity text not null check (
    activity in (
      'receive_unit', 'issue_unit', 'order_pick_pack', 'order_extra_item',
      'return_unit', 'storage_unit_day', 'monthly_minimum'
    )
  ),
  unit_price numeric(12, 4) not null check (unit_price >= 0),
  primary key (rate_card_id, activity)
);

create trigger rate_cards_audit
  after insert or update or delete on public.rate_cards
  for each row execute function private.audit_row();
create trigger rate_card_lines_audit
  after insert or update or delete on public.rate_card_lines
  for each row execute function private.audit_row('rate_card_id');

-- ---------------------------------------------------------------------------------------------
-- Invoices ("ใบแจ้งค่าบริการ", not a tax invoice) and their lines
-- ---------------------------------------------------------------------------------------------
create table public.invoices (
  id uuid primary key default gen_random_uuid(),
  -- INV-YYYYMM-####, assigned when the invoice is finalized
  invoice_no text unique,
  customer_id uuid not null references public.customers (id),
  -- the first day of the billed month (Bangkok)
  period_month date not null check (period_month = date_trunc('month', period_month)::date),
  status text not null default 'draft' check (status in ('draft', 'finalized', 'void')),
  -- true when the draft was computed before the month ended: it can be looked at, not finalized
  is_preview boolean not null default false,
  subtotal numeric(12, 2) not null default 0 check (subtotal >= 0),
  vat_rate numeric(5, 2) not null check (vat_rate between 0 and 100),
  vat_amount numeric(12, 2) not null default 0,
  total numeric(12, 2) not null default 0,
  -- the seller and buyer blocks as they were when the draft was computed
  seller_profile jsonb not null default '{}'::jsonb,
  buyer_profile jsonb not null default '{}'::jsonb,
  generated_at timestamptz not null default now(),
  generated_by uuid not null,
  finalized_at timestamptz,
  finalized_by uuid,
  voided_at timestamptz,
  voided_by uuid,
  void_reason text check (void_reason is null or char_length(void_reason) between 5 and 500),
  constraint invoices_state check (
    (status = 'draft' and invoice_no is null and finalized_at is null and voided_at is null)
    or (status = 'finalized' and invoice_no is not null and finalized_at is not null and voided_at is null)
    or (status = 'void' and invoice_no is not null and finalized_at is not null and voided_at is not null and void_reason is not null)
  )
);

-- One live (draft or finalized) invoice per customer and month; a void one makes room for a new draft.
create unique index invoices_one_live_per_month
  on public.invoices (customer_id, period_month) where status <> 'void';
create index invoices_customer_period_idx on public.invoices (customer_id, period_month desc);
create index invoices_status_period_idx on public.invoices (status, period_month);

-- Charges an admin adds by hand while the invoice is a draft (labels, EMS ...). A negative price
-- is a credit. Each one becomes a line of the invoice.
create table public.invoice_adjustments (
  id uuid primary key default gen_random_uuid(),
  invoice_id uuid not null references public.invoices (id),
  description_th text not null check (char_length(description_th) between 1 and 200),
  quantity numeric(14, 2) not null check (quantity > 0),
  unit_price numeric(12, 4) not null check (unit_price <> 0),
  reason text not null check (char_length(reason) between 5 and 500),
  created_by uuid not null,
  created_at timestamptz not null default now()
);

create index invoice_adjustments_invoice_idx on public.invoice_adjustments (invoice_id);

create table public.invoice_lines (
  id uuid primary key default gen_random_uuid(),
  invoice_id uuid not null references public.invoices (id),
  sort_order integer not null,
  line_type text not null check (
    line_type in (
      'storage', 'receive', 'issue', 'pick_order', 'pick_extra_item', 'return',
      'minimum_topup', 'adjustment'
    )
  ),
  description_th text not null,
  -- "ชิ้น", "ชิ้น-วัน", "ออเดอร์" ...
  unit_th text not null default '',
  quantity numeric(14, 2) not null,
  unit_price numeric(12, 4) not null,
  amount numeric(12, 2) not null,
  -- the day-by-day quantities behind the line: [{"day": "2026-09-01", "quantity": 120}, ...]
  detail jsonb not null default '[]'::jsonb,
  adjustment_id uuid references public.invoice_adjustments (id),
  constraint invoice_lines_order_key unique (invoice_id, sort_order)
);

create index invoice_lines_adjustment_idx on public.invoice_lines (adjustment_id) where adjustment_id is not null;

-- ---------------------------------------------------------------------------------------------
-- Immutability. A finalized invoice never changes except to be voided (status, voided_at,
-- voided_by, void_reason); a void one never changes. Lines and adjustments belong to a draft only.
-- ---------------------------------------------------------------------------------------------
create function private.guard_invoice()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'DELETE' then
    perform private.raise_error('IMMUTABLE_RECORD', tg_table_name);
  end if;
  if old.status = 'draft' then
    return new;
  end if;
  if old.status = 'finalized' and new.status = 'void'
     and (to_jsonb(new) - 'status' - 'voided_at' - 'voided_by' - 'void_reason')
       = (to_jsonb(old) - 'status' - 'voided_at' - 'voided_by' - 'void_reason') then
    return new;
  end if;
  perform private.raise_error('IMMUTABLE_RECORD', tg_table_name);
  return null;
end;
$$;

create trigger invoices_guard
  before update or delete on public.invoices
  for each row execute function private.guard_invoice();

create function private.guard_invoice_child()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_invoice uuid := coalesce(new.invoice_id, old.invoice_id);
begin
  if not exists (select 1 from public.invoices i where i.id = v_invoice and i.status = 'draft') then
    perform private.raise_error('IMMUTABLE_RECORD', tg_table_name);
  end if;
  return coalesce(new, old);
end;
$$;

create trigger invoice_lines_guard
  before insert or update or delete on public.invoice_lines
  for each row execute function private.guard_invoice_child();
create trigger invoice_adjustments_guard
  before insert or update or delete on public.invoice_adjustments
  for each row execute function private.guard_invoice_child();

create trigger invoices_audit
  after insert or update or delete on public.invoices
  for each row execute function private.audit_row();
create trigger invoice_adjustments_audit
  after insert or update or delete on public.invoice_adjustments
  for each row execute function private.audit_row();

revoke all on function private.guard_invoice() from public, anon, authenticated;
revoke all on function private.guard_invoice_child() from public, anon, authenticated;

-- ---------------------------------------------------------------------------------------------
-- RLS
-- ---------------------------------------------------------------------------------------------
alter table public.rate_cards enable row level security;
alter table public.rate_card_lines enable row level security;
alter table public.invoices enable row level security;
alter table public.invoice_lines enable row level security;
alter table public.invoice_adjustments enable row level security;

revoke all on table public.rate_cards from anon, authenticated;
revoke all on table public.rate_card_lines from anon, authenticated;
revoke all on table public.invoices from anon, authenticated;
revoke all on table public.invoice_lines from anon, authenticated;
revoke all on table public.invoice_adjustments from anon, authenticated;

grant select on table public.rate_cards to authenticated;
grant select on table public.rate_card_lines to authenticated;
grant select on table public.invoices to authenticated;
grant select on table public.invoice_lines to authenticated;
grant select on table public.invoice_adjustments to authenticated;

create policy rate_cards_select on public.rate_cards
  for select to authenticated
  using ((select private.is_admin()));
create policy rate_card_lines_select on public.rate_card_lines
  for select to authenticated
  using ((select private.is_admin()));
create policy invoice_adjustments_select on public.invoice_adjustments
  for select to authenticated
  using ((select private.is_admin()));

create policy invoices_select_admin on public.invoices
  for select to authenticated
  using ((select private.is_admin()));
create policy invoices_select_customer on public.invoices
  for select to authenticated
  using (status = 'finalized' and customer_id = (select private.current_customer_id()));

create policy invoice_lines_select_admin on public.invoice_lines
  for select to authenticated
  using ((select private.is_admin()));
create policy invoice_lines_select_customer on public.invoice_lines
  for select to authenticated
  using (exists (
    select 1 from public.invoices i
     where i.id = invoice_lines.invoice_id
       and i.status = 'finalized'
       and i.customer_id = (select private.current_customer_id())
  ));

-- ---------------------------------------------------------------------------------------------
-- Placeholder rates ("ตัวอย่าง") for every customer: the owner has not given the real ones yet.
-- A new customer gets them automatically. An admin replaces them on the rate card page.
-- ---------------------------------------------------------------------------------------------
create function private.create_sample_rate_card(p_customer_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_card uuid;
begin
  insert into public.rate_cards (customer_id, effective_from, is_sample, note)
  values (p_customer_id, date '2026-01-01', true, 'อัตราตัวอย่าง (ยังไม่ใช่อัตราจริง)')
  on conflict on constraint rate_cards_customer_date_key do nothing
  returning id into v_card;
  if v_card is null then
    return;
  end if;
  insert into public.rate_card_lines (rate_card_id, activity, unit_price)
  values
    (v_card, 'receive_unit', 1.00),
    (v_card, 'issue_unit', 1.00),
    (v_card, 'order_pick_pack', 15.00),
    (v_card, 'order_extra_item', 3.00),
    (v_card, 'return_unit', 5.00),
    (v_card, 'storage_unit_day', 0.10),
    (v_card, 'monthly_minimum', 500.00);
end;
$$;

create function private.customers_sample_rate_card()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform private.create_sample_rate_card(new.id);
  return new;
end;
$$;

revoke all on function private.create_sample_rate_card(uuid) from public, anon, authenticated;
revoke all on function private.customers_sample_rate_card() from public, anon, authenticated;

create trigger customers_sample_rate_card
  after insert on public.customers
  for each row execute function private.customers_sample_rate_card();

-- every customer that exists now
do $$
begin
  perform private.create_sample_rate_card(c.id) from public.customers c;
end;
$$;

-- ---------------------------------------------------------------------------------------------
-- Indexes the invoice computation uses
-- ---------------------------------------------------------------------------------------------
create index orders_customer_shipped_idx
  on public.orders (customer_id, shipped_at) where shipped_at is not null;
