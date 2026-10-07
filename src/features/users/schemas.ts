import { z } from "zod";

import { requiredText, uuid } from "@/lib/zod-helpers";

const role = z.enum(["admin", "staff", "customer"], {
  error: "กรุณาเลือกบทบาท",
});

const email = z
  .string({ error: "กรุณากรอกอีเมล" })
  .trim()
  .toLowerCase()
  .min(1, "กรุณากรอกอีเมล")
  .max(254, "อีเมลยาวเกินไป")
  .pipe(z.email("รูปแบบอีเมลไม่ถูกต้อง"));

// The customer is required exactly when the role is "customer".
function checkCustomerLink(
  value: { role: string; customerId?: string | null },
  ctx: z.RefinementCtx,
) {
  if (value.role === "customer" && !value.customerId) {
    ctx.addIssue({
      code: "custom",
      path: ["customerId"],
      message: "กรุณาเลือกเจ้าของสินค้า",
    });
  }
}

const customerId = z
  .string()
  .optional()
  .transform((value) => (value ? value : null))
  .pipe(uuid.nullable());

export const createUserSchema = z
  .object({
    email,
    fullName: requiredText(100, "ชื่อ-นามสกุล"),
    role,
    customerId,
  })
  .superRefine(checkCustomerLink)
  // A non-customer never carries a customer link.
  .transform((value) => ({
    ...value,
    customerId: value.role === "customer" ? value.customerId : null,
  }));

export const updateUserSchema = z
  .object({
    id: uuid,
    fullName: requiredText(100, "ชื่อ-นามสกุล"),
    role,
    customerId,
  })
  .superRefine(checkCustomerLink)
  .transform((value) => ({
    ...value,
    customerId: value.role === "customer" ? value.customerId : null,
  }));

export const userIdSchema = z.object({ id: uuid });
