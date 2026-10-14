-- Owner decision 2026-10-15: the tools that the simple flow does not show are behind ONE more
-- switch, feature_advanced_tools (OFF by default). With it off their pages answer 404 and the
-- database functions behind them raise FEATURE_DISABLED. Existing data is kept.
--
-- What belongs to "เครื่องมือเพิ่มเติมของคลัง":
--   move / transfer between shelves                  transfer_stock
--   stock import file                                import_stock
--   cost revaluation                                 revalue_cost_pool
--   client-format report                             report_client_stock, report_client_movements
--   sales report                                     report_sales_by_product, report_sales_daily
--   value report                                     report_value_by_activity(_documents), report_loss_value
--   aging and expiring reports                       report_aging, report_aging_summary, report_expiring
--   location management                              insert / update of warehouses and locations by a user
--   labels / QR printing and scan lookup             read-only screens, hidden by the app only
--
-- Reports the simple flow keeps (stock on hand, movements, received, shipments, the portal
-- functions) and the dashboard do not depend on the switch.

insert into public.app_settings (key, value) values ('feature_advanced_tools', 'false'::jsonb)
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
    'pack_sizes', private.feature_enabled('feature_pack_sizes'),
    'advanced_tools', private.feature_enabled('feature_advanced_tools')
  );
end;
$$;

-- Same technique as 20261014100002: the check becomes the first statement of the main block. A
-- later migration that replaces one of these functions must keep it (the FEATURE_DISABLED tests in
-- supabase/tests/520_simple_flow_features.test.sql fail otherwise).
do $$
declare
  r record;
  v_def text;
  v_marker constant text := E'\nbegin\n';
  v_call constant text := 'perform private.require_feature(''feature_advanced_tools'');';
begin
  for r in
    select p.oid, t.fname
      from unnest(array[
        'transfer_stock', 'import_stock', 'revalue_cost_pool',
        'report_client_stock', 'report_client_movements',
        'report_sales_by_product', 'report_sales_daily',
        'report_value_by_activity', 'report_value_by_activity_documents', 'report_loss_value',
        'report_aging', 'report_aging_summary', 'report_expiring'
      ]) as t(fname)
      left join pg_proc p on p.proname = t.fname and p.pronamespace = 'public'::regnamespace
  loop
    if r.oid is null then
      raise exception 'function % not found', r.fname;
    end if;
    v_def := pg_get_functiondef(r.oid);
    if position(v_call in v_def) > 0 then
      continue;
    end if;
    if (length(v_def) - length(replace(v_def, v_marker, ''))) <> length(v_marker) then
      raise exception 'function % has an unexpected shape', r.fname;
    end if;
    execute replace(v_def, v_marker, v_marker || '  ' || v_call || E'\n');
    if position(v_call in pg_get_functiondef(r.oid)) = 0 then
      raise exception 'the check was not added to %', r.fname;
    end if;
  end loop;
end;
$$;

-- Location management: warehouses and locations are created and changed only while the switch is
-- on. Only a signed-in user is checked (the maintenance role that runs migrations and scripts has
-- no auth.uid()); the default locations of a new warehouse are made by a trigger inside the same
-- statement and need no second check.
create function private.enforce_advanced_tools_feature()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if auth.uid() is not null then
    perform private.require_feature('feature_advanced_tools');
  end if;
  return new;
end;
$$;

revoke all on function private.enforce_advanced_tools_feature() from public, anon, authenticated;

create trigger warehouses_enforce_advanced_tools
  before insert or update on public.warehouses
  for each row execute function private.enforce_advanced_tools_feature();

create trigger locations_enforce_advanced_tools
  before insert or update on public.locations
  for each row execute function private.enforce_advanced_tools_feature();

-- Returned parcels go back into stock with a manual adjustment and the reason "รับคืน"
-- (reason code `returned`). The code is added to the list adjust_stock accepts.
do $$
declare
  v_oid oid;
  v_def text;
  v_old constant text := '''lost'', ''found'', ''other'')';
  v_new constant text := '''lost'', ''found'', ''returned'', ''other'')';
begin
  select p.oid into v_oid from pg_proc p
   where p.proname = 'adjust_stock' and p.pronamespace = 'public'::regnamespace;
  v_def := pg_get_functiondef(v_oid);
  if position(v_new in v_def) > 0 then
    return;
  end if;
  if (length(v_def) - length(replace(v_def, v_old, ''))) <> length(v_old) then
    raise exception 'adjust_stock has an unexpected shape';
  end if;
  execute replace(v_def, v_old, v_new);
  if position(v_new in pg_get_functiondef(v_oid)) = 0 then
    raise exception 'the reason was not added to adjust_stock';
  end if;
end;
$$;
