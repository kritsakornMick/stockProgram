import type {
  MovementDay,
  StockStatusCounts,
} from "@/features/dashboard/simple-types";

// Pure helpers for the two charts of the simple dashboard (no database, no browser).

export const MOVEMENT_DAYS = 7;
// low_stock_products() returns at most this many rows (its hard limit).
export const LOW_STOCK_LIMIT = 500;

// The shape of a row of dashboard_movements_daily(): bigint columns arrive as numbers or strings.
export type MovementRow = {
  day: string;
  qty_in: number | string;
  qty_out: number | string;
};

// One entry per Bangkok day, oldest first, as the function returns them (zero days included).
export function mapMovementDays(rows: readonly MovementRow[]): MovementDay[] {
  return rows
    .map((row) => ({
      day: row.day,
      qtyIn: Number(row.qty_in),
      qtyOut: Number(row.qty_out),
    }))
    .sort((a, b) => a.day.localeCompare(b.day));
}

// Splits the active products into three groups that always add up to the total:
//  - out (หมดสต็อก): active products with no stock = active - with stock
//  - low (ใกล้หมด): products with stock that are at or below their reorder point
//  - normal (ปกติ): products with stock that are not low
// The three numbers come from separate queries, so they are clamped to stay consistent when stock
// changes between the queries (never negative, never more than the group they belong to).
export function computeStockStatus(input: {
  activeProducts: number;
  skusWithStock: number;
  lowStock: number;
}): StockStatusCounts {
  const total = Math.max(0, Math.trunc(input.activeProducts));
  const withStock = Math.min(
    total,
    Math.max(0, Math.trunc(input.skusWithStock)),
  );
  const low = Math.min(withStock, Math.max(0, Math.trunc(input.lowStock)));
  return {
    total,
    normal: withStock - low,
    low,
    out: total - withStock,
  };
}

// Counts the rows of low_stock_products() that still have stock: a product at 0 with a reorder
// point is "out", not "low".
export function countLowWithStock(
  rows: readonly { available: number | string }[],
): number {
  return rows.filter((row) => Number(row.available) > 0).length;
}

// Whole percentages that add up to 100 (largest remainder), in the order of the counts. All zero
// when the total is zero.
export function percentages(counts: readonly number[]): number[] {
  const total = counts.reduce((sum, count) => sum + count, 0);
  if (total <= 0) return counts.map(() => 0);
  const exact = counts.map((count) => (count / total) * 100);
  const result = exact.map((value) => Math.floor(value));
  let left = 100 - result.reduce((sum, value) => sum + value, 0);
  const order = exact
    .map((value, index) => ({ index, rest: value - Math.floor(value) }))
    .sort((a, b) => b.rest - a.rest || a.index - b.index);
  for (const { index } of order) {
    if (left <= 0) break;
    result[index] = (result[index] ?? 0) + 1;
    left -= 1;
  }
  return result;
}
