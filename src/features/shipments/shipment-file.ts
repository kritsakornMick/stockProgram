import ExcelJS from "exceljs";
import { z } from "zod";

import {
  MAX_SHIPMENT_QTY,
  MAX_SHIPMENT_ROWS,
} from "@/features/shipments/schemas";
import { readTableFile } from "@/lib/table-file";

// The shipment list file: one product line per row. Rows with the same reference (เลขอ้างอิง) are one
// shipment with several lines; rows without a reference with the same name, address and activity are
// grouped too (docs/simple-flow-contracts.md, import_shipments). The server parses the file on every
// request and the database validates again: import_shipments is all or nothing.

type FieldKey =
  | "ref"
  | "name"
  | "phone"
  | "address"
  | "postcode"
  | "sku"
  | "qty"
  | "note"
  | "activity";

const ALL_KEYS: readonly FieldKey[] = [
  "ref",
  "name",
  "phone",
  "address",
  "postcode",
  "sku",
  "qty",
  "note",
  "activity",
];

// The Thai columns of the template (docs/simple-flow-contracts.md) and what else a header may say.
const ALIASES: Record<string, FieldKey> = {
  เลขอ้างอิง: "ref",
  เลขที่อ้างอิง: "ref",
  อ้างอิง: "ref",
  ref: "ref",
  reference: "ref",
  ชื่อผู้รับ: "name",
  ผู้รับ: "name",
  ชื่อ: "name",
  name: "name",
  เบอร์โทร: "phone",
  โทร: "phone",
  เบอร์โทรศัพท์: "phone",
  phone: "phone",
  ที่อยู่: "address",
  ที่อยู่จัดส่ง: "address",
  address: "address",
  รหัสไปรษณีย์: "postcode",
  ไปรษณีย์: "postcode",
  zip: "postcode",
  postcode: "postcode",
  รหัสสินค้า: "sku",
  สินค้า: "sku",
  sku: "sku",
  "material code": "sku",
  จำนวน: "qty",
  qty: "qty",
  quantity: "qty",
  หมายเหตุ: "note",
  note: "note",
  กิจกรรม: "activity",
  activity: "activity",
};

export const SHIPMENT_TEMPLATE_COLUMNS: {
  key: FieldKey;
  title: string;
  width: number;
}[] = [
  { key: "ref", title: "เลขอ้างอิง", width: 18 },
  { key: "name", title: "ชื่อผู้รับ", width: 28 },
  { key: "phone", title: "เบอร์โทร", width: 20 },
  { key: "address", title: "ที่อยู่", width: 46 },
  { key: "postcode", title: "รหัสไปรษณีย์", width: 16 },
  { key: "sku", title: "รหัสสินค้า", width: 20 },
  { key: "qty", title: "จำนวน", width: 12 },
  { key: "note", title: "หมายเหตุ", width: 28 },
  { key: "activity", title: "กิจกรรม", width: 28 },
];

const REQUIRED: [FieldKey, string][] = [
  ["name", "ชื่อผู้รับ"],
  ["address", "ที่อยู่"],
  ["sku", "รหัสสินค้า"],
  ["qty", "จำนวน"],
];

function headerToKey(header: string): FieldKey | null {
  const text = header.replace(/^﻿/, "").trim().toLowerCase();
  if (text === "") return null;
  // "ชื่อผู้รับ (name)": the Thai title or the English name in brackets.
  const inParens = /\(([a-z_ ]+)\)\s*$/.exec(text);
  const candidate = inParens?.[1]?.trim().replace(/ /g, "_");
  if (candidate && ALIASES[candidate]) return ALIASES[candidate];
  return ALIASES[text] ?? null;
}

const THAI_DIGITS = "๐๑๒๓๔๕๖๗๘๙";

function arabicDigits(text: string): string {
  return text.replace(/[๐-๙]/g, (digit) => String(THAI_DIGITS.indexOf(digit)));
}

export type QtyParse = { ok: true; qty: number } | { ok: false; error: string };

// A quantity as people type it: "5", "5.0", "1,000", "๕", and a number followed by a unit word
// such as "5 กล่อง" or "5กล่อง" (the unit is ignored: the quantity is in the product's own unit).
// A fraction, a negative number, zero, or text without a number is an error.
export function parseQty(input: string): QtyParse {
  const text = arabicDigits(input).trim();
  if (text === "") return { ok: false, error: "จำนวน: กรุณากรอก" };
  const match =
    /^([0-9]{1,3}(?:,[0-9]{3})+|[0-9]+)(\.0+)?(?:\s*([^0-9\s.,+\-][^0-9]*))?$/.exec(
      text,
    );
  if (!match?.[1]) {
    return { ok: false, error: "จำนวน: ต้องเป็นจำนวนเต็มตั้งแต่ 1" };
  }
  const qty = Number(match[1].replace(/,/g, ""));
  if (!Number.isSafeInteger(qty) || qty < 1 || qty > MAX_SHIPMENT_QTY) {
    return {
      ok: false,
      error: `จำนวน: ต้องอยู่ระหว่าง 1 ถึง ${MAX_SHIPMENT_QTY.toLocaleString("th-TH")}`,
    };
  }
  return { ok: true, qty };
}

export type ShipmentFileLine = {
  ref: string | null;
  name: string;
  phone: string | null;
  address: string;
  postcode: string | null;
  sku: string;
  qty: number;
  note: string | null;
  activity: string | null;
};

export type ParsedShipmentRow = {
  // The row in the file (the header is row 1).
  row: number;
  values: ShipmentFileLine | null;
  errors: string[];
};

export type ShipmentParseOutcome =
  | { ok: false; error: string }
  | { ok: true; rows: ParsedShipmentRow[]; headerErrors: string[] };

const optional = (label: string, max: number) =>
  z
    .string()
    .trim()
    .max(max, `${label}: ยาวเกิน ${max} ตัวอักษร`)
    .transform((value) => (value === "" ? null : value));

const required = (label: string, max: number) =>
  z
    .string()
    .trim()
    .min(1, `${label}: กรุณากรอก`)
    .max(max, `${label}: ยาวเกิน ${max} ตัวอักษร`);

const rowSchema = z.object({
  ref: optional("เลขอ้างอิง", 60),
  name: required("ชื่อผู้รับ", 200),
  phone: optional("เบอร์โทร", 30).refine(
    (value) => value === null || /^[0-9+() .-]{3,30}$/.test(value),
    "เบอร์โทร: ต้องเป็นตัวเลข (อนุญาต + - ( ) และเว้นวรรค)",
  ),
  address: required("ที่อยู่", 500),
  postcode: optional("รหัสไปรษณีย์", 10).refine(
    (value) => value === null || /^[0-9]{5}$/.test(value),
    "รหัสไปรษณีย์: ต้องเป็นตัวเลข 5 หลัก",
  ),
  sku: required("รหัสสินค้า", 64),
  qty: z.string().transform((value, ctx): number => {
    const parsed = parseQty(value);
    if (!parsed.ok) {
      ctx.addIssue({ code: "custom", message: parsed.error });
      return z.NEVER;
    }
    return parsed.qty;
  }),
  note: optional("หมายเหตุ", 500),
  activity: optional("กิจกรรม", 200),
});

// The key that makes rows one shipment: the reference, or (without one) the recipient.
export function shipmentGroupKey(line: ShipmentFileLine): string {
  return line.ref
    ? `ref\u0000${line.ref}`
    : `who\u0000${JSON.stringify([line.name, line.address, line.activity])}`;
}

export function parseShipmentTable(table: string[][]): ShipmentParseOutcome {
  const header = table[0];
  if (!header || header.every((cell) => cell.trim() === "")) {
    return { ok: false, error: "ไม่พบแถวหัวคอลัมน์ในไฟล์" };
  }

  const columns = new Map<FieldKey, number>();
  header.forEach((title, index) => {
    const key = headerToKey(title);
    if (key && !columns.has(key)) columns.set(key, index);
  });
  const headerErrors = REQUIRED.filter(([key]) => !columns.has(key)).map(
    ([, title]) => `ไม่พบคอลัมน์ ${title}`,
  );
  if (headerErrors.length > 0) return { ok: true, rows: [], headerErrors };

  const dataRows: { row: number; cells: string[] }[] = [];
  for (let index = 1; index < table.length; index++) {
    const cells = table[index] ?? [];
    if (cells.every((cell) => cell.trim() === "")) continue;
    dataRows.push({ row: index + 1, cells });
  }
  if (dataRows.length > MAX_SHIPMENT_ROWS) {
    return {
      ok: false,
      error: `ไฟล์มีมากกว่า ${MAX_SHIPMENT_ROWS.toLocaleString("th-TH")} แถว กรุณาแบ่งไฟล์`,
    };
  }

  const rows: ParsedShipmentRow[] = dataRows.map(({ row, cells }) => {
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
    return { row, values: result.data, errors: [] };
  });

  // Rows of one reference must describe the same recipient.
  const firstOfRef = new Map<string, ParsedShipmentRow>();
  for (const item of rows) {
    const line = item.values;
    if (!line || !line.ref) continue;
    const first = firstOfRef.get(line.ref);
    if (!first || !first.values) {
      firstOfRef.set(line.ref, item);
      continue;
    }
    const a = first.values;
    if (a.activity !== line.activity) {
      item.errors.push(
        `กิจกรรมไม่ตรงกับแถว ${first.row} ของเลขอ้างอิง ${line.ref} เดียวกัน`,
      );
    }
    if (
      a.name !== line.name ||
      a.address !== line.address ||
      a.phone !== line.phone ||
      a.postcode !== line.postcode
    ) {
      item.errors.push(
        `ข้อมูลผู้รับไม่ตรงกับแถว ${first.row} ของเลขอ้างอิง ${line.ref} เดียวกัน`,
      );
    }
  }
  return { ok: true, rows, headerErrors };
}

export async function parseShipmentFile(
  fileName: string,
  bytes: Uint8Array,
): Promise<ShipmentParseOutcome> {
  const file = await readTableFile(fileName, bytes);
  if (!file.ok) return file;
  return parseShipmentTable(file.table);
}

// The number of shipments the valid rows make.
export function countShipments(rows: ParsedShipmentRow[]): number {
  return new Set(
    rows.flatMap((item) =>
      item.values ? [shipmentGroupKey(item.values)] : [],
    ),
  ).size;
}

// The p_rows of import_shipments and the file row of each of them. "row N" in a database error is
// the position N (from 1) in this list; fileRowOfPosition turns it into the row of the file.
export function toImportRows(rows: ParsedShipmentRow[]): {
  payload: Record<string, string | number>[];
  fileRows: number[];
} {
  const payload: Record<string, string | number>[] = [];
  const fileRows: number[] = [];
  for (const item of rows) {
    const line = item.values;
    if (!line) continue;
    payload.push({
      ...(line.ref ? { ref: line.ref } : {}),
      name: line.name,
      address: line.address,
      ...(line.phone ? { phone: line.phone } : {}),
      ...(line.postcode ? { postcode: line.postcode } : {}),
      sku: line.sku,
      qty: line.qty,
      ...(line.note ? { note: line.note } : {}),
      ...(line.activity ? { activity: line.activity } : {}),
    });
    fileRows.push(item.row);
  }
  return { payload, fileRows };
}

// "row 3: 90010001 needs 6, in stock 5" -> "แถว 7 ในไฟล์: 90010001 needs 6, in stock 5". The text after
// the position is the database's own; only the position is changed to the row people see in Excel.
export function mapDatabaseRows(detail: string, fileRows: number[]): string {
  return detail.replace(/\brow (\d+)\b/g, (whole, position: string) => {
    const fileRow = fileRows[Number(position) - 1];
    return fileRow === undefined ? whole : `แถว ${fileRow} ในไฟล์`;
  });
}

export async function buildShipmentTemplate(): Promise<Buffer> {
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet("รายการส่ง");
  sheet.columns = SHIPMENT_TEMPLATE_COLUMNS.map(({ title, width }) => ({
    header: title,
    width,
  }));
  const example: Record<FieldKey, string | number> = {
    ref: "R-1001",
    name: "สมหญิง ตัวอย่าง",
    phone: "0812345678",
    address: "99/9 ถนนตัวอย่าง แขวงตัวอย่าง เขตตัวอย่าง กรุงเทพฯ",
    postcode: "10110",
    sku: "90010001",
    qty: 2,
    note: "",
    activity: "กิจกรรมทดสอบ",
  };
  sheet.addRow(SHIPMENT_TEMPLATE_COLUMNS.map((column) => example[column.key]));
  sheet.getRow(1).font = { bold: true };
  SHIPMENT_TEMPLATE_COLUMNS.forEach((column, index) => {
    // Codes, phone numbers and postcodes are text: keep leading zeros.
    if (column.key !== "qty") sheet.getColumn(index + 1).numFmt = "@";
  });
  const buffer = await workbook.xlsx.writeBuffer();
  return Buffer.from(buffer);
}
