"use server";

import { redirect } from "next/navigation";

import {
  currentUser,
  passwordMatches,
  setPassword,
  signIn,
  signOut,
} from "@/lib/auth";
import type { Result } from "@/lib/errors";

export type FormState = Result | null;

const text = (form: FormData, name: string) => {
  const value = form.get(name);
  return typeof value === "string" ? value : "";
};

export async function signInAction(
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const username = text(form, "username").slice(0, 100);
  const password = text(form, "password").slice(0, 200);
  if (!username || !password) {
    return { ok: false, error: "กรุณาใส่ชื่อผู้ใช้และรหัสผ่าน" };
  }
  const result = await signIn(username, password);
  if (result === "locked") {
    return {
      ok: false,
      error: "ใส่รหัสผ่านผิดหลายครั้ง กรุณารอ 5 นาทีแล้วลองใหม่",
    };
  }
  if (result === "wrong") {
    return { ok: false, error: "ชื่อผู้ใช้หรือรหัสผ่านไม่ถูกต้อง" };
  }
  redirect("/");
}

export async function signOutAction(): Promise<void> {
  await signOut();
  redirect("/login");
}

export async function changePasswordAction(
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const user = await currentUser();
  if (!user) redirect("/login");
  const current = text(form, "current").slice(0, 200);
  const next = text(form, "next");
  if (next.length < 8 || next.length > 200) {
    return { ok: false, error: "รหัสผ่านใหม่ต้องยาวอย่างน้อย 8 ตัวอักษร" };
  }
  if (next !== text(form, "again")) {
    return { ok: false, error: "รหัสผ่านใหม่สองช่องไม่ตรงกัน" };
  }
  if (!(await passwordMatches(user.id, current))) {
    return { ok: false, error: "รหัสผ่านปัจจุบันไม่ถูกต้อง" };
  }
  if (next === current) {
    return { ok: false, error: "รหัสผ่านใหม่ต้องไม่ซ้ำกับรหัสเดิม" };
  }
  await setPassword(user.id, next, { temporary: false });
  if (user.mustChangePassword) redirect("/");
  return { ok: true };
}
