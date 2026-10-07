import ExcelJS from "exceljs";
import Papa from "papaparse";

// Reading an uploaded .xlsx or .csv file into a table of text cells. Shared by the product
// import, the expected-list upload and the stock import. The server parses the file on every
// request, so nothing the browser says about the file is trusted.

export const MAX_FILE_BYTES = 5 * 1024 * 1024;

// CSV bytes -> text. Strips a UTF-8 BOM; bytes that are not valid UTF-8 are read as windows-874
// (the Thai encoding Excel writes for "CSV" files).
export function decodeCsv(bytes: Uint8Array): string {
  let data = bytes;
  if (data[0] === 0xef && data[1] === 0xbb && data[2] === 0xbf) {
    data = data.subarray(3);
  }
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(data);
  } catch {
    return new TextDecoder("windows-874").decode(data);
  }
}

function cellText(value: ExcelJS.CellValue): string {
  if (value === null || value === undefined) return "";
  if (typeof value === "string") return value;
  if (typeof value === "number") return String(value);
  if (typeof value === "boolean") return value ? "true" : "false";
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  if (typeof value === "object") {
    if ("richText" in value)
      return value.richText.map((part) => part.text).join("");
    if ("result" in value && value.result !== undefined) {
      return cellText(value.result as ExcelJS.CellValue);
    }
    if ("text" in value && typeof value.text === "string") return value.text;
  }
  return "";
}

async function readXlsx(bytes: Uint8Array): Promise<string[][]> {
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(Buffer.from(bytes) as unknown as ExcelJS.Buffer);
  const sheet = workbook.worksheets[0];
  if (!sheet) return [];
  const table: string[][] = [];
  sheet.eachRow({ includeEmpty: true }, (row, rowNumber) => {
    const cells: string[] = [];
    for (let column = 1; column <= row.cellCount; column++) {
      cells.push(cellText(row.getCell(column).value));
    }
    table[rowNumber - 1] = cells;
  });
  return Array.from(table, (row) => row ?? []);
}

function readCsv(bytes: Uint8Array): string[][] {
  const result = Papa.parse<string[]>(decodeCsv(bytes), {
    skipEmptyLines: "greedy",
  });
  return result.data;
}

export type TableOutcome =
  { ok: false; error: string } | { ok: true; table: string[][] };

export async function readTableFile(
  fileName: string,
  bytes: Uint8Array,
): Promise<TableOutcome> {
  if (bytes.byteLength === 0) return { ok: false, error: "ไฟล์ว่างเปล่า" };
  if (bytes.byteLength > MAX_FILE_BYTES) {
    return { ok: false, error: "ไฟล์ใหญ่เกิน 5 MB" };
  }

  const lower = fileName.toLowerCase();
  try {
    if (lower.endsWith(".xlsx")) {
      // .xlsx is a zip file: it starts with "PK".
      if (bytes[0] !== 0x50 || bytes[1] !== 0x4b) {
        return { ok: false, error: "ไฟล์ไม่ใช่ Excel (.xlsx) ที่ถูกต้อง" };
      }
      return { ok: true, table: await readXlsx(bytes) };
    }
    if (lower.endsWith(".csv")) return { ok: true, table: readCsv(bytes) };
    return { ok: false, error: "รองรับเฉพาะไฟล์ .xlsx หรือ .csv" };
  } catch {
    return { ok: false, error: "อ่านไฟล์ไม่ได้ ไฟล์อาจเสียหาย" };
  }
}
