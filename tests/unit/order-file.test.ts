import { describe, expect, it } from "vitest";

import { parseOrderTable } from "@/features/orders/order-file";

const HEADER = [
  "เลขที่ออเดอร์ (order_no)",
  "ชื่อผู้รับ (recipient_name)",
  "เบอร์โทร (recipient_phone)",
  "ที่อยู่ (recipient_address)",
  "รหัสไปรษณีย์ (recipient_postcode)",
  "รหัสสินค้า (sku)",
  "จำนวน (qty)",
  "หน่วย (uom)",
  "ราคาต่อชิ้น (unit_price)",
];

const row = (
  orderNo: string,
  sku: string,
  qty: string,
  overrides: Partial<Record<number, string>> = {},
): string[] => {
  const cells = [
    orderNo,
    "ผู้รับ",
    "0812345678",
    "1 ถนนทดสอบ",
    "10110",
    sku,
    qty,
    "",
    "",
  ];
  for (const [index, value] of Object.entries(overrides)) {
    cells[Number(index)] = value ?? "";
  }
  return cells;
};

describe("parseOrderTable", () => {
  it("reads rows and groups nothing yet (grouping is the database's job)", () => {
    const outcome = parseOrderTable([
      HEADER,
      row("SO-1", "A", "2"),
      row("SO-1", "B", "1"),
    ]);
    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;
    expect(outcome.headerErrors).toEqual([]);
    expect(outcome.rows).toHaveLength(2);
    expect(outcome.rows[0]?.values).toMatchObject({
      orderNo: "SO-1",
      sku: "A",
      qty: 2,
    });
    expect(outcome.rows.every((r) => r.errors.length === 0)).toBe(true);
  });

  it("names the missing columns", () => {
    const outcome = parseOrderTable([
      ["เลขที่ออเดอร์ (order_no)", "รหัสสินค้า (sku)"],
      ["SO-1", "A"],
    ]);
    expect(outcome.ok && outcome.headerErrors.length).toBe(3);
  });

  it("flags bad values with the row number kept", () => {
    const outcome = parseOrderTable([
      HEADER,
      row("SO-1", "A", "0"),
      row("SO-2", "A", "1", { 4: "1234" }),
      row("SO-3", "A", "1", { 2: "abc" }),
      row("", "A", "1"),
      row("SO-5", "A", "1", { 8: "1.234" }),
    ]);
    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;
    expect(outcome.rows.map((r) => [r.row, r.errors.length > 0])).toEqual([
      [2, true],
      [3, true],
      [4, true],
      [5, true],
      [6, true],
    ]);
    expect(outcome.rows[1]?.errors[0]).toContain("รหัสไปรษณีย์");
  });

  it("rejects a recipient that changes inside one order and a product that repeats", () => {
    const outcome = parseOrderTable([
      HEADER,
      row("SO-1", "A", "1"),
      row("SO-1", "B", "1", { 1: "คนอื่น" }),
      row("SO-1", "A", "1"),
    ]);
    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;
    expect(outcome.rows[1]?.errors[0]).toContain("แถว 2");
    expect(outcome.rows[2]?.errors.join()).toContain("ซ้ำ");
  });

  it("skips empty rows and accepts a quantity written as 3.0", () => {
    const outcome = parseOrderTable([
      HEADER,
      ["", "", "", "", "", "", "", "", ""],
      row("SO-1", "A", "3.0"),
    ]);
    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;
    expect(outcome.rows).toHaveLength(1);
    expect(outcome.rows[0]?.values?.qty).toBe(3);
    expect(outcome.rows[0]?.row).toBe(3);
  });

  it("refuses a file with too many orders", () => {
    const rows = Array.from({ length: 2001 }, (_, i) =>
      row(`SO-${i}`, "A", "1"),
    );
    const outcome = parseOrderTable([HEADER, ...rows]);
    expect(outcome.ok).toBe(false);
  });
});
