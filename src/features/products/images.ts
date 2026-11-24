import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";

import { logger } from "@/lib/logger";
import { isProductImageKey } from "@/lib/product-image";
import { photosEnabled, presignImage } from "@/lib/r2";
import type { Database } from "@/types/database";

type KeyedRow = { ref: string; image_key: string | null };

// Links for the rows that have a valid key, by `ref` (a product id or a SKU). A row without a
// key, with a key of the wrong shape, or whose signing fails is left out. `sign` is injectable so
// the mapping can be tested without R2.
export async function signImageKeys(
  rows: readonly KeyedRow[],
  sign: (key: string) => Promise<string | null> = presignImage,
): Promise<Map<string, string>> {
  const urls = new Map<string, string>();
  await Promise.all(
    rows.map(async (row) => {
      if (!isProductImageKey(row.image_key)) return;
      try {
        const url = await sign(row.image_key);
        if (url) urls.set(row.ref, url);
      } catch (cause) {
        logger.error("products.image_sign_failed", cause);
      }
    }),
  );
  return urls;
}

// Presigned links (one hour) to the photos of some products, by product id. Products without a
// photo are left out; so is everything when R2 is not set up. The keys are read with the caller's
// own client, so row-level security decides which products can be seen.
export async function loadProductImageUrls(
  supabase: SupabaseClient<Database>,
  productIds: string[],
): Promise<Map<string, string>> {
  const ids = [...new Set(productIds)].slice(0, 200);
  if (!photosEnabled() || ids.length === 0) return new Map();
  const { data, error } = await supabase
    .from("products")
    .select("id, image_key")
    .in("id", ids)
    .not("image_key", "is", null);
  if (error) {
    logger.error("products.image_keys_failed", error);
    return new Map();
  }
  return signImageKeys(
    (data ?? []).map((row) => ({ ref: row.id, image_key: row.image_key })),
  );
}

// The same by SKU, for the brand-owner portal, whose stock functions return the SKU and not the
// product id. A customer's client only sees its own products (row-level security), so a SKU
// is never matched to another customer's product.
export async function loadProductImageUrlsBySku(
  supabase: SupabaseClient<Database>,
  skus: string[],
): Promise<Map<string, string>> {
  const codes = [...new Set(skus)].slice(0, 200);
  if (!photosEnabled() || codes.length === 0) return new Map();
  const { data, error } = await supabase
    .from("products")
    .select("sku, image_key")
    .in("sku", codes)
    .not("image_key", "is", null);
  if (error) {
    logger.error("products.image_keys_failed", error);
    return new Map();
  }
  return signImageKeys(
    (data ?? []).map((row) => ({ ref: row.sku, image_key: row.image_key })),
  );
}
