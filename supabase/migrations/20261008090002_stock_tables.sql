-- Phase 2 / A1: stock ledger tables, document tables and document numbers.
-- Stock changes only through the RPCs of the following migrations: authenticated has no write
-- grants on any of these tables (docs/STANDARDS.md §5.8).

create type public.movement_type as enum (
  'receive', 'issue', 'adjust', 'transfer_out', 'transfer_in',
  'pick', 'unpick', 'return', 'count', 'import'
);

-- ---------------------------------------------------------------------------------------------
-- stock_levels: current on-hand per product x location x lot (lot_id null = product without lots)
-- ---------------------------------------------------------------------------------------------
create table public.stock_levels (
  id uuid primary key default gen_random_uuid(),
  product_id uuid not null references public.products (id),
  location_id uuid not null references public.locations (id),
  lot_id uuid references public.lots (id),
  on_hand integer not null default 0 check (on_hand >= 0),
  updated_at timestamptz not null default now(),
  constraint stock_levels_key unique nulls not distinct (product_id, location_id, lot_id)
);

create index stock_levels_product_id_idx on public.stock_levels (product_id);
create index stock_levels_location_id_idx on public.stock_levels (location_id);
create index stock_levels_lot_id_idx on public.stock_levels (lot_id) where lot_id is not null;

-- ---------------------------------------------------------------------------------------------
-- stock_movements: the immutable ledger. qty_change is always in the base unit (EA).
-- ---------------------------------------------------------------------------------------------
create table public.stock_movements (
  id bigint generated always as identity primary key,
  product_id uuid not null references public.products (id),
  location_id uuid not null references public.locations (id),
  lot_id uuid references public.lots (id),
  movement_type public.movement_type not null,
  qty_change integer not null check (qty_change <> 0),
  balance_after integer not null check (balance_after >= 0),
  -- What the user typed, for example CS x 3. Both null when the user entered the base unit.
  entered_uom text,
  entered_qty integer,
  reason text,
  reference_type text check (
    reference_type in ('inbound_receipt', 'outbound_issue', 'adjustment', 'transfer', 'stock_import')
  ),
  reference_id uuid,
  actor_id uuid not null,
  created_at timestamptz not null default now(),
  check ((entered_uom is null) = (entered_qty is null))
);

create index stock_movements_product_created_idx on public.stock_movements (product_id, created_at, id);
create index stock_movements_location_created_idx on public.stock_movements (location_id, created_at);
create index stock_movements_reference_idx on public.stock_movements (reference_type, reference_id);
create index stock_movements_actor_created_idx on public.stock_movements (actor_id, created_at);
create index stock_movements_created_idx on public.stock_movements (created_at);
create index stock_movements_lot_id_idx on public.stock_movements (lot_id) where lot_id is not null;

create trigger stock_movements_immutable
  before update or delete on public.stock_movements
  for each row execute function private.prevent_mutation();

-- ---------------------------------------------------------------------------------------------
-- Document numbers: one counter row per (prefix, Bangkok day), locked by the upsert so two
-- concurrent transactions never get the same number (gaps are possible after a rollback).
-- ---------------------------------------------------------------------------------------------
create table private.document_counters (
  prefix text not null,
  day date not null,
  last_no integer not null default 0,
  primary key (prefix, day)
);

alter table private.document_counters enable row level security;
revoke all on table private.document_counters from public, anon, authenticated;

create function private.next_document_no(p_prefix text)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_day date := (now() at time zone 'Asia/Bangkok')::date;
  v_no integer;
begin
  insert into private.document_counters as c (prefix, day, last_no)
  values (p_prefix, v_day, 1)
  on conflict (prefix, day) do update set last_no = c.last_no + 1
  returning c.last_no into v_no;

  return p_prefix || '-' || to_char(v_day, 'YYYYMMDD') || '-' || lpad(v_no::text, 4, '0');
end;
$$;

revoke all on function private.next_document_no(text) from public, anon, authenticated;

-- ---------------------------------------------------------------------------------------------
-- inbound_receipts (goods received note) and the expected lines from the brand owner invoice
-- ---------------------------------------------------------------------------------------------
create table public.inbound_receipts (
  id uuid primary key default gen_random_uuid(),
  receipt_no text not null unique,
  customer_id uuid not null references public.customers (id),
  warehouse_id uuid not null references public.warehouses (id),
  -- UI label: "เลขที่ Invoice เจ้าของสินค้า"
  supplier_invoice_no text check (supplier_invoice_no is null or char_length(supplier_invoice_no) between 1 and 100),
  -- UI label: "กิจกรรม/แคมเปญ"
  activity_ref text check (activity_ref is null or char_length(activity_ref) between 1 and 200),
  -- UI label: "วันที่รับ"
  received_date date not null default ((now() at time zone 'Asia/Bangkok')::date),
  note text check (note is null or char_length(note) <= 1000),
  status text not null default 'open' check (status in ('open', 'closed')),
  discrepancy_note text check (discrepancy_note is null or char_length(discrepancy_note) <= 1000),
  created_by uuid not null,
  created_at timestamptz not null default now(),
  closed_by uuid,
  closed_at timestamptz,
  check ((status = 'closed') = (closed_at is not null))
);

create index inbound_receipts_customer_idx on public.inbound_receipts (customer_id, received_date);
create index inbound_receipts_warehouse_idx on public.inbound_receipts (warehouse_id);
create index inbound_receipts_status_idx on public.inbound_receipts (status, created_at desc);
create index inbound_receipts_invoice_idx on public.inbound_receipts (supplier_invoice_no);

create table public.inbound_receipt_expected (
  id uuid primary key default gen_random_uuid(),
  receipt_id uuid not null references public.inbound_receipts (id),
  product_id uuid not null references public.products (id),
  -- Always in the base unit (EA).
  expected_qty integer not null check (expected_qty > 0),
  lot_no text check (lot_no is null or char_length(lot_no) between 1 and 64),
  expiry_date date,
  constraint inbound_receipt_expected_key unique nulls not distinct (receipt_id, product_id, lot_no)
);

create index inbound_receipt_expected_product_idx on public.inbound_receipt_expected (product_id);

-- ---------------------------------------------------------------------------------------------
-- outbound_issues (delivery / goods issue note)
-- ---------------------------------------------------------------------------------------------
create table public.outbound_issues (
  id uuid primary key default gen_random_uuid(),
  issue_no text not null unique,
  customer_id uuid not null references public.customers (id),
  warehouse_id uuid not null references public.warehouses (id),
  -- UI label: "เลขที่เอกสารการส่ง (Delivery Doc)"
  delivery_doc_no text check (delivery_doc_no is null or char_length(delivery_doc_no) between 1 and 100),
  activity_ref text check (activity_ref is null or char_length(activity_ref) between 1 and 200),
  -- Destination or drop-point name only: no personal phone or address in this phase.
  ship_to text check (ship_to is null or char_length(ship_to) between 1 and 200),
  -- UI label: "วันที่ส่ง"
  delivered_date date,
  note text check (note is null or char_length(note) <= 1000),
  status text not null default 'open' check (status in ('open', 'closed')),
  created_by uuid not null,
  created_at timestamptz not null default now(),
  closed_by uuid,
  closed_at timestamptz,
  check ((status = 'closed') = (closed_at is not null))
);

create index outbound_issues_customer_idx on public.outbound_issues (customer_id, delivered_date);
create index outbound_issues_warehouse_idx on public.outbound_issues (warehouse_id);
create index outbound_issues_status_idx on public.outbound_issues (status, created_at desc);
create index outbound_issues_delivery_doc_idx on public.outbound_issues (delivery_doc_no);

create trigger inbound_receipts_audit
  after insert or update or delete on public.inbound_receipts
  for each row execute function private.audit_row();
create trigger outbound_issues_audit
  after insert or update or delete on public.outbound_issues
  for each row execute function private.audit_row();

-- ---------------------------------------------------------------------------------------------
-- RLS: staff read everything, a customer reads the rows of its own products / documents.
-- Nobody writes directly (no grants, no policies): the RPCs run as the table owner.
-- ---------------------------------------------------------------------------------------------
alter table public.stock_levels enable row level security;
alter table public.stock_movements enable row level security;
alter table public.inbound_receipts enable row level security;
alter table public.inbound_receipt_expected enable row level security;
alter table public.outbound_issues enable row level security;

revoke all on table public.stock_levels from anon, authenticated;
revoke all on table public.stock_movements from anon, authenticated;
revoke all on table public.inbound_receipts from anon, authenticated;
revoke all on table public.inbound_receipt_expected from anon, authenticated;
revoke all on table public.outbound_issues from anon, authenticated;

grant select on table public.stock_levels to authenticated;
grant select on table public.stock_movements to authenticated;
grant select on table public.inbound_receipts to authenticated;
grant select on table public.inbound_receipt_expected to authenticated;
grant select on table public.outbound_issues to authenticated;

create policy stock_levels_select on public.stock_levels
  for select to authenticated
  using (
    (select private.is_staff())
    or exists (
      select 1 from public.products p
       where p.id = stock_levels.product_id
         and p.customer_id = (select private.current_customer_id())
    )
  );

-- Customers read their movements through portal_* functions (Phase 5), not from this table.
create policy stock_movements_select_staff on public.stock_movements
  for select to authenticated
  using ((select private.is_staff()));

create policy inbound_receipts_select on public.inbound_receipts
  for select to authenticated
  using ((select private.is_staff()) or customer_id = (select private.current_customer_id()));

create policy inbound_receipt_expected_select on public.inbound_receipt_expected
  for select to authenticated
  using (
    (select private.is_staff())
    or exists (
      select 1 from public.inbound_receipts r
       where r.id = inbound_receipt_expected.receipt_id
         and r.customer_id = (select private.current_customer_id())
    )
  );

create policy outbound_issues_select on public.outbound_issues
  for select to authenticated
  using ((select private.is_staff()) or customer_id = (select private.current_customer_id()));

-- ---------------------------------------------------------------------------------------------
-- Serial lock (Phase 1 MINOR-3): track_serial also stays fixed while the product has stock.
-- ---------------------------------------------------------------------------------------------
create or replace function private.lock_serial_mode()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.track_serial is distinct from old.track_serial
     and (
       exists (select 1 from public.serials s where s.product_id = old.id)
       or exists (select 1 from public.stock_levels sl where sl.product_id = old.id and sl.on_hand > 0)
     ) then
    perform private.raise_error('SERIAL_MODE_LOCKED', old.id::text);
  end if;
  return new;
end;
$$;
