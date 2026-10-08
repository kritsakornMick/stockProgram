-- Phase 3b / E1: selling price columns. products.selling_price is THB per base unit (null = no
-- price set, 0 = free: samples and promotion goods). stock_movements.unit_price and revenue are a
-- snapshot taken on issue movements only, so a later price change never rewrites history. The
-- functions that use them come with the sales migration.

alter table public.products
  add column selling_price numeric(14,2) check (selling_price is null or selling_price >= 0);

alter table public.stock_movements
  add column unit_price numeric(14,2),
  add column revenue numeric(16,2);
