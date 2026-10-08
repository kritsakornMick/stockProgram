import ExcelJS from "exceljs";
import { z } from "zod";

import { COST_PATTERN } from "@/lib/money";
import { readTableFile } from "@/lib/table-file";
import { parseYmd } from "@/lib/report-dates";

// Files with one product line per row: the expected list of a receipt ("kind" expected) and the
// opening-stock import ("kind" import, which adds a location column). Same pattern as the product
// import: the server parses the file on every request and the database validates again.

export const MAX_LINE_ROWS = 5000;
export const MAX_EXPECTED_ROWS = 2000;

export type LineKind = "expected" | "import";

export type FileLine = {
  sku: string;
  qty: number;
  uom: string | null;
  lotNo: string | null;
  expiryDate: string | null;
  locationCode: string | null;
  // THB per costUom (the base unit when null), as typed in the file; null = no cost in the file.
  unitCost: string | null;
  costUom: string | null;
};

export type ParsedLine = {
  // Row number in the file (the header is row 1).
  row: number;
  values: FileLine | null;
  errors: string[];
};

export type LineParseOutcome =
  | { ok: false; error: string }
  | { ok: true; rows: ParsedLine[]; headerErrors: string[] };

type FieldKey =
  | "sku"
  | "qty"
  | "uom"
  | "lot_no"
  | "expiry_date"
  | "location_code"
  | "unit_cost"
  | "cost_uom";

const ALIASES: Record<string, FieldKey> = {
  "material code": "sku",
  materialcode: "sku",
  รหัสสินค้า: "sku",
  รหัสวัสดุ: "sku",
  จำนวน: "qty",
  "qty in ea": "qty",
  หน่วย: "uom",
  หน่วยบรรจุ: "uom",
  ล็อต: "lot_no",
  เลขล็อต: "lot_no",
  lot: "lot_no",
  bbd: "expiry_date",
  วันหมดอายุ: "expiry_date",
  "bbd / วันหมดอายุ": "expiry_date",
  ตำแหน่ง: "location_code",
  location: "location_code",
  ต้นทุน: "unit_cost",
  ต้นทุนต่อหน่วย: "unit_cost",
  "unit cost": "unit_cost",
  cost: "unit_cost",
  หน่วยของต้นทุน: "cost_uom",
  หน่วยต้นทุน: "cost_uom",
};

const ALL_KEYS: readonly FieldKey[] = [
  "sku",
  "qty",
  "uom",
  "lot_no",
  "expiry_date",
  "location_code",
  "unit_cost",
  "cost_uom",
];

export const TEMPLATE_COLUMNS: {
  key: FieldKey;
  title: string;
  width: number;
  kinds: LineKind[];
}[] = [
  {
    key: "sku",
    title: "รหัสสินค้า (sku)",
    width: 20,
    kinds: ["expected", "import"],
  },
  {
    key: "qty",
    title: "จำนวน (qty)",
    width: 14,
    kinds: ["expected", "import"],
  },
  {
    key: "uom",
    title: "หน่วย (uom)",
    width: 12,
    kinds: ["expected", "import"],
  },
  {
    key: "lot_no",
    title: "เลขล็อต (lot_no)",
    width: 20,
    kinds: ["expected", "import"],
  },
  {
    key: "expiry_date",
    title: "BBD (expiry_date)",
    width: 20,
    kinds: ["expected", "import"],
  },
  {
    key: "location_code",
    title: "ตำแหน่ง (location_code)",
    width: 24,
    kinds: ["import"],
  },
  {
    key: "unit_cost",
    title: "ต้นทุนต่อหน่วย (unit_cost)",
    width: 24,
    kinds: ["expected", "import"],
  },
  {
    key: "cost_uom",
    title: "หน่วยของต้นทุน (cost_uom)",
    width: 24,
    kinds: ["expected", "import"],
  },
];

function headerToKey(header: string): FieldKey | null {
  const text = header.trim().toLowerCase();
  if (text === "") return null;
  const inParens = /\(([a-z_ ]+)\)\s*$/.exec(text);
  const candidate = inParens?.[1]?.trim().replace(/ /g, "_");
  if (candidate && (ALL_KEYS as readonly string[]).includes(candidate)) {
    return candidate as FieldKey;
  }
  if ((ALL_KEYS as readonly string[]).includes(text)) return text as FieldKey;
  return ALIASES[text] ?? null;
}

// Accepts 2026-10-31 and 31/10/2026 (a Buddhist-era year such as 2569 is converted).
export function normalizeDate(value: string): string | null {
  const text = value.trim();
  if (text === "") return null;
  if (parseYmd(text)) return text;
  const match = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/.exec(text);
  if (!match) return null;
  let year = Number(match[3]);
  if (year > 2400) year -= 543;
  const iso = `${String(year).padStart(4, "0")}-${match[2]?.padStart(2, "0")}-${match[1]?.padStart(2, "0")}`;
  return parseYmd(iso) ? iso : null;
}

const optionalText = (label: string, max: number) =>
  z
    .string()
    .trim()
    .max(max, `${label}: ยาวเกิน ${max} ตัวอักษร`)
    .transform((value) => (value === "" ? null : value));

const rowSchema = z.object({
  sku: z
    .string()
    .trim()
    .min(1, "รหัสสินค้า: กรุณากรอก")
    .max(64, "รหัสสินค้า: ยาวเกิน 64 ตัวอักษร"),
  qty: z
    .string()
    .trim()
    .transform((value, ctx): number => {
      if (!/^[0-9]{1,9}(\.0+)?$/.test(value)) {
        ctx.addIssue({
          code: "custom",
          message: "จำนวน: ต้องเป็นจำนวนเต็มตั้งแต่ 1",
        });
        return z.NEVER;
      }
      const number = Number(value);
      if (number < 1 || number > 1_000_000) {
        ctx.addIssue({
          code: "custom",
          message: "จำนวน: ต้องอยู่ระหว่าง 1 ถึง 1,000,000",
        });
        return z.NEVER;
      }
      return number;
    }),
  uom: optionalText("หน่วย", 10).transform(
    (value) => value?.toUpperCase() ?? null,
  ),
  lot_no: optionalText("เลขล็อต", 64),
  expiry_date: z
    .string()
    .trim()
    .transform((value, ctx): string | null => {
      if (value === "") return null;
      const normalized = normalizeDate(value);
      if (!normalized) {
        ctx.addIssue({
          code: "custom",
          message: "BBD: ใช้รูปแบบ ปปปป-ดด-วว เช่น 2027-06-30",
        });
        return z.NEVER;
      }
      return normalized;
    }),
  location_code: optionalText("ตำแหน่ง", 30).transform(
    (value) => value?.toUpperCase() ?? null,
  ),
  // A cost is optional: a blank cell means no cost (the standard cost applies).
  unit_cost: z
    .string()
    .trim()
    .transform((value, ctx): string | null => {
      if (value === "") return null;
      if (!COST_PATTERN.test(value)) {
        ctx.addIssue({
          code: "custom",
          message:
            "ต้นทุนต่อหน่วย: ต้องเป็นตัวเลข 0 ขึ้นไป ทศนิยมไม่เกิน 4 ตำแหน่ง",
        });
        return z.NEVER;
      }
      return value;
    }),
  cost_uom: optionalText("หน่วยของต้นทุน", 10).transform(
    (value) => value?.toUpperCase() ?? null,
  ),
});

export function parseLineTable(
  table: string[][],
  kind: LineKind,
): LineParseOutcome {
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
  if (!columns.has("qty")) headerErrors.push("ไม่พบคอลัมน์ จำนวน (qty)");
  if (headerErrors.length > 0) return { ok: true, rows: [], headerErrors };

  const max = kind === "expected" ? MAX_EXPECTED_ROWS : MAX_LINE_ROWS;
  const dataRows: { row: number; cells: string[] }[] = [];
  for (let index = 1; index < table.length; index++) {
    const cells = table[index] ?? [];
    if (cells.every((cell) => cell.trim() === "")) continue;
    dataRows.push({ row: index + 1, cells });
  }
  if (dataRows.length > max) {
    return {
      ok: false,
      error: `ไฟล์มีมากกว่า ${max.toLocaleString("th-TH")} แถว กรุณาแบ่งไฟล์`,
    };
  }

  const seen = new Map<string, number>();
  const rows: ParsedLine[] = dataRows.map(({ row, cells }) => {
    const raw: Record<string, string> = {};
    for (const key of ALL_KEYS) {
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
    const value = result.data;
    const line: FileLine = {
      sku: value.sku,
      qty: value.qty,
      uom: value.uom,
      lotNo: value.lot_no,
      expiryDate: value.expiry_date,
      locationCode: kind === "import" ? value.location_code : null,
      unitCost: value.unit_cost,
      costUom: value.unit_cost === null ? null : value.cost_uom,
    };
    // The expected list holds one line per product and lot.
    if (kind === "expected") {
      const key = `${line.sku}\u0000${line.lotNo ?? ""}`;
      const earlier = seen.get(key);
      if (earlier !== undefined) {
        return {
          row,
          values: null,
          errors: [`รหัสสินค้าและล็อตนี้ซ้ำกับแถว ${earlier} ในไฟล์เดียวกัน`],
        };
      }
      seen.set(key, row);
    }
    return { row, values: line, errors: [] };
  });

  return { ok: true, rows, headerErrors };
}

export async function parseLineFile(
  fileName: string,
  bytes: Uint8Array,
  kind: LineKind,
): Promise<LineParseOutcome> {
  const file = await readTableFile(fileName, bytes);
  if (!file.ok) return file;
  return parseLineTable(file.table, kind);
}

export async function buildLineTemplate(kind: LineKind): Promise<Buffer> {
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet(
    kind === "expected" ? "รายการตาม Invoice" : "สต็อกตั้งต้น",
  );
  const columns = TEMPLATE_COLUMNS.filter((column) =>
    column.kinds.includes(kind),
  );
  sheet.columns = columns.map(({ title, width }) => ({ header: title, width }));
  const example: Record<FieldKey, string | number> = {
    sku: "90010001",
    qty: 2,
    uom: "CS",
    lot_no: "SMP-2026-10",
    expiry_date: "2027-10-31",
    location_code: "RECEIVING",
    unit_cost: 480,
    cost_uom: "CS",
  };
  sheet.addRow(columns.map((column) => example[column.key]));
  sheet.getRow(1).font = { bold: true };
  columns.forEach((column, index) => {
    // Codes are text: keep leading zeros and avoid scientific notation.
    if (column.key !== "qty" && column.key !== "unit_cost") {
      sheet.getColumn(index + 1).numFmt = "@";
    }
  });
  const buffer = await workbook.xlsx.writeBuffer();
  return Buffer.from(buffer);
}
