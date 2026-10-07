import { z } from "zod";

import {
  customerCode,
  optionalText,
  requiredText,
  uuid,
} from "@/lib/zod-helpers";

export const createWarehouseSchema = z.object({
  code: customerCode,
  name: requiredText(200, "ชื่อคลัง"),
  address: optionalText(500, "ที่อยู่"),
});

export const updateWarehouseSchema = z.object({
  id: uuid,
  name: requiredText(200, "ชื่อคลัง"),
  address: optionalText(500, "ที่อยู่"),
});

export const warehouseIdSchema = z.object({ id: uuid });

export const addLocationSchema = z.object({
  warehouseId: uuid,
  code: z
    .string()
    .trim()
    .toUpperCase()
    .regex(
      /^[A-Z0-9-]{1,30}$/,
      "รหัสตำแหน่งต้องเป็นตัวอักษรอังกฤษพิมพ์ใหญ่ ตัวเลข หรือ - ยาว 1-30 ตัว เช่น A-01-01",
    ),
  kind: z.enum(["storage", "shipping"], { error: "กรุณาเลือกประเภท" }),
});

export const bulkLocationFormSchema = z.object({ warehouseId: uuid });

export const locationIdSchema = z.object({ id: uuid, warehouseId: uuid });
