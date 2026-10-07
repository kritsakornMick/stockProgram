import { describe, expect, it, vi } from "vitest";

import {
  ExportError,
  fetchAllRows,
  sendWorkbook,
} from "@/features/stock/export-service";
import { MAX_EXPORT_ROWS } from "@/lib/excel";

// The export service is only unit-tested where it needs neither the database nor a session: the
// size limit (checked before anything is written to the audit log) and paging.

vi.mock("@/lib/supabase/server", () => ({
  createClient: () => {
    throw new Error(
      "the database must not be touched when the export is too large",
    );
  },
}));

describe("sendWorkbook", () => {
  it("refuses more than 50,000 rows before the audit log or the file is touched", async () => {
    const rows = Array.from({ length: MAX_EXPORT_ROWS + 1 }, (_, i) => ({ i }));
    await expect(
      sendWorkbook({
        fileName: "x.xlsx",
        report: "test",
        params: {},
        rows,
        workbook: {
          sheetName: "x",
          title: "x",
          filterLines: [],
          columns: [{ header: "I", thai: "ลำดับ", value: (r) => r.i }],
        },
      }),
    ).rejects.toMatchObject({
      status: 413,
      message: expect.stringMatching(/50,000/),
    });
  });
});

describe("fetchAllRows", () => {
  it("reads page after page until a short page", async () => {
    const calls: [number, number][] = [];
    const rows = await fetchAllRows<number>((from, to) => {
      calls.push([from, to]);
      const size = from === 2000 ? 5 : 1000;
      return Promise.resolve({
        data: Array.from({ length: size }, (_, i) => from + i),
        error: null,
      });
    });
    expect(rows).toHaveLength(2005);
    expect(calls).toEqual([
      [0, 999],
      [1000, 1999],
      [2000, 2999],
    ]);
  });

  it("stops reading once it has more than the export limit", async () => {
    let pages = 0;
    const rows = await fetchAllRows<number>(() => {
      pages += 1;
      return Promise.resolve({
        data: Array.from({ length: 1000 }, (_, i) => i),
        error: null,
      });
    });
    expect(rows.length).toBeGreaterThan(MAX_EXPORT_ROWS);
    expect(pages).toBe(51);
  });

  it("turns a read error into an ExportError without leaking it", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    await expect(
      fetchAllRows(() =>
        Promise.resolve({ data: null, error: new Error("secret details") }),
      ),
    ).rejects.toBeInstanceOf(ExportError);
  });
});
