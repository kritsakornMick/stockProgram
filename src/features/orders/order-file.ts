import ExcelJS from "exceljs";
import { z } from "zod";

import { PRICE_PATTERN } from "@/lib/money";
import { readTableFile } from "@/lib/table-file";

// Order import files: one order line per row; rows with the same order number make one order.
// Same pattern as the other imports: the server parses the file on every request and the database
// validates again (import_orders is all or nothing).

export const MAX_ORDER_ROWS = 10_000;
export const MAX_ORDER_FILE_ORDERS = 2_000;

type FieldKey =
  | "order_no"
  | "recipient_name"
  | "recipient_phone"
  | "recipient_address"
  | "recipient_postcode"
  | "sku"
  | "qty"
  | "uom"
  | "unit_price"
  | "note";

const ALL_KEYS: readonly FieldKey[] = [
  "order_no",
  "recipient_name",
  "recipient_phone",
  "recipient_address",
  "recipient_postcode",
  "sku",
  "qty",
  "uom",
  "unit_price",
  "note",
];

const ALIASES: Record<string, FieldKey> = {
  "order no": "order_no",
  เลขที่ออเดอร์: "order_no",
  เลขออเดอร์: "order_no",
  ชื่อผู้รับ: "recipient_name",
  ผู้รับ: "recipient_name",
  เบอร์โทร: "recipient_phone",
  โทร: "recipient_phone",
  ที่อยู่: "recipient_address",
  ที่อยู่จัดส่ง: "recipient_address",
  รหัสไปรษณีย์: "recipient_postcode",
  zip: "recipient_postcode",
  postcode: "recipient_postcode",
  รหัสสินค้า: "sku",
  "material code": "sku",
  จำนวน: "qty",
  หน่วย: "uom",
  ราคา: "unit_price",
  ราคาต่อชิ้น: "unit_price",
  หมายเหตุ: "note",
};

export const ORDER_TEMPLATE_COLUMNS: {
  key: FieldKey;
  title: string;
  width: number;
}[] = [
  { key: "order_no", title: "เลขที่ออเดอร์ (order_no)", width: 24 },
  { key: "recipient_name", title: "ชื่อผู้รับ (recipient_name)", width: 28 },
  { key: "recipient_phone", title: "เบอร์โทร (recipient_phone)", width: 22 },
  {
    key: "recipient_address",
    title: "ที่อยู่ (recipient_address)",
    width: 44,
  },
  {
    key: "recipient_postcode",
    title: "รหัสไปรษณีย์ (recipient_postcode)",
    width: 24,
  },
  { key: "sku", title: "รหัสสินค้า (sku)", width: 20 },
  { key: "qty", title: "จำนวน (qty)", width: 14 },
  { key: "uom", title: "หน่วย (uom)", width: 12 },
  { key: "unit_price", title: "ราคาต่อชิ้น (unit_price)", width: 22 },
  { key: "note", title: "หมายเหตุ (note)", width: 28 },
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

export type OrderFileLine = {
  orderNo: string;
  recipientName: string;
  recipientPhone: string | null;
  recipientAddress: string;
  recipientPostcode: string | null;
  sku: string;
  qty: number;
  uom: string | null;
  unitPrice: string | null;
  note: string | null;
};

export type ParsedOrderLine = {
  // Row number in the file (the header is row 1).
  row: number;
  values: OrderFileLine | null;
  errors: string[];
};

export type OrderParseOutcome =
  | { ok: false; error: string }
  | { ok: true; rows: ParsedOrderLine[]; headerErrors: string[] };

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
  order_no: required("เลขที่ออเดอร์", 100),
  recipient_name: required("ชื่อผู้รับ", 200),
  recipient_phone: optional("เบอร์โทร", 30).refine(
    (value) => value === null || /^[0-9+() .-]{3,30}$/.test(value),
    "เบอร์โทร: ต้องเป็นตัวเลข (อนุญาต + - ( ) และเว้นวรรค)",
  ),
  recipient_address: required("ที่อยู่", 500),
  recipient_postcode: optional("รหัสไปรษณีย์", 5).refine(
    (value) => value === null || /^[0-9]{5}$/.test(value),
    "รหัสไปรษณีย์: ต้องเป็นตัวเลข 5 หลัก",
  ),
  sku: required("รหัสสินค้า", 64),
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
      if (number < 1 || number > 100_000) {
        ctx.addIssue({
          code: "custom",
          message: "จำนวน: ต้องอยู่ระหว่าง 1 ถึง 100,000",
        });
        return z.NEVER;
      }
      return number;
    }),
  uom: optional("หน่วย", 10).transform((value) => value?.toUpperCase() ?? null),
  unit_price: z
    .string()
    .trim()
    .transform((value, ctx): string | null => {
      if (value === "") return null;
      if (!PRICE_PATTERN.test(value)) {
        ctx.addIssue({
          code: "custom",
          message: "ราคา: ต้องเป็นตัวเลข 0 ขึ้นไป ทศนิยมไม่เกิน 2 ตำแหน่ง",
        });
        return z.NEVER;
      }
      return value;
    }),
  note: optional("หมายเหตุ", 1000),
});

export function parseOrderTable(table: string[][]): OrderParseOutcome {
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
  const need: [FieldKey, string][] = [
    ["order_no", "เลขที่ออเดอร์ (order_no)"],
    ["recipient_name", "ชื่อผู้รับ (recipient_name)"],
    ["recipient_address", "ที่อยู่ (recipient_address)"],
    ["sku", "รหัสสินค้า (sku)"],
    ["qty", "จำนวน (qty)"],
  ];
  for (const [key, title] of need) {
    if (!columns.has(key)) headerErrors.push(`ไม่พบคอลัมน์ ${title}`);
  }
  if (headerErrors.length > 0) return { ok: true, rows: [], headerErrors };

  const dataRows: { row: number; cells: string[] }[] = [];
  for (let index = 1; index < table.length; index++) {
    const cells = table[index] ?? [];
    if (cells.every((cell) => cell.trim() === "")) continue;
    dataRows.push({ row: index + 1, cells });
  }
  if (dataRows.length > MAX_ORDER_ROWS) {
    return {
      ok: false,
      error: `ไฟล์มีมากกว่า ${MAX_ORDER_ROWS.toLocaleString("th-TH")} แถว กรุณาแบ่งไฟล์`,
    };
  }

  const rows: ParsedOrderLine[] = dataRows.map(({ row, cells }) => {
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
    return {
      row,
      values: {
        orderNo: value.order_no,
        recipientName: value.recipient_name,
        recipientPhone: value.recipient_phone,
        recipientAddress: value.recipient_address,
        recipientPostcode: value.recipient_postcode,
        sku: value.sku,
        qty: value.qty,
        uom: value.uom,
        unitPrice: value.unit_price,
        note: value.note,
      },
      errors: [],
    };
  });

  // Rows of one order must describe the same recipient, and a product appears once per order.
  const firstOfOrder = new Map<string, ParsedOrderLine>();
  const skuSeen = new Map<string, number>();
  for (const row of rows) {
    if (!row.values) continue;
    const first = firstOfOrder.get(row.values.orderNo);
    if (!first) {
      firstOfOrder.set(row.values.orderNo, row);
    } else if (first.values) {
      const a = first.values;
      const b = row.values;
      if (
        a.recipientName !== b.recipientName ||
        a.recipientAddress !== b.recipientAddress ||
        a.recipientPhone !== b.recipientPhone ||
        a.recipientPostcode !== b.recipientPostcode ||
        a.note !== b.note
      ) {
        row.errors.push(
          `ข้อมูลผู้รับไม่ตรงกับแถว ${first.row} ของออเดอร์ ${b.orderNo} เดียวกัน`,
        );
      }
    }
    const key = `${row.values.orderNo}\u0000${row.values.sku}`;
    const earlier = skuSeen.get(key);
    if (earlier !== undefined) {
      row.errors.push(
        `รหัสสินค้านี้ซ้ำในออเดอร์ ${row.values.orderNo} (ซ้ำกับแถว ${earlier})`,
      );
    } else {
      skuSeen.set(key, row.row);
    }
  }
  if (firstOfOrder.size > MAX_ORDER_FILE_ORDERS) {
    return {
      ok: false,
      error: `ไฟล์มีมากกว่า ${MAX_ORDER_FILE_ORDERS.toLocaleString("th-TH")} ออเดอร์ กรุณาแบ่งไฟล์`,
    };
  }
  return { ok: true, rows, headerErrors };
}

export async function parseOrderFile(
  fileName: string,
  bytes: Uint8Array,
): Promise<OrderParseOutcome> {
  const file = await readTableFile(fileName, bytes);
  if (!file.ok) return file;
  return parseOrderTable(file.table);
}

export async function buildOrderTemplate(): Promise<Buffer> {
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet("ออเดอร์");
  sheet.columns = ORDER_TEMPLATE_COLUMNS.map(({ title, width }) => ({
    header: title,
    width,
  }));
  const example: Record<FieldKey, string | number> = {
    order_no: "SO-1001",
    recipient_name: "สมหญิง ตัวอย่าง",
    recipient_phone: "0812345678",
    recipient_address: "99/9 ถนนตัวอย่าง แขวงตัวอย่าง เขตตัวอย่าง กรุงเทพฯ",
    recipient_postcode: "10110",
    sku: "90010001",
    qty: 2,
    uom: "",
    unit_price: "",
    note: "",
  };
  sheet.addRow(ORDER_TEMPLATE_COLUMNS.map((column) => example[column.key]));
  sheet.getRow(1).font = { bold: true };
  ORDER_TEMPLATE_COLUMNS.forEach((column, index) => {
    // Codes, phone numbers and postcodes are text: keep leading zeros.
    if (column.key !== "qty" && column.key !== "unit_price") {
      sheet.getColumn(index + 1).numFmt = "@";
    }
  });
  const buffer = await workbook.xlsx.writeBuffer();
  return Buffer.from(buffer);
}
