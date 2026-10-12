import { z } from "zod";

import { isCarrierCode } from "@/lib/carriers";
import { PRICE_PATTERN } from "@/lib/money";
import { uuid } from "@/lib/zod-helpers";

// Input schemas of the order server actions. They run on the server for every call: the browser
// is never trusted for ids, prices or statuses (docs/STANDARDS.md §6).

export const MAX_LINE_QTY = 100_000;
export const MAX_ORDER_LINES = 200;

const text = (label: string, max: number) =>
  z
    .string({ error: `กรุณากรอก${label}` })
    .trim()
    .min(1, `กรุณากรอก${label}`)
    .max(max, `${label} ต้องไม่เกิน ${max} ตัวอักษร`);

const optionalText = (label: string, max: number) =>
  z
    .string()
    .trim()
    .max(max, `${label} ต้องไม่เกิน ${max} ตัวอักษร`)
    .nullable()
    .optional()
    .transform((value) => (value ? value : null));

export const recipientSchema = z.object({
  name: text("ชื่อผู้รับ", 200),
  phone: optionalText("เบอร์โทร", 30).refine(
    (value) => value === null || /^[0-9+() .-]{3,30}$/.test(value),
    "เบอร์โทรต้องเป็นตัวเลข (อนุญาต + - ( ) และเว้นวรรค)",
  ),
  address: text("ที่อยู่", 500),
  postcode: optionalText("รหัสไปรษณีย์", 5).refine(
    (value) => value === null || /^[0-9]{5}$/.test(value),
    "รหัสไปรษณีย์ต้องเป็นตัวเลข 5 หลัก",
  ),
});

export const orderLineSchema = z.object({
  productId: uuid,
  qty: z
    .number({ error: "กรุณากรอกจำนวน" })
    .int("จำนวนต้องเป็นจำนวนเต็ม")
    .min(1, "จำนวนต้องมากกว่า 0")
    .max(MAX_LINE_QTY, "จำนวนมากเกินไป"),
  uom: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z]{1,10}$/, "หน่วยไม่ถูกต้อง")
    .nullable()
    .optional()
    .transform((value) => value ?? null),
  // THB per EA as typed; empty = the product's selling price.
  unitPrice: z
    .string()
    .trim()
    .regex(PRICE_PATTERN, "ราคาต้องเป็นตัวเลข ทศนิยมไม่เกิน 2 ตำแหน่ง")
    .nullable()
    .optional()
    .transform((value) => (value ? value : null)),
});

export const createOrderSchema = z.object({
  customerId: uuid,
  warehouseId: uuid,
  orderNo: optionalText("เลขที่ออเดอร์", 100),
  recipient: recipientSchema,
  note: optionalText("หมายเหตุ", 1000),
  items: z
    .array(orderLineSchema)
    .min(1, "ใส่สินค้าอย่างน้อย 1 รายการ")
    .max(MAX_ORDER_LINES, `ออเดอร์หนึ่งมีได้ไม่เกิน ${MAX_ORDER_LINES} รายการ`),
  idempotencyKey: uuid,
});

export const pickSchema = z.object({
  orderItemId: uuid,
  locationId: uuid,
  lotId: uuid.nullable(),
  qty: z.number().int().min(1).max(1_000_000),
  overrideReason: optionalText("เหตุผล", 500),
  serials: z
    .array(z.string().trim().min(1).max(100))
    .max(1000)
    .optional()
    .transform((value) => (value && value.length > 0 ? value : null)),
  idempotencyKey: uuid,
});

export const unpickSchema = z.object({
  pickId: uuid,
  idempotencyKey: uuid,
});

export const packSchema = z.object({
  orderId: uuid,
  idempotencyKey: uuid,
});

export const shipSchema = z
  .object({
    orderId: uuid,
    carrier: z.string().refine(isCarrierCode, "กรุณาเลือกขนส่ง"),
    carrierOther: optionalText("ชื่อขนส่ง", 100),
    trackingNo: optionalText("เลขพัสดุ", 40),
    idempotencyKey: uuid,
  })
  .superRefine((value, ctx) => {
    if (value.carrier === "OTHER" && !value.carrierOther) {
      ctx.addIssue({
        code: "custom",
        path: ["carrierOther"],
        message: "กรุณากรอกชื่อขนส่ง",
      });
    }
    if (value.carrier !== "OWN") {
      if (!value.trackingNo) {
        ctx.addIssue({
          code: "custom",
          path: ["trackingNo"],
          message: "กรุณากรอกเลขพัสดุ",
        });
      } else if (!/^[A-Za-z0-9-]{3,40}$/.test(value.trackingNo)) {
        ctx.addIssue({
          code: "custom",
          path: ["trackingNo"],
          message: "เลขพัสดุใช้ได้เฉพาะตัวอักษร ตัวเลข และขีดกลาง (3-40 ตัว)",
        });
      }
    }
  });

export const cancelSchema = z.object({
  orderId: uuid,
  reason: z
    .string({ error: "กรุณากรอกเหตุผล" })
    .trim()
    .min(5, "เหตุผลต้องยาวอย่างน้อย 5 ตัวอักษร")
    .max(500, "เหตุผลต้องไม่เกิน 500 ตัวอักษร"),
  idempotencyKey: uuid,
});

export const lookupOrderSchema = z.object({
  code: z.string().trim().min(1).max(100),
});

export const returnItemSchema = z.object({
  productId: uuid,
  qty: z.number().int().min(1).max(1_000_000).nullable().optional(),
  uom: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z]{1,10}$/)
    .nullable()
    .optional()
    .transform((value) => value ?? null),
  lotId: uuid.nullable().optional(),
  condition: z.enum(["good", "damaged"]),
  locationId: uuid.nullable().optional(),
  serials: z.array(z.string().trim().min(1).max(100)).max(1000).optional(),
});

export const receiveReturnSchema = z.object({
  customerId: uuid,
  warehouseId: uuid,
  orderId: uuid.nullable(),
  reason: z.enum([
    "rts_undeliverable",
    "customer_return",
    "damaged_in_transit",
    "other",
  ]),
  carrierTrackingNo: optionalText("เลขพัสดุ", 60),
  note: optionalText("หมายเหตุ", 1000),
  items: z
    .array(returnItemSchema)
    .min(1, "ใส่สินค้าอย่างน้อย 1 รายการ")
    .max(200),
  idempotencyKey: uuid,
});

export type CreateOrderInput = z.infer<typeof createOrderSchema>;
