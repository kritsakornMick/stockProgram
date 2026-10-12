-- Phase 5 / A: stock counts (full or cycle counts) with blind counting, a variance rule that is
-- correct while the warehouse keeps working, and admin approval.
--
-- Tables: stock_counts, stock_count_locations (the locations a count covers), stock_count_lines.
-- Everything is written by the RPCs below; authenticated has select only (docs/STANDARDS.md §5.8).
--
-- Blind counting: system_qty_at_count is the system's stock when a line was counted. While a count
-- is open and blind, staff must not see it. The column has no select grant for authenticated, so a
-- direct select of the column fails. Staff and admins read it only through count_lines_review(),
-- which returns null for staff while the count is open and blind. (A security-invoker view cannot
-- show a column that the caller has no grant on, so the view v_stock_count_lines does not have
-- the column.)

-- ---------------------------------------------------------------------------------------------
-- The ledger may now reference a stock count
-- ---------------------------------------------------------------------------------------------
alter table public.stock_movements drop constraint stock_movements_reference_type_check;
alter table public.stock_movements
  add constraint stock_movements_reference_type_check check (
    reference_type in (
      'inbound_receipt', 'outbound_issue', 'adjustment', 'transfer', 'stock_import', 'order', 'return',
      'stock_count'
    )
  );

-- ---------------------------------------------------------------------------------------------
-- stock_counts
-- scope: {"type":"all"} | {"type":"locations","location_ids":[...]} | {"type":"products","product_ids":[...]}
-- product_ids is the derived list used to find counts that overlap (null = every product).
-- ---------------------------------------------------------------------------------------------
create table public.stock_counts (
  id uuid primary key default gen_random_uuid(),
  count_no text not null unique,
  warehouse_id uuid not null references public.warehouses (id),
  scope jsonb not null check (
    jsonb_typeof(scope) = 'object' and scope ->> 'type' in ('all', 'locations', 'products')
  ),
  product_ids uuid[],
  status text not null default 'open' check (status in ('open', 'submitted', 'approved', 'cancelled')),
  blind boolean not null default true,
  note text check (note is null or char_length(note) <= 1000),
  created_by uuid not null,
  created_at timestamptz not null default now(),
  submitted_by uuid,
  submitted_at timestamptz,
  approved_by uuid,
  approved_at timestamptz,
  cancelled_by uuid,
  cancelled_at timestamptz,
  cancel_reason text check (cancel_reason is null or char_length(cancel_reason) between 5 and 500),
  constraint stock_counts_state check (
    (status not in ('submitted', 'approved') or submitted_at is not null)
    and ((status = 'approved') = (approved_at is not null))
    and ((status = 'cancelled') = (cancelled_at is not null))
  )
);

create index stock_counts_status_created_idx on public.stock_counts (status, created_at desc);
create index stock_counts_warehouse_idx on public.stock_counts (warehouse_id);
create index stock_counts_approved_idx on public.stock_counts (approved_at) where approved_at is not null;

create table public.stock_count_locations (
  count_id uuid not null references public.stock_counts (id),
  location_id uuid not null references public.locations (id),
  primary key (count_id, location_id)
);

create index stock_count_locations_location_idx on public.stock_count_locations (location_id);

-- One row per counted (product, location, lot). A recount marks the old row superseded and adds a
-- new one that points at it, so the history stays.
create table public.stock_count_lines (
  id uuid primary key default gen_random_uuid(),
  count_id uuid not null references public.stock_counts (id),
  product_id uuid not null references public.products (id),
  location_id uuid not null references public.locations (id),
  lot_id uuid references public.lots (id),
  counted_qty integer not null check (counted_qty between 0 and 1000000),
  -- The system's stock for this (product, location, lot) when the line was counted.
  system_qty_at_count integer not null check (system_qty_at_count >= 0),
  counted_at timestamptz not null default now(),
  counted_by uuid not null,
  superseded boolean not null default false,
  superseded_at timestamptz,
  recount_of uuid references public.stock_count_lines (id),
  -- true when staff confirmed at submit that an uncounted stock row holds nothing
  zero_confirmed boolean not null default false,
  -- set at approval: the change applied to the stock, and the ledger row that did it
  applied_delta integer,
  movement_id bigint references public.stock_movements (id),
  constraint stock_count_lines_superseded_time check (superseded = (superseded_at is not null))
);

create unique index stock_count_lines_active_key
  on public.stock_count_lines (count_id, product_id, location_id, lot_id) nulls not distinct
  where not superseded;
create index stock_count_lines_count_idx on public.stock_count_lines (count_id);
create index stock_count_lines_product_idx on public.stock_count_lines (product_id);
create index stock_count_lines_location_idx on public.stock_count_lines (location_id);
create index stock_count_lines_lot_idx on public.stock_count_lines (lot_id) where lot_id is not null;
create index stock_count_lines_recount_idx on public.stock_count_lines (recount_of) where recount_of is not null;
create index stock_count_lines_movement_idx on public.stock_count_lines (movement_id) where movement_id is not null;

-- An approved or cancelled count never changes; a count is never deleted.
create function private.guard_stock_count()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'DELETE' then
    perform private.raise_error('IMMUTABLE_RECORD', tg_table_name);
  end if;
  if old.status in ('approved', 'cancelled') then
    perform private.raise_error('IMMUTABLE_RECORD', tg_table_name);
  end if;
  return new;
end;
$$;

create trigger stock_counts_guard
  before update or delete on public.stock_counts
  for each row execute function private.guard_stock_count();

create function private.guard_stock_count_line()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'DELETE' then
    perform private.raise_error('IMMUTABLE_RECORD', tg_table_name);
  end if;
  if not exists (
    select 1 from public.stock_counts c where c.id = old.count_id and c.status in ('open', 'submitted')
  ) then
    perform private.raise_error('IMMUTABLE_RECORD', tg_table_name);
  end if;
  return new;
end;
$$;

create trigger stock_count_lines_guard
  before update or delete on public.stock_count_lines
  for each row execute function private.guard_stock_count_line();

create trigger stock_counts_audit
  after insert or update or delete on public.stock_counts
  for each row execute function private.audit_row();

revoke all on function private.guard_stock_count() from public, anon, authenticated;
revoke all on function private.guard_stock_count_line() from public, anon, authenticated;

-- ---------------------------------------------------------------------------------------------
-- RLS: staff read; nobody writes directly. No customer access.
-- ---------------------------------------------------------------------------------------------
alter table public.stock_counts enable row level security;
alter table public.stock_count_locations enable row level security;
alter table public.stock_count_lines enable row level security;

revoke all on table public.stock_counts from anon, authenticated;
revoke all on table public.stock_count_locations from anon, authenticated;
revoke all on table public.stock_count_lines from anon, authenticated;

grant select on table public.stock_counts to authenticated;
grant select on table public.stock_count_locations to authenticated;
-- Every column except system_qty_at_count (blind counting).
grant select (
  id, count_id, product_id, location_id, lot_id, counted_qty, counted_at, counted_by,
  superseded, superseded_at, recount_of, zero_confirmed, applied_delta, movement_id
) on table public.stock_count_lines to authenticated;

create policy stock_counts_select on public.stock_counts
  for select to authenticated
  using ((select private.is_staff()));
create policy stock_count_locations_select on public.stock_count_locations
  for select to authenticated
  using ((select private.is_staff()));
create policy stock_count_lines_select on public.stock_count_lines
  for select to authenticated
  using ((select private.is_staff()));

-- The lines without the system quantity, with the names staff need.
create view public.v_stock_count_lines
with (security_invoker = true) as
select l.id, l.count_id, l.product_id, p.sku, p.name as product_name, p.unit,
       l.location_id, loc.code as location_code,
       l.lot_id, lot.lot_no, lot.expiry_date,
       l.counted_qty, l.counted_at, l.counted_by, l.superseded, l.recount_of, l.zero_confirmed
  from public.stock_count_lines l
  join public.products p on p.id = l.product_id
  join public.locations loc on loc.id = l.location_id
  left join public.lots lot on lot.id = l.lot_id;

grant select on public.v_stock_count_lines to authenticated;

-- ---------------------------------------------------------------------------------------------
-- Helpers (not callable by clients)
-- ---------------------------------------------------------------------------------------------

-- Stock rows inside the scope of a count that have no active line yet. Serial products are not
-- counted here (see docs/stock-count.md), so they never show up.
create function private.count_uncounted(p_count_id uuid)
returns table (product_id uuid, location_id uuid, lot_id uuid, on_hand integer)
language sql
stable
security definer
set search_path = ''
as $$
  select sl.product_id, sl.location_id, sl.lot_id, sl.on_hand
    from public.stock_counts c
    join public.stock_count_locations scl on scl.count_id = c.id
    join public.stock_levels sl on sl.location_id = scl.location_id
    join public.products p on p.id = sl.product_id
   where c.id = p_count_id
     and sl.on_hand > 0
     and not p.track_serial
     and (c.product_ids is null or sl.product_id = any (c.product_ids))
     and not exists (
       select 1 from public.stock_count_lines l
        where l.count_id = c.id
          and not l.superseded
          and l.product_id = sl.product_id
          and l.location_id = sl.location_id
          and l.lot_id is not distinct from sl.lot_id
     );
$$;

revoke all on function private.count_uncounted(uuid) from public, anon, authenticated;

-- Parses a list of uuids out of a jsonb array. Raises VALIDATION_FAILED for a bad list.
create function private.jsonb_uuid_list(p_value jsonb, p_label text, p_max integer)
returns uuid[]
language plpgsql
stable
set search_path = ''
as $$
declare
  v_total integer;
  v_list uuid[];
begin
  if p_value is null or jsonb_typeof(p_value) <> 'array' then
    perform private.raise_error('VALIDATION_FAILED', p_label || ' must be a list');
  end if;
  v_total := jsonb_array_length(p_value);
  if v_total = 0 or v_total > p_max then
    perform private.raise_error('VALIDATION_FAILED', p_label || ': 1 to ' || p_max || ' items');
  end if;
  if exists (
    select 1 from jsonb_array_elements(p_value) as e(v)
     where jsonb_typeof(e.v) <> 'string'
        or (e.v #>> '{}') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
  ) then
    perform private.raise_error('VALIDATION_FAILED', p_label || ': not an id');
  end if;
  select array_agg(distinct (e.v #>> '{}')::uuid) into v_list from jsonb_array_elements(p_value) as e(v);
  return v_list;
end;
$$;

revoke all on function private.jsonb_uuid_list(jsonb, text, integer) from public, anon, authenticated;

-- ---------------------------------------------------------------------------------------------
-- create_stock_count
-- Staff. Scope all = every active location of the warehouse; locations = the ones listed;
-- products = the listed products wherever they are in the warehouse. Two counts that cover the
-- same location and a common product cannot be open or waiting for approval at the same time
-- (COUNT_ALREADY_OPEN): the approval of the first would otherwise be counted twice by the second.
-- ---------------------------------------------------------------------------------------------
create function public.create_stock_count(
  p_warehouse_id uuid,
  p_scope jsonb,
  p_blind boolean,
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
  v_blind boolean := coalesce(p_blind, true);
  v_replay jsonb;
  v_warehouse public.warehouses%rowtype;
  v_type text;
  v_ids uuid[];
  v_locations uuid[];
  v_products uuid[];
  v_found integer;
  v_blocking text;
  v_id uuid;
  v_no text;
  v_result jsonb;
begin
  if auth.uid() is null or not (select private.is_staff()) then
    perform private.raise_error('FORBIDDEN', 'staff only');
  end if;

  v_replay := private.idem_begin(
    p_idempotency_key, 'create_stock_count',
    jsonb_build_object('warehouse_id', p_warehouse_id, 'scope', p_scope, 'blind', v_blind, 'note', v_note)
  );
  if v_replay is not null then
    return v_replay;
  end if;

  if char_length(v_note) > 1000 then
    perform private.raise_error('VALIDATION_FAILED', 'note is longer than 1000 characters');
  end if;
  if p_scope is null or jsonb_typeof(p_scope) <> 'object' then
    perform private.raise_error('VALIDATION_FAILED', 'scope');
  end if;
  v_type := p_scope ->> 'type';

  select * into v_warehouse from public.warehouses where id = p_warehouse_id;
  if not found then
    perform private.raise_error('NOT_FOUND', 'warehouse');
  end if;
  if not v_warehouse.is_active then
    perform private.raise_error('WAREHOUSE_INACTIVE', v_warehouse.code);
  end if;

  if v_type = 'all' then
    select coalesce(array_agg(l.id order by l.id), '{}') into v_locations
      from public.locations l where l.warehouse_id = p_warehouse_id and l.is_active;
  elsif v_type = 'locations' then
    v_ids := private.jsonb_uuid_list(p_scope -> 'location_ids', 'location_ids', 500);
    select count(*) into v_found
      from public.locations l
     where l.id = any (v_ids) and l.warehouse_id = p_warehouse_id and l.is_active;
    if v_found <> cardinality(v_ids) then
      if exists (select 1 from public.locations l where l.id = any (v_ids) and l.warehouse_id <> p_warehouse_id) then
        perform private.raise_error('WRONG_WAREHOUSE', 'location');
      end if;
      perform private.raise_error('NOT_FOUND', 'location');
    end if;
    v_locations := v_ids;
  elsif v_type = 'products' then
    v_ids := private.jsonb_uuid_list(p_scope -> 'product_ids', 'product_ids', 500);
    select count(*) into v_found from public.products p where p.id = any (v_ids);
    if v_found <> cardinality(v_ids) then
      perform private.raise_error('NOT_FOUND', 'product');
    end if;
    v_products := v_ids;
    select coalesce(array_agg(l.id order by l.id), '{}') into v_locations
      from public.locations l where l.warehouse_id = p_warehouse_id and l.is_active;
  else
    perform private.raise_error('VALIDATION_FAILED', 'scope type');
  end if;

  if cardinality(v_locations) = 0 then
    perform private.raise_error('VALIDATION_FAILED', 'the warehouse has no active location');
  end if;

  -- One creation at a time per warehouse, so two counts cannot both pass the overlap check.
  perform pg_advisory_xact_lock(hashtextextended('count-create:' || p_warehouse_id::text, 0));

  select sc.count_no || ': ' || string_agg(loc.code, ', ' order by loc.code)
    into v_blocking
    from public.stock_counts sc
    join public.stock_count_locations scl on scl.count_id = sc.id
    join public.locations loc on loc.id = scl.location_id
   where sc.status in ('open', 'submitted')
     and scl.location_id = any (v_locations)
     and (sc.product_ids is null or v_products is null or sc.product_ids && v_products)
   group by sc.count_no
   order by sc.count_no
   limit 1;
  if v_blocking is not null then
    perform private.raise_error('COUNT_ALREADY_OPEN', left(v_blocking, 200));
  end if;

  v_no := private.next_document_no('SC');
  insert into public.stock_counts (count_no, warehouse_id, scope, product_ids, blind, note, created_by)
  values (v_no, p_warehouse_id, p_scope, v_products, v_blind, v_note, auth.uid())
  returning id into v_id;

  insert into public.stock_count_locations (count_id, location_id)
  select v_id, l from unnest(v_locations) as l;

  v_result := jsonb_build_object('id', v_id, 'count_no', v_no, 'locations', cardinality(v_locations));
  perform private.idem_finish(p_idempotency_key, v_result);
  return v_result;
end;
$$;

-- ---------------------------------------------------------------------------------------------
-- submit_count_line
-- Staff, count open. Records what was counted at (product, location, lot) together with the
-- system's stock at that moment, in one transaction. A second submit for the same key supersedes
-- the first (a recount) and keeps it as history. The response never contains the system quantity
-- of a blind count.
-- ---------------------------------------------------------------------------------------------
create function public.submit_count_line(
  p_count_id uuid,
  p_product_id uuid,
  p_location_id uuid,
  p_lot_id uuid,
  p_counted_qty integer,
  p_idempotency_key uuid
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_replay jsonb;
  v_count public.stock_counts%rowtype;
  v_product public.products%rowtype;
  v_system integer;
  v_old uuid;
  v_id uuid;
  v_result jsonb;
begin
  if auth.uid() is null or not (select private.is_staff()) then
    perform private.raise_error('FORBIDDEN', 'staff only');
  end if;

  v_replay := private.idem_begin(
    p_idempotency_key, 'submit_count_line',
    jsonb_build_object(
      'count_id', p_count_id, 'product_id', p_product_id, 'location_id', p_location_id,
      'lot_id', p_lot_id, 'counted_qty', p_counted_qty
    )
  );
  if v_replay is not null then
    return v_replay;
  end if;

  if p_counted_qty is null or p_counted_qty < 0 or p_counted_qty > 1000000 then
    perform private.raise_error('VALIDATION_FAILED', 'counted quantity must be between 0 and 1000000');
  end if;

  -- A share lock: lines of one count are written in parallel, while submit / approve / cancel
  -- (which take the row for update) wait for them and vice versa.
  select * into v_count from public.stock_counts where id = p_count_id for share;
  if not found then
    perform private.raise_error('NOT_FOUND', 'stock count');
  end if;
  if v_count.status <> 'open' then
    perform private.raise_error('COUNT_NOT_OPEN', v_count.count_no);
  end if;

  if not exists (
    select 1 from public.stock_count_locations scl
     where scl.count_id = p_count_id and scl.location_id = p_location_id
  ) then
    perform private.raise_error('COUNT_OUT_OF_SCOPE', 'location');
  end if;

  select * into v_product from public.products where id = p_product_id;
  if not found then
    perform private.raise_error('NOT_FOUND', 'product');
  end if;
  if v_count.product_ids is not null and not (p_product_id = any (v_count.product_ids)) then
    perform private.raise_error('COUNT_OUT_OF_SCOPE', v_product.sku);
  end if;
  if v_product.track_serial then
    perform private.raise_error('COUNT_SERIAL_UNSUPPORTED', v_product.sku);
  end if;

  if v_product.track_lots then
    if p_lot_id is null then
      perform private.raise_error('LOT_REQUIRED', v_product.sku);
    end if;
    if not exists (select 1 from public.lots l where l.id = p_lot_id and l.product_id = p_product_id) then
      perform private.raise_error('LOT_NOT_FOUND', v_product.sku);
    end if;
  elsif p_lot_id is not null then
    perform private.raise_error('LOT_NOT_ALLOWED', v_product.sku);
  end if;

  -- Parallel submits for the same line wait for each other here.
  perform pg_advisory_xact_lock(hashtextextended(
    'count-line:' || p_count_id::text || ':' || p_product_id::text || ':' || p_location_id::text || ':'
      || coalesce(p_lot_id::text, ''), 0));

  -- The share lock keeps the stock row still while we read it, so the quantity we record is the
  -- stock at the moment of counted_at. A row that does not exist yet means zero.
  select sl.on_hand into v_system
    from public.stock_levels sl
   where sl.product_id = p_product_id
     and sl.location_id = p_location_id
     and sl.lot_id is not distinct from p_lot_id
     for share;
  v_system := coalesce(v_system, 0);

  select l.id into v_old
    from public.stock_count_lines l
   where l.count_id = p_count_id and l.product_id = p_product_id and l.location_id = p_location_id
     and l.lot_id is not distinct from p_lot_id and not l.superseded;
  if v_old is not null then
    update public.stock_count_lines set superseded = true, superseded_at = now() where id = v_old;
  end if;

  insert into public.stock_count_lines (
    count_id, product_id, location_id, lot_id, counted_qty, system_qty_at_count,
    counted_at, counted_by, recount_of
  ) values (
    p_count_id, p_product_id, p_location_id, p_lot_id, p_counted_qty, v_system,
    clock_timestamp(), auth.uid(), v_old
  )
  returning id into v_id;

  v_result := jsonb_build_object('line_id', v_id, 'counted_qty', p_counted_qty, 'recount', v_old is not null);
  if not v_count.blind then
    v_result := v_result || jsonb_build_object('system_qty', v_system, 'delta', p_counted_qty - v_system);
  end if;
  perform private.idem_finish(p_idempotency_key, v_result);
  return v_result;
end;
$$;

-- ---------------------------------------------------------------------------------------------
-- count_uncounted / count_progress: what is left to count (no quantities, so safe in a blind count)
-- ---------------------------------------------------------------------------------------------
create function public.count_uncounted(p_count_id uuid)
returns table (
  product_id uuid,
  sku text,
  product_name text,
  location_id uuid,
  location_code text,
  lot_id uuid,
  lot_no text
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
  if not exists (select 1 from public.stock_counts c where c.id = p_count_id) then
    perform private.raise_error('NOT_FOUND', 'stock count');
  end if;

  return query
  select u.product_id, p.sku, p.name, u.location_id, loc.code, u.lot_id, lot.lot_no
    from private.count_uncounted(p_count_id) u
    join public.products p on p.id = u.product_id
    join public.locations loc on loc.id = u.location_id
    left join public.lots lot on lot.id = u.lot_id
   order by loc.code, p.sku, lot.lot_no;
end;
$$;

create function public.count_progress(p_count_id uuid)
returns table (
  locations_total bigint,
  locations_done bigint,
  lines_counted bigint,
  lines_uncounted bigint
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
  if not exists (select 1 from public.stock_counts c where c.id = p_count_id) then
    perform private.raise_error('NOT_FOUND', 'stock count');
  end if;

  return query
  with lines as (
    select l.location_id from public.stock_count_lines l where l.count_id = p_count_id and not l.superseded
  ), left_over as (
    select u.location_id from private.count_uncounted(p_count_id) u
  ), places as (
    select location_id from lines union select location_id from left_over
  )
  select (select count(*) from places)::bigint,
         (select count(*) from places p
           where exists (select 1 from lines l where l.location_id = p.location_id)
             and not exists (select 1 from left_over o where o.location_id = p.location_id))::bigint,
         (select count(*) from lines)::bigint,
         (select count(*) from left_over)::bigint;
end;
$$;

-- ---------------------------------------------------------------------------------------------
-- submit_stock_count
-- Staff, count open -> submitted. Stock rows in the scope that have no line are "not counted": the
-- call fails with UNCOUNTED_LINES unless the caller confirms (p_confirm_uncounted_zero), in which
-- case each of them becomes a line counted 0.
-- ---------------------------------------------------------------------------------------------
create function public.submit_stock_count(
  p_count_id uuid,
  p_idempotency_key uuid,
  p_confirm_uncounted_zero boolean default false
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_confirm boolean := coalesce(p_confirm_uncounted_zero, false);
  v_replay jsonb;
  v_count public.stock_counts%rowtype;
  v_uncounted integer;
  v_zeroed integer := 0;
  v_lines integer;
  v_result jsonb;
begin
  if auth.uid() is null or not (select private.is_staff()) then
    perform private.raise_error('FORBIDDEN', 'staff only');
  end if;

  v_replay := private.idem_begin(
    p_idempotency_key, 'submit_stock_count',
    jsonb_build_object('count_id', p_count_id, 'confirm_uncounted_zero', v_confirm)
  );
  if v_replay is not null then
    return v_replay;
  end if;

  select * into v_count from public.stock_counts where id = p_count_id for update;
  if not found then
    perform private.raise_error('NOT_FOUND', 'stock count');
  end if;
  if v_count.status <> 'open' then
    perform private.raise_error('COUNT_NOT_OPEN', v_count.count_no);
  end if;

  select count(*) into v_uncounted from private.count_uncounted(p_count_id);
  if v_uncounted > 0 then
    if not v_confirm then
      perform private.raise_error('UNCOUNTED_LINES', v_uncounted::text);
    end if;
    -- Hold the rows while their quantity is recorded, in one fixed order.
    perform 1
      from public.stock_levels sl
      join private.count_uncounted(p_count_id) u
        on u.product_id = sl.product_id and u.location_id = sl.location_id and u.lot_id is not distinct from sl.lot_id
     order by sl.id
       for share of sl;
    with zeroed as (
      insert into public.stock_count_lines (
        count_id, product_id, location_id, lot_id, counted_qty, system_qty_at_count,
        counted_at, counted_by, zero_confirmed
      )
      select p_count_id, u.product_id, u.location_id, u.lot_id, 0, u.on_hand, clock_timestamp(), auth.uid(), true
        from private.count_uncounted(p_count_id) u
      returning 1
    )
    select count(*) into v_zeroed from zeroed;
  end if;

  select count(*) into v_lines from public.stock_count_lines l where l.count_id = p_count_id and not l.superseded;
  if v_lines = 0 then
    perform private.raise_error('COUNT_EMPTY', v_count.count_no);
  end if;

  update public.stock_counts
     set status = 'submitted', submitted_by = auth.uid(), submitted_at = now()
   where id = p_count_id;

  v_result := jsonb_build_object('id', p_count_id, 'lines', v_lines, 'zeroed', v_zeroed);
  perform private.idem_finish(p_idempotency_key, v_result);
  return v_result;
end;
$$;

-- ---------------------------------------------------------------------------------------------
-- approve_stock_count
--
-- THE VARIANCE RULE (docs/stock-count.md has the plain-Thai version)
-- People count while orders keep moving stock. For every line the system's quantity at the moment
-- of counting is recorded (system_qty_at_count) next to what was counted (counted_qty). The error
-- the count found is
--     delta = counted_qty - system_qty_at_count
-- and at approval this delta is applied to the CURRENT stock, not to the system quantity of the
-- time of counting. Movements after the count (picks, receipts) are real and are already in the
-- current stock; the count only corrects the error that existed when it was taken.
--
-- Example: the system says 12; staff count 10 (delta -2). Before approval 3 units are picked, so
-- the current stock is 9. Approval applies -2 and the stock becomes 7 = 12 - 3 - 2. (Applying
-- "counted_qty = 10" directly would give 10 and bring the 3 picked units back.)
--
-- If applying delta would make the stock negative the whole approval fails with COUNT_CONFLICT,
-- naming the lines; the admin recounts them. Nothing is applied partially: it is one transaction.
-- The stock rows are locked in a fixed order (product, location, lot) and so are the cost pools.
-- Admin with a verified second step only (private.is_admin() needs aal2).
-- ---------------------------------------------------------------------------------------------
create function public.approve_stock_count(p_count_id uuid, p_idempotency_key uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_replay jsonb;
  v_count public.stock_counts%rowtype;
  v_line public.stock_count_lines%rowtype;
  v_delta integer;
  v_move public.stock_movements%rowtype;
  v_conflicts jsonb;
  v_product uuid;
  v_lots uuid[];
  v_lines integer := 0;
  v_adjusted integer := 0;
  v_over bigint := 0;
  v_short bigint := 0;
  v_result jsonb;
begin
  if auth.uid() is null or not (select private.is_admin()) then
    perform private.raise_error('FORBIDDEN', 'admin with a verified second step only');
  end if;

  v_replay := private.idem_begin(
    p_idempotency_key, 'approve_stock_count', jsonb_build_object('count_id', p_count_id)
  );
  if v_replay is not null then
    return v_replay;
  end if;

  select * into v_count from public.stock_counts where id = p_count_id for update;
  if not found then
    perform private.raise_error('NOT_FOUND', 'stock count');
  end if;
  if v_count.status <> 'submitted' then
    perform private.raise_error('COUNT_NOT_SUBMITTED', v_count.count_no);
  end if;

  -- Lines with a difference need their stock row (stock the system did not know about has none yet).
  insert into public.stock_levels (product_id, location_id, lot_id)
  select k.product_id, k.location_id, k.lot_id
    from (
      select distinct l.product_id, l.location_id, l.lot_id
        from public.stock_count_lines l
       where l.count_id = p_count_id and not l.superseded and l.counted_qty <> l.system_qty_at_count
    ) k
   order by k.product_id, k.location_id, k.lot_id
  on conflict on constraint stock_levels_key do nothing;

  -- Lock them all in one fixed order.
  perform 1
    from public.stock_levels sl
    join (
      select distinct l.product_id, l.location_id, l.lot_id
        from public.stock_count_lines l
       where l.count_id = p_count_id and not l.superseded and l.counted_qty <> l.system_qty_at_count
    ) k on k.product_id = sl.product_id and k.location_id = sl.location_id and k.lot_id is not distinct from sl.lot_id
   order by sl.product_id, sl.location_id, sl.lot_id
     for update of sl;

  -- Then the cost pools (stock rows first, pools second, product by product).
  for v_product, v_lots in
    select k.product_id, array_agg(k.lot_id order by k.lot_id nulls first)
      from (
        select distinct l.product_id, l.lot_id
          from public.stock_count_lines l
         where l.count_id = p_count_id and not l.superseded and l.counted_qty <> l.system_qty_at_count
      ) k
     group by k.product_id
     order by k.product_id
  loop
    perform private.lock_cost_pools(v_product, v_lots);
  end loop;

  -- No partial approval: if any line would take the stock below zero, nothing is applied.
  select jsonb_agg(
           jsonb_build_object(
             'sku', p.sku, 'location', loc.code, 'lot_no', lot.lot_no,
             'on_hand', sl.on_hand, 'delta', l.counted_qty - l.system_qty_at_count)
           order by p.sku, loc.code)
    into v_conflicts
    from public.stock_count_lines l
    join public.stock_levels sl
      on sl.product_id = l.product_id and sl.location_id = l.location_id and sl.lot_id is not distinct from l.lot_id
    join public.products p on p.id = l.product_id
    join public.locations loc on loc.id = l.location_id
    left join public.lots lot on lot.id = l.lot_id
   where l.count_id = p_count_id and not l.superseded
     and l.counted_qty <> l.system_qty_at_count
     and sl.on_hand + (l.counted_qty - l.system_qty_at_count) < 0;
  if v_conflicts is not null then
    perform private.raise_error('COUNT_CONFLICT', left(v_conflicts::text, 1000));
  end if;

  for v_line in
    select l.*
      from public.stock_count_lines l
     where l.count_id = p_count_id and not l.superseded
     order by l.product_id, l.location_id, l.lot_id
  loop
    v_lines := v_lines + 1;
    v_delta := v_line.counted_qty - v_line.system_qty_at_count;
    if v_delta = 0 then
      update public.stock_count_lines set applied_delta = 0 where id = v_line.id;
      continue;
    end if;
    v_move := private.apply_movement(
      v_line.product_id, v_line.location_id, v_line.lot_id, v_delta, 'count',
      'stock count ' || v_count.count_no, 'stock_count', p_count_id
    );
    update public.stock_count_lines
       set applied_delta = v_delta, movement_id = v_move.id
     where id = v_line.id;
    v_adjusted := v_adjusted + 1;
    if v_delta > 0 then v_over := v_over + v_delta; else v_short := v_short - v_delta; end if;
  end loop;

  update public.stock_counts
     set status = 'approved', approved_by = auth.uid(), approved_at = now()
   where id = p_count_id;

  v_result := jsonb_build_object(
    'id', p_count_id, 'count_no', v_count.count_no, 'lines', v_lines,
    'adjusted_lines', v_adjusted, 'units_over', v_over, 'units_short', v_short
  );
  perform private.idem_finish(p_idempotency_key, v_result);
  return v_result;
end;
$$;

-- ---------------------------------------------------------------------------------------------
-- cancel_stock_count: admin, an open or submitted count. Nothing was applied, so only the status
-- changes (the lines stay as history).
-- ---------------------------------------------------------------------------------------------
create function public.cancel_stock_count(p_count_id uuid, p_reason text, p_idempotency_key uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_reason text := nullif(btrim(p_reason), '');
  v_replay jsonb;
  v_count public.stock_counts%rowtype;
  v_result jsonb;
begin
  if auth.uid() is null or not (select private.is_admin()) then
    perform private.raise_error('FORBIDDEN', 'admin with a verified second step only');
  end if;

  v_replay := private.idem_begin(
    p_idempotency_key, 'cancel_stock_count', jsonb_build_object('count_id', p_count_id, 'reason', v_reason)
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

  select * into v_count from public.stock_counts where id = p_count_id for update;
  if not found then
    perform private.raise_error('NOT_FOUND', 'stock count');
  end if;
  if v_count.status not in ('open', 'submitted') then
    perform private.raise_error('COUNT_FINISHED', v_count.count_no);
  end if;

  update public.stock_counts
     set status = 'cancelled', cancelled_by = auth.uid(), cancelled_at = now(), cancel_reason = v_reason
   where id = p_count_id;

  v_result := jsonb_build_object('id', p_count_id, 'count_no', v_count.count_no);
  perform private.idem_finish(p_idempotency_key, v_result);
  return v_result;
end;
$$;

-- ---------------------------------------------------------------------------------------------
-- count_lines_review: the active lines of a count with the system quantity and the difference.
-- Staff and admins may call it. For a staff user the system quantity and the difference are null
-- while the count is open and blind; an admin with a verified second step always sees them, and
-- also the stock as it is now and what it will be after approval.
-- ---------------------------------------------------------------------------------------------
create function public.count_lines_review(p_count_id uuid)
returns table (
  line_id uuid,
  product_id uuid,
  sku text,
  product_name text,
  unit text,
  customer_code text,
  location_id uuid,
  location_code text,
  lot_id uuid,
  lot_no text,
  expiry_date date,
  counted_qty integer,
  system_qty_at_count integer,
  delta integer,
  current_on_hand integer,
  after_approval integer,
  versions integer,
  zero_confirmed boolean,
  applied_delta integer,
  counted_at timestamptz
)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_count public.stock_counts%rowtype;
  v_admin boolean := (select private.is_admin());
  v_show boolean;
begin
  if auth.uid() is null or not (select private.is_staff()) then
    perform private.raise_error('FORBIDDEN', 'staff only');
  end if;
  select * into v_count from public.stock_counts where id = p_count_id;
  if not found then
    perform private.raise_error('NOT_FOUND', 'stock count');
  end if;
  v_show := v_admin or not (v_count.status = 'open' and v_count.blind);

  return query
  select l.id, l.product_id, p.sku, p.name, p.unit, c.code, l.location_id, loc.code, l.lot_id, lot.lot_no, lot.expiry_date,
         l.counted_qty,
         case when v_show then l.system_qty_at_count end,
         case when v_show then l.counted_qty - l.system_qty_at_count end,
         case when v_admin and v_count.status = 'submitted' then coalesce(sl.on_hand, 0) end,
         case when v_admin and v_count.status = 'submitted'
              then coalesce(sl.on_hand, 0) + (l.counted_qty - l.system_qty_at_count) end,
         (select count(*)::integer from public.stock_count_lines o
           where o.count_id = l.count_id and o.product_id = l.product_id and o.location_id = l.location_id
             and o.lot_id is not distinct from l.lot_id),
         l.zero_confirmed,
         l.applied_delta,
         l.counted_at
    from public.stock_count_lines l
    join public.products p on p.id = l.product_id
    join public.customers c on c.id = p.customer_id
    join public.locations loc on loc.id = l.location_id
    left join public.lots lot on lot.id = l.lot_id
    left join public.stock_levels sl
      on sl.product_id = l.product_id and sl.location_id = l.location_id and sl.lot_id is not distinct from l.lot_id
   where l.count_id = p_count_id and not l.superseded
   order by loc.code, p.sku, lot.lot_no nulls first;
end;
$$;

-- ---------------------------------------------------------------------------------------------
-- report_count_variance (admin): one row per counted line, then a summary row.
-- accuracy % = lines with no difference / lines.
-- ---------------------------------------------------------------------------------------------
create function public.report_count_variance(p_count_id uuid)
returns table (
  row_kind text,
  line_id uuid,
  sku text,
  product_name text,
  location_code text,
  lot_no text,
  system_qty_at_count integer,
  counted_qty integer,
  delta integer,
  abs_delta integer,
  applied_delta integer,
  movement_id bigint,
  lines bigint,
  zero_variance_lines bigint,
  accuracy_pct numeric,
  units_over bigint,
  units_short bigint
)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
begin
  if auth.uid() is null or not (select private.is_admin()) then
    perform private.raise_error('FORBIDDEN', 'admin with a verified second step only');
  end if;
  if not exists (select 1 from public.stock_counts c where c.id = p_count_id) then
    perform private.raise_error('NOT_FOUND', 'stock count');
  end if;

  return query
  with cl as (
    select l.id, p.sku, p.name as product_name, loc.code as location_code, lot.lot_no,
           l.system_qty_at_count, l.counted_qty,
           l.counted_qty - l.system_qty_at_count as delta,
           l.applied_delta, l.movement_id
      from public.stock_count_lines l
      join public.products p on p.id = l.product_id
      join public.locations loc on loc.id = l.location_id
      left join public.lots lot on lot.id = l.lot_id
     where l.count_id = p_count_id and not l.superseded
  )
  select 'line'::text, a.id, a.sku, a.product_name, a.location_code, a.lot_no,
         a.system_qty_at_count, a.counted_qty, a.delta, abs(a.delta), a.applied_delta, a.movement_id,
         null::bigint, null::bigint, null::numeric, null::bigint, null::bigint
    from cl a
  union all
  select 'summary'::text, null::uuid, null::text, null::text, null::text, null::text,
         null::integer, null::integer, null::integer, null::integer, null::integer, null::bigint,
         count(*)::bigint,
         (count(*) filter (where a.delta = 0))::bigint,
         case when count(*) = 0 then null
              else round((count(*) filter (where a.delta = 0)) * 100.0 / count(*), 1) end,
         coalesce(sum(a.delta) filter (where a.delta > 0), 0)::bigint,
         coalesce(-sum(a.delta) filter (where a.delta < 0), 0)::bigint
    from cl a
  order by 1, 3, 5, 6;
end;
$$;

-- ---------------------------------------------------------------------------------------------
-- report_count_accuracy (admin): the approved counts of a range (Bangkok days of approval), one
-- row each, then a total row. Accuracy % = lines with no difference / lines.
-- ---------------------------------------------------------------------------------------------
create function public.report_count_accuracy(p_from date, p_to date, p_warehouse_id uuid default null)
returns table (
  row_kind text,
  count_id uuid,
  count_no text,
  warehouse_code text,
  approved_at timestamptz,
  lines bigint,
  zero_variance_lines bigint,
  accuracy_pct numeric,
  units_over bigint,
  units_short bigint
)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_start timestamptz := (p_from::timestamp at time zone 'Asia/Bangkok');
  v_end timestamptz := ((p_to + 1)::timestamp at time zone 'Asia/Bangkok');
begin
  if auth.uid() is null or not (select private.is_admin()) then
    perform private.raise_error('FORBIDDEN', 'admin with a verified second step only');
  end if;
  if p_from is null or p_to is null or p_from > p_to then
    perform private.raise_error('VALIDATION_FAILED', 'from and to are required, from <= to');
  end if;
  if p_to - p_from > 365 then
    perform private.raise_error('RANGE_TOO_LARGE', 'at most 366 days');
  end if;

  return query
  with per_count as (
    select c.id, c.count_no, w.code as warehouse_code, c.approved_at,
           count(l.id) as lines,
           count(l.id) filter (where l.counted_qty = l.system_qty_at_count) as zero_lines,
           coalesce(sum(l.counted_qty - l.system_qty_at_count) filter (where l.counted_qty > l.system_qty_at_count), 0) as over_units,
           coalesce(-sum(l.counted_qty - l.system_qty_at_count) filter (where l.counted_qty < l.system_qty_at_count), 0) as short_units
      from public.stock_counts c
      join public.warehouses w on w.id = c.warehouse_id
      left join public.stock_count_lines l on l.count_id = c.id and not l.superseded
     where c.status = 'approved'
       and c.approved_at >= v_start and c.approved_at < v_end
       and (p_warehouse_id is null or c.warehouse_id = p_warehouse_id)
     group by c.id, c.count_no, w.code, c.approved_at
  )
  select 'count'::text, p.id, p.count_no, p.warehouse_code, p.approved_at,
         p.lines::bigint, p.zero_lines::bigint,
         case when p.lines = 0 then null else round(p.zero_lines * 100.0 / p.lines, 1) end,
         p.over_units::bigint, p.short_units::bigint
    from per_count p
  union all
  select 'total'::text, null::uuid, null::text, null::text, null::timestamptz,
         coalesce(sum(p.lines), 0)::bigint, coalesce(sum(p.zero_lines), 0)::bigint,
         case when coalesce(sum(p.lines), 0) = 0 then null
              else round(sum(p.zero_lines) * 100.0 / sum(p.lines), 1) end,
         coalesce(sum(p.over_units), 0)::bigint, coalesce(sum(p.short_units), 0)::bigint
    from per_count p
  order by 1, 5 desc nulls last;
end;
$$;

-- ---------------------------------------------------------------------------------------------
-- Grants
-- ---------------------------------------------------------------------------------------------
revoke execute on function public.create_stock_count(uuid, jsonb, boolean, text, uuid) from public, anon;
revoke execute on function public.submit_count_line(uuid, uuid, uuid, uuid, integer, uuid) from public, anon;
revoke execute on function public.count_uncounted(uuid) from public, anon;
revoke execute on function public.count_progress(uuid) from public, anon;
revoke execute on function public.submit_stock_count(uuid, uuid, boolean) from public, anon;
revoke execute on function public.approve_stock_count(uuid, uuid) from public, anon;
revoke execute on function public.cancel_stock_count(uuid, text, uuid) from public, anon;
revoke execute on function public.count_lines_review(uuid) from public, anon;
revoke execute on function public.report_count_variance(uuid) from public, anon;
revoke execute on function public.report_count_accuracy(date, date, uuid) from public, anon;
grant execute on function public.create_stock_count(uuid, jsonb, boolean, text, uuid) to authenticated;
grant execute on function public.submit_count_line(uuid, uuid, uuid, uuid, integer, uuid) to authenticated;
grant execute on function public.count_uncounted(uuid) to authenticated;
grant execute on function public.count_progress(uuid) to authenticated;
grant execute on function public.submit_stock_count(uuid, uuid, boolean) to authenticated;
grant execute on function public.approve_stock_count(uuid, uuid) to authenticated;
grant execute on function public.cancel_stock_count(uuid, text, uuid) to authenticated;
grant execute on function public.count_lines_review(uuid) to authenticated;
grant execute on function public.report_count_variance(uuid) to authenticated;
grant execute on function public.report_count_accuracy(date, date, uuid) to authenticated;
