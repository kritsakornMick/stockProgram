import ExcelJS from "exceljs";
import { describe, expect, it } from "vitest";

import {
  portalMovementColumns,
  portalReceivedColumns,
  portalStockColumns,
  type PortalMovementExportRow,
  type PortalStockExportRow,
} from "@/features/portal/export-columns";
import type { PortalReceivedRow } from "@/features/portal/types";
import { buildReportWorkbook, type ExcelColumn } from "@/lib/excel";

// Owner decision 2026-10-14: a customer never gets money. These are the columns of the two Excel
// exports a brand owner can trigger from the portal; the staff exports keep their value columns.

// A header, Thai label or number format that looks like money.
const MONEY =
  /cost|price|value|revenue|profit|sales|amount|fee|thb|vat|บาท|ต้นทุน|ราคา|มูลค่า|ยอดขาย|ค่าบริการ|กำไร/i;

// Money that a row could carry by mistake: the columns must not read it even if it is there.
const SENTINEL_COST = 12345.67;
const SENTINEL_VALUE = 98765.43;

const STOCK_ROW = {
  sort_key: "k",
  material_code: "SKU-1",
  material_description: "Dog food",
  lot_no: "L-1",
  bbd: "2026-12-31",
  days_left: 78,
  qty_ea: 120,
  qty_damaged_ea: 3,
  pack_display: "5 CS",
  unit_cost: SENTINEL_COST,
  value_thb: SENTINEL_VALUE,
} as unknown as PortalStockExportRow;

const MOVEMENT_ROW = {
  doc_type: "issue",
  movement_date: "2026-10-01",
  material_code: "SKU-1",
  material_description: "Dog food",
  bbd: "2026-12-31",
  qty_ea: -7,
  activity: "Pet Expo",
  received_date: "2026-09-01",
  invoice_no: "INV-A-1",
  delivered_date: "2026-10-01",
  delivery_doc_no: "DO-A-1",
  doc_no: "GI-1",
  location_code: null,
  actor_name: null,
  unit_cost: SENTINEL_COST,
  value_thb: SENTINEL_VALUE,
} as unknown as PortalMovementExportRow;

function headers<Row>(columns: ExcelColumn<Row>[]): string[] {
  return columns.map((column) => column.header);
}

function cells<Row>(columns: ExcelColumn<Row>[], row: Row): unknown[] {
  return columns.map((column) => column.value(row));
}

describe("portalStockColumns", () => {
  it("lists the stock fields and nothing else", () => {
    expect(headers(portalStockColumns())).toEqual([
      "Material Code",
      "Material Description",
      "Lot No.",
      "BBD",
      "Qty in EA",
      "Qty in packs",
      "Damaged (EA)",
    ]);
  });

  it("has no money column, header or Thai label", () => {
    for (const column of portalStockColumns()) {
      expect(column.type).not.toBe("money");
      expect(column.header).not.toMatch(MONEY);
      expect(column.thai).not.toMatch(MONEY);
    }
  });

  it("reads the quantities of a row and never a cost or a value", () => {
    const values = cells(portalStockColumns(), STOCK_ROW);
    expect(values).toEqual([
      "SKU-1",
      "Dog food",
      "L-1",
      "2026-12-31",
      120,
      "5 CS",
      3,
    ]);
    expect(values).not.toContain(SENTINEL_COST);
    expect(values).not.toContain(SENTINEL_VALUE);
  });
});

describe("portalMovementColumns", () => {
  it("lists the client movement fields and nothing else", () => {
    expect(headers(portalMovementColumns())).toEqual([
      "Material Code",
      "Material Description",
      "BBD",
      "Qty in EA",
      "Activity",
      "Date of receive",
      "Invoice number from the brand owner",
      "Date of delivery",
      "Delivery document",
      "Document No.",
      "Type",
    ]);
  });

  it("has no money column, header or Thai label", () => {
    for (const column of portalMovementColumns()) {
      expect(column.type).not.toBe("money");
      // The brand owner's own invoice number is a document number, not an amount.
      expect(column.header).not.toMatch(MONEY);
      expect(column.thai).not.toMatch(MONEY);
    }
  });

  it("reads the document fields of a row and never a cost or a value", () => {
    const values = cells(portalMovementColumns(), MOVEMENT_ROW);
    expect(values).toEqual([
      "SKU-1",
      "Dog food",
      "2026-12-31",
      -7,
      "Pet Expo",
      "2026-09-01",
      "INV-A-1",
      "2026-10-01",
      "DO-A-1",
      "GI-1",
      "Issue",
    ]);
    expect(values).not.toContain(SENTINEL_COST);
    expect(values).not.toContain(SENTINEL_VALUE);
  });

  it("names the movement types in English and keeps an unknown one as it is", () => {
    const type = portalMovementColumns().find(
      (column) => column.header === "Type",
    );
    expect(type?.value({ ...MOVEMENT_ROW, doc_type: "receive" })).toBe(
      "Receive",
    );
    expect(type?.value({ ...MOVEMENT_ROW, doc_type: "adjust" })).toBe("Adjust");
    expect(type?.value({ ...MOVEMENT_ROW, doc_type: "import" })).toBe("Import");
    expect(type?.value({ ...MOVEMENT_ROW, doc_type: "other" })).toBe("other");
  });
});

describe("the workbooks built from the portal columns", () => {
  async function sheetOf<Row>(
    columns: ExcelColumn<Row>[],
    rows: Row[],
  ): Promise<{ text: string; formats: string[] }> {
    const buffer = await buildReportWorkbook({
      sheetName: "Test",
      title: "Test",
      filterLines: [],
      generatedAt: new Date("2026-10-14T03:00:00Z"),
      columns,
      rows,
    });
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(buffer as unknown as ArrayBuffer);
    const sheet = workbook.getWorksheet("Test");
    const texts: string[] = [];
    sheet?.eachRow((row) => {
      row.eachCell((cell) => texts.push(String(cell.value ?? "")));
    });
    const formats = columns.map(
      (_, index) => sheet?.getColumn(index + 1).numFmt ?? "",
    );
    return { text: texts.join("\n"), formats };
  }

  it("holds no money in the stock workbook", async () => {
    const { text, formats } = await sheetOf(portalStockColumns(), [STOCK_ROW]);
    expect(text).not.toContain(String(SENTINEL_COST));
    expect(text).not.toContain(String(SENTINEL_VALUE));
    expect(text).not.toMatch(/THB|฿|Unit cost|Value/);
    expect(formats.some((format) => format.includes("0.00"))).toBe(false);
  });

  it("holds no money in the movement workbook", async () => {
    const { text, formats } = await sheetOf(portalMovementColumns(), [
      MOVEMENT_ROW,
    ]);
    expect(text).not.toContain(String(SENTINEL_COST));
    expect(text).not.toContain(String(SENTINEL_VALUE));
    expect(text).not.toMatch(/THB|฿|Unit cost|Value/);
    expect(formats.some((format) => format.includes("0.00"))).toBe(false);
  });
});

describe("portalReceivedColumns", () => {
  const RECEIVED: PortalReceivedRow = {
    materialCode: "SKU-1",
    description: "Dog food",
    bbd: "2026-12-31",
    qtyEa: 12,
    receivedDate: "2026-10-01",
    invoiceNo: "INV-A-1",
    docNo: "GR-1",
  };

  it("lists the receipt fields and nothing else", () => {
    expect(headers(portalReceivedColumns())).toEqual([
      "Date of receive",
      "Material Code",
      "Material Description",
      "BBD",
      "Qty in EA",
      "Invoice number from the brand owner",
      "Document No.",
    ]);
  });

  it("has no money column, header or Thai label", () => {
    for (const column of portalReceivedColumns()) {
      expect(column.type).not.toBe("money");
      expect(column.header).not.toMatch(MONEY);
      expect(column.thai).not.toMatch(MONEY);
    }
  });

  it("reads the fields of a receipt", () => {
    expect(cells(portalReceivedColumns(), RECEIVED)).toEqual([
      "2026-10-01",
      "SKU-1",
      "Dog food",
      "2026-12-31",
      12,
      "INV-A-1",
      "GR-1",
    ]);
  });
});
