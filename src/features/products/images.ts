import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";

import { logger } from "@/lib/logger";
import { isProductImageKey } from "@/lib/product-image";
import { photosEnabled, presignImage } from "@/lib/r2";
import type { Database } from "@/types/database";

// Presigned links (one hour) to the photos of some products, by product id. Products without a
// photo are left out; so is everything when R2 is not set up. The keys are read with the caller's
// own client, so row-level security decides which products can be seen.
export async function loadProductImageUrls(
  supabase: SupabaseClient<Database>,
  productIds: string[],
): Promise<Map<string, string>> {
  const urls = new Map<string, string>();
  const ids = [...new Set(productIds)].slice(0, 200);
  if (!photosEnabled() || ids.length === 0) return urls;
  const { data, error } = await supabase
    .from("products")
    .select("id, image_key")
    .in("id", ids)
    .not("image_key", "is", null);
  if (error) {
    logger.error("products.image_keys_failed", error);
    return urls;
  }
  await Promise.all(
    (data ?? []).map(async (row) => {
      if (!isProductImageKey(row.image_key)) return;
      try {
        const url = await presignImage(row.image_key);
        if (url) urls.set(row.id, url);
      } catch (cause) {
        logger.error("products.image_sign_failed", cause);
      }
    }),
  );
  return urls;
}
