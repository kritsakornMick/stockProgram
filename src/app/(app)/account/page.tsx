import type { Metadata } from "next";

import { PasswordForm } from "@/app/(app)/account/password-form";
import { PageHeader } from "@/components/page-header";
import { requireUser } from "@/lib/auth";

export const metadata: Metadata = { title: "บัญชีของฉัน" };

export default async function AccountPage() {
  const user = await requireUser({ allowTemporaryPassword: true });
  return (
    <>
      <PageHeader
        title={user.mustChangePassword ? "ตั้งรหัสผ่านของคุณ" : "บัญชีของฉัน"}
        description={
          user.mustChangePassword
            ? "คุณใช้รหัสผ่านชั่วคราวอยู่ ต้องตั้งรหัสใหม่ก่อนเริ่มใช้งาน"
            : `${user.fullName} (${user.username})`
        }
      />
      <PasswordForm username={user.username} />
    </>
  );
}
