-- Phase 1 / A4c: per-customer defaults for new products.

alter table public.customers
  add column default_track_lots boolean not null default false,
  add column default_track_expiry boolean not null default false,
  -- null = use app_settings.serial_default_new_products
  add column default_track_serial boolean;

-- Expiry tracking needs lots, so a customer cannot default to expiry without lots.
alter table public.customers
  add constraint customers_default_expiry_needs_lots
  check (not default_track_expiry or default_track_lots);

-- Fills track_lots, track_expiry and track_serial when the insert did not supply them:
-- customer default first, then the app setting (serial only), then false. Explicit values
-- always win. security definer so the lookup works for any role allowed to insert products.
create function private.apply_product_defaults()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_customer public.customers%rowtype;
  v_serial_setting boolean;
begin
  if new.track_lots is not null and new.track_expiry is not null and new.track_serial is not null then
    return new;
  end if;

  select * into v_customer from public.customers where id = new.customer_id;

  if new.track_lots is null then
    -- An explicit expiry=true implies lots.
    new.track_lots := coalesce(new.track_expiry, false) or coalesce(v_customer.default_track_lots, false);
  end if;

  if new.track_expiry is null then
    -- The customer default only applies when the product ends up tracking lots.
    new.track_expiry := new.track_lots and coalesce(v_customer.default_track_expiry, false);
  end if;

  if new.track_serial is null then
    select (s.value #>> '{}')::boolean into v_serial_setting
      from public.app_settings s
     where s.key = 'serial_default_new_products';
    new.track_serial := coalesce(v_customer.default_track_serial, v_serial_setting, false);
  end if;

  return new;
end;
$$;

revoke all on function private.apply_product_defaults() from public, anon, authenticated;

-- Named with an "a_" prefix so it runs before the other before-insert triggers on products.
create trigger a_products_apply_defaults
  before insert on public.products
  for each row execute function private.apply_product_defaults();
