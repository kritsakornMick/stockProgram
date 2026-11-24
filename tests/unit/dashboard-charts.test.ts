import type { SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it } from "vitest";

import {
  computeStockStatus,
  countLowWithStock,
  mapMovementDays,
  percentages,
} from "@/features/dashboard/simple-chart-data";
import { loadSimpleDashboard } from "@/features/dashboard/simple-queries";
import type { Database } from "@/types/database";

describe("computeStockStatus", () => {
  it("splits the active products into normal, low and out", () => {
    expect(
      computeStockStatus({
        activeProducts: 20,
        skusWithStock: 15,
        lowStock: 4,
      }),
    ).toEqual({ total: 20, normal: 11, low: 4, out: 5 });
  });

  it("always adds up to the total", () => {
    for (const [active, withStock, low] of [
      [0, 0, 0],
      [10, 10, 0],
      [10, 0, 0],
      [10, 10, 10],
      [7, 3, 2],
      [100, 40, 40],
    ] as const) {
      const s = computeStockStatus({
        activeProducts: active,
        skusWithStock: withStock,
        lowStock: low,
      });
      expect(s.normal + s.low + s.out).toBe(s.total);
      expect(Math.min(s.normal, s.low, s.out)).toBeGreaterThanOrEqual(0);
    }
  });

  it("everything out of stock when nothing has stock", () => {
    expect(
      computeStockStatus({ activeProducts: 6, skusWithStock: 0, lowStock: 0 }),
    ).toEqual({ total: 6, normal: 0, low: 0, out: 6 });
  });

  it("never goes below zero when the queries disagree", () => {
    // more products with stock than active products (a product was deactivated in between)
    expect(
      computeStockStatus({ activeProducts: 5, skusWithStock: 9, lowStock: 2 }),
    ).toEqual({ total: 5, normal: 3, low: 2, out: 0 });
    // more low rows than products with stock
    expect(
      computeStockStatus({ activeProducts: 5, skusWithStock: 2, lowStock: 8 }),
    ).toEqual({ total: 5, normal: 0, low: 2, out: 3 });
    // negative or fractional input
    expect(
      computeStockStatus({
        activeProducts: -3,
        skusWithStock: -1,
        lowStock: -1,
      }),
    ).toEqual({ total: 0, normal: 0, low: 0, out: 0 });
    expect(
      computeStockStatus({
        activeProducts: 5.9,
        skusWithStock: 2.2,
        lowStock: 1,
      }),
    ).toEqual({ total: 5, normal: 1, low: 1, out: 3 });
  });
});

describe("countLowWithStock", () => {
  it("counts only the low-stock rows that still have stock", () => {
    expect(
      countLowWithStock([
        { available: 0 },
        { available: 3 },
        { available: "5" },
        { available: 1 },
      ]),
    ).toBe(3);
    expect(countLowWithStock([])).toBe(0);
    expect(countLowWithStock([{ available: 0 }])).toBe(0);
  });
});

describe("percentages", () => {
  it("adds up to 100 and follows the order of the counts", () => {
    expect(percentages([1, 1, 1])).toEqual([34, 33, 33]);
    expect(percentages([11, 4, 5])).toEqual([55, 20, 25]);
    expect(percentages([2, 1])).toEqual([67, 33]);
    expect(percentages([6, 0, 0])).toEqual([100, 0, 0]);
  });

  it("is all zero for an empty total", () => {
    expect(percentages([0, 0, 0])).toEqual([0, 0, 0]);
  });
});

describe("mapMovementDays", () => {
  it("turns bigint strings into numbers and keeps the days oldest first", () => {
    expect(
      mapMovementDays([
        { day: "2026-10-14", qty_in: "0", qty_out: 7 },
        { day: "2026-10-13", qty_in: 12, qty_out: "0" },
      ]),
    ).toEqual([
      { day: "2026-10-13", qtyIn: 12, qtyOut: 0 },
      { day: "2026-10-14", qtyIn: 0, qtyOut: 7 },
    ]);
    expect(mapMovementDays([])).toEqual([]);
  });
});

// A stand-in for the Supabase client that answers each query by what it asks for.
type Answer = { data?: unknown; count?: number | null; error?: unknown };

function fakeClient(answers: {
  rpc: Record<string, Answer>;
  products: Answer;
  pending: Answer;
  sent: Answer;
  sentUnset: Answer;
}): SupabaseClient<Database> {
  const builder = (table: string) => {
    const filters: string[] = [];
    const chain: Record<string, unknown> = {
      select: () => chain,
      not: () => chain,
      eq: (column: string, value: unknown) => {
        filters.push(`eq:${column}:${String(value)}`);
        return chain;
      },
      in: (column: string) => {
        filters.push(`in:${column}`);
        return chain;
      },
      is: (column: string) => {
        filters.push(`is:${column}`);
        return chain;
      },
      gte: () => chain,
      then: (resolve: (value: Answer) => unknown) => {
        const answer =
          table === "products"
            ? answers.products
            : filters.includes("eq:delivery_status:pending")
              ? answers.pending
              : filters.includes("is:status_changed_at")
                ? answers.sentUnset
                : answers.sent;
        return Promise.resolve(answer).then(resolve);
      },
    };
    return chain;
  };
  return {
    from: builder,
    rpc: (name: string) =>
      Promise.resolve(answers.rpc[name] ?? { data: null, error: { name } }),
  } as unknown as SupabaseClient<Database>;
}

function answers(overrides: Partial<Parameters<typeof fakeClient>[0]> = {}) {
  return {
    rpc: {
      dashboard_stock_kpis: {
        data: [{ total_units_ea: "120", active_skus_with_stock: "15" }],
      },
      dashboard_recent_documents: { data: [] },
      dashboard_movements_daily: {
        data: [
          { day: "2026-10-18", qty_in: "0", qty_out: "4" },
          { day: "2026-10-17", qty_in: "9", qty_out: "0" },
        ],
      },
      low_stock_products: {
        data: [
          { available: 0, reorder_point: 5 },
          { available: 2, reorder_point: 5 },
          { available: "5", reorder_point: 5 },
        ],
      },
    },
    products: { count: 20 },
    pending: { count: 2 },
    sent: { count: 3 },
    sentUnset: { count: 1 },
    ...overrides,
  };
}

describe("loadSimpleDashboard (charts)", () => {
  it("maps the movement days and the stock status", async () => {
    const data = await loadSimpleDashboard(fakeClient(answers()));
    expect(data).not.toBeNull();
    expect(data?.movements).toEqual([
      { day: "2026-10-17", qtyIn: 9, qtyOut: 0 },
      { day: "2026-10-18", qtyIn: 0, qtyOut: 4 },
    ]);
    // 20 active, 15 with stock, 2 of the 3 low rows still have stock
    expect(data?.stockStatus).toEqual({
      total: 20,
      normal: 13,
      low: 2,
      out: 5,
    });
    // the existing numbers are unchanged
    expect(data?.totalUnitsEa).toBe(120);
    expect(data?.skusWithStock).toBe(15);
    expect(data?.pendingShipments).toBe(2);
    expect(data?.shippedToday).toBe(4);
  });

  it("returns null when any of the new queries fails", async () => {
    for (const broken of [
      answers({
        rpc: {
          ...answers().rpc,
          dashboard_movements_daily: { data: null, error: { code: "x" } },
        },
      }),
      answers({
        rpc: {
          ...answers().rpc,
          low_stock_products: { data: null, error: { code: "x" } },
        },
      }),
      answers({ products: { count: null, error: { code: "x" } } }),
      answers({ products: { count: null } }),
    ]) {
      expect(await loadSimpleDashboard(fakeClient(broken))).toBeNull();
    }
  });
});
