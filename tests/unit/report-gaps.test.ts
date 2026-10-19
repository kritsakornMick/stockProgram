import ExcelJS from "exceljs";
import { describe, expect, it } from "vitest";
import {
  checkProofUpload,
  MAX_PROOF_BYTES,
  proofKeyBelongsTo,
} from "@/features/shipments/proof-file";
import {
  shipmentLineColumns,
  type ShipmentReportLine,
} from "@/features/shipments/line-columns";
import {
  buildShipmentTemplate,
  parseShipmentTable,
  countShipments,
  toImportRows,
} from "@/features/shipments/shipment-file";
import { buildReportWorkbook } from "@/lib/excel";

const ID = "6f1c1f2e-0c53-4a43-9a6c-2f8a1b8f5c11";
const FILE = "0b9f6a52-9d1e-4a8e-b0a5-3f2f0e6a7c10";
const jpeg = new Uint8Array([255, 216, 255, 0]);
const pdf = new TextEncoder().encode("%PDF-1.7\n");
describe("delivery proof file validation", () => {
  it.each([
    ["image/jpeg", jpeg],
    ["image/webp", new TextEncoder().encode("RIFF1234WEBP")],
    ["application/pdf", pdf],
  ] as const)("accepts the real %s type", (declaredType, bytes) => {
    expect(
      checkProofUpload({ size: bytes.length, declaredType, bytes }),
    ).toEqual({ ok: true, type: declaredType });
  });
  it("refuses spoofed content types, malformed magic, empty and inconsistent sizes", () => {
    for (const input of [
      { size: jpeg.length, declaredType: "application/pdf", bytes: jpeg },
      { size: pdf.length, declaredType: "image/jpeg", bytes: pdf },
      {
        size: 3,
        declaredType: "application/pdf",
        bytes: new Uint8Array([1, 2, 3]),
      },
      { size: 0, declaredType: "image/jpeg", bytes: new Uint8Array() },
      { size: 3, declaredType: "image/jpeg", bytes: jpeg },
    ])
      expect(checkProofUpload(input).ok).toBe(false);
  });
  it("accepts 5 MiB and refuses larger files", () => {
    const bytes = new Uint8Array(MAX_PROOF_BYTES);
    bytes.set(pdf);
    expect(
      checkProofUpload({
        size: bytes.length,
        declaredType: "application/pdf",
        bytes,
      }).ok,
    ).toBe(true);
    const tooBig = new Uint8Array(MAX_PROOF_BYTES + 1);
    tooBig.set(pdf);
    expect(
      checkProofUpload({
        size: tooBig.length,
        declaredType: "application/pdf",
        bytes: tooBig,
      }).ok,
    ).toBe(false);
  });
  it("checks the key shape and the shipment folder", () => {
    for (const ext of ["webp", "jpg", "pdf"])
      expect(proofKeyBelongsTo(`shipments/${ID}/${FILE}.${ext}`, ID)).toBe(
        true,
      );
    for (const key of [
      `products/${ID}/${FILE}.jpg`,
      `shipments/${FILE}/${ID}.pdf`,
      `shipments/${ID}/../${FILE}.pdf`,
      `shipments/${ID}/${FILE}.png`,
      `shipments/${ID}/${FILE}.pdf.exe`,
    ])
      expect(proofKeyBelongsTo(key, ID)).toBe(false);
  });
});

describe("shipment activity import", () => {
  const header = [
    "เลขอ้างอิง",
    "ชื่อผู้รับ",
    "ที่อยู่",
    "รหัสสินค้า",
    "จำนวน",
    "กิจกรรม",
  ];
  function parse(rows: string[][]) {
    const result = parseShipmentTable([header, ...rows]);
    if (!result.ok) throw Error(result.error);
    return result;
  }
  it("normalises the optional activity, sends it to SQL and splits unreferenced recipients", () => {
    const result = parse([
      ["", "ผู้รับทดสอบ 1", "1 ถนนทดสอบ", "SKU", "1", " A "],
      ["", "ผู้รับทดสอบ 1", "1 ถนนทดสอบ", "SKU", "2", "B"],
    ]);
    expect(result.rows[0]?.values?.activity).toBe("A");
    expect(countShipments(result.rows)).toBe(2);
    expect(toImportRows(result.rows).payload[0]?.activity).toBe("A");
  });
  it("flags different activities for the same reference at the conflicting row", () => {
    const result = parse([
      ["R1", "ผู้รับทดสอบ 1", "1 ถนนทดสอบ", "SKU", "1", "A"],
      ["R1", "ผู้รับทดสอบ 1", "1 ถนนทดสอบ", "SKU", "1", "B"],
    ]);
    expect(result.rows[0]?.errors).toEqual([]);
    expect(result.rows[1]?.errors.join()).toContain("แถว 2");
  });
  it("rejects an activity longer than 200 characters", () => {
    expect(
      parse([
        ["", "ผู้รับทดสอบ 1", "1 ถนนทดสอบ", "SKU", "1", "x".repeat(201)],
      ]).rows[0]?.errors.join(),
    ).toContain("200");
  });
  it("adds the optional column to the downloadable template", async () => {
    const book = new ExcelJS.Workbook();
    await book.xlsx.load(
      (await buildShipmentTemplate()) as unknown as ArrayBuffer,
    );
    expect(book.worksheets[0]?.getRow(1).values).toContain("กิจกรรม");
  });
});

describe("combined report workbook", () => {
  const labels = [
    "ลำดับอ้างอิง",
    "เลขที่รายการส่ง",
    "วันที่ส่ง",
    "สถานะ",
    "วันที่ถึงผู้รับ",
    "ขนส่ง",
    "เลขพัสดุ",
    "เลขที่เอกสารการส่ง",
    "ชื่อผู้รับ",
    "เบอร์โทร",
    "ที่อยู่",
    "รหัสไปรษณีย์",
    "กิจกรรม",
    "รหัสเจ้าของสินค้า",
    "รหัสสินค้า",
    "ชื่อสินค้า",
    "รายละเอียดสินค้า",
    "ล็อต",
    "วันหมดอายุ",
    "วันที่รับเข้า",
    "จำนวน",
    "จำนวนหลักฐาน",
    "หมายเหตุ",
  ];
  it("keeps the exact column order and excludes customer code from the portal", () => {
    expect(shipmentLineColumns().map((c) => c.thai)).toEqual(labels);
    expect(shipmentLineColumns(true).map((c) => c.thai)).toEqual(
      labels.filter((c) => c !== "รหัสเจ้าของสินค้า"),
    );
    for (const c of shipmentLineColumns()) expect(c.type).not.toBe("money");
  });
  it("escapes all formula prefixes and formats Bangkok date cells", async () => {
    const row: ShipmentReportLine = {
      sort_key: "k",
      issue_no: "GI-1",
      shipped_date: "2026-10-19",
      delivery_status: "shipped",
      delivered_at: "2026-10-18T18:30:00Z",
      carrier: "FLASH",
      carrier_tracking_no: "TH123",
      delivery_doc_no: "DOC",
      recipient_name: "=1+1",
      recipient_phone: "0800000001",
      recipient_address: "@example",
      recipient_postcode: "10110",
      activity_ref: "+กิจกรรม",
      customer_code: "TEST",
      sku: "SKU",
      product_name: "สินค้า",
      product_description: "-description",
      lot_no: "LOT",
      expiry_date: "2027-01-02",
      received_date: "2026-10-01",
      qty_ea: 4,
      proof_count: 1,
      note: "note",
    };
    const book = new ExcelJS.Workbook();
    await book.xlsx.load(
      (await buildReportWorkbook({
        sheetName: "Report",
        title: "Report",
        filterLines: [],
        generatedAt: new Date("2026-10-19T00:00:00Z"),
        columns: shipmentLineColumns(),
        rows: [row],
      })) as unknown as ArrayBuffer,
    );
    const sheet = book.worksheets[0]!;
    expect(sheet.getRow(6).getCell(9).value).toBe("'=1+1");
    expect(sheet.getRow(6).getCell(11).value).toBe("'@example");
    expect(sheet.getRow(6).getCell(13).value).toBe("'+กิจกรรม");
    expect(sheet.getRow(6).getCell(17).value).toBe("'-description");
    expect(sheet.getRow(6).getCell(5).value).toEqual(
      new Date("2026-10-19T00:00:00Z"),
    );
    expect(sheet.getColumn(5).numFmt).toBe("[$-409]dd/mm/yyyy");
  });
});
