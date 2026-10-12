import { z } from "zod";

import { ACTIVITIES, RATE_PATTERN } from "@/lib/billing";
import { uuid } from "@/lib/zod-helpers";

// Input schemas of the billing server actions. They run on the server for every call: the browser
// is never trusted for ids, amounts or totals. Amounts are decimal text (never JavaScript floats)
// and the database re-checks every value.

const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;

export const monthSchema = z
  .string()
  .trim()
  .regex(MONTH, "เลือกเดือนให้ถูกต้อง")
  .transform((value) => `${value}-01`);

export const generateDraftSchema = z.object({
  customerId: uuid,
  month: monthSchema,
  idempotencyKey: uuid,
});

export const generateAllSchema = z.object({
  month: monthSchema,
  idempotencyKey: uuid,
});

export const invoiceIdSchema = z.object({
  invoiceId: uuid,
  idempotencyKey: uuid,
});

export const voidInvoiceSchema = z.object({
  invoiceId: uuid,
  reason: z
    .string({ error: "กรุณาใส่เหตุผล" })
    .trim()
    .min(5, "เหตุผลต้องมีอย่างน้อย 5 ตัวอักษร")
    .max(500, "เหตุผลต้องไม่เกิน 500 ตัวอักษร"),
  idempotencyKey: uuid,
});

const SIGNED_DECIMAL = /^-?[0-9]{1,8}(\.[0-9]{1,4})?$/;
const QUANTITY = /^[0-9]{1,8}(\.[0-9]{1,2})?$/;

export const adjustmentSchema = z.object({
  invoiceId: uuid,
  description: z
    .string({ error: "กรุณากรอกรายการ" })
    .trim()
    .min(1, "กรุณากรอกรายการ")
    .max(200, "รายการต้องไม่เกิน 200 ตัวอักษร"),
  quantity: z
    .string({ error: "กรุณากรอกจำนวน" })
    .trim()
    .regex(QUANTITY, "จำนวนต้องเป็นตัวเลข ทศนิยมไม่เกิน 2 ตำแหน่ง")
    .refine((value) => Number(value) > 0, "จำนวนต้องมากกว่า 0"),
  unitPrice: z
    .string({ error: "กรุณากรอกราคาต่อหน่วย" })
    .trim()
    .regex(
      SIGNED_DECIMAL,
      "ราคาต้องเป็นตัวเลข ทศนิยมไม่เกิน 4 ตำแหน่ง (ใส่เครื่องหมายลบถ้าเป็นส่วนลด)",
    )
    .refine((value) => Number(value) !== 0, "ราคาต้องไม่เป็น 0"),
  reason: z
    .string({ error: "กรุณาใส่เหตุผล" })
    .trim()
    .min(5, "เหตุผลต้องมีอย่างน้อย 5 ตัวอักษร")
    .max(500, "เหตุผลต้องไม่เกิน 500 ตัวอักษร"),
  idempotencyKey: uuid,
});

export const removeAdjustmentSchema = z.object({
  adjustmentId: uuid,
  idempotencyKey: uuid,
});

const rateField = z
  .string()
  .trim()
  .optional()
  .default("")
  .refine(
    (value) => value === "" || RATE_PATTERN.test(value),
    "ราคาต้องเป็นตัวเลข ทศนิยมไม่เกิน 4 ตำแหน่ง",
  );

const DATE = /^\d{4}-\d{2}-\d{2}$/;

// The rate card form: one field per activity named rate_<activity>; an empty field means that
// activity is not charged.
export const rateCardSchema = z.object({
  customerId: uuid,
  effectiveFrom: z
    .string({ error: "เลือกวันที่เริ่มใช้อัตรา" })
    .trim()
    .regex(DATE, "เลือกวันที่เริ่มใช้อัตรา"),
  note: z
    .string()
    .trim()
    .max(500, "หมายเหตุต้องไม่เกิน 500 ตัวอักษร")
    .optional()
    .default("")
    .transform((value) => (value === "" ? null : value)),
  rates: z.object(
    Object.fromEntries(
      ACTIVITIES.map((activity) => [activity.key, rateField]),
    ) as Record<(typeof ACTIVITIES)[number]["key"], typeof rateField>,
  ),
  idempotencyKey: uuid,
});

export const vatSchema = z.object({
  vatRate: z
    .string({ error: "กรุณากรอกอัตราภาษี" })
    .trim()
    .regex(
      /^(100|[0-9]{1,2}(\.[0-9]{1,2})?)$/,
      "ใส่ตัวเลข 0 ถึง 100 ทศนิยมไม่เกิน 2 ตำแหน่ง",
    )
    .transform(Number),
});

const profileText = (label: string, max: number) =>
  z
    .string()
    .trim()
    .max(max, `${label} ต้องไม่เกิน ${max} ตัวอักษร`)
    .optional()
    .default("");

export const companyProfileSchema = z.object({
  name: z
    .string({ error: "กรุณากรอกชื่อบริษัท" })
    .trim()
    .min(1, "กรุณากรอกชื่อบริษัท")
    .max(200, "ชื่อบริษัทต้องไม่เกิน 200 ตัวอักษร"),
  taxId: profileText("เลขประจำตัวผู้เสียภาษี", 20).refine(
    (value) => value === "" || /^[0-9 -]{10,20}$/.test(value),
    "เลขประจำตัวผู้เสียภาษีต้องเป็นตัวเลข",
  ),
  branch: profileText("สาขา", 100),
  address: z
    .string({ error: "กรุณากรอกที่อยู่" })
    .trim()
    .min(1, "กรุณากรอกที่อยู่")
    .max(500, "ที่อยู่ต้องไม่เกิน 500 ตัวอักษร"),
  phone: profileText("เบอร์โทร", 50),
  email: profileText("อีเมล", 200).refine(
    (value) => value === "" || z.email().safeParse(value).success,
    "อีเมลไม่ถูกต้อง",
  ),
  paymentNote: profileText("ข้อความการชำระเงิน", 500),
});
