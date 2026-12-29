import type { Metadata } from "next";
import { redirect } from "next/navigation";

import { LoginForm } from "@/app/(sign-in)/login/login-form";
import { BrandLockup } from "@/components/brand-mark";
import { currentUser } from "@/lib/auth";

export const metadata: Metadata = { title: "เข้าสู่ระบบ" };

export default async function LoginPage() {
  if (await currentUser()) redirect("/");
  return (
    <main className="flex flex-1 items-center justify-center px-4 py-10">
      <div className="w-full max-w-md rounded-xl border border-t-4 border-border border-t-primary bg-card p-6 md:p-8">
        <BrandLockup />
        <p className="mt-1 text-base text-muted-foreground">ระบบสต็อกสินค้า</p>
        <h1 className="mt-6 mb-4 text-[26px] font-bold">เข้าสู่ระบบ</h1>
        <LoginForm />
      </div>
    </main>
  );
}
