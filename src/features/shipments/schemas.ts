import { z } from "zod";

import { recipientSchema } from "@/features/orders/schemas";
import { uuid } from "@/lib/zod-helpers";

// Input schemas of the shipment server actions. They run on the server for every call: the browser
// is never trusted for ids, statuses or the customer (docs/STANDARDS.md §6).

export const MAX_SHIPMENT_LINES = 100;
export const MAX_SHIPMENT_QTY = 100_000;
export const MAX_SHIPMENT_ROWS = 2000;

// Letters, digits and dashes, 3 to 40 characters (the database rule). Stored in upper case.
export const TRACKING_PATTERN = /^[A-Za-z0-9-]{3,40}$/;

const optionalText = (label: string, max: number) =>
  z
    .string()
    .trim()
    .max(max, `${label} ต้องไม่เกิน ${max} ตัวอักษร`)
    .nullable()
    .optional()
    .transform((value) => (value ? value : null));

export const carrierSchema = z
  .string({ error: "กรุณาเลือกขนส่ง" })
  .trim()
  .min(1, "กรุณาเลือกขนส่ง")
  .max(60, "ชื่อขนส่งต้องไม่เกิน 60 ตัวอักษร");

export const trackingSchema = z
  .string({ error: "กรุณากรอกเลขพัสดุ" })
  .trim()
  .min(1, "กรุณากรอกเลขพัสดุ")
  .regex(
    TRACKING_PATTERN,
    "เลขพัสดุใช้ได้เฉพาะตัวอักษร ตัวเลข และขีดกลาง (3-40 ตัว)",
  )
  .transform((value) => value.toUpperCase());

export const shipmentLineSchema = z.object({
  productId: uuid,
  qty: z
    .number({ error: "กรุณากรอกจำนวน" })
    .int("จำนวนต้องเป็นจำนวนเต็ม")
    .min(1, "จำนวนต้องมากกว่า 0")
    .max(MAX_SHIPMENT_QTY, "จำนวนมากเกินไป"),
});

// A carrier and a tracking number come together: both (the shipment goes out as "ส่งแล้ว") or
// neither (it waits as "รอส่ง").
export const createShipmentSchema = z
  .object({
    customerId: uuid,
    warehouseId: uuid,
    recipient: recipientSchema,
    carrier: optionalText("ขนส่ง", 60),
    tracking: optionalText("เลขพัสดุ", 40),
    activityRef: optionalText("กิจกรรม / แคมเปญ", 200),
    note: optionalText("หมายเหตุ", 1000),
    lines: z
      .array(shipmentLineSchema)
      .min(1, "ใส่สินค้าอย่างน้อย 1 รายการ")
      .max(
        MAX_SHIPMENT_LINES,
        `หนึ่งรายการส่งมีได้ไม่เกิน ${MAX_SHIPMENT_LINES} สินค้า`,
      ),
    idempotencyKey: uuid,
  })
  .superRefine((value, ctx) => {
    if (value.carrier && !value.tracking) {
      ctx.addIssue({
        code: "custom",
        path: ["tracking"],
        message: "กรอกเลขพัสดุให้ครบ หรือเว้นว่างทั้งขนส่งและเลขพัสดุ",
      });
    }
    if (value.tracking && !value.carrier) {
      ctx.addIssue({
        code: "custom",
        path: ["carrier"],
        message: "เลือกขนส่งให้ครบ หรือเว้นว่างทั้งขนส่งและเลขพัสดุ",
      });
    }
    if (value.tracking && !TRACKING_PATTERN.test(value.tracking)) {
      ctx.addIssue({
        code: "custom",
        path: ["tracking"],
        message: "เลขพัสดุใช้ได้เฉพาะตัวอักษร ตัวเลข และขีดกลาง (3-40 ตัว)",
      });
    }
  });

export const setTrackingSchema = z.object({
  issueId: uuid,
  carrier: carrierSchema,
  tracking: trackingSchema,
  idempotencyKey: uuid,
});

// "ถึงแล้ว" needs no note; "ตีกลับ" needs a reason of 5 characters (the database checks it too).
export const setStatusSchema = z
  .object({
    issueId: uuid,
    status: z.enum(["shipped", "delivered", "returned"]),
    note: optionalText("หมายเหตุ", 500),
    idempotencyKey: uuid,
  })
  .superRefine((value, ctx) => {
    if (value.status === "returned" && (value.note ?? "").length < 5) {
      ctx.addIssue({
        code: "custom",
        path: ["note"],
        message: "กรุณาใส่เหตุผลอย่างน้อย 5 ตัวอักษร",
      });
    }
  });

export const cancelShipmentSchema = z.object({
  issueId: uuid,
  reason: z
    .string({ error: "กรุณากรอกเหตุผล" })
    .trim()
    .min(5, "กรุณาใส่เหตุผลอย่างน้อย 5 ตัวอักษร")
    .max(500, "เหตุผลต้องไม่เกิน 500 ตัวอักษร"),
  idempotencyKey: uuid,
});

export const shipmentListFilterSchema = z.object({
  customerId: uuid.nullable(),
  status: z
    .enum(["pending", "shipped", "delivered", "returned", "cancelled"])
    .nullable(),
  carrier: z.string().trim().max(60).nullable(),
  q: z.string().trim().max(100).nullable(),
});

export const setActivitySchema = z.object({
  issueId: uuid,
  activityRef: optionalText("กิจกรรม / แคมเปญ", 200),
  idempotencyKey: uuid,
});
