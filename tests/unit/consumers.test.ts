import { readFileSync } from "node:fs";
import { describe, it, expect } from "vitest";
import {
  cleanConsumer,
  maskConsumer,
  mapConsumerRows,
  chunkConsumerRows,
} from "@/features/consumers/cleaning";
import {
  consumerRequest,
  consumerExportRequest,
} from "@/features/consumers/requests";
import { buildStaffNav } from "@/components/nav-items";
import { ALL_FEATURES_ON, parseFeatures } from "@/lib/features";
import { buildConsumerWorkbook } from "@/features/consumers/export";
import { exportSchema } from "@/features/consumers/types";
import ExcelJS from "exceljs";
import JSZip from "jszip";

const sql = readFileSync("supabase/tests/600_consumers.test.sql", "utf8");
const cases = JSON.parse(sql.split("$cases$")[1]!) as {
  name?: string;
  phone?: string;
  email?: string;
  want: ReturnType<typeof cleanConsumer>;
}[];
describe("consumer SQL/TS cleaning parity", () => {
  it.each(cases.map((c, i) => [i, c] as const))("shared case %s", (_, c) =>
    expect(cleanConsumer(c.name, c.phone, c.email)).toEqual(c.want),
  );
  it("rejects long names", () =>
    expect(cleanConsumer("x".repeat(201), "0800000001").issues).toContain(
      "name_too_long",
    ));
  it("masks all personal fields", () => {
    expect(maskConsumer("0800005678", "phone")).toBe("08x-xxx-5678");
    expect(maskConsumer("test@example.com", "email")).toBe("t***@example.com");
    expect(maskConsumer("สมาชิกทดสอบ", "name")).toBe("สม***");
    expect(maskConsumer(null, "name")).toBeNull();
  });
  it("maps arbitrary columns, preserving row numbers", () =>
    expect(
      mapConsumerRows(
        [
          ["email", "name", "phone"],
          ["t@example.com", "คุณ สมาชิก", "0800000001"],
        ],
        { name: 1, phone: 2, email: 0 },
      ),
    ).toEqual([
      {
        row_no: 1,
        name: "คุณ สมาชิก",
        phone: "0800000001",
        email: "t@example.com",
      },
    ]));
  it("requires distinct columns and at least one contact", () => {
    expect(() =>
      mapConsumerRows([["a"], ["b"]], { name: 0, phone: 0, email: -1 }),
    ).toThrow();
    expect(() =>
      mapConsumerRows([["a"], ["b"]], { name: 0, phone: -1, email: -1 }),
    ).toThrow();
  });
  it("chunks 20k rows without omissions or overlap", () => {
    const rows = Array.from({ length: 20000 }, (_, i) => i);
    const chunks = chunkConsumerRows(rows);
    expect(chunks).toHaveLength(10);
    expect(chunks.every((c) => c.length <= 2000)).toBe(true);
    expect(chunks.flat()).toEqual(rows);
    expect(() => chunkConsumerRows(rows, 2001)).toThrow();
  });
  it("rejects oversized files before mapping", () =>
    expect(() =>
      mapConsumerRows(
        Array.from({ length: 20002 }, () => ["a"]),
        { name: 0, phone: 1, email: -1 },
      ),
    ).toThrow());
});
describe("consumer request/privacy guards", () => {
  it("requires a key on every write", () =>
    expect(
      consumerRequest.safeParse({
        op: "consumer_import_check",
        args: { p_batch_id: crypto.randomUUID() },
      }).success,
    ).toBe(false));
  it("requires a purpose without a phone or email", () => {
    const args = {
      p_customer_id: null,
      p_from: "2026-01-01",
      p_to: "2026-09-30",
      p_channel: null,
      p_tag_id: null,
      p_reveal: false,
    };
    for (const p_reason of ["x", "test@example.com", "โทร 0800000001"])
      expect(
        consumerExportRequest.safeParse({ ...args, p_reason }).success,
      ).toBe(false);
    expect(
      consumerExportRequest.safeParse({ ...args, p_reason: "ส่งรายงานแคมเปญ" })
        .success,
    ).toBe(true);
  });
  it("shows staff navigation only with flag AND switch", () => {
    const has = (role: "staff" | "admin", enabled: boolean, flag: boolean) =>
      buildStaffNav(
        role,
        { ...ALL_FEATURES_ON, consumers: enabled },
        flag,
      ).more.some((i) => i.href === "/consumers");
    expect(has("staff", true, false)).toBe(false);
    expect(has("staff", true, true)).toBe(true);
    expect(has("staff", false, true)).toBe(false);
    expect(has("admin", true, false)).toBe(true);
  });
  it("defaults a missing consumer switch off", () =>
    expect(
      parseFeatures({
        lots: true,
        serials: true,
        invoice_receiving: true,
        portal: true,
      }).consumers,
    ).toBe(false));
});
describe("consumer workbook", () => {
  it("has five approved sheets, typed formulas, safe text and frozen headings", async () => {
    const data = exportSchema.parse({
      report: {
        summary: {
          active: 2,
          with_phone: 0,
          with_email: 0,
          with_both: 0,
          erased: 0,
          merged: 0,
          new: 2,
          updated: 0,
          duplicates: 0,
          multi_channel: 0,
          key_in_added: 0,
          key_in_edited: 0,
        },
        channels: [],
        months: [{ month: "2026-01", online: 1, offline: 1 }],
        campaigns: [
          {
            name: "=FORMULA",
            tag_id: null,
            channel_type: "online",
            channel: "website",
            starts_on: null,
            ends_on: null,
            received: 2,
            new: 1,
            updated: 0,
            duplicates: 0,
            invalid: 1,
            skipped: 0,
            valid_percent: 50,
          },
        ],
        batches: [],
        tags: [],
        processing: [],
      },
      members: [],
      journey: [],
    });
    const bytes = await buildConsumerWorkbook(
      data,
      {
        brand: null,
        from: "2026-01-01",
        to: "2026-09-30",
        channel: null,
        tag: null,
        text: "",
      },
      false,
    );
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(bytes as unknown as ExcelJS.Buffer);
    expect(wb.worksheets.map((s) => s.name)).toEqual([
      "สรุปตามช่องทาง",
      "แยกตามแคมเปญ",
      "สมาชิกใหม่รายเดือน",
      "รายชื่อสมาชิก",
      "เส้นทางสมาชิก",
    ]);
    expect(wb.worksheets.every((s) => s.views[0]?.state === "frozen")).toBe(
      true,
    );
    expect(wb.worksheets[1]!.getCell("A6").value).toBe("'=FORMULA");
    expect(wb.worksheets[1]!.getCell("L6").value).toEqual({
      formula: "IFERROR((F6-J6)/F6,0)",
      result: 0.5,
    });
    expect(wb.worksheets[2]!.getCell("D6").value).toMatchObject({
      formula: "SUM(B6:C6)",
      result: 2,
    });
    // ExcelJS writes calcPr but its reader intentionally does not populate calcProperties.
    const zip = await JSZip.loadAsync(bytes);
    expect(await zip.file("xl/workbook.xml")!.async("string")).toContain(
      'fullCalcOnLoad="1"',
    );
  });
});
