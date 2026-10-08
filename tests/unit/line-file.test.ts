import ExcelJS from "exceljs";
import { describe, expect, it } from "vitest";

import {
  buildLineTemplate,
  normalizeDate,
  parseLineFile,
  parseLineTable,
} from "@/features/stock/line-file";

const HEADER = [
  "รหัสสินค้า (sku)",
  "จำนวน (qty)",
  "หน่วย (uom)",
  "เลขล็อต (lot_no)",
  "BBD (expiry_date)",
  "ตำแหน่ง (location_code)",
];

function parse(
  rows: string[][],
  kind: "expected" | "import" = "import",
  header: string[] = HEADER,
) {
  const outcome = parseLineTable([header, ...rows], kind);
  if (!outcome.ok) throw new Error(outcome.error);
  return outcome;
}

describe("parseLineTable", () => {
  it("reads a valid row with every column", () => {
    const outcome = parse([
      ["90010001", "2", "cs", "SMP-2026-10", "2027-10-31", "a-01-01"],
    ]);
    expect(outcome.headerErrors).toEqual([]);
    expect(outcome.rows[0]).toEqual({
      row: 2,
      errors: [],
      values: {
        sku: "90010001",
        qty: 2,
        uom: "CS",
        lotNo: "SMP-2026-10",
        expiryDate: "2027-10-31",
        locationCode: "A-01-01",
        unitCost: null,
        costUom: null,
      },
    });
  });

  it("reads a cost per CS and rejects a bad cost with its row", () => {
    const outcome = parse(
      [
        ["A", "2", "CS", "", "", "", "480", "cs"],
        ["B", "1", "", "", "", "", "-3", ""],
        ["C", "1", "", "", "", "", "1.23456", ""],
        ["D", "1", "", "", "", "", "", "CS"],
      ],
      "import",
      [
        "sku",
        "qty",
        "uom",
        "lot_no",
        "expiry_date",
        "location_code",
        "unit_cost",
        "cost_uom",
      ],
    );
    expect(outcome.rows[0]?.values).toMatchObject({
      unitCost: "480",
      costUom: "CS",
    });
    expect(outcome.rows[1]?.errors[0]).toContain("ต้นทุนต่อหน่วย");
    expect(outcome.rows[2]?.errors[0]).toContain("ต้นทุนต่อหน่วย");
    expect(outcome.rows[3]?.values).toMatchObject({
      unitCost: null,
      costUom: null,
    });
  });

  it("keeps blank optional columns null and numbers rows as in the file", () => {
    const outcome = parse([
      ["A", "5", "", "", "", ""],
      ["", "", "", "", "", ""],
      ["B", "1", "", "", "", ""],
    ]);
    expect(outcome.rows).toHaveLength(2);
    expect(outcome.rows[1]?.row).toBe(4);
    expect(outcome.rows[0]?.values).toMatchObject({
      uom: null,
      lotNo: null,
      expiryDate: null,
      locationCode: null,
    });
  });

  it("drops the location column for the expected list", () => {
    const outcome = parse([["A", "5", "", "", "", "S1"]], "expected");
    expect(outcome.rows[0]?.values?.locationCode).toBeNull();
  });

  it.each(["0", "-3", "1.5", "abc", "1000001", "1e3"])(
    "rejects the quantity %j in Thai",
    (qty) => {
      const outcome = parse([["A", qty, "", "", "", ""]]);
      expect(outcome.rows[0]?.values).toBeNull();
      expect(outcome.rows[0]?.errors[0]).toMatch(/จำนวน/);
    },
  );

  it("accepts a whole number written as 12.0 by Excel", () => {
    expect(parse([["A", "12.0", "", "", "", ""]]).rows[0]?.values?.qty).toBe(
      12,
    );
  });

  it("converts Thai-style dates and rejects impossible ones", () => {
    expect(normalizeDate("31/10/2026")).toBe("2026-10-31");
    expect(normalizeDate("31/10/2569")).toBe("2026-10-31");
    expect(normalizeDate("1-2-2027")).toBe("2027-02-01");
    expect(normalizeDate("2027-02-01")).toBe("2027-02-01");
    expect(normalizeDate("30/02/2027")).toBeNull();
    expect(normalizeDate("soon")).toBeNull();
    const outcome = parse([["A", "1", "", "L1", "31/02/2027", ""]]);
    expect(outcome.rows[0]?.errors[0]).toMatch(/BBD/);
  });

  it("flags a missing SKU", () => {
    const outcome = parse([["", "5", "", "", "", ""]]);
    expect(outcome.rows[0]?.errors).toContain("รหัสสินค้า: กรุณากรอก");
  });

  it("flags a SKU and lot that repeat in an expected list", () => {
    const outcome = parse(
      [
        ["A", "5", "", "L1", "", ""],
        ["A", "6", "", "L1", "", ""],
        ["A", "6", "", "L2", "", ""],
      ],
      "expected",
    );
    expect(outcome.rows[0]?.errors).toEqual([]);
    expect(outcome.rows[1]?.errors[0]).toMatch(/ซ้ำกับแถว 2/);
    expect(outcome.rows[2]?.errors).toEqual([]);
  });

  it("reports missing required columns", () => {
    const outcome = parseLineTable(
      [
        ["foo", "bar"],
        ["1", "2"],
      ],
      "import",
    );
    expect(outcome.ok && outcome.headerErrors).toHaveLength(2);
  });

  it("accepts English and Thai header aliases", () => {
    const outcome = parseLineTable(
      [
        ["Material Code", "จำนวน", "BBD"],
        ["A", "3", "2027-01-31"],
      ],
      "expected",
    );
    expect(outcome.ok && outcome.rows[0]?.values).toMatchObject({
      sku: "A",
      qty: 3,
      expiryDate: "2027-01-31",
    });
  });

  it("refuses a file with too many rows", () => {
    const rows = Array.from({ length: 2001 }, (_, i) => [
      `S${i}`,
      "1",
      "",
      "",
      "",
      "",
    ]);
    const outcome = parseLineTable([HEADER, ...rows], "expected");
    expect(outcome.ok).toBe(false);
  });
});

describe("files", () => {
  it("reads a CSV file with a byte order mark", async () => {
    const csv = "﻿sku,qty\n90010001,4\n";
    const outcome = await parseLineFile(
      "stock.csv",
      new TextEncoder().encode(csv),
      "import",
    );
    expect(outcome.ok && outcome.rows[0]?.values?.qty).toBe(4);
  });

  it("round-trips the template", async () => {
    const buffer = await buildLineTemplate("import");
    const outcome = await parseLineFile(
      "template.xlsx",
      new Uint8Array(buffer),
      "import",
    );
    expect(outcome.ok && outcome.headerErrors).toEqual([]);
    expect(outcome.ok && outcome.rows[0]?.errors).toEqual([]);
    expect(outcome.ok && outcome.rows[0]?.values?.locationCode).toBe(
      "RECEIVING",
    );
  });

  it("builds the expected-list template without the location column", async () => {
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(
      (await buildLineTemplate("expected")) as unknown as ExcelJS.Buffer,
    );
    expect(workbook.worksheets[0]?.getRow(1).cellCount).toBe(7);
  });

  it("rejects wrong file types and fake spreadsheets", async () => {
    expect(
      (await parseLineFile("a.txt", new Uint8Array([1, 2, 3]), "import")).ok,
    ).toBe(false);
    expect(
      (await parseLineFile("a.xlsx", new Uint8Array([1, 2, 3]), "import")).ok,
    ).toBe(false);
    expect((await parseLineFile("a.csv", new Uint8Array(), "import")).ok).toBe(
      false,
    );
  });
});
