import type { PickSuggestion } from "@/features/orders/types";

// Turns the open lines of some orders and the FEFO suggestions into a pick list: where to take
// every unit from. Stock that one order takes is not offered to the next one, so a printed list
// never sends two pickers for the same units.

export type PickListLine = {
  orderId: string;
  orderNo: string;
  orderItemId: string;
  productId: string;
  sku: string;
  productName: string;
  remaining: number;
};

export type PickListRow = {
  orderId: string;
  orderNo: string;
  sku: string;
  productName: string;
  locationCode: string;
  lotNo: string | null;
  expiryDate: string | null;
  qty: number;
};

export function allocatePickList(
  lines: readonly PickListLine[],
  suggestions: readonly PickSuggestion[],
): { rows: PickListRow[]; short: PickListLine[] } {
  const used = new Map<string, number>();
  const rows: PickListRow[] = [];
  const short: PickListLine[] = [];
  for (const line of lines) {
    let left = line.remaining;
    const candidates = suggestions
      .filter((s) => s.orderItemId === line.orderItemId)
      .sort((a, b) => a.rank - b.rank);
    for (const candidate of candidates) {
      if (left <= 0) break;
      const key = `${candidate.productId}|${candidate.locationId}|${candidate.lotId ?? ""}`;
      const free = candidate.onHand - (used.get(key) ?? 0);
      if (free <= 0) continue;
      const take = Math.min(left, free);
      used.set(key, (used.get(key) ?? 0) + take);
      left -= take;
      rows.push({
        orderId: line.orderId,
        orderNo: line.orderNo,
        sku: line.sku,
        productName: line.productName,
        locationCode: candidate.locationCode,
        lotNo: candidate.lotNo,
        expiryDate: candidate.expiryDate,
        qty: take,
      });
    }
    if (left > 0) short.push({ ...line, remaining: left });
  }
  return { rows, short };
}

// One row per location, lot and product (the units of several orders added up), in walking order:
// by location code.
export function consolidateByLocation(rows: readonly PickListRow[]): {
  locationCode: string;
  sku: string;
  productName: string;
  lotNo: string | null;
  expiryDate: string | null;
  qty: number;
  orders: string[];
}[] {
  const merged = new Map<
    string,
    {
      locationCode: string;
      sku: string;
      productName: string;
      lotNo: string | null;
      expiryDate: string | null;
      qty: number;
      orders: string[];
    }
  >();
  for (const row of rows) {
    const key = `${row.locationCode}|${row.sku}|${row.lotNo ?? ""}`;
    const current = merged.get(key);
    if (current) {
      current.qty += row.qty;
      if (!current.orders.includes(row.orderNo))
        current.orders.push(row.orderNo);
    } else {
      merged.set(key, {
        locationCode: row.locationCode,
        sku: row.sku,
        productName: row.productName,
        lotNo: row.lotNo,
        expiryDate: row.expiryDate,
        qty: row.qty,
        orders: [row.orderNo],
      });
    }
  }
  return [...merged.values()].sort(
    (a, b) =>
      a.locationCode.localeCompare(b.locationCode, "en", { numeric: true }) ||
      a.sku.localeCompare(b.sku),
  );
}
