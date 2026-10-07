import { z } from "zod";

// Shared zod building blocks. Messages are Thai because they are shown in forms.

// A form text field: trimmed, and an empty string means "not provided".
export const optionalText = (max: number, label: string) =>
  z
    .string()
    .trim()
    .max(max, `${label} ต้องไม่เกิน ${max} ตัวอักษร`)
    .transform((value) => (value === "" ? null : value))
    .nullable()
    .optional()
    .transform((value) => value ?? null);

export const requiredText = (max: number, label: string) =>
  z
    .string({ error: `กรุณากรอก${label}` })
    .trim()
    .min(1, `กรุณากรอก${label}`)
    .max(max, `${label} ต้องไม่เกิน ${max} ตัวอักษร`);

// HTML checkboxes send "on" when ticked and nothing when not.
export const checkbox = z
  .union([z.literal("on"), z.literal("true"), z.literal("false"), z.boolean()])
  .optional()
  .transform((value) => value === "on" || value === "true" || value === true);

// Checkbox that may be "not set at all" (null) so the database default applies.
export const triStateCheckbox = z
  .enum(["default", "yes", "no"])
  .optional()
  .transform((value) =>
    value === "yes" ? true : value === "no" ? false : null,
  );

// A non-negative whole number typed into a text input.
export const nonNegativeInt = (label: string, max = 1_000_000_000) =>
  z
    .string()
    .trim()
    .regex(/^[0-9]+$/, `${label} ต้องเป็นจำนวนเต็มตั้งแต่ 0 ขึ้นไป`)
    .transform(Number)
    .pipe(z.number().int().max(max, `${label} มากเกินไป`));

export const uuid = z.string().uuid("รหัสไม่ถูกต้อง");

export const customerCode = z
  .string()
  .trim()
  .toUpperCase()
  .regex(
    /^[A-Z0-9-]{2,20}$/,
    "รหัสต้องเป็นตัวอักษรอังกฤษพิมพ์ใหญ่ ตัวเลข หรือ - ยาว 2-20 ตัว",
  );
