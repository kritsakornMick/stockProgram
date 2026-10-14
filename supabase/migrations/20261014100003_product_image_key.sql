-- Simple flow, step 3: a photo for each SKU. The column holds the object key of the picture in the
-- file store (Cloudflare R2), for example products/<product id>/<uuid>.webp. The upload route comes
-- later; this migration only prepares the column.
--
-- Staff write it through the normal product insert and update (table-level grants and the
-- staff-only policies of products are unchanged). Customers read it: the column has its own select
-- grant because the select grant on products is per column since 20261014090001 (money columns have
-- none). The key is not a secret and holds no money.

alter table public.products
  add column image_key text,
  add constraint products_image_key_format check (
    image_key is null or image_key ~ '^products/[0-9a-f-]{36}/[0-9a-f-]{36}\.(webp|jpg)$'
  );

grant select (image_key) on table public.products to authenticated;
