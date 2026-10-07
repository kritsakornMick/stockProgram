import { z } from "zod";

export const MIN_PASSWORD_LENGTH = 10;
// bcrypt (used by Supabase Auth) ignores everything after 72 bytes.
export const MAX_PASSWORD_LENGTH = 72;

export const loginSchema = z.object({
  email: z
    .string({ error: "กรุณากรอกอีเมล" })
    .trim()
    .min(1, "กรุณากรอกอีเมล")
    .max(254, "อีเมลยาวเกินไป")
    .pipe(z.email("รูปแบบอีเมลไม่ถูกต้อง")),
  password: z
    .string({ error: "กรุณากรอกรหัสผ่าน" })
    .min(1, "กรุณากรอกรหัสผ่าน")
    .max(1000, "รหัสผ่านยาวเกินไป"),
});

export const changePasswordSchema = z
  .object({
    currentPassword: z
      .string({ error: "กรุณากรอกรหัสผ่านปัจจุบัน" })
      .min(1, "กรุณากรอกรหัสผ่านปัจจุบัน")
      .max(1000, "รหัสผ่านยาวเกินไป"),
    newPassword: z
      .string({ error: "กรุณากรอกรหัสผ่านใหม่" })
      .min(
        MIN_PASSWORD_LENGTH,
        `รหัสผ่านใหม่ต้องยาวอย่างน้อย ${MIN_PASSWORD_LENGTH} ตัวอักษร`,
      )
      .max(
        MAX_PASSWORD_LENGTH,
        `รหัสผ่านใหม่ต้องไม่เกิน ${MAX_PASSWORD_LENGTH} ตัวอักษร`,
      ),
    confirmPassword: z.string({ error: "กรุณายืนยันรหัสผ่านใหม่" }),
  })
  .superRefine((value, ctx) => {
    if (value.newPassword !== value.confirmPassword) {
      ctx.addIssue({
        code: "custom",
        path: ["confirmPassword"],
        message: "รหัสผ่านยืนยันไม่ตรงกัน",
      });
    }
    if (value.newPassword === value.currentPassword) {
      ctx.addIssue({
        code: "custom",
        path: ["newPassword"],
        message: "รหัสผ่านใหม่ต้องไม่ซ้ำกับรหัสผ่านเดิม",
      });
    }
  });

export const mfaCodeSchema = z
  .string()
  .trim()
  .regex(/^[0-9]{6}$/, "กรุณากรอกรหัส 6 หลักจากแอป");
