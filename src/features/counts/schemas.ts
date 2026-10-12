import { z } from "zod";

import { uuid } from "@/lib/zod-helpers";

// Input schemas of the count server actions. They run on the server for every call: the browser
// is never trusted for ids, the actor or the system quantity (docs/STANDARDS.md §6).

export const MAX_COUNT_QTY = 1_000_000;

const optionalText = (label: string, max: number) =>
  z
    .string()
    .trim()
    .max(max, `${label} ต้องไม่เกิน ${max} ตัวอักษร`)
    .nullable()
    .optional()
    .transform((value) => (value ? value : null));

// A list of codes typed one per line or separated by commas / spaces / semicolons.
export function splitCodes(text: string): string[] {
  return [
    ...new Set(
      text
        .split(/[\s,;]+/)
        .map((item) => item.trim())
        .filter((item) => item.length > 0),
    ),
  ];
}

export const createCountSchema = z
  .object({
    warehouseId: uuid,
    scopeType: z.enum(["all", "locations", "products"], {
      error: "เลือกขอบเขตการนับ",
    }),
    locationCodes: z.string().trim().max(20_000).optional().default(""),
    customerId: z.string().trim().optional().default(""),
    skus: z.string().trim().max(20_000).optional().default(""),
    blind: z
      .union([
        z.literal("on"),
        z.literal("true"),
        z.literal("false"),
        z.boolean(),
      ])
      .optional()
      .transform(
        (value) => value === "on" || value === "true" || value === true,
      ),
    note: optionalText("หมายเหตุ", 1000),
    idempotencyKey: uuid,
  })
  .superRefine((value, context) => {
    if (value.scopeType === "locations") {
      const codes = splitCodes(value.locationCodes);
      if (codes.length === 0) {
        context.addIssue({
          code: "custom",
          path: ["locationCodes"],
          message: "ใส่รหัสตำแหน่งอย่างน้อย 1 ตำแหน่ง",
        });
      } else if (codes.length > 500) {
        context.addIssue({
          code: "custom",
          path: ["locationCodes"],
          message: "ใส่ได้ไม่เกิน 500 ตำแหน่ง",
        });
      }
    }
    if (value.scopeType === "products") {
      if (!uuid.safeParse(value.customerId).success) {
        context.addIssue({
          code: "custom",
          path: ["customerId"],
          message: "เลือกเจ้าของสินค้า",
        });
      }
      const codes = splitCodes(value.skus);
      if (codes.length === 0) {
        context.addIssue({
          code: "custom",
          path: ["skus"],
          message: "ใส่รหัสสินค้าอย่างน้อย 1 รายการ",
        });
      } else if (codes.length > 500) {
        context.addIssue({
          code: "custom",
          path: ["skus"],
          message: "ใส่ได้ไม่เกิน 500 รายการ",
        });
      }
    }
  });

export const countLineSchema = z.object({
  countId: uuid,
  productId: uuid,
  locationId: uuid,
  lotId: uuid
    .nullable()
    .optional()
    .transform((value) => value ?? null),
  countedQty: z
    .number({ error: "กรุณากรอกจำนวนที่นับได้" })
    .int("จำนวนต้องเป็นจำนวนเต็ม")
    .min(0, "จำนวนต้องไม่ติดลบ")
    .max(MAX_COUNT_QTY, "จำนวนมากเกินไป"),
  idempotencyKey: uuid,
});

export const submitCountSchema = z.object({
  countId: uuid,
  confirmUncountedZero: z.boolean().optional().default(false),
  idempotencyKey: uuid,
});

export const approveCountSchema = z.object({
  countId: uuid,
  idempotencyKey: uuid,
});

export const cancelCountSchema = z.object({
  countId: uuid,
  reason: z
    .string({ error: "กรุณาใส่เหตุผล" })
    .trim()
    .min(5, "เหตุผลต้องมีอย่างน้อย 5 ตัวอักษร")
    .max(500, "เหตุผลต้องไม่เกิน 500 ตัวอักษร"),
  idempotencyKey: uuid,
});

export const countIdSchema = z.object({
  countId: uuid,
  locationId: uuid
    .nullable()
    .optional()
    .transform((value) => value ?? null),
});
