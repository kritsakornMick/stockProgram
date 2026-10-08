import ExcelJS from "exceljs";

import { EXCEL_MONEY_FORMAT } from "@/lib/money";
import { formatYmd, parseYmd } from "@/lib/report-dates";

// Excel export helpers (docs/phase-2 B7). Reports use English headers with Thai underneath, a
// title block, a frozen header row and capped column widths. Every text cell goes through
// escapeCell so a value that starts with = + - or @ is never run as a formula.

export const MAX_EXPORT_ROWS = 50_000;
const MAX_COLUMN_WIDTH = 50;
const MIN_COLUMN_WIDTH = 10;

export type CellInput = string | number | boolean | Date | null | undefined;

// Formula injection guard (OWASP CSV injection): text that starts with = + - @ (or a tab or
// carriage return) gets a leading apostrophe, which Excel shows as plain text. Numbers, booleans and
// dates stay typed. Anything else is turned into text first.
export function escapeCell(value: unknown): string | number | boolean | Date {
  if (value === null || value === undefined) return "";
  if (typeof value === "number") return Number.isFinite(value) ? value : "";
  if (typeof value === "boolean") return value;
  if (value instanceof Date) return value;
  const text = typeof value === "string" ? value : String(value);
  return /^[=+\-@\t\r]/.test(text) ? `'${text}` : text;
}

export type ExcelColumn<Row> = {
  // English header, with the Thai label printed underneath.
  header: string;
  thai: string;
  width?: number;
  // "date" cells take a YYYY-MM-DD string and become real dates; "integer" cells are numbers.
  // "money" cells are numbers shown as #,##0.00 (THB); the value comes from the database.
  type?: "text" | "integer" | "date" | "datetime" | "money";
  value: (row: Row) => CellInput;
};

export type WorkbookInput<Row> = {
  sheetName: string;
  title: string;
  // Lines under the title: filters and the like.
  filterLines: string[];
  generatedAt: Date;
  columns: readonly ExcelColumn<Row>[];
  rows: readonly Row[];
};

const bangkokTime = new Intl.DateTimeFormat("sv-SE", {
  timeZone: "Asia/Bangkok",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
});

// ISO 8601 style "2026-10-08 10:15" in Bangkok time.
export function formatGeneratedAt(date: Date): string {
  return `${bangkokTime.format(date)} (Asia/Bangkok)`;
}

function toCell(
  type: ExcelColumn<unknown>["type"],
  raw: CellInput,
): string | number | boolean | Date | null {
  if (raw === null || raw === undefined || raw === "") return null;
  if (type === "date" && typeof raw === "string") {
    const ymd = parseYmd(raw.slice(0, 10));
    if (ymd) return new Date(Date.UTC(ymd.year, ymd.month - 1, ymd.day));
  }
  if (type === "datetime" && typeof raw === "string") {
    const date = new Date(raw);
    if (!Number.isNaN(date.getTime())) return date;
  }
  return escapeCell(raw);
}

export async function buildReportWorkbook<Row>(
  input: WorkbookInput<Row>,
): Promise<Buffer> {
  const workbook = new ExcelJS.Workbook();
  workbook.created = input.generatedAt;
  const sheet = workbook.addWorksheet(input.sheetName.slice(0, 31));

  sheet.addRow([escapeCell(input.title)]).font = { bold: true, size: 14 };
  sheet.addRow([escapeCell(input.filterLines.join("  ·  "))]);
  sheet.addRow([
    escapeCell(`สร้างเมื่อ ${formatGeneratedAt(input.generatedAt)}`),
  ]);
  sheet.addRow([]);

  const headerRow = sheet.addRow(
    input.columns.map((column) => `${column.header}\n${column.thai}`),
  );
  headerRow.font = { bold: true };
  headerRow.alignment = { wrapText: true, vertical: "middle" };
  headerRow.height = 34;
  const headerRowNumber = headerRow.number;

  input.columns.forEach((column, index) => {
    const sheetColumn = sheet.getColumn(index + 1);
    const longest = Math.max(
      column.header.length,
      column.thai.length,
      ...input.rows
        .slice(0, 200)
        .map((row) => String(column.value(row) ?? "").length),
    );
    sheetColumn.width = Math.min(
      column.width ?? Math.max(longest + 2, MIN_COLUMN_WIDTH),
      MAX_COLUMN_WIDTH,
    );
    // DD/MM/YYYY in the Christian era whatever the locale of the Excel that opens the file
    // ([$-409] is the English locale; without it a Thai Excel would show Buddhist-era years).
    if (column.type === "date") sheetColumn.numFmt = "[$-409]dd/mm/yyyy";
    if (column.type === "datetime") sheetColumn.numFmt = "yyyy-mm-dd hh:mm";
    if (column.type === "integer") sheetColumn.numFmt = "#,##0";
    if (column.type === "money") sheetColumn.numFmt = EXCEL_MONEY_FORMAT;
    if (column.type === "text" || column.type === undefined) {
      // Codes such as material codes keep their leading zeros.
      sheetColumn.numFmt = "@";
    }
  });

  for (const row of input.rows) {
    sheet.addRow(
      input.columns.map((column) => toCell(column.type, column.value(row))),
    );
  }

  sheet.views = [{ state: "frozen", ySplit: headerRowNumber }];
  const buffer = await workbook.xlsx.writeBuffer();
  return Buffer.from(buffer);
}

// ASCII only, so every browser saves the file under the name we chose.
export function exportFileName(
  prefix: string,
  parts: readonly string[],
  from: string,
  to: string,
): string {
  const clean = (value: string) =>
    value.replace(/[^A-Za-z0-9_-]+/g, "-").replace(/^-+|-+$/g, "");
  const compact = (date: string) => {
    const ymd = parseYmd(date);
    return ymd ? formatYmd(ymd).replaceAll("-", "") : "";
  };
  const range = `${compact(from)}-${compact(to)}`;
  return `${[prefix, ...parts.map(clean).filter(Boolean), range].join("_")}.xlsx`;
}
