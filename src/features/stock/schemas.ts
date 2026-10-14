import { z } from "zod";

import { COST_PATTERN, PRICE_PATTERN } from "@/lib/money";
import { parseYmd } from "@/lib/report-dates";
import { optionalText, uuid } from "@/lib/zod-helpers";

// Input schemas for the stock server actions. They run on the server for every call (the browser
// is never trusted), and the forms reuse them for field-level messages. A quantity is always a
// whole number from 1 to 1,000,000 (docs/phase-2 A2).

export const MAX_QTY = 1_000_000;

export const dateString = z
  .string()
  .trim()
  .refine((value) => parseYmd(value) !== null, "วันที่ไม่ถูกต้อง");

// A date typed into a form: empty means "not provided".
export const optionalDate = z
  .string()
  .trim()
  .optional()
  .transform((value) => (value ? value : null))
  .pipe(dateString.nullable());

export const quantity = z
  .number({ error: "กรุณากรอกจำนวน" })
  .int("จำนวนต้องเป็นจำนวนเต็ม")
  .min(1, "จำนวนต้องมากกว่า 0")
  .max(MAX_QTY, "จำนวนมากเกินไป");

const uomCode = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^[A-Z]{1,10}$/, "หน่วยไม่ถูกต้อง")
  .nullable()
  .optional()
  .transform((value) => value ?? null);

const nullableText = (max: number, label: string) =>
  z
    .string()
    .trim()
    .max(max, `${label} ต้องไม่เกิน ${max} ตัวอักษร`)
    .nullable()
    .optional()
    .transform((value) => (value ? value : null));

// A cost typed in a form (THB per unit, up to 4 decimals). Empty means "not given": the
// standard cost, or no cost, applies. Kept as text so no float ever touches money.
export const costText = z
  .string()
  .trim()
  .regex(COST_PATTERN, "ต้นทุนต้องเป็นตัวเลข ทศนิยมไม่เกิน 4 ตำแหน่ง")
  .nullable()
  .optional()
  .transform((value) => value ?? null);

// A selling price typed in a form (THB per unit, up to 2 decimals; 0 = free goods). Empty means
// "not given": the product's selling price applies.
export const priceText = z
  .string()
  .trim()
  .regex(PRICE_PATTERN, "ราคาต้องเป็นตัวเลข ทศนิยมไม่เกิน 2 ตำแหน่ง")
  .nullable()
  .optional()
  .transform((value) => value ?? null);

const nullableDate = dateString
  .nullable()
  .optional()
  .transform((value) => value ?? null);

const serialList = z
  .array(z.string().trim().min(1).max(100))
  .max(1000, "Serial มากเกินไปในครั้งเดียว (สูงสุด 1,000)")
  .optional()
  .transform((value) => (value && value.length > 0 ? value : null));

export const idempotencyKey = uuid;

// ---- receiving ------------------------------------------------------------------------------

export const createReceiptSchema = z.object({
  customerId: uuid,
  warehouseId: uuid,
  supplierInvoiceNo: optionalText(100, "เลขที่ Invoice"),
  activityRef: optionalText(200, "กิจกรรม/แคมเปญ"),
  receivedDate: optionalDate,
  note: optionalText(1000, "หมายเหตุ"),
  idempotencyKey,
});

export const expectedLineSchema = z.object({
  sku: z.string().trim().min(1, "กรุณากรอกรหัสสินค้า").max(64),
  qty: quantity,
  uom: uomCode,
  lotNo: nullableText(64, "เลขล็อต"),
  expiryDate: nullableDate,
  unitCost: costText,
  costUom: uomCode,
});

export type ExpectedLine = z.infer<typeof expectedLineSchema>;

export const saveExpectedSchema = z.object({
  receiptId: uuid,
  lines: z.array(expectedLineSchema).max(2000, "มากกว่า 2,000 รายการ"),
  idempotencyKey,
});

export const receiveSchema = z.object({
  receiptId: uuid,
  productId: uuid,
  locationId: uuid,
  qty: quantity,
  uom: uomCode,
  lotNo: nullableText(64, "เลขล็อต"),
  expiryDate: nullableDate,
  note: nullableText(500, "หมายเหตุ"),
  serials: serialList,
  generateSerials: z.boolean().optional().default(false),
  unitCost: costText,
  costUom: uomCode,
  idempotencyKey,
});

export const closeReceiptSchema = z.object({
  receiptId: uuid,
  discrepancyNote: nullableText(1000, "หมายเหตุ"),
  idempotencyKey,
});

// ---- issuing --------------------------------------------------------------------------------

export const createIssueSchema = z.object({
  customerId: uuid,
  warehouseId: uuid,
  deliveryDocNo: optionalText(100, "เลขที่เอกสารการส่ง"),
  activityRef: optionalText(200, "กิจกรรม/แคมเปญ"),
  shipTo: optionalText(200, "ปลายทาง"),
  deliveredDate: optionalDate,
  note: optionalText(1000, "หมายเหตุ"),
  idempotencyKey,
});

export const suggestFefoSchema = z.object({
  issueId: uuid,
  productId: uuid,
  qtyEa: quantity,
});

export const allocationSchema = z.object({
  locationId: uuid,
  lotId: uuid.nullable(),
  qty: quantity,
});

export const issueSchema = z.object({
  issueId: uuid,
  productId: uuid,
  qty: quantity,
  uom: uomCode,
  allocations: z.array(allocationSchema).min(1).max(200).nullable().optional(),
  overrideReason: nullableText(500, "เหตุผล"),
  serials: serialList,
  unitPrice: priceText,
  priceUom: uomCode,
  idempotencyKey,
});

export const closeIssueSchema = z.object({
  issueId: uuid,
  deliveredDate: nullableDate,
  deliveryDocNo: nullableText(100, "เลขที่เอกสารการส่ง"),
  idempotencyKey,
});

// ---- move and adjust ------------------------------------------------------------------------

export const transferSchema = z.object({
  productId: uuid,
  lotId: uuid
    .nullable()
    .optional()
    .transform((value) => value ?? null),
  fromLocationId: uuid,
  toLocationId: uuid,
  qty: quantity,
  serials: serialList,
  idempotencyKey,
});

export const REASON_CODES = [
  "count_mismatch",
  "damaged",
  "lost",
  "found",
  "returned",
  "other",
] as const;
export type ReasonCode = (typeof REASON_CODES)[number];

export const REASON_LABELS: Record<ReasonCode, string> = {
  count_mismatch: "นับแล้วไม่ตรง",
  damaged: "ชำรุดเสียหาย",
  lost: "สูญหาย",
  found: "พบเพิ่ม",
  returned: "รับคืน",
  other: "อื่นๆ (ต้องใส่หมายเหตุ)",
};

export const adjustSchema = z.object({
  productId: uuid,
  locationId: uuid,
  lotId: uuid
    .nullable()
    .optional()
    .transform((value) => value ?? null),
  qtyChange: z
    .number({ error: "กรุณากรอกจำนวน" })
    .int("จำนวนต้องเป็นจำนวนเต็ม")
    .refine((value) => value !== 0, "จำนวนต้องไม่เป็น 0")
    .refine((value) => Math.abs(value) <= MAX_QTY, "จำนวนมากเกินไป"),
  reasonCode: z.enum(REASON_CODES, { error: "กรุณาเลือกเหตุผล" }),
  reasonNote: nullableText(500, "หมายเหตุ"),
  serials: serialList,
  idempotencyKey,
});

// ---- lookups --------------------------------------------------------------------------------

export const lookupProductSchema = z.object({
  code: z.string().trim().min(1).max(100),
  customerId: uuid
    .nullable()
    .optional()
    .transform((value) => value ?? null),
});

export const lookupLocationSchema = z.object({
  code: z.string().trim().min(1).max(100),
  warehouseId: uuid
    .nullable()
    .optional()
    .transform((value) => value ?? null),
});

export const stockAtSchema = z.object({
  productId: uuid,
  locationId: uuid
    .nullable()
    .optional()
    .transform((value) => value ?? null),
  warehouseId: uuid
    .nullable()
    .optional()
    .transform((value) => value ?? null),
});

// ---- report / export parameters -------------------------------------------------------------

export const clientReportParamsSchema = z.object({
  customerId: uuid,
  from: dateString,
  to: dateString,
  activity: z
    .string()
    .trim()
    .max(200)
    .optional()
    .transform((value) => (value ? value : null)),
  kind: z.enum(["all", "receive", "issue"]).default("all"),
});

export const clientStockParamsSchema = z.object({
  customerId: uuid,
  asOf: dateString.optional(),
});

const movementTypes = [
  "receive",
  "issue",
  "adjust",
  "transfer_out",
  "transfer_in",
  "pick",
  "unpick",
  "return",
  "count",
  "import",
] as const;

export const movementTypeSchema = z.enum(movementTypes);

export const movementsParamsSchema = z.object({
  from: dateString,
  to: dateString,
  customerId: uuid
    .nullable()
    .optional()
    .transform((value) => value ?? null),
  warehouseId: uuid
    .nullable()
    .optional()
    .transform((value) => value ?? null),
  types: z.array(movementTypeSchema).optional(),
  actorId: uuid
    .nullable()
    .optional()
    .transform((value) => value ?? null),
});

export const stockCardParamsSchema = z.object({
  productId: uuid,
  from: dateString,
  to: dateString,
  warehouseId: uuid
    .nullable()
    .optional()
    .transform((value) => value ?? null),
  lotId: uuid
    .nullable()
    .optional()
    .transform((value) => value ?? null),
});

export const stockExportParamsSchema = z.object({
  customerId: uuid
    .nullable()
    .optional()
    .transform((value) => value ?? null),
  warehouseId: uuid
    .nullable()
    .optional()
    .transform((value) => value ?? null),
  kind: z
    .enum(["storage", "receiving", "damaged", "shipping"])
    .nullable()
    .optional()
    .transform((value) => value ?? null),
  q: z
    .string()
    .trim()
    .max(100)
    .optional()
    .transform((value) => (value ? value : null)),
  withinDays: z
    .number()
    .int()
    .min(0)
    .max(3650)
    .nullable()
    .optional()
    .transform((value) => value ?? null),
});
