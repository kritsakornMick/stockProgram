import ExcelJS from "exceljs";
import { describe, expect, it } from "vitest";

import {
  MAX_FILE_BYTES,
  MAX_IMPORT_ROWS,
  buildTemplate,
  decodeCsv,
  parseProductFile,
  parseTable,
} from "@/features/products/import-parser";

const enc = new TextEncoder();

// Thai letters U+0E01..U+0E3A and U+0E3F..U+0E5B are the bytes 0xA1.. and 0xDF.. in windows-874.
function encodeWindows874(text: string): Uint8Array {
  const bytes: number[] = [];
  for (const char of text) {
    const code = char.codePointAt(0) as number;
    if (code < 0x80) bytes.push(code);
    else if (code >= 0x0e01 && code <= 0x0e3a) bytes.push(code - 0x0e01 + 0xa1);
    else if (code >= 0x0e3f && code <= 0x0e5b) bytes.push(code - 0x0e3f + 0xdf);
    else throw new Error("not in the fixture alphabet");
  }
  return Uint8Array.from(bytes);
}

const HEADER = ["sku", "name"];

describe("decodeCsv", () => {
  it("reads UTF-8", () => {
    expect(decodeCsv(enc.encode("sku,name\n1,แมว"))).toBe("sku,name\n1,แมว");
  });

  it("strips a UTF-8 BOM", () => {
    const bytes = Uint8Array.from([
      0xef,
      0xbb,
      0xbf,
      ...enc.encode("sku,name"),
    ]);
    expect(decodeCsv(bytes)).toBe("sku,name");
  });

  it("falls back to windows-874 when the bytes are not valid UTF-8", () => {
    const bytes = encodeWindows874("sku,name\n1,อาหารแมว");
    expect(decodeCsv(bytes)).toBe("sku,name\n1,อาหารแมว");
  });
});

describe("parseTable", () => {
  it("accepts a minimal valid row and trims values", () => {
    const outcome = parseTable([HEADER, ["  A-1 ", " Cat food "]]);
    expect(outcome.ok && outcome.rows[0]).toEqual({
      row: 2,
      values: { sku: "A-1", name: "Cat food" },
      errors: [],
    });
  });

  it("reads Thai headers with the key in parentheses, English keys and aliases", () => {
    const outcome = parseTable([
      ["รหัสสินค้า (sku)", "Name", "บาร์โค้ด", "จุดสั่งเติม (reorder_point)"],
      ["1", "x", "8850000900011", "5"],
    ]);
    expect(outcome.ok && outcome.rows[0]?.values).toEqual({
      sku: "1",
      name: "x",
      barcode: "8850000900011",
      reorder_point: 5,
    });
  });

  it("reports missing required columns", () => {
    const outcome = parseTable([["name"], ["x"]]);
    expect(outcome.ok && outcome.headerErrors).toEqual([
      "ไม่พบคอลัมน์ รหัสสินค้า (sku)",
    ]);
  });

  it("skips blank rows but keeps real row numbers", () => {
    const outcome = parseTable([HEADER, ["A", "a"], ["", ""], ["B", "b"]]);
    expect(outcome.ok && outcome.rows.map((row) => row.row)).toEqual([2, 4]);
  });

  it("gives per-row Thai errors", () => {
    const outcome = parseTable([
      [...HEADER, "reorder_point", "track_lots", "track_expiry"],
      ["", "no sku", "", "", ""],
      ["B", "", "", "", ""],
      ["C", "bad reorder", "-1", "", ""],
      ["D", "bad flag", "", "maybe", ""],
      ["E", "expiry without lots", "", "no", "yes"],
    ]);
    if (!outcome.ok) throw new Error("expected ok");
    expect(outcome.rows[0]?.errors).toEqual(["รหัสสินค้า: กรุณากรอก"]);
    expect(outcome.rows[1]?.errors).toEqual(["ชื่อสินค้า: กรุณากรอก"]);
    expect(outcome.rows[2]?.errors[0]).toContain("จุดสั่งเติม");
    expect(outcome.rows[3]?.errors[0]).toContain("ติดตามล็อต");
    expect(outcome.rows[4]?.errors).toEqual([
      "ติดตามวันหมดอายุต้องเปิดการติดตามล็อตด้วย",
    ]);
    expect(outcome.rows.every((row) => row.values === null)).toBe(true);
  });

  it("understands Thai and English yes/no words", () => {
    const outcome = parseTable([
      [...HEADER, "track_lots", "track_expiry", "track_serial"],
      ["A", "a", "ใช่", "yes", "ไม่"],
      ["B", "b", "", "", "false"],
    ]);
    if (!outcome.ok) throw new Error("expected ok");
    expect(outcome.rows[0]?.values).toMatchObject({
      track_lots: true,
      track_expiry: true,
      track_serial: false,
    });
    expect(outcome.rows[1]?.values).toEqual({
      sku: "B",
      name: "b",
      track_serial: false,
    });
  });

  it("requires case_uom, case_label and case_qty together", () => {
    const outcome = parseTable([
      [...HEADER, "case_uom", "case_label", "case_qty"],
      ["A", "a", "CS", "ลัง", "24"],
      ["B", "b", "CS", "", ""],
      ["C", "c", "cs", "ลัง", "1"],
      ["D", "d", "C1", "ลัง", "12"],
    ]);
    if (!outcome.ok) throw new Error("expected ok");
    expect(outcome.rows[0]?.values).toMatchObject({
      case_uom: "CS",
      case_label: "ลัง",
      case_qty: 24,
    });
    expect(outcome.rows[1]?.errors[0]).toContain("ให้ครบทั้ง 3 ช่อง");
    expect(outcome.rows[2]?.errors[0]).toContain("จำนวนต่อหน่วยบรรจุ");
    expect(outcome.rows[3]?.errors[0]).toContain("ตัวอักษรอังกฤษ");
  });

  it("flags duplicate SKUs inside the file", () => {
    const outcome = parseTable([
      HEADER,
      ["A", "a"],
      ["B", "b"],
      ["A", "again"],
    ]);
    if (!outcome.ok) throw new Error("expected ok");
    expect(outcome.rows[2]?.errors).toEqual([
      "รหัสสินค้า: ซ้ำกับแถว 2 ในไฟล์เดียวกัน",
    ]);
  });

  it("accepts exactly 5000 rows and rejects 5001", () => {
    const rows = (count: number) =>
      Array.from({ length: count }, (_, i) => [`S${i}`, `n${i}`]);
    expect(parseTable([HEADER, ...rows(MAX_IMPORT_ROWS)]).ok).toBe(true);
    const tooMany = parseTable([HEADER, ...rows(MAX_IMPORT_ROWS + 1)]);
    expect(tooMany.ok).toBe(false);
  });

  it("rejects a file without a header row", () => {
    expect(parseTable([]).ok).toBe(false);
    expect(parseTable([["", ""]]).ok).toBe(false);
  });
});

describe("parseProductFile", () => {
  it("round-trips the template, including the case_* columns", async () => {
    const buffer = await buildTemplate();
    const outcome = await parseProductFile("template.xlsx", buffer);
    if (!outcome.ok) throw new Error(outcome.error);
    expect(outcome.headerErrors).toEqual([]);
    expect(outcome.rows).toHaveLength(1);
    expect(outcome.rows[0]).toMatchObject({
      row: 2,
      errors: [],
      values: {
        sku: "90010001",
        unit: "EA",
        reorder_point: 10,
        track_lots: true,
        track_expiry: true,
        track_serial: false,
        case_uom: "CS",
        case_label: "ลัง",
        case_qty: 24,
      },
    });
  });

  it("reads an .xlsx with numeric material codes", async () => {
    const workbook = new ExcelJS.Workbook();
    const sheet = workbook.addWorksheet("s");
    sheet.addRow(["sku", "name"]);
    sheet.addRow([90010001, "numeric code"]);
    const buffer = Buffer.from(await workbook.xlsx.writeBuffer());
    const outcome = await parseProductFile("a.xlsx", buffer);
    expect(outcome.ok && outcome.rows[0]?.values?.sku).toBe("90010001");
  });

  it("reads a windows-874 CSV", async () => {
    const bytes = encodeWindows874("sku,name\n1,อาหารแมว");
    const outcome = await parseProductFile("thai.csv", bytes);
    expect(outcome.ok && outcome.rows[0]?.values?.name).toBe("อาหารแมว");
  });

  it("reads a UTF-8 CSV with a BOM", async () => {
    const bytes = Uint8Array.from([
      0xef,
      0xbb,
      0xbf,
      ...enc.encode("sku,name\n1,อาหารแมว"),
    ]);
    const outcome = await parseProductFile("bom.csv", bytes);
    expect(outcome.ok && outcome.rows[0]?.values?.name).toBe("อาหารแมว");
  });

  it("rejects wrong extensions, empty files, oversized files and fake xlsx", async () => {
    expect((await parseProductFile("a.pdf", enc.encode("x"))).ok).toBe(false);
    expect((await parseProductFile("a.csv", new Uint8Array())).ok).toBe(false);
    expect(
      (await parseProductFile("a.csv", new Uint8Array(MAX_FILE_BYTES + 1))).ok,
    ).toBe(false);
    expect((await parseProductFile("a.xlsx", enc.encode("not a zip"))).ok).toBe(
      false,
    );
  });
});
