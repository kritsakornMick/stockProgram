import type { Metadata } from "next";
import { Suspense } from "react";

import { PasswordForm } from "@/features/auth/components/password-form";
import { SignOutLink } from "@/features/auth/components/sign-out-link";
import { requireUser } from "@/lib/auth";

export const metadata: Metadata = {
  title: "เปลี่ยนรหัสผ่าน · Pinnacle Express",
};

async function PasswordGate() {
  const user = await requireUser({
    allowAal1: true,
    allowPasswordChange: true,
  });

  return (
    <>
      {user.mustChangePassword ? (
        <p className="text-base">
          กรุณาตั้งรหัสผ่านใหม่ก่อนใช้งานครั้งแรก
          (รหัสผ่านชั่วคราวใช้ได้เพียงเพื่อเข้ามาที่หน้านี้)
        </p>
      ) : null}
      <PasswordForm />
      <SignOutLink />
    </>
  );
}

export default function PasswordPage() {
  return (
    <div className="flex flex-col gap-4">
      <h1 className="text-[28px] font-bold">เปลี่ยนรหัสผ่าน</h1>
      <Suspense fallback={<p className="text-muted-foreground">กำลังโหลด…</p>}>
        <PasswordGate />
      </Suspense>
    </div>
  );
}
