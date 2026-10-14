import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";

import type { ProductMatch } from "@/features/stock/types";
import { logger } from "@/lib/logger";
import type { Database } from "@/types/database";

// Owner decision 2026-10-14: customers never see money. The money columns (products.standard_cost
// and selling_price, order_items.unit_price, inbound_receipt_expected.unit_cost) have no select
// grant for the `authenticated` role, so a plain select of them fails for everyone. Staff read them
// through these staff-only database functions; a customer who calls them gets FORBIDDEN.

export type ProductPrice = {
  standardCost: number | null;
  sellingPrice: number | null;
};

const NO_PRICE: ProductPrice = { standardCost: null, sellingPrice: null };

// THB prices of the given products. A failure is logged and reads as "no price known".
export async function loadProductPrices(
  supabase: SupabaseClient<Database>,
  productIds: string[],
): Promise<Map<string, ProductPrice>> {
  const prices = new Map<string, ProductPrice>();
  if (productIds.length === 0) return prices;
  const { data, error } = await supabase.rpc("product_prices", {
    p_product_ids: [...new Set(productIds)],
  });
  if (error) {
    logger.error("products.prices_failed", error);
    return prices;
  }
  for (const row of data) {
    prices.set(row.product_id, {
      standardCost: row.standard_cost,
      sellingPrice: row.selling_price,
    });
  }
  return prices;
}

export function priceOf(
  prices: Map<string, ProductPrice>,
  productId: string,
): ProductPrice {
  return prices.get(productId) ?? NO_PRICE;
}

// Fills in the cost and the selling price of scan matches.
export async function withProductPrices(
  supabase: SupabaseClient<Database>,
  matches: ProductMatch[],
): Promise<ProductMatch[]> {
  const prices = await loadProductPrices(
    supabase,
    matches.map((match) => match.id),
  );
  return matches.map((match) => ({ ...match, ...priceOf(prices, match.id) }));
}

// THB selling price of each line of one order, by order item id.
export async function loadOrderItemPrices(
  supabase: SupabaseClient<Database>,
  orderId: string,
): Promise<Map<string, number | null>> {
  const prices = new Map<string, number | null>();
  const { data, error } = await supabase.rpc("order_item_prices", {
    p_order_id: orderId,
  });
  if (error) {
    logger.error("orders.item_prices_failed", error);
    return prices;
  }
  for (const row of data) prices.set(row.order_item_id, row.unit_price);
  return prices;
}

// THB cost per EA of the expected lines of one receipt, by expected line id.
export async function loadExpectedCosts(
  supabase: SupabaseClient<Database>,
  receiptId: string,
): Promise<Map<string, number | null>> {
  const costs = new Map<string, number | null>();
  const { data, error } = await supabase.rpc("receipt_expected_costs", {
    p_receipt_id: receiptId,
  });
  if (error) {
    logger.error("receiving.expected_costs_failed", error);
    return costs;
  }
  for (const row of data) costs.set(row.expected_id, row.unit_cost);
  return costs;
}
