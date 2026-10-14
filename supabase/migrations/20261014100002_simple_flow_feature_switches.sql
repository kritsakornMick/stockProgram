-- Simple flow, step 2: four more feature switches, all OFF by default, so the system starts as a
-- simple SKU-centred stock flow and the owner turns on what the business needs:
--   feature_orders      orders, picking, packing, shipping an order
--   feature_counts      stock counts
--   feature_billing     service invoices and the rate card
--   feature_pack_sizes  pack sizes (a unit other than the base unit)
-- Same pattern as feature_serials (20261009130001): the setting lives in app_settings, app_features()
-- tells the screens, and the database functions that belong to a switch raise FEATURE_DISABLED when
-- it is off. Existing data is kept, never deleted. These switches have no FEATURE_IN_USE guard.
--
-- private.feature_enabled / private.require_feature take any feature_* key, so they need no change
-- for the new keys.

insert into public.app_settings (key, value) values
  ('feature_orders', 'false'::jsonb),
  ('feature_counts', 'false'::jsonb),
  ('feature_billing', 'false'::jsonb),
  ('feature_pack_sizes', 'false'::jsonb)
on conflict (key) do nothing;

create or replace function public.app_features()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if auth.uid() is null then
    perform private.raise_error('FORBIDDEN', 'sign in first');
  end if;
  return jsonb_build_object(
    'lots', private.feature_enabled('feature_lots'),
    'serials', private.feature_enabled('feature_serials'),
    'invoice_receiving', private.feature_enabled('feature_invoice_receiving'),
    'portal', private.feature_enabled('feature_portal'),
    'orders', private.feature_enabled('feature_orders'),
    'counts', private.feature_enabled('feature_counts'),
    'billing', private.feature_enabled('feature_billing'),
    'pack_sizes', private.feature_enabled('feature_pack_sizes')
  );
end;
$$;

-- ---------------------------------------------------------------------------------------------
-- The functions of orders, counts and billing check their switch first. Their bodies are long and
-- owned by earlier migrations, so the check is added to the stored definition: the statement
-- `perform private.require_feature('<key>');` becomes the first statement of the main block. The
-- migration stops if a function is missing or its definition has an unexpected shape. A later
-- migration that replaces one of these functions must keep the check (the FEATURE_DISABLED tests in
-- supabase/tests/500_simple_flow_features.test.sql fail otherwise).
-- ---------------------------------------------------------------------------------------------

do $$
declare
  r record;
  v_def text;
  v_marker constant text := E'\nbegin\n';
  v_call text;
begin
  for r in
    select p.oid, p.proname, t.feature
      from (values
        ('create_order', 'feature_orders'),
        ('import_orders', 'feature_orders'),
        ('pick_item', 'feature_orders'),
        ('unpick_item', 'feature_orders'),
        ('mark_packed', 'feature_orders'),
        ('mark_shipped', 'feature_orders'),
        ('cancel_order', 'feature_orders'),
        ('create_stock_count', 'feature_counts'),
        ('submit_count_line', 'feature_counts'),
        ('submit_stock_count', 'feature_counts'),
        ('approve_stock_count', 'feature_counts'),
        ('generate_invoice_draft', 'feature_billing'),
        ('finalize_invoice', 'feature_billing'),
        ('void_invoice', 'feature_billing'),
        ('add_invoice_adjustment', 'feature_billing'),
        ('remove_invoice_adjustment', 'feature_billing'),
        ('save_rate_card', 'feature_billing')
      ) as t(fname, feature)
      left join pg_proc p on p.proname = t.fname and p.pronamespace = 'public'::regnamespace
  loop
    if r.oid is null then
      raise exception 'function % not found', r.proname;
    end if;
    v_def := pg_get_functiondef(r.oid);
    v_call := 'perform private.require_feature(''' || r.feature || ''');';
    if position(v_call in v_def) > 0 then
      continue;
    end if;
    if (length(v_def) - length(replace(v_def, v_marker, ''))) <> length(v_marker) then
      raise exception 'function % has an unexpected shape', r.proname;
    end if;
    execute replace(v_def, v_marker, v_marker || '  ' || v_call || E'\n');
    if position(v_call in pg_get_functiondef(r.oid)) = 0 then
      raise exception 'the check was not added to %', r.proname;
    end if;
  end loop;
end;
$$;

-- ---------------------------------------------------------------------------------------------
-- Pack sizes. A pack unit other than the base unit is entered in two places: when the pack size is
-- created or changed (a trigger on product_uoms, so every path is covered: the product form, quick
-- create, import) and when a quantity or a price is typed in a pack unit (to_base_qty and
-- price_per_base, used by receiving, issuing, picking, orders, transfers and imports). Reading
-- stock that already has pack sizes is not affected, and a pack size can still be switched off.
-- ---------------------------------------------------------------------------------------------

create or replace function private.to_base_qty(p_product_id uuid, p_uom text, p_qty integer)
returns integer
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_unit text;
  v_uom text := upper(nullif(btrim(p_uom), ''));
  v_factor integer;
  v_result bigint;
begin
  if p_qty is null or p_qty < 1 then
    perform private.raise_error('INVALID_QUANTITY', 'quantity must be at least 1');
  end if;

  select p.unit into v_unit from public.products p where p.id = p_product_id;
  if not found then
    perform private.raise_error('NOT_FOUND', 'product');
  end if;

  if v_uom is null or v_uom = upper(v_unit) then
    v_factor := 1;
  else
    perform private.require_feature('feature_pack_sizes');
    select u.qty_per_unit into v_factor
      from public.product_uoms u
     where u.product_id = p_product_id and u.uom = v_uom and u.is_active;
    if not found then
      perform private.raise_error('UOM_NOT_FOUND', v_uom);
    end if;
  end if;

  v_result := p_qty::bigint * v_factor;
  if v_result not between 1 and 1000000 then
    perform private.raise_error('INVALID_QUANTITY', 'quantity must be between 1 and 1000000 in the base unit');
  end if;
  return v_result::integer;
end;
$$;

create or replace function private.price_per_base(p_product_id uuid, p_price numeric, p_price_uom text)
returns numeric
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_unit text;
  v_uom text := upper(nullif(btrim(p_price_uom), ''));
  v_factor integer;
begin
  perform private.check_price(p_price);
  select p.unit into v_unit from public.products p where p.id = p_product_id;
  if not found then
    perform private.raise_error('NOT_FOUND', 'product');
  end if;
  if v_uom is null or v_uom = upper(v_unit) then
    return p_price;
  end if;
  perform private.require_feature('feature_pack_sizes');
  select u.qty_per_unit into v_factor
    from public.product_uoms u
   where u.product_id = p_product_id and u.uom = v_uom and u.is_active;
  if not found then
    perform private.raise_error('UOM_NOT_FOUND', v_uom);
  end if;
  return round(p_price / v_factor, 2);
end;
$$;

create function private.enforce_pack_size_feature()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    perform private.require_feature('feature_pack_sizes');
  elsif new.is_active
        and (new.uom is distinct from old.uom
             or new.label is distinct from old.label
             or new.qty_per_unit is distinct from old.qty_per_unit
             or new.barcode is distinct from old.barcode
             or not old.is_active) then
    perform private.require_feature('feature_pack_sizes');
  end if;
  return new;
end;
$$;

revoke all on function private.enforce_pack_size_feature() from public, anon, authenticated;

create trigger product_uoms_enforce_feature
  before insert or update on public.product_uoms
  for each row execute function private.enforce_pack_size_feature();
