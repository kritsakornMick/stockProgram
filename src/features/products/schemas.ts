import { z } from "zod";

import { COST_PATTERN, PRICE_PATTERN } from "@/lib/money";
import {
  nonNegativeInt,
  optionalText,
  requiredText,
  triStateCheckbox,
  uuid,
} from "@/lib/zod-helpers";

// Shared by the form (client) and the server action. "default" for a tracking flag means: let
// the database fill it from the customer's defaults (docs: A4c).

const unit = z
  .string()
  .trim()
  .max(20, "หน่วยนับต้องไม่เกิน 20 ตัวอักษร")
  .optional()
  .transform((value) => (value ? value : "EA"));

const reorderPoint = z
  .string()
  .trim()
  .optional()
  .transform((value) => (value ? value : "0"))
  .pipe(nonNegativeInt("จุดสั่งเติม"));

// THB per base unit, as typed (up to 4 decimals). Empty = no standard cost.
const standardCost = z
  .string()
  .trim()
  .optional()
  .transform((value) => (value ? value : null))
  .refine(
    (value) => value === null || COST_PATTERN.test(value),
    "ต้นทุนมาตรฐานต้องเป็นตัวเลข 0 ขึ้นไป ทศนิยมไม่เกิน 4 ตำแหน่ง",
  );

// THB per base unit, up to 2 decimals. Empty = no price; 0 = free goods.
const sellingPrice = z
  .string()
  .trim()
  .optional()
  .transform((value) => (value ? value : null))
  .refine(
    (value) => value === null || PRICE_PATTERN.test(value),
    "ราคาขายต้องเป็นตัวเลข 0 ขึ้นไป ทศนิยมไม่เกิน 2 ตำแหน่ง",
  );

const trackingFields = {
  trackLots: triStateCheckbox,
  trackExpiry: triStateCheckbox,
  trackSerial: triStateCheckbox,
};

const fields = {
  sku: requiredText(64, "รหัสสินค้า"),
  name: requiredText(300, "ชื่อสินค้า"),
  description: optionalText(2000, "คำอธิบาย"),
  unit,
  barcode: optionalText(64, "บาร์โค้ด"),
  reorderPoint,
  standardCost,
  sellingPrice,
  ...trackingFields,
};

function expiryNeedsLots(
  value: { trackLots: boolean | null; trackExpiry: boolean | null },
  ctx: z.RefinementCtx,
) {
  if (value.trackExpiry === true && value.trackLots === false) {
    ctx.addIssue({
      code: "custom",
      path: ["trackExpiry"],
      message: "ต้องเปิดการติดตามล็อตก่อน จึงจะติดตามวันหมดอายุได้",
    });
  }
}

export const createProductSchema = z
  .object({ customerId: uuid, ...fields })
  .superRefine(expiryNeedsLots);

// customer_id is locked after creation (CUSTOMER_LOCKED), so it is not part of an update.
export const updateProductSchema = z
  .object({ id: uuid, ...fields })
  .superRefine(expiryNeedsLots);

export const productIdSchema = z.object({ id: uuid });

export const packSizeSchema = z.object({
  productId: uuid,
  uom: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z]{1,10}$/, "รหัสหน่วยต้องเป็นตัวอักษรอังกฤษ 1-10 ตัว เช่น CS"),
  label: requiredText(50, "ชื่อหน่วย"),
  qtyPerUnit: z
    .string()
    .trim()
    .regex(/^[0-9]{1,6}$/, "จำนวนต่อหน่วยต้องเป็นจำนวนเต็ม 2-100,000")
    .transform(Number)
    .pipe(
      z
        .number()
        .int()
        .min(2, "จำนวนต่อหน่วยต้องเป็นจำนวนเต็ม 2-100,000")
        .max(100000, "จำนวนต่อหน่วยต้องเป็นจำนวนเต็ม 2-100,000"),
    ),
  barcode: optionalText(64, "บาร์โค้ดหน่วยบรรจุ"),
});

export const packSizeActiveSchema = z.object({ id: uuid, productId: uuid });

export const lotSchema = z.object({
  productId: uuid,
  lotNo: requiredText(64, "เลขล็อต"),
  expiryDate: z
    .string()
    .trim()
    .transform((value) => (value === "" ? null : value))
    .refine(
      (value) =>
        value === null ||
        (/^\d{4}-\d{2}-\d{2}$/.test(value) &&
          !Number.isNaN(new Date(`${value}T00:00:00Z`).getTime()) &&
          new Date(`${value}T00:00:00Z`).toISOString().startsWith(value)),
      "วันที่ไม่ถูกต้อง",
    )
    .nullable()
    .optional()
    .transform((value) => value ?? null),
});
