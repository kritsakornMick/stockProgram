-- Phase 3b F10 fix: the constraint of the previous migration forgot the existing rule for
-- serial_default_new_products. All three rules now hold together.

alter table public.app_settings drop constraint app_settings_value_type;
alter table public.app_settings
  add constraint app_settings_value_type check (
    (key <> 'adjust_admin_threshold' or (jsonb_typeof(value) = 'number' and value::text ~ '^[0-9]{1,9}$'))
    and (key <> 'serial_default_new_products' or jsonb_typeof(value) = 'boolean')
    and (key not like 'feature\_%' or jsonb_typeof(value) = 'boolean')
  );
