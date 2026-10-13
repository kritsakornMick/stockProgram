-- Owner decision 2026-10-13: the system follows the boss's 8-category function list, which uses
-- barcodes only. Serial numbers are OFF system-wide; an admin can switch them on under
-- /admin/settings. Two settings are involved:
--   feature_serials              the feature switch (menu, fields, receiving, labels)
--   serial_default_new_products  whether a new product tracks serials when its customer has no
--                                default of its own
-- A fresh database must start with both false. Earlier migrations seeded them as true, and an
-- applied migration is never edited, so this one corrects the seed:
--   * a missing row is inserted as false (on conflict do nothing);
--   * a row that still holds the seeded true and was never edited by a user (updated_by is null,
--     because the audit trigger stamps the editing user) is set to false;
--   * a row an admin edited, or that already holds false, is left alone;
--   * nothing is switched off while a product that tracks serials still has stock (the same rule
--     as guard_feature_switch), so no data is ever hidden by this migration.

insert into public.app_settings (key, value) values
  ('feature_serials', 'false'::jsonb),
  ('serial_default_new_products', 'false'::jsonb)
on conflict (key) do nothing;

update public.app_settings s
   set value = 'false'::jsonb
 where s.key in ('feature_serials', 'serial_default_new_products')
   and s.value = 'true'::jsonb
   and s.updated_by is null
   and not exists (
     select 1
       from public.products p
      where p.track_serial
        and exists (select 1 from public.stock_levels sl where sl.product_id = p.id and sl.on_hand > 0)
   );
