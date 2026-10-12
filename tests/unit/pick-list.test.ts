import { describe, expect, it } from "vitest";

import {
  allocatePickList,
  consolidateByLocation,
  type PickListLine,
} from "@/features/orders/pick-list";
import type { PickSuggestion } from "@/features/orders/types";

const suggestion = (
  orderItemId: string,
  locationCode: string,
  onHand: number,
  rank: number,
  lotNo: string | null = null,
): PickSuggestion => ({
  orderItemId,
  productId: "p1",
  locationId: `loc-${locationCode}`,
  locationCode,
  lotId: lotNo ? `lot-${lotNo}` : null,
  lotNo,
  expiryDate: null,
  onHand,
  rank,
});

const line = (
  orderNo: string,
  orderItemId: string,
  remaining: number,
): PickListLine => ({
  orderId: `o-${orderNo}`,
  orderNo,
  orderItemId,
  productId: "p1",
  sku: "SKU-1",
  productName: "สินค้า",
  remaining,
});

describe("allocatePickList", () => {
  it("takes from the first suggestions until the line is covered", () => {
    const { rows, short } = allocatePickList(
      [line("A", "i1", 7)],
      [suggestion("i1", "A-01", 4, 1), suggestion("i1", "A-02", 10, 2)],
    );
    expect(rows.map((r) => [r.locationCode, r.qty])).toEqual([
      ["A-01", 4],
      ["A-02", 3],
    ]);
    expect(short).toEqual([]);
  });

  it("does not offer the same units to two orders", () => {
    const stock = [
      suggestion("i1", "A-01", 5, 1),
      suggestion("i2", "A-01", 5, 1),
      suggestion("i2", "A-02", 5, 2),
    ];
    const { rows } = allocatePickList(
      [line("A", "i1", 4), line("B", "i2", 4)],
      stock,
    );
    expect(rows.map((r) => [r.orderNo, r.locationCode, r.qty])).toEqual([
      ["A", "A-01", 4],
      ["B", "A-01", 1],
      ["B", "A-02", 3],
    ]);
  });

  it("reports what the stock cannot cover", () => {
    const { rows, short } = allocatePickList(
      [line("A", "i1", 9)],
      [suggestion("i1", "A-01", 4, 1)],
    );
    expect(rows).toHaveLength(1);
    expect(short).toHaveLength(1);
    expect(short[0]?.remaining).toBe(5);
  });
});

describe("consolidateByLocation", () => {
  it("adds up the same location, lot and product and sorts by location code", () => {
    const rows = consolidateByLocation([
      {
        orderId: "1",
        orderNo: "A",
        sku: "S",
        productName: "n",
        locationCode: "B-10",
        lotNo: null,
        expiryDate: null,
        qty: 2,
      },
      {
        orderId: "2",
        orderNo: "B",
        sku: "S",
        productName: "n",
        locationCode: "B-2",
        lotNo: null,
        expiryDate: null,
        qty: 3,
      },
      {
        orderId: "3",
        orderNo: "C",
        sku: "S",
        productName: "n",
        locationCode: "B-10",
        lotNo: null,
        expiryDate: null,
        qty: 4,
      },
    ]);
    expect(rows.map((r) => [r.locationCode, r.qty, r.orders])).toEqual([
      ["B-2", 3, ["B"]],
      ["B-10", 6, ["A", "C"]],
    ]);
  });
});
