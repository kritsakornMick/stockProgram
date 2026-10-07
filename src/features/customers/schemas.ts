import { z } from "zod";

import {
  checkbox,
  customerCode,
  optionalText,
  requiredText,
  triStateCheckbox,
  uuid,
} from "@/lib/zod-helpers";

const optionalEmail = z
  .string()
  .trim()
  .max(254, "อีเมลยาวเกินไป")
  .transform((value) => (value === "" ? null : value))
  .refine(
    (value) => value === null || z.email().safeParse(value).success,
    "รูปแบบอีเมลไม่ถูกต้อง",
  )
  .optional()
  .transform((value) => value ?? null);

const details = {
  name: requiredText(200, "ชื่อเจ้าของสินค้า"),
  contactName: optionalText(200, "ชื่อผู้ติดต่อ"),
  phone: optionalText(50, "เบอร์โทร"),
  email: optionalEmail,
  address: optionalText(500, "ที่อยู่"),
  // Defaults for new products of this customer (docs: A4c). Serial can also follow the app
  // setting, which is the "default" choice.
  defaultTrackLots: checkbox,
  defaultTrackExpiry: checkbox,
  defaultTrackSerial: triStateCheckbox,
};

function expiryNeedsLots(
  value: { defaultTrackLots: boolean; defaultTrackExpiry: boolean },
  ctx: z.RefinementCtx,
) {
  if (value.defaultTrackExpiry && !value.defaultTrackLots) {
    ctx.addIssue({
      code: "custom",
      path: ["defaultTrackExpiry"],
      message: "ต้องเปิดการติดตามล็อตก่อน จึงจะติดตามวันหมดอายุได้",
    });
  }
}

export const createCustomerSchema = z
  .object({ code: customerCode, ...details })
  .superRefine(expiryNeedsLots);

export const updateCustomerSchema = z
  .object({ id: uuid, ...details })
  .superRefine(expiryNeedsLots);

export const customerIdSchema = z.object({ id: uuid });
