"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";

import { hashPassword, temporaryPassword } from "../../db/password.mjs";
import { audit } from "@/lib/audit";
import { allowedUser, setPassword } from "@/lib/auth";
import { query, transaction } from "@/lib/db";
import { errorMessage, type Result } from "@/lib/errors";

const NO_ACCESS = { ok: false, error: "เฉพาะผู้ดูแลระบบเท่านั้น" } as const;

const fullName = z.string().trim().min(1).max(100);
const role = z.enum(["admin", "staff"]);

const createSchema = z.object({
  username: z
    .string()
    .trim()
    .toLowerCase()
    .regex(/^[a-z0-9._-]{3,40}$/),
  fullName,
  role,
});

// Makes the account with a temporary password, shown once to the admin, who hands it over. The person
// must choose their own at the first sign-in.
export async function createUserAction(
  input: z.input<typeof createSchema>,
): Promise<Result<{ username: string; password: string }>> {
  const admin = await allowedUser({ admin: true });
  if (!admin) return NO_ACCESS;
  const parsed = createSchema.safeParse(input);
  if (!parsed.success) {
    return {
      ok: false,
      error:
        parsed.error.issues[0]?.path[0] === "username"
          ? "ชื่อผู้ใช้ต้องเป็นภาษาอังกฤษตัวเล็ก ตัวเลข จุด หรือขีด ยาว 3-40 ตัว"
          : "กรุณาใส่ชื่อ-นามสกุล",
    };
  }
  const value = parsed.data;
  const password = temporaryPassword();
  const hash = await hashPassword(password);
  try {
    await transaction(async (tx) => {
      await tx(
        "insert into app_users (username, full_name, role, password_hash) values ($1, $2, $3, $4)",
        [value.username, value.fullName, value.role, hash],
      );
      await audit(
        admin.id,
        "เพิ่มผู้ใช้",
        `${value.username} (${value.fullName})`,
        tx,
      );
    });
  } catch (error) {
    return { ok: false, error: errorMessage(error) };
  }
  revalidatePath("/users");
  return { ok: true, username: value.username, password };
}

const updateSchema = z.object({
  id: z.uuid(),
  fullName,
  role,
  isActive: z.boolean(),
});

export async function updateUserAction(
  input: z.input<typeof updateSchema>,
): Promise<Result> {
  const admin = await allowedUser({ admin: true });
  if (!admin) return NO_ACCESS;
  const parsed = updateSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "กรุณาใส่ชื่อ-นามสกุล" };
  const value = parsed.data;
  if (value.id === admin.id && (value.role !== "admin" || !value.isActive)) {
    return { ok: false, error: "ลดสิทธิ์หรือปิดบัญชีของตัวเองไม่ได้" };
  }
  try {
    await transaction(async (tx) => {
      const [row] = await tx<{ username: string }>(
        "update app_users set full_name = $2, role = $3, is_active = $4 where id = $1 returning username",
        [value.id, value.fullName, value.role, value.isActive],
      );
      if (!value.isActive) {
        await tx("delete from sessions where user_id = $1", [value.id]);
      }
      await audit(
        admin.id,
        "แก้ไขผู้ใช้",
        `${row?.username} ${value.role === "admin" ? "ผู้ดูแลระบบ" : "พนักงาน"} ${value.isActive ? "ใช้งานได้" : "ปิดใช้งาน"}`,
        tx,
      );
    });
  } catch (error) {
    return { ok: false, error: errorMessage(error) };
  }
  revalidatePath("/users");
  return { ok: true };
}

export async function resetPasswordAction(
  userId: string,
): Promise<Result<{ username: string; password: string }>> {
  const admin = await allowedUser({ admin: true });
  if (!admin) return NO_ACCESS;
  if (!z.uuid().safeParse(userId).success || userId === admin.id) {
    return {
      ok: false,
      error: "เปลี่ยนรหัสผ่านของตัวเองได้ที่เมนู บัญชีของฉัน",
    };
  }
  const [user] = await query<{ username: string }>(
    "select username from app_users where id = $1",
    [userId],
  );
  if (!user) return { ok: false, error: "ไม่พบผู้ใช้นี้" };
  const password = temporaryPassword();
  await setPassword(userId, password, { temporary: true });
  await audit(admin.id, "ตั้งรหัสผ่านใหม่", user.username);
  revalidatePath("/users");
  return { ok: true, username: user.username, password };
}
