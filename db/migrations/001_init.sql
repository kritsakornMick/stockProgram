-- ระบบสต็อกสินค้า: the whole database. Stock is always counted in PIECES (ชิ้น); a pack or a carton is
-- only a way to type and to show a number. Every change of stock goes through post_stock(), which
-- writes one document, its movements and the new balances in one transaction.
--
-- Two database users: the owner runs the migrations; the web app signs in as stock_app, which can
-- read, but cannot write stock tables directly and cannot delete anything except sessions.

-- ---------------------------------------------------------------------------------------------
-- People
-- ---------------------------------------------------------------------------------------------
create table app_users (
  id uuid primary key default gen_random_uuid(),
  username text not null check (username ~ '^[a-z0-9._-]{3,40}$'),
  full_name text not null check (char_length(btrim(full_name)) between 1 and 100),
  role text not null default 'staff' check (role in ('admin', 'staff')),
  password_hash text not null,
  must_change_password boolean not null default true,
  is_active boolean not null default true,
  failed_logins integer not null default 0,
  locked_until timestamptz,
  last_login_at timestamptz,
  created_at timestamptz not null default now(),
  unique (username)
);

-- The cookie holds a random token; only its SHA-256 is stored.
create table sessions (
  token_hash text primary key,
  user_id uuid not null references app_users (id),
  created_at timestamptz not null default now(),
  expires_at timestamptz not null
);
create index sessions_user_idx on sessions (user_id);

-- There is always at least one active admin, or nobody could manage the users.
create function keep_one_admin() returns trigger
language plpgsql as $$
begin
  if old.role = 'admin' and old.is_active and (new.role <> 'admin' or not new.is_active) then
    perform pg_advisory_xact_lock(727201);
    if not exists (
      select 1 from app_users where role = 'admin' and is_active and id <> old.id
    ) then
      raise exception 'LAST_ADMIN';
    end if;
  end if;
  return new;
end;
$$;
create trigger app_users_keep_one_admin before update on app_users
  for each row execute function keep_one_admin();

-- ---------------------------------------------------------------------------------------------
-- Categories (หัวข้อ)
-- ---------------------------------------------------------------------------------------------
create table categories (
  id smallint primary key,
  name text not null unique,
  description text not null,
  -- The start of the codes made for products that have none (MILK-0001).
  code_prefix text not null unique check (code_prefix ~ '^[A-Z]{2,6}$'),
  last_code integer not null default 0,
  -- ลัง / แพ็ค / ชิ้น; false = pieces only.
  uses_packs boolean not null default false,
  -- The default of "เก็บวันหมดอายุ" for a new product of this category.
  tracks_expiry boolean not null default false
);

insert into categories (id, name, description, code_prefix, uses_packs, tracks_expiry) values
  (1, 'Product Complaints', 'นมผง นมน้ำ', 'MILK', true, true),
  (2, 'Premium Toy', 'ของเล่น', 'TOY', false, false),
  (3, 'Box.Envelope', 'กล่องพัสดุและซองไปรษณีย์', 'BOX', false, false),
  (4, 'Premium Gift', 'ของสมนาคุณ', 'GIFT', false, false),
  (5, 'Welcome Set', 'กระเป๋า', 'SET', false, false),
  (6, 'Marketing Activity', 'Cerelac, ของสมนาคุณ', 'MKT', false, false),
  (7, 'Brochure.Leaflet', 'โบรชัวร์', 'BRO', false, false);

-- ---------------------------------------------------------------------------------------------
-- Products
-- ---------------------------------------------------------------------------------------------
create table products (
  id uuid primary key default gen_random_uuid(),
  category_id smallint not null references categories (id),
  code text not null check (char_length(code) between 1 and 64 and code = upper(btrim(code))),
  name text not null check (char_length(btrim(name)) between 1 and 200),
  barcode text check (char_length(barcode) between 1 and 64 and barcode = upper(btrim(barcode))),
  pieces_per_pack integer check (pieces_per_pack between 2 and 100000),
  pieces_per_carton integer check (pieces_per_carton between 2 and 100000),
  tracks_expiry boolean not null default false,
  low_stock_at integer not null default 0 check (low_stock_at between 0 and 10000000),
  note text check (char_length(note) <= 500),
  image_file text check (image_file ~ '^[0-9a-f-]{36}\.(webp|jpg)$'),
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (code),
  unique (barcode),
  check (pieces_per_carton is null or pieces_per_pack is null or pieces_per_carton > pieces_per_pack)
);
create index products_category_idx on products (category_id, code);

-- What is on hand, per expiry date (null: the product does not track expiry).
create table balances (
  product_id uuid not null references products (id),
  expiry_date date,
  qty integer not null check (qty between 0 and 1000000000),
  unique nulls not distinct (product_id, expiry_date)
);

create function check_product() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_category categories%rowtype;
begin
  select * into v_category from categories where id = new.category_id;
  if not v_category.uses_packs
     and (new.pieces_per_pack is not null or new.pieces_per_carton is not null) then
    raise exception 'PACKS_NOT_ALLOWED';
  end if;

  -- No code typed: the next one of the category (TOY-0001). The row lock keeps two people apart.
  if tg_op = 'INSERT' and coalesce(btrim(new.code), '') = '' then
    loop
      update categories set last_code = last_code + 1 where id = new.category_id
        returning code_prefix || '-' || lpad(last_code::text, greatest(4, length(last_code::text)), '0')
        into new.code;
      exit when not exists (select 1 from products where code = new.code or barcode = new.code);
    end loop;
  end if;

  -- A scan looks a value up as a code or as a barcode, so one value may belong to one product only.
  if exists (select 1 from products where id <> new.id and (barcode = new.code or code = new.barcode)) then
    raise exception 'CODE_TAKEN';
  end if;

  if tg_op = 'UPDATE' then
    if new.tracks_expiry <> old.tracks_expiry
       and exists (select 1 from balances where product_id = new.id and qty > 0) then
      raise exception 'HAS_STOCK';
    end if;
    if old.is_active and not new.is_active
       and exists (select 1 from balances where product_id = new.id and qty > 0) then
      raise exception 'HAS_STOCK_CLOSE';
    end if;
    new.updated_at := now();
  end if;
  return new;
end;
$$;
create trigger products_check before insert or update on products
  for each row execute function check_product();

-- ---------------------------------------------------------------------------------------------
-- Documents and movements: written once, never changed
-- ---------------------------------------------------------------------------------------------
create table documents (
  id uuid primary key default gen_random_uuid(),
  doc_no text not null unique,
  kind text not null check (kind in ('in', 'out', 'adjust')),
  -- Received from / taken out by or for.
  party text check (char_length(party) <= 200),
  note text check (char_length(note) <= 500),
  created_by uuid not null references app_users (id),
  created_at timestamptz not null default now(),
  request_key uuid not null unique,
  request_hash text not null
);
create index documents_created_idx on documents (created_at desc);

create table movements (
  id bigint generated always as identity primary key,
  document_id uuid not null references documents (id),
  product_id uuid not null references products (id),
  expiry_date date,
  -- Pieces: positive comes in, negative goes out.
  qty integer not null check (qty <> 0),
  -- On hand of the whole product right after this movement.
  balance_after integer not null check (balance_after >= 0),
  created_at timestamptz not null default now()
);
create index movements_product_idx on movements (product_id, id desc);
create index movements_document_idx on movements (document_id);
create index movements_created_idx on movements (created_at desc);

create table audit_log (
  id bigint generated always as identity primary key,
  at timestamptz not null default now(),
  user_id uuid references app_users (id),
  action text not null,
  summary text not null check (char_length(summary) <= 500)
);

create function never_change() returns trigger
language plpgsql as $$
begin
  raise exception 'APPEND_ONLY: % cannot be changed', tg_table_name;
end;
$$;
create trigger movements_never_change before update or delete or truncate on movements
  for each statement execute function never_change();
create trigger documents_never_change before update or delete or truncate on documents
  for each statement execute function never_change();
create trigger audit_log_never_change before update or delete or truncate on audit_log
  for each statement execute function never_change();

create table doc_counters (
  kind text not null,
  day date not null,
  last_no integer not null,
  primary key (kind, day)
);

-- ---------------------------------------------------------------------------------------------
-- post_stock: the only way stock changes
--
-- p_kind  'in' | 'out' | 'adjust' (adjust: admins only, a note is required)
-- p_lines in/out: [{ "product_id", "unit": "piece|pack|carton", "qty", "expiry"?: "YYYY-MM-DD" }]
--         adjust: [{ "product_id", "expiry"?, "expected": pieces shown on screen, "counted": pieces }]
-- p_key   made by the browser for one press of the button; the same key posts once.
--
-- "out" without an expiry date takes the goods that expire first and never takes expired goods; to
-- take expired goods out, the line names their date.
-- Errors: the message is a code; the detail is JSON { "line": 1-based, "code": product code, ... }.
-- ---------------------------------------------------------------------------------------------
create function post_stock(
  p_user uuid, p_kind text, p_party text, p_note text, p_lines jsonb, p_key uuid
) returns text
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_today date := (now() at time zone 'Asia/Bangkok')::date;
  v_role text;
  v_hash text;
  v_old documents%rowtype;
  v_doc_id uuid := gen_random_uuid();
  v_doc_no text;
  v_no integer;
  v_line jsonb;
  v_i integer;
  v_product products%rowtype;
  v_unit text;
  v_entered bigint;
  v_factor integer;
  v_pieces bigint;
  v_expiry date;
  v_left bigint;
  v_take integer;
  v_have bigint;
  v_expired bigint;
  v_balance record;
  v_total bigint;
  v_moved integer := 0;
begin
  select role into v_role from app_users where id = p_user and is_active;
  if v_role is null then raise exception 'FORBIDDEN'; end if;
  if p_kind not in ('in', 'out', 'adjust') or p_kind is null or p_key is null then
    raise exception 'INVALID';
  end if;
  if p_kind = 'adjust' and v_role <> 'admin' then raise exception 'FORBIDDEN'; end if;
  if p_kind = 'adjust' and coalesce(btrim(p_note), '') = '' then raise exception 'NOTE_REQUIRED'; end if;
  if jsonb_typeof(p_lines) is distinct from 'array' or jsonb_array_length(p_lines) not between 1 and 2000 then
    raise exception 'INVALID';
  end if;

  -- The same press of the button sent twice answers with the first document.
  perform pg_advisory_xact_lock(hashtextextended(p_key::text, 0));
  v_hash := md5(jsonb_build_array(p_user, p_kind, p_party, p_note, p_lines)::text);
  select * into v_old from documents where request_key = p_key;
  if found then
    if v_old.request_hash = v_hash then return v_old.doc_no; end if;
    raise exception 'KEY_REUSED';
  end if;

  -- Lock the products in one order, so two documents can never wait for each other.
  perform 1 from products
    where id in (select (l ->> 'product_id')::uuid from jsonb_array_elements(p_lines) l)
    order by id for no key update;

  insert into doc_counters (kind, day, last_no) values (p_kind, v_today, 1)
    on conflict (kind, day) do update set last_no = doc_counters.last_no + 1
    returning last_no into v_no;
  v_doc_no := case p_kind when 'in' then 'IN' when 'out' then 'OUT' else 'ADJ' end
    || '-' || to_char(v_today, 'YYYYMMDD') || '-' || lpad(v_no::text, greatest(3, length(v_no::text)), '0');
  insert into documents (id, doc_no, kind, party, note, created_by, request_key, request_hash)
    values (v_doc_id, v_doc_no, p_kind, nullif(btrim(p_party), ''), nullif(btrim(p_note), ''), p_user, p_key, v_hash);

  for v_line, v_i in select value, ordinality from jsonb_array_elements(p_lines) with ordinality loop
    select * into v_product from products where id = (v_line ->> 'product_id')::uuid;
    if not found then
      raise exception 'PRODUCT_NOT_FOUND' using detail = jsonb_build_object('line', v_i)::text;
    end if;
    if p_kind = 'in' and not v_product.is_active then
      raise exception 'PRODUCT_CLOSED'
        using detail = jsonb_build_object('line', v_i, 'code', v_product.code)::text;
    end if;
    v_expiry := nullif(v_line ->> 'expiry', '')::date;
    if not v_product.tracks_expiry then v_expiry := null; end if;

    if p_kind = 'adjust' then
      v_pieces := (v_line ->> 'counted')::bigint;
      if v_pieces is null or v_pieces not between 0 and 10000000 then
        raise exception 'INVALID_QTY' using detail = jsonb_build_object('line', v_i, 'code', v_product.code)::text;
      end if;
      if v_product.tracks_expiry and v_expiry is null then
        raise exception 'EXPIRY_REQUIRED' using detail = jsonb_build_object('line', v_i, 'code', v_product.code)::text;
      end if;
      select coalesce(sum(qty), 0) into v_have from balances
        where product_id = v_product.id and expiry_date is not distinct from v_expiry;
      -- Somebody moved this product while it was being counted: count again.
      if v_have is distinct from (v_line ->> 'expected')::bigint then
        raise exception 'STALE' using detail = jsonb_build_object('line', v_i, 'code', v_product.code, 'have', v_have)::text;
      end if;
      v_pieces := v_pieces - v_have;
      if v_pieces = 0 then continue; end if;
    else
      v_unit := coalesce(v_line ->> 'unit', 'piece');
      v_entered := (v_line ->> 'qty')::bigint;
      v_factor := case v_unit
        when 'piece' then 1
        when 'pack' then v_product.pieces_per_pack
        when 'carton' then v_product.pieces_per_carton
      end;
      if v_factor is null then
        raise exception 'UNIT_NOT_SET' using detail = jsonb_build_object('line', v_i, 'code', v_product.code)::text;
      end if;
      if v_entered is null or v_entered not between 1 and 10000000 or v_entered * v_factor > 10000000 then
        raise exception 'INVALID_QTY' using detail = jsonb_build_object('line', v_i, 'code', v_product.code)::text;
      end if;
      v_pieces := v_entered * v_factor;
      if p_kind = 'in' and v_product.tracks_expiry and v_expiry is null then
        raise exception 'EXPIRY_REQUIRED' using detail = jsonb_build_object('line', v_i, 'code', v_product.code)::text;
      end if;
      if p_kind = 'out' then v_pieces := -v_pieces; end if;
    end if;

    if v_pieces > 0 then
      -- Goods in: one balance.
      insert into balances (product_id, expiry_date, qty) values (v_product.id, v_expiry, v_pieces)
        on conflict (product_id, expiry_date) do update set qty = balances.qty + excluded.qty;
      select sum(qty) into v_total from balances where product_id = v_product.id;
      insert into movements (document_id, product_id, expiry_date, qty, balance_after)
        values (v_doc_id, v_product.id, v_expiry, v_pieces, v_total);
      v_moved := v_moved + 1;
    else
      -- Goods out: the named date, or the earliest dates that are not expired yet.
      v_left := -v_pieces;
      for v_balance in
        select expiry_date, qty from balances
         where product_id = v_product.id and qty > 0
           and case
             when v_expiry is not null or p_kind = 'adjust' then expiry_date is not distinct from v_expiry
             else expiry_date is null or expiry_date >= v_today
           end
         order by expiry_date nulls first
      loop
        exit when v_left = 0;
        v_take := least(v_left, v_balance.qty);
        update balances set qty = qty - v_take
          where product_id = v_product.id and expiry_date is not distinct from v_balance.expiry_date;
        select sum(qty) into v_total from balances where product_id = v_product.id;
        insert into movements (document_id, product_id, expiry_date, qty, balance_after)
          values (v_doc_id, v_product.id, v_balance.expiry_date, -v_take, v_total);
        v_left := v_left - v_take;
        v_moved := v_moved + 1;
      end loop;
      if v_left > 0 then
        select coalesce(sum(qty), 0) into v_expired from balances
          where product_id = v_product.id and expiry_date < v_today;
        raise exception 'NOT_ENOUGH' using detail = jsonb_build_object(
          'line', v_i, 'code', v_product.code, 'have', -v_pieces - v_left,
          'expired', case when v_expiry is null then v_expired else 0 end)::text;
      end if;
    end if;
  end loop;

  if v_moved = 0 then raise exception 'NO_CHANGE'; end if;
  return v_doc_no;
end;
$$;

-- ---------------------------------------------------------------------------------------------
-- What the web app may do
-- ---------------------------------------------------------------------------------------------
revoke all on function post_stock(uuid, text, text, text, jsonb, uuid) from public;
grant usage on schema public to stock_app;
grant select on all tables in schema public to stock_app;
grant insert, update on app_users, products to stock_app;
grant insert, delete on sessions to stock_app;
grant insert on audit_log to stock_app;
grant execute on function post_stock(uuid, text, text, text, jsonb, uuid) to stock_app;
