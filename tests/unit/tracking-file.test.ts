import ExcelJS from "exceljs";
import { describe, expect, it } from "vitest";

import {
  parseIssueNoScan,
  parseTrackingScan,
} from "@/features/shipments/scan-codes";
import {
  buildTrackingTemplate,
  describeRowError,
  parseTrackingFile,
  parseTrackingTable,
  resolveCarrier,
  toTrackingPayload,
} from "@/features/shipments/tracking-file";

const HEADER = ["เลขที่รายการ", "ขนส่ง", "เลขพัสดุ"];
const none = { defaultCarrier: null } as const;

describe("resolveCarrier", () => {
  it("reads a code, a label and common Thai or English names", () => {
    expect(resolveCarrier("flash")).toBe("FLASH");
    expect(resolveCarrier("Flash Express")).toBe("FLASH");
    expect(resolveCarrier("J&T Express")).toBe("JT");
    expect(resolveCarrier("เคอรี่")).toBe("KERRY");
    expect(resolveCarrier("ไปรษณีย์ไทย")).toBe("THAIPOST");
    expect(resolveCarrier("  shopee   express ")).toBe("SPX");
  });

  it("does not know other names, and does not accept OTHER", () => {
    expect(resolveCarrier("DHL")).toBeNull();
    expect(resolveCarrier("OTHER")).toBeNull();
    expect(resolveCarrier("")).toBeNull();
  });
});

describe("parseTrackingTable", () => {
  it("reads good rows, upper-cases numbers and drops spaces in them", () => {
    const parsed = parseTrackingTable(
      [
        HEADER,
        ["gi-20261020-0001", "FLASH", "th 123 abc"],
        ["GI-20261020-0002", "Kerry Express (KEX)", "KR-9"],
      ],
      none,
    );
    expect(parsed).toMatchObject({ ok: true, headerErrors: [] });
    if (!parsed.ok) return;
    expect(parsed.rows).toEqual([
      {
        row: 2,
        issueNo: "GI-20261020-0001",
        carrier: "FLASH",
        tracking: "TH123ABC",
        errors: [],
      },
      {
        row: 3,
        issueNo: "GI-20261020-0002",
        carrier: "KERRY",
        tracking: "KR-9",
        errors: [],
      },
    ]);
  });

  it("finds columns by their Thai or English names in any order, and skips blank rows", () => {
    const parsed = parseTrackingTable(
      [
        ["Tracking No", "issue_no", "ขนส่ง"],
        ["TH1234", "GI-20261020-0001", "jt"],
        ["", "", ""],
        ["TH5678", "GI-20261020-0002", "jt"],
      ],
      none,
    );
    expect(parsed.ok && parsed.rows.map((row) => row.row)).toEqual([2, 4]);
    expect(parsed.ok && parsed.rows[0]?.carrier).toBe("JT");
  });

  it("names every kind of bad row with its row number", () => {
    const parsed = parseTrackingTable(
      [
        HEADER,
        ["", "FLASH", "TH1234"],
        ["12345", "FLASH", "TH1234"],
        ["GI-20261020-0001", "FLASH", ""],
        ["GI-20261020-0001", "FLASH", "a b!"],
        ["GI-20261020-0001", "DHL", "TH1234"],
        ["GI-20261020-0001", "", "TH1234"],
      ],
      none,
    );
    if (!parsed.ok) throw new Error("should parse");
    expect(parsed.rows.map((row) => row.errors.length)).toEqual([
      1, 1, 1, 1, 1, 1,
    ]);
    expect(parsed.rows[0]?.errors[0]).toContain("เลขที่รายการ");
    expect(parsed.rows[2]?.errors[0]).toContain("เลขพัสดุ");
    expect(parsed.rows[4]?.errors[0]).toContain("DHL");
    expect(parsed.rows[5]?.errors[0]).toContain("ขนส่งเริ่มต้น");
  });

  it("uses the default carrier for an empty carrier cell", () => {
    const parsed = parseTrackingTable(
      [HEADER, ["GI-20261020-0001", "", "TH1234"]],
      { defaultCarrier: "SPX" },
    );
    expect(parsed.ok && parsed.rows[0]).toMatchObject({
      carrier: "SPX",
      errors: [],
    });
  });

  it("reports a missing required column and an empty file", () => {
    expect(parseTrackingTable([["ขนส่ง", "เลขพัสดุ"]], none)).toEqual({
      ok: true,
      rows: [],
      headerErrors: ["ไม่พบคอลัมน์ เลขที่รายการ"],
    });
    expect(parseTrackingTable([], none)).toMatchObject({ ok: false });
  });

  it("refuses more than 2000 rows", () => {
    const rows = Array.from({ length: 2001 }, (_, index) => [
      "GI-20261020-0001",
      "FLASH",
      `TH${index + 100}`,
    ]);
    expect(parseTrackingTable([HEADER, ...rows], none)).toMatchObject({
      ok: false,
    });
  });
});

describe("toTrackingPayload", () => {
  it("sends only the good rows and remembers their file rows", () => {
    const parsed = parseTrackingTable(
      [
        HEADER,
        ["GI-20261020-0001", "FLASH", "TH1111"],
        ["bad", "FLASH", "TH2222"],
        ["GI-20261020-0003", "JT", "TH3333"],
      ],
      none,
    );
    if (!parsed.ok) throw new Error("should parse");
    expect(toTrackingPayload(parsed.rows)).toEqual({
      payload: [
        { issue_no: "GI-20261020-0001", carrier: "FLASH", tracking: "TH1111" },
        { issue_no: "GI-20261020-0003", carrier: "JT", tracking: "TH3333" },
      ],
      fileRows: [2, 4],
    });
  });
});

describe("parseTrackingFile and the template", () => {
  it("reads a CSV with a byte order mark", async () => {
    const csv = Buffer.from(
      "﻿เลขที่รายการ,ขนส่ง,เลขพัสดุ\nGI-20261020-0001,FLASH,TH1234\n",
      "utf8",
    );
    const parsed = await parseTrackingFile("a.csv", csv, none);
    expect(parsed.ok && parsed.rows[0]?.tracking).toBe("TH1234");
  });

  it("round-trips its own template (the example row is a valid row)", async () => {
    const bytes = new Uint8Array(await buildTrackingTemplate());
    const parsed = await parseTrackingFile("t.xlsx", bytes, none);
    expect(parsed).toMatchObject({ ok: true, headerErrors: [] });
    if (!parsed.ok) return;
    expect(parsed.rows).toHaveLength(1);
    expect(parsed.rows[0]?.errors).toEqual([]);
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(Buffer.from(bytes) as unknown as ExcelJS.Buffer);
    expect(workbook.worksheets.map((sheet) => sheet.name)).toEqual([
      "เลขพัสดุ",
      "รหัสขนส่ง",
    ]);
  });

  it("refuses a file that is not a spreadsheet", async () => {
    expect(
      await parseTrackingFile("a.txt", new Uint8Array([1, 2, 3]), none),
    ).toMatchObject({ ok: false });
  });
});

describe("describeRowError", () => {
  it("explains the database row errors in Thai", () => {
    expect(describeRowError("NOT_FOUND", "shipment")).toContain("ไม่พบ");
    expect(
      describeRowError("SHIPMENT_INVALID_TRANSITION", "delivered -> shipped"),
    ).toContain("ถึงผู้รับแล้ว");
    expect(
      describeRowError("SHIPMENT_INVALID_TRANSITION", "cancelled -> shipped"),
    ).toContain("ยกเลิกแล้ว");
    expect(
      describeRowError("TRACKING_ALREADY_USED", "GI-20261020-0009"),
    ).toContain("GI-20261020-0009");
    expect(
      describeRowError("VALIDATION_FAILED", "issue_no is repeated in the file"),
    ).toContain("ซ้ำ");
  });
});

describe("scan codes", () => {
  it("accepts only an issue number as a slip code", () => {
    expect(parseIssueNoScan(" gi-20261020-0001\r\n")).toBe("GI-20261020-0001");
    expect(parseIssueNoScan("TH1234")).toBeNull();
    expect(parseIssueNoScan("GI-2026-1")).toBeNull();
    expect(parseIssueNoScan("นายสมชาย")).toBeNull();
  });

  it("cleans a tracking barcode and refuses what is not a tracking number", () => {
    expect(parseTrackingScan("th 123-abc\t")).toBe("TH123-ABC");
    expect(parseTrackingScan("ab")).toBeNull();
    expect(parseTrackingScan("TH123/45")).toBeNull();
    expect(parseTrackingScan("")).toBeNull();
    expect(parseTrackingScan("A".repeat(41))).toBeNull();
  });
});
