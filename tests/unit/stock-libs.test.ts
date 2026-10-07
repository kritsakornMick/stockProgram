import ExcelJS from "exceljs";
import { describe, expect, it } from "vitest";

import {
  buildReportWorkbook,
  escapeCell,
  exportFileName,
  formatGeneratedAt,
} from "@/lib/excel";
import {
  bangkokDateString,
  daysBetween,
  dateRangeToUtcBounds,
  resolvePreset,
} from "@/lib/report-dates";
import { createScanDeduper } from "@/lib/scan-dedupe";
import { describeEntry, expiryState, formatPackQty } from "@/lib/uom";

describe("escapeCell", () => {
  it.each([
    ["=1+1", "'=1+1"],
    ["+66812345678", "'+66812345678"],
    ["-5", "'-5"],
    ["@SUM(A1)", "'@SUM(A1)"],
    ["\t=cmd", "'\t=cmd"],
    ["\r=cmd", "'\r=cmd"],
  ])("neutralises %j", (input, expected) => {
    expect(escapeCell(input)).toBe(expected);
  });

  it("leaves ordinary text, Thai text and codes alone", () => {
    expect(escapeCell("90010001")).toBe("90010001");
    expect(escapeCell("อาหารแมว = อร่อย")).toBe("อาหารแมว = อร่อย");
    expect(escapeCell("a=b")).toBe("a=b");
  });

  it("keeps numbers, booleans and dates typed", () => {
    expect(escapeCell(-5)).toBe(-5);
    expect(escapeCell(0)).toBe(0);
    expect(escapeCell(true)).toBe(true);
    const date = new Date(Date.UTC(2026, 9, 7));
    expect(escapeCell(date)).toBe(date);
  });

  it("turns null, undefined and non-finite numbers into an empty cell", () => {
    expect(escapeCell(null)).toBe("");
    expect(escapeCell(undefined)).toBe("");
    expect(escapeCell(Number.NaN)).toBe("");
    expect(escapeCell(Number.POSITIVE_INFINITY)).toBe("");
  });
});

describe("buildReportWorkbook", () => {
  type Row = { code: string; name: string; qty: number; bbd: string | null };
  const rows: Row[] = [
    { code: "90010001", name: "=HYPERLINK(1)", qty: -20, bbd: "2027-01-31" },
    { code: "90010002", name: "อาหารแมว", qty: 48, bbd: null },
  ];

  async function read() {
    const buffer = await buildReportWorkbook({
      sheetName: "Stock Movement",
      title: "Stock Movement Report",
      filterLines: ["BRAND-DEMO", "2026-10-01 - 2026-10-07"],
      generatedAt: new Date("2026-10-08T03:15:00Z"),
      columns: [
        {
          header: "Material Code",
          thai: "รหัสสินค้า",
          value: (r: Row) => r.code,
        },
        {
          header: "Description",
          thai: "ชื่อสินค้า",
          value: (r: Row) => r.name,
        },
        {
          header: "Qty in EA",
          thai: "จำนวน",
          type: "integer",
          value: (r: Row) => r.qty,
        },
        {
          header: "BBD",
          thai: "วันหมดอายุ",
          type: "date",
          value: (r: Row) => r.bbd,
        },
      ],
      rows,
    });
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(buffer as unknown as ExcelJS.Buffer);
    const sheet = workbook.worksheets[0];
    if (!sheet) throw new Error("no sheet");
    return sheet;
  }

  it("writes a title block, then English headers with Thai underneath", async () => {
    const sheet = await read();
    expect(sheet.getCell("A1").value).toBe("Stock Movement Report");
    expect(String(sheet.getCell("A2").value)).toContain("BRAND-DEMO");
    expect(String(sheet.getCell("A3").value)).toContain(
      "2026-10-08 10:15 (Asia/Bangkok)",
    );
    expect(sheet.getCell("A5").value).toBe("Material Code\nรหัสสินค้า");
    expect(sheet.getCell("C5").value).toBe("Qty in EA\nจำนวน");
  });

  it("freezes the header row", async () => {
    const sheet = await read();
    expect(sheet.views[0]).toMatchObject({ state: "frozen", ySplit: 5 });
  });

  it("keeps numbers as numbers and dates as dates", async () => {
    const sheet = await read();
    expect(sheet.getCell("C6").value).toBe(-20);
    expect(typeof sheet.getCell("C7").value).toBe("number");
    const bbd = sheet.getCell("D6").value;
    expect(bbd).toBeInstanceOf(Date);
    expect((bbd as Date).toISOString().slice(0, 10)).toBe("2027-01-31");
    expect(sheet.getCell("D7").value).toBeNull();
  });

  it("shows dates as DD/MM/YYYY in the Christian era for any Excel locale", async () => {
    const sheet = await read();
    expect(sheet.getColumn(4).numFmt).toBe("[$-409]dd/mm/yyyy");
  });

  it("escapes text that would run as a formula and keeps leading zeros", async () => {
    const sheet = await read();
    expect(sheet.getCell("B6").value).toBe("'=HYPERLINK(1)");
    expect(sheet.getCell("A6").value).toBe("90010001");
  });

  it("caps column widths", async () => {
    const sheet = await read();
    for (let column = 1; column <= 4; column++) {
      expect(sheet.getColumn(column).width ?? 0).toBeLessThanOrEqual(50);
    }
  });
});

describe("exportFileName", () => {
  it("builds an ASCII file name", () => {
    expect(
      exportFileName(
        "stock-movement",
        ["BRAND-DEMO"],
        "2026-10-01",
        "2026-10-07",
      ),
    ).toBe("stock-movement_BRAND-DEMO_20261001-20261007.xlsx");
  });

  it("drops anything that is not ASCII or safe in a file name", () => {
    const name = exportFileName(
      "stock",
      ["ร้านค้า ../x y"],
      "2026-10-01",
      "2026-10-07",
    );
    expect(name).toMatch(/^[A-Za-z0-9_.-]+$/);
    expect(name).not.toContain("..");
  });
});

describe("formatGeneratedAt", () => {
  it("prints Bangkok time", () => {
    expect(formatGeneratedAt(new Date("2026-01-31T17:30:00Z"))).toBe(
      "2026-02-01 00:30 (Asia/Bangkok)",
    );
  });
});

describe("date presets", () => {
  // 2026-10-05 is a Monday.
  it("this week runs from Monday to today", () => {
    expect(
      resolvePreset("this-week", new Date("2026-10-07T05:00:00Z")),
    ).toEqual({
      from: "2026-10-05",
      to: "2026-10-07",
    });
    expect(
      resolvePreset("this-week", new Date("2026-10-11T05:00:00Z")),
    ).toEqual({
      from: "2026-10-05",
      to: "2026-10-11",
    });
  });

  it("uses the Bangkok day at the week boundary", () => {
    // Sunday 4 Oct 17:30 UTC is already Monday 5 Oct 00:30 in Bangkok.
    const now = new Date("2026-10-04T17:30:00Z");
    expect(bangkokDateString(now)).toBe("2026-10-05");
    expect(resolvePreset("this-week", now)).toEqual({
      from: "2026-10-05",
      to: "2026-10-05",
    });
    expect(resolvePreset("last-week", now)).toEqual({
      from: "2026-09-28",
      to: "2026-10-04",
    });
    // One minute earlier it is still Sunday in Bangkok.
    expect(
      resolvePreset("this-week", new Date("2026-10-04T16:59:00Z")),
    ).toEqual({ from: "2026-09-28", to: "2026-10-04" });
  });

  it("last week is Monday to Sunday", () => {
    expect(
      resolvePreset("last-week", new Date("2026-10-07T05:00:00Z")),
    ).toEqual({
      from: "2026-09-28",
      to: "2026-10-04",
    });
  });

  it("this month and last month", () => {
    const now = new Date("2026-10-07T05:00:00Z");
    expect(resolvePreset("this-month", now)).toEqual({
      from: "2026-10-01",
      to: "2026-10-07",
    });
    expect(resolvePreset("last-month", now)).toEqual({
      from: "2026-09-01",
      to: "2026-09-30",
    });
  });

  it("last month crosses the year boundary and leap years", () => {
    expect(
      resolvePreset("last-month", new Date("2026-01-15T05:00:00Z")),
    ).toEqual({ from: "2025-12-01", to: "2025-12-31" });
    expect(
      resolvePreset("last-month", new Date("2024-03-10T05:00:00Z")),
    ).toEqual({ from: "2024-02-01", to: "2024-02-29" });
  });

  it("last 24 hours is yesterday and today in Bangkok", () => {
    expect(resolvePreset("last-24h", new Date("2026-10-08T03:00:00Z"))).toEqual(
      {
        from: "2026-10-07",
        to: "2026-10-08",
      },
    );
    // 03:00 Bangkok on 8 Oct: 24 hours earlier is 03:00 on 7 Oct.
    expect(resolvePreset("last-24h", new Date("2026-10-07T20:00:00Z"))).toEqual(
      {
        from: "2026-10-07",
        to: "2026-10-08",
      },
    );
  });
});

describe("dateRangeToUtcBounds", () => {
  it("converts Bangkok days to UTC instants, end exclusive", () => {
    const bounds = dateRangeToUtcBounds("2026-02-01", "2026-02-28");
    expect(bounds?.start.toISOString()).toBe("2026-01-31T17:00:00.000Z");
    expect(bounds?.end.toISOString()).toBe("2026-02-28T17:00:00.000Z");
  });

  it("puts 2026-01-31 17:30 UTC on 1 February", () => {
    const bounds = dateRangeToUtcBounds("2026-02-01", "2026-02-01");
    const movement = new Date("2026-01-31T17:30:00Z").getTime();
    expect(movement).toBeGreaterThanOrEqual(bounds?.start.getTime() ?? 0);
    expect(movement).toBeLessThan(bounds?.end.getTime() ?? 0);
  });

  it("rejects impossible dates", () => {
    expect(dateRangeToUtcBounds("2026-02-30", "2026-03-01")).toBeNull();
    expect(dateRangeToUtcBounds("nope", "2026-03-01")).toBeNull();
  });

  it("counts days between dates", () => {
    expect(daysBetween("2026-01-01", "2026-01-31")).toBe(30);
    expect(daysBetween("2026-01-01", "2027-01-01")).toBe(365);
    expect(daysBetween("x", "2026-01-01")).toBeNull();
  });
});

describe("formatPackQty", () => {
  const cs = { uom: "CS", perUnit: 24 };

  it("shows packs and the rest", () => {
    expect(formatPackQty(293, cs)).toBe("12 CS + 5 EA");
    expect(formatPackQty(72, cs)).toBe("3 CS");
    expect(formatPackQty(5, cs)).toBe("5 EA");
    expect(formatPackQty(24, cs)).toBe("1 CS");
    expect(formatPackQty(0, cs)).toBe("0 EA");
  });

  it("shows plain units without a pack size", () => {
    expect(formatPackQty(50, { uom: null, perUnit: null })).toBe("50 EA");
    expect(formatPackQty(50, { uom: "CS", perUnit: null })).toBe("50 EA");
  });

  it("groups thousands the Thai way and handles a custom unit", () => {
    expect(formatPackQty(24_000, cs)).toBe("1,000 CS");
    expect(formatPackQty(7, { uom: null, perUnit: null }, "ชิ้น")).toBe(
      "7 ชิ้น",
    );
  });

  it("keeps the sign of negative quantities", () => {
    expect(formatPackQty(-293, cs)).toBe("-12 CS + 5 EA");
  });

  it("describes an entry", () => {
    expect(describeEntry(3, "CS", 24)).toBe("3 CS = 72 EA");
  });
});

describe("expiryState", () => {
  it("classifies days to expiry", () => {
    expect(expiryState(null)).toBe("none");
    expect(expiryState(-1)).toBe("expired");
    expect(expiryState(0)).toBe("soon");
    expect(expiryState(30)).toBe("soon");
    expect(expiryState(31)).toBe("ok");
  });
});

describe("createScanDeduper", () => {
  it("ignores the same code within 1500 ms and accepts it after", () => {
    let now = 1_000;
    const accept = createScanDeduper(1500, () => now);
    expect(accept("P-AAAAAAAA")).toBe(true);
    now += 400;
    expect(accept("P-AAAAAAAA")).toBe(false);
    now += 1000;
    expect(accept("P-AAAAAAAA")).toBe(false);
    now += 200;
    expect(accept("P-AAAAAAAA")).toBe(true);
  });

  it("always accepts a different code", () => {
    let now = 1_000;
    const accept = createScanDeduper(1500, () => now);
    expect(accept("P-AAAAAAAA")).toBe(true);
    now += 10;
    expect(accept("L-BBBBBBBB")).toBe(true);
    now += 10;
    expect(accept("P-AAAAAAAA")).toBe(false);
  });

  it("accepts the same code at once after reset() (the previous scan was finished)", () => {
    const now = 1_000;
    const accept = createScanDeduper(1500, () => now);
    expect(accept("P-AAAAAAAA")).toBe(true);
    expect(accept("P-AAAAAAAA")).toBe(false);
    accept.reset();
    expect(accept("P-AAAAAAAA")).toBe(true);
    // the window starts again from the accepted scan
    expect(accept("P-AAAAAAAA")).toBe(false);
  });

  it("still ignores a scanner double-read while the scan is active", () => {
    let now = 5_000;
    const accept = createScanDeduper(1500, () => now);
    expect(accept("P-BBBBBBBB")).toBe(true);
    now += 30;
    expect(accept("P-BBBBBBBB")).toBe(false);
    now += 30;
    expect(accept("P-BBBBBBBB")).toBe(false);
  });
});
