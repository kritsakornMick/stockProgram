import ExcelJS from "exceljs";
import Papa from "papaparse";
import { z } from "zod";

// Reads a product import file (.xlsx or .csv), validates every row and returns per-row Thai
// errors. The server parses the file on every request (preview and commit), so nothing the
// browser says about the file is trusted. The database validates the same rules again.

export const MAX_FILE_BYTES = 5 * 1024 * 1024;
export const MAX_IMPORT_ROWS = 5000;

export type ImportRow = {
  sku: string;
  name: string;
  description?: string;
  unit?: string;
  barcode?: string;
  reorder_point?: number;
  track_lots?: boolean;
  track_expiry?: boolean;
  track_serial?: boolean;
  case_uom?: string;
  case_label?: string;
  case_qty?: number;
};

export type ParsedRow = {
  // Row number in the file (the header is row 1).
  row: number;
  values: ImportRow | null;
  errors: string[];
};

export type ParseOutcome =
  | { ok: false; error: string }
  | { ok: true; rows: ParsedRow[]; headerErrors: string[] };

type FieldKey =
  | "sku"
  | "name"
  | "description"
  | "unit"
  | "barcode"
  | "reorder_point"
  | "track_lots"
  | "track_expiry"
  | "track_serial"
  | "case_uom"
  | "case_label"
  | "case_qty";

const FIELD_KEYS: readonly FieldKey[] = [
  "sku",
  "name",
  "description",
  "unit",
  "barcode",
  "reorder_point",
  "track_lots",
  "track_expiry",
  "track_serial",
  "case_uom",
  "case_label",
  "case_qty",
];

// Column titles: the template uses Thai text with the field key in parentheses. Plain English
// keys and a few Thai aliases are accepted as well.
const ALIASES: Record<string, FieldKey> = {
  "material code": "sku",
  materialcode: "sku",
  รหัสสินค้า: "sku",
  รหัสวัสดุ: "sku",
  ชื่อสินค้า: "name",
  คำอธิบาย: "description",
  หน่วยนับ: "unit",
  หน่วย: "unit",
  บาร์โค้ด: "barcode",
  จุดสั่งเติม: "reorder_point",
  ติดตามล็อต: "track_lots",
  ติดตามวันหมดอายุ: "track_expiry",
  "ติดตาม serial": "track_serial",
  หน่วยบรรจุ: "case_uom",
  ชื่อหน่วยบรรจุ: "case_label",
  จำนวนต่อหน่วยบรรจุ: "case_qty",
};

export const TEMPLATE_HEADERS: {
  key: FieldKey;
  title: string;
  width: number;
}[] = [
  { key: "sku", title: "รหัสสินค้า (sku)", width: 20 },
  { key: "name", title: "ชื่อสินค้า (name)", width: 44 },
  { key: "description", title: "คำอธิบาย (description)", width: 30 },
  { key: "unit", title: "หน่วยนับ (unit)", width: 14 },
  { key: "barcode", title: "บาร์โค้ด (barcode)", width: 18 },
  { key: "reorder_point", title: "จุดสั่งเติม (reorder_point)", width: 20 },
  { key: "track_lots", title: "ติดตามล็อต (track_lots)", width: 20 },
  { key: "track_expiry", title: "ติดตามวันหมดอายุ (track_expiry)", width: 28 },
  { key: "track_serial", title: "ติดตาม Serial (track_serial)", width: 24 },
  { key: "case_uom", title: "หน่วยบรรจุ (case_uom)", width: 20 },
  { key: "case_label", title: "ชื่อหน่วยบรรจุ (case_label)", width: 24 },
  { key: "case_qty", title: "จำนวนต่อหน่วยบรรจุ (case_qty)", width: 28 },
];

function headerToKey(header: string): FieldKey | null {
  const text = header.trim().toLowerCase();
  if (text === "") return null;
  const inParens = /\(([a-z_ ]+)\)\s*$/.exec(text);
  const candidate = inParens?.[1]?.trim().replace(/ /g, "_");
  if (candidate && (FIELD_KEYS as readonly string[]).includes(candidate)) {
    return candidate as FieldKey;
  }
  if ((FIELD_KEYS as readonly string[]).includes(text)) return text as FieldKey;
  return ALIASES[text] ?? null;
}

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

// ---- row validation -----------------------------------------------------------------------

const TRUE_WORDS = new Set(["true", "yes", "y", "1", "ใช่", "เปิด", "x"]);
const FALSE_WORDS = new Set(["false", "no", "n", "0", "ไม่", "ไม่ใช่", "ปิด"]);

const flag = (label: string) =>
  z
    .string()
    .trim()
    .transform((value, ctx): boolean | undefined => {
      const word = value.toLowerCase();
      if (word === "") return undefined;
      if (TRUE_WORDS.has(word)) return true;
      if (FALSE_WORDS.has(word)) return false;
      ctx.addIssue({
        code: "custom",
        message: `${label}: ใช้ ใช่ / ไม่ (หรือ true / false) หรือเว้นว่าง`,
      });
      return z.NEVER;
    });

const wholeNumber = (label: string, min: number, max: number) =>
  z
    .string()
    .trim()
    .transform((value, ctx): number | undefined => {
      if (value === "") return undefined;
      if (!/^[0-9]{1,9}(\.0+)?$/.test(value)) {
        ctx.addIssue({
          code: "custom",
          message: `${label}: ต้องเป็นจำนวนเต็ม`,
        });
        return z.NEVER;
      }
      const number = Number(value);
      if (number < min || number > max) {
        ctx.addIssue({
          code: "custom",
          message: `${label}: ต้องอยู่ระหว่าง ${min.toLocaleString("th-TH")} ถึง ${max.toLocaleString("th-TH")}`,
        });
        return z.NEVER;
      }
      return number;
    });

const optionalString = (label: string, max: number) =>
  z
    .string()
    .trim()
    .max(max, `${label}: ยาวเกิน ${max} ตัวอักษร`)
    .transform((value) => (value === "" ? undefined : value));

const rowSchema = z
  .object({
    sku: z
      .string()
      .trim()
      .min(1, "รหัสสินค้า: กรุณากรอก")
      .max(64, "รหัสสินค้า: ยาวเกิน 64 ตัวอักษร"),
    name: z
      .string()
      .trim()
      .min(1, "ชื่อสินค้า: กรุณากรอก")
      .max(300, "ชื่อสินค้า: ยาวเกิน 300 ตัวอักษร"),
    description: optionalString("คำอธิบาย", 2000),
    unit: optionalString("หน่วยนับ", 20),
    barcode: optionalString("บาร์โค้ด", 64),
    reorder_point: wholeNumber("จุดสั่งเติม", 0, 1_000_000_000),
    track_lots: flag("ติดตามล็อต"),
    track_expiry: flag("ติดตามวันหมดอายุ"),
    track_serial: flag("ติดตาม Serial"),
    case_uom: optionalString("หน่วยบรรจุ", 10).transform((value) =>
      value?.toUpperCase(),
    ),
    case_label: optionalString("ชื่อหน่วยบรรจุ", 50),
    case_qty: wholeNumber("จำนวนต่อหน่วยบรรจุ", 2, 100000),
  })
  .superRefine((value, ctx) => {
    if (value.track_expiry === true && value.track_lots === false) {
      ctx.addIssue({
        code: "custom",
        message: "ติดตามวันหมดอายุต้องเปิดการติดตามล็อตด้วย",
      });
    }
    const present = [value.case_uom, value.case_label, value.case_qty].filter(
      (item) => item !== undefined,
    ).length;
    if (present !== 0 && present !== 3) {
      ctx.addIssue({
        code: "custom",
        message:
          "หน่วยบรรจุ: ต้องกรอกรหัสหน่วย ชื่อหน่วย และจำนวน ให้ครบทั้ง 3 ช่อง หรือเว้นว่างทั้งหมด",
      });
    }
    if (value.case_uom !== undefined && !/^[A-Z]{1,10}$/.test(value.case_uom)) {
      ctx.addIssue({
        code: "custom",
        message: "หน่วยบรรจุ: ใช้ตัวอักษรอังกฤษ 1-10 ตัว เช่น CS",
      });
    }
  });

function toImportRow(value: z.output<typeof rowSchema>): ImportRow {
  const row: ImportRow = { sku: value.sku, name: value.name };
  for (const key of [
    "description",
    "unit",
    "barcode",
    "reorder_point",
    "track_lots",
    "track_expiry",
    "track_serial",
    "case_uom",
    "case_label",
    "case_qty",
  ] as const) {
    const item = value[key];
    if (item !== undefined) (row as Record<string, unknown>)[key] = item;
  }
  return row;
}

export function parseTable(table: string[][]): ParseOutcome {
  const header = table[0];
  if (!header || header.every((cell) => cell.trim() === "")) {
    return { ok: false, error: "ไม่พบแถวหัวคอลัมน์ในไฟล์" };
  }

  const columns = new Map<FieldKey, number>();
  header.forEach((title, index) => {
    const key = headerToKey(title);
    if (key && !columns.has(key)) columns.set(key, index);
  });

  const headerErrors: string[] = [];
  if (!columns.has("sku")) headerErrors.push("ไม่พบคอลัมน์ รหัสสินค้า (sku)");
  if (!columns.has("name")) headerErrors.push("ไม่พบคอลัมน์ ชื่อสินค้า (name)");
  if (headerErrors.length > 0) return { ok: true, rows: [], headerErrors };

  const dataRows: { row: number; cells: string[] }[] = [];
  for (let index = 1; index < table.length; index++) {
    const cells = table[index] ?? [];
    if (cells.every((cell) => cell.trim() === "")) continue;
    dataRows.push({ row: index + 1, cells });
  }
  if (dataRows.length > MAX_IMPORT_ROWS) {
    return {
      ok: false,
      error: `ไฟล์มีมากกว่า ${MAX_IMPORT_ROWS.toLocaleString("th-TH")} แถว กรุณาแบ่งไฟล์`,
    };
  }

  const firstRowOfSku = new Map<string, number>();
  const rows: ParsedRow[] = dataRows.map(({ row, cells }) => {
    const raw: Record<string, string> = {};
    for (const key of FIELD_KEYS) {
      const index = columns.get(key);
      raw[key] = index === undefined ? "" : (cells[index] ?? "");
    }
    const result = rowSchema.safeParse(raw);
    if (!result.success) {
      return {
        row,
        values: null,
        errors: result.error.issues.map((issue) => issue.message),
      };
    }
    const values = toImportRow(result.data);
    const earlier = firstRowOfSku.get(values.sku);
    if (earlier !== undefined) {
      return {
        row,
        values: null,
        errors: [`รหัสสินค้า: ซ้ำกับแถว ${earlier} ในไฟล์เดียวกัน`],
      };
    }
    firstRowOfSku.set(values.sku, row);
    return { row, values, errors: [] };
  });

  return { ok: true, rows, headerErrors };
}

export async function parseProductFile(
  fileName: string,
  bytes: Uint8Array,
): Promise<ParseOutcome> {
  if (bytes.byteLength === 0) return { ok: false, error: "ไฟล์ว่างเปล่า" };
  if (bytes.byteLength > MAX_FILE_BYTES) {
    return { ok: false, error: "ไฟล์ใหญ่เกิน 5 MB" };
  }

  const lower = fileName.toLowerCase();
  let table: string[][];
  try {
    if (lower.endsWith(".xlsx")) {
      // .xlsx is a zip file: it starts with "PK".
      if (bytes[0] !== 0x50 || bytes[1] !== 0x4b) {
        return { ok: false, error: "ไฟล์ไม่ใช่ Excel (.xlsx) ที่ถูกต้อง" };
      }
      table = await readXlsx(bytes);
    } else if (lower.endsWith(".csv")) {
      table = readCsv(bytes);
    } else {
      return { ok: false, error: "รองรับเฉพาะไฟล์ .xlsx หรือ .csv" };
    }
  } catch {
    return { ok: false, error: "อ่านไฟล์ไม่ได้ ไฟล์อาจเสียหาย" };
  }
  return parseTable(table);
}

// Template with Thai headers and one example row (including a pack size, so the case_* columns
// round-trip).
export async function buildTemplate(): Promise<Buffer> {
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet("สินค้า");
  sheet.columns = TEMPLATE_HEADERS.map(({ title, width }) => ({
    header: title,
    width,
  }));
  sheet.addRow([
    "90010001",
    "อาหารแมวชนิดเม็ด สูตรแซลมอน 400 ก. (ตัวอย่าง)",
    "ตัวอย่างสินค้า ลบแถวนี้ก่อนนำเข้า",
    "EA",
    "8850000900011",
    10,
    "ใช่",
    "ใช่",
    "ไม่",
    "CS",
    "ลัง",
    24,
  ]);
  sheet.getRow(1).font = { bold: true };
  // Material codes are text: keep leading zeros and avoid scientific notation.
  sheet.getColumn(1).numFmt = "@";
  sheet.getColumn(5).numFmt = "@";
  const buffer = await workbook.xlsx.writeBuffer();
  return Buffer.from(buffer);
}
