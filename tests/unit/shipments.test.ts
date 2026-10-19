import ExcelJS from "exceljs";
import { describe, expect, it } from "vitest";

import {
  itemsText,
  itemsTotal,
  portalShipmentColumns,
  staffShipmentColumns,
  statusText,
  type PortalShipmentRow,
} from "@/features/shipments/export-columns";
import { parseItems } from "@/features/shipments/items";
import {
  buildShipmentTemplate,
  countShipments,
  mapDatabaseRows,
  parseQty,
  parseShipmentTable,
  toImportRows,
} from "@/features/shipments/shipment-file";
import {
  cancelShipmentSchema,
  createShipmentSchema,
  setStatusSchema,
  setTrackingSchema,
} from "@/features/shipments/schemas";
import {
  SHIPMENT_STATUSES,
  SHIPMENT_STATUS_LABELS,
  isShipmentStatus,
  shipmentActions,
  shipmentStatusKey,
} from "@/features/shipments/status";
import type { ShipmentRow } from "@/features/shipments/types";
import { buildReportWorkbook, escapeCell } from "@/lib/excel";
import { STATUS_MAP } from "@/lib/status";

const ID = "6f1c1f2e-0c53-4a43-9a6c-2f8a1b8f5c11";
const KEY = "0b9f6a52-9d1e-4a8e-b0a5-3f2f0e6a7c10";

describe("parseQty", () => {
  it.each([
    ["5", 5],
    ["5.0", 5],
    ["1,000", 1000],
    ["๕", 5],
    ["5 กล่อง", 5],
    ["5กล่อง", 5],
    ["  12 ชิ้น ", 12],
  ])("reads %j as %d", (text, expected) => {
    expect(parseQty(text)).toEqual({ ok: true, qty: expected });
  });

  it.each(["", "0", "-3", "2.5", "abc", "กล่อง 5", "1e3", "100001"])(
    "refuses %j",
    (text) => {
      expect(parseQty(text).ok).toBe(false);
    },
  );
});

const HEADER = [
  "เลขอ้างอิง",
  "ชื่อผู้รับ",
  "เบอร์โทร",
  "ที่อยู่",
  "รหัสไปรษณีย์",
  "รหัสสินค้า",
  "จำนวน",
  "หมายเหตุ",
];

function parse(rows: string[][]) {
  const outcome = parseShipmentTable([HEADER, ...rows]);
  if (!outcome.ok) throw new Error(outcome.error);
  return outcome;
}

describe("parseShipmentTable", () => {
  it("reads a row and turns '5 กล่อง' into 5", () => {
    const { rows, headerErrors } = parse([
      [
        "R1",
        "สมหญิง",
        "0812345678",
        "99/9 กรุงเทพฯ",
        "10110",
        "SKU-1",
        "5 กล่อง",
        "",
      ],
    ]);
    expect(headerErrors).toEqual([]);
    expect(rows[0]?.errors).toEqual([]);
    expect(rows[0]?.values).toMatchObject({
      ref: "R1",
      name: "สมหญิง",
      sku: "SKU-1",
      qty: 5,
      postcode: "10110",
      note: null,
    });
    expect(rows[0]?.row).toBe(2);
  });

  it("reports every problem of a bad row with the row number", () => {
    const { rows } = parse([["", "", "abc", "", "123", "SKU-1", "0", ""]]);
    const errors = rows[0]?.errors ?? [];
    expect(rows[0]?.values).toBeNull();
    expect(errors.join(" | ")).toMatch(/ชื่อผู้รับ/);
    expect(errors.join(" | ")).toMatch(/ที่อยู่/);
    expect(errors.join(" | ")).toMatch(/เบอร์โทร/);
    expect(errors.join(" | ")).toMatch(/รหัสไปรษณีย์/);
    expect(errors.join(" | ")).toMatch(/จำนวน/);
  });

  it("reports missing required columns instead of rows", () => {
    const outcome = parseShipmentTable([
      ["ชื่อผู้รับ", "ที่อยู่"],
      ["a", "b"],
    ]);
    expect(outcome).toMatchObject({ ok: true, rows: [] });
    if (outcome.ok) {
      expect(outcome.headerErrors).toEqual([
        "ไม่พบคอลัมน์ รหัสสินค้า",
        "ไม่พบคอลัมน์ จำนวน",
      ]);
    }
  });

  it("skips blank rows and keeps the real file row numbers", () => {
    const { rows } = parse([
      ["", "", "", "", "", "", "", ""],
      ["", "A", "", "addr", "", "SKU-1", "1", ""],
    ]);
    expect(rows).toHaveLength(1);
    expect(rows[0]?.row).toBe(3);
  });

  it("groups rows of one reference into one shipment and flags a different recipient", () => {
    const grouped = parse([
      ["R1", "A", "", "addr", "", "SKU-1", "1", ""],
      ["R1", "A", "", "addr", "", "SKU-2", "2", ""],
      ["", "B", "", "addr B", "", "SKU-1", "1", ""],
      ["", "B", "", "addr B", "", "SKU-3", "1", ""],
    ]);
    expect(countShipments(grouped.rows)).toBe(2);

    const mismatch = parse([
      ["R1", "A", "", "addr", "", "SKU-1", "1", ""],
      ["R1", "Z", "", "other", "", "SKU-2", "2", ""],
    ]);
    expect(mismatch.rows[1]?.errors[0]).toMatch(/แถว 2/);
  });

  it("accepts headers with English names", () => {
    const outcome = parseShipmentTable([
      ["name", "address", "sku", "qty"],
      ["A", "addr", "SKU-1", "3"],
    ]);
    expect(outcome.ok && outcome.rows[0]?.values?.qty).toBe(3);
  });

  it("refuses a file with too many rows", () => {
    const many = Array.from({ length: 2001 }, () => [
      "",
      "A",
      "",
      "addr",
      "",
      "SKU-1",
      "1",
      "",
    ]);
    expect(parseShipmentTable([HEADER, ...many]).ok).toBe(false);
  });
});

describe("toImportRows and mapDatabaseRows", () => {
  it("sends only the valid rows and remembers their file rows", () => {
    const { rows } = parse([
      ["R1", "A", "", "addr", "", "SKU-1", "1", ""],
      ["", "", "", "", "", "", "", ""],
      ["", "", "", "addr", "", "SKU-2", "x", ""],
      ["R2", "B", "081", "addr B", "10110", "SKU-3", "2", "note"],
    ]);
    const { payload, fileRows } = toImportRows(rows);
    expect(fileRows).toEqual([2, 5]);
    expect(payload[0]).toEqual({
      ref: "R1",
      name: "A",
      address: "addr",
      sku: "SKU-1",
      qty: 1,
    });
    expect(payload[1]).toEqual({
      ref: "R2",
      name: "B",
      address: "addr B",
      phone: "081",
      postcode: "10110",
      sku: "SKU-3",
      qty: 2,
      note: "note",
    });
  });

  it("turns the position of a database error into the row of the file", () => {
    expect(mapDatabaseRows("row 2: 90010001 needs 6, in stock 5", [2, 5])).toBe(
      "แถว 5 ในไฟล์: 90010001 needs 6, in stock 5",
    );
    expect(mapDatabaseRows("row 9: unknown", [2, 5])).toBe("row 9: unknown");
  });
});

describe("shipment template", () => {
  it("has the Thai columns and one example row", async () => {
    const buffer = await buildShipmentTemplate();
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(buffer as unknown as ArrayBuffer);
    const sheet = workbook.worksheets[0];
    const header = (sheet?.getRow(1).values as unknown[]).slice(1);
    expect(header).toEqual([...HEADER, "กิจกรรม"]);
    expect(sheet?.rowCount).toBe(2);
  });

  it("parses back without errors", () => {
    const outcome = parseShipmentTable([
      HEADER,
      [
        "R-1001",
        "สมหญิง ตัวอย่าง",
        "0812345678",
        "99/9 ถนนตัวอย่าง",
        "10110",
        "90010001",
        "2",
        "",
      ],
    ]);
    expect(outcome.ok && outcome.rows[0]?.errors).toEqual([]);
  });
});

describe("shipment schemas", () => {
  const recipient = { name: "สมหญิง", address: "99/9 กรุงเทพฯ" };
  const base = {
    customerId: ID,
    warehouseId: ID,
    recipient,
    lines: [{ productId: ID, qty: 2 }],
    idempotencyKey: KEY,
  };

  it("accepts a shipment without carrier and tracking number (รอส่ง)", () => {
    const parsed = createShipmentSchema.safeParse(base);
    expect(parsed.success).toBe(true);
    if (parsed.success) {
      expect(parsed.data.carrier).toBeNull();
      expect(parsed.data.tracking).toBeNull();
    }
  });

  it("needs carrier and tracking number together", () => {
    expect(
      createShipmentSchema.safeParse({ ...base, carrier: "FLASH" }).success,
    ).toBe(false);
    expect(
      createShipmentSchema.safeParse({ ...base, tracking: "TH123456" }).success,
    ).toBe(false);
    expect(
      createShipmentSchema.safeParse({
        ...base,
        carrier: "FLASH",
        tracking: "TH 12",
      }).success,
    ).toBe(false);
    expect(
      createShipmentSchema.safeParse({
        ...base,
        carrier: "FLASH",
        tracking: "TH123456",
      }).success,
    ).toBe(true);
  });

  it("needs a recipient name and address and at least one line", () => {
    expect(
      createShipmentSchema.safeParse({
        ...base,
        recipient: { name: "", address: "x" },
      }).success,
    ).toBe(false);
    expect(createShipmentSchema.safeParse({ ...base, lines: [] }).success).toBe(
      false,
    );
    expect(
      createShipmentSchema.safeParse({
        ...base,
        lines: [{ productId: ID, qty: 0 }],
      }).success,
    ).toBe(false);
    expect(
      createShipmentSchema.safeParse({ ...base, customerId: "nope" }).success,
    ).toBe(false);
  });

  it("upper-cases the tracking number and refuses bad characters", () => {
    const ok = setTrackingSchema.safeParse({
      issueId: ID,
      carrier: "JT",
      tracking: " th-123abc ",
      idempotencyKey: KEY,
    });
    expect(ok.success && ok.data.tracking).toBe("TH-123ABC");
    for (const tracking of ["ab", "has space", "x&y=1", "a".repeat(41)]) {
      expect(
        setTrackingSchema.safeParse({
          issueId: ID,
          carrier: "JT",
          tracking,
          idempotencyKey: KEY,
        }).success,
      ).toBe(false);
    }
  });

  it("needs a reason of 5 characters to return or cancel", () => {
    const status = (value: string, note?: string) =>
      setStatusSchema.safeParse({
        issueId: ID,
        status: value,
        note,
        idempotencyKey: KEY,
      }).success;
    expect(status("delivered")).toBe(true);
    expect(status("returned")).toBe(false);
    expect(status("returned", "สั้น")).toBe(false);
    expect(status("returned", "ผู้รับไม่รับของ")).toBe(true);
    expect(status("cancelled", "ไม่ใช่ทางนี้")).toBe(false);
    expect(
      cancelShipmentSchema.safeParse({
        issueId: ID,
        reason: "abcd",
        idempotencyKey: KEY,
      }).success,
    ).toBe(false);
    expect(
      cancelShipmentSchema.safeParse({
        issueId: ID,
        reason: "ลูกค้ายกเลิก",
        idempotencyKey: KEY,
      }).success,
    ).toBe(true);
  });
});

describe("shipment statuses", () => {
  it("has the five Thai labels", () => {
    expect(SHIPMENT_STATUS_LABELS).toEqual({
      pending: "รอส่ง",
      shipped: "ส่งแล้ว",
      delivered: "ถึงแล้ว",
      returned: "ตีกลับ",
      cancelled: "ยกเลิก",
    });
    expect(isShipmentStatus("shipped")).toBe(true);
    expect(isShipmentStatus("packed")).toBe(false);
  });

  it("every status has a badge", () => {
    for (const status of SHIPMENT_STATUSES) {
      const definition = STATUS_MAP[shipmentStatusKey(status)];
      expect(definition.label).toBe(SHIPMENT_STATUS_LABELS[status]);
    }
  });

  it("offers the right actions", () => {
    expect(shipmentActions("pending")).toEqual({
      setTracking: true,
      markDelivered: false,
      markReturned: false,
      cancel: true,
      undo: false,
    });
    expect(shipmentActions("shipped")).toMatchObject({
      setTracking: true,
      markDelivered: true,
      markReturned: true,
      cancel: false,
    });
    expect(shipmentActions("delivered")).toMatchObject({
      markReturned: true,
      undo: true,
      cancel: false,
    });
    expect(shipmentActions("returned").undo).toBe(true);
    // undo is offered only when the status was set on today's Bangkok day
    expect(shipmentActions("delivered", false).undo).toBe(false);
    expect(shipmentActions("returned", false).undo).toBe(false);
    expect(shipmentActions("shipped", false).markDelivered).toBe(true);
    expect(shipmentActions("cancelled")).toEqual({
      setTracking: false,
      markDelivered: false,
      markReturned: false,
      cancel: false,
      undo: false,
    });
  });
});

const ROW: ShipmentRow = {
  sortKey: "k",
  issueId: ID,
  issueNo: "GI-1",
  activityRef: "กิจกรรมทดสอบ",
  proofCount: 0,
  createdAt: "2026-10-01T03:00:00Z",
  customerId: ID,
  customerCode: "C1",
  customerName: "Shop",
  recipientName: "=HYPERLINK(evil)",
  recipientPhone: "0812345678",
  recipientAddress: "99/9",
  recipientPostcode: "10110",
  carrier: "FLASH",
  carrierTrackingNo: "TH123456",
  status: "shipped",
  deliveredAt: null,
  statusNote: null,
  statusChangedAt: null,
  items: [
    { sku: "SKU-1", name: "A", qtyEa: 5 },
    { sku: "SKU-2", name: "B", qtyEa: 2 },
  ],
};

describe("shipment exports", () => {
  it("parses the items of the database", () => {
    expect(parseItems([{ sku: "S", name: "N", qty_ea: 3 }])).toEqual([
      { sku: "S", name: "N", qtyEa: 3 },
    ]);
    expect(parseItems("nope")).toEqual([]);
    expect(parseItems([{ sku: 1 }])).toEqual([]);
  });

  it("writes the items as one cell and totals them", () => {
    expect(itemsText(ROW.items)).toBe("SKU-1 x 5; SKU-2 x 2");
    expect(itemsTotal(ROW.items)).toBe(7);
    expect(statusText("delivered")).toBe("ถึงแล้ว");
    expect(statusText("other")).toBe("other");
  });

  it("staff columns keep the phone and have no money", () => {
    const columns = staffShipmentColumns();
    const headers = columns.map((c) => c.header);
    expect(headers).toContain("Phone");
    expect(headers).toContain("Tracking No.");
    for (const column of columns) {
      expect(column.type).not.toBe("money");
      expect(`${column.header} ${column.thai}`).not.toMatch(
        /cost|price|value|amount|ต้นทุน|ราคา|มูลค่า|บาท/i,
      );
    }
    const values = columns.map((c) => c.value(ROW));
    expect(values).toContain("Flash Express");
    expect(values).toContain("ส่งแล้ว");
    expect(values).toContain(7);
  });

  it("customer columns have the recipient phone, but no customer and no money", () => {
    const portal: PortalShipmentRow = {
      sortKey: ROW.sortKey,
      issueNo: ROW.issueNo,
      activityRef: ROW.activityRef,
      proofCount: ROW.proofCount,
      createdAt: ROW.createdAt,
      recipientName: ROW.recipientName,
      recipientPhone: ROW.recipientPhone,
      recipientAddress: ROW.recipientAddress,
      recipientPostcode: ROW.recipientPostcode,
      carrier: ROW.carrier,
      carrierTrackingNo: ROW.carrierTrackingNo,
      status: ROW.status,
      deliveredAt: ROW.deliveredAt,
      items: ROW.items,
    };
    const columns = portalShipmentColumns();
    const headers = columns.map((c) => c.header);
    expect(headers).toContain("Phone");
    expect(headers).not.toContain("Customer");
    expect(columns.map((c) => c.value(portal))).toContain("0812345678");
    for (const column of columns) {
      expect(column.type).not.toBe("money");
      expect(`${column.header} ${column.thai}`).not.toMatch(
        /cost|price|value|amount|ต้นทุน|ราคา|มูลค่า|บาท/i,
      );
    }
  });

  it("escapes a recipient that starts with = in the workbook", async () => {
    expect(escapeCell(ROW.recipientName)).toBe("'=HYPERLINK(evil)");
    const buffer = await buildReportWorkbook({
      sheetName: "Shipments",
      title: "Shipments",
      filterLines: [],
      generatedAt: new Date("2026-10-01T00:00:00Z"),
      columns: staffShipmentColumns(),
      rows: [ROW],
    });
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(buffer as unknown as ArrayBuffer);
    const cells: string[] = [];
    workbook.worksheets[0]?.eachRow((row) =>
      row.eachCell((cell) => cells.push(String(cell.value))),
    );
    expect(cells).toContain("'=HYPERLINK(evil)");
    expect(cells.some((value) => value === "=HYPERLINK(evil)")).toBe(false);
  });
});
