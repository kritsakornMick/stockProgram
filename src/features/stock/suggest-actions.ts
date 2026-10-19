"use server";

import { z } from "zod";

import { pgrstQuote } from "@/features/products/search";
import { withProductPrices } from "@/features/products/prices";
import {
  PRODUCT_SELECT,
  toProductMatch,
  type ProductRow,
} from "@/features/stock/product-match";
import {
  SUGGEST_LIMIT,
  likePatterns,
  rankProducts,
} from "@/features/stock/product-suggest";
import type { ProductSuggestion } from "@/features/stock/types";
import { authorizeAction } from "@/lib/auth";
import { actionError, type ActionResult } from "@/lib/errors";
import { logger } from "@/lib/logger";
import { createClient } from "@/lib/supabase/server";
import { uuid } from "@/lib/zod-helpers";

// Suggestions while typing on the quick receive screen and the product picker. The user-scoped
// client is used, so row-level security decides what is visible. Only active products are
// returned. Staff and admin only.

const MAX_ROWS = 50;

const suggestSchema = z.object({
  // A blank term lists products by SKU (the picker before anything is typed).
  q: z.string().max(100),
  customerId: uuid
    .nullable()
    .optional()
    .transform((value) => value ?? null),
  limit: z.number().int().min(1).max(MAX_ROWS).default(SUGGEST_LIMIT),
});

export async function suggestProductsAction(
  input: unknown,
): Promise<ActionResult<ProductSuggestion[]>> {
  const auth = await authorizeAction(["admin", "staff"]);
  if (!auth.ok) return { ok: false, error: auth.error };
  const parsed = suggestSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, error: actionError("VALIDATION_FAILED") };
  }
  const { q, customerId, limit } = parsed.data;
  const patterns = likePatterns(q);

  const supabase = await createClient();
  const base = () => {
    let query = supabase
      .from("products")
      .select(PRODUCT_SELECT)
      .eq("is_active", true);
    if (customerId) query = query.eq("customer_id", customerId);
    return query;
  };
  const columns = (pattern: string) =>
    ["sku", "barcode", "name"]
      .map((column) => `${column}.ilike.${pgrstQuote(pattern)}`)
      .join(",");

  // The exact and prefix queries make sure the best matches are among the candidates even when
  // a short term matches many products by "contains".
  const queries = patterns
    ? [
        base()
          .or(
            `sku.ilike.${pgrstQuote(patterns.exact)},barcode.ilike.${pgrstQuote(patterns.exact)}`,
          )
          .order("sku")
          .limit(10),
        base().or(columns(patterns.prefix)).order("sku").limit(limit),
        base()
          .or(columns(patterns.contains))
          .order("sku")
          .limit(limit * 2),
      ]
    : [base().order("sku").limit(limit)];

  const results = await Promise.all(queries);
  const rows = new Map<string, ProductRow>();
  for (const { data, error } of results) {
    if (error) {
      logger.error("stock.suggest_failed", error);
      return { ok: false, error: actionError("UNKNOWN") };
    }
    for (const row of (data ?? []) as unknown as ProductRow[]) {
      rows.set(row.id, row);
    }
  }

  const ranked = rankProducts(
    [...rows.values()].map((row) => toProductMatch(row, null)),
    q,
    limit,
  );
  if (ranked.length === 0) return { ok: true, data: [] };

  const [priced, stock] = await Promise.all([
    withProductPrices(supabase, ranked),
    supabase
      .from("v_product_stock_summary")
      .select("product_id, on_hand_storage")
      .in(
        "product_id",
        ranked.map((item) => item.id),
      ),
  ]);
  if (stock.error) {
    logger.error("stock.suggest_stock_failed", stock.error);
    return { ok: false, error: actionError("UNKNOWN") };
  }
  const onHand = new Map(
    (stock.data ?? []).map((row) => [row.product_id, row.on_hand_storage ?? 0]),
  );
  return {
    ok: true,
    data: priced.map((item) => ({ ...item, onHand: onHand.get(item.id) ?? 0 })),
  };
}
