import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { Suspense } from "react";

import { SignOutLink } from "@/features/auth/components/sign-out-link";
import { MfaEnroll } from "@/features/auth/components/mfa-enroll";
import { homePathFor } from "@/lib/access";
import { requireUser } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";

export const metadata: Metadata = {
  title: "ตั้งค่ายืนยันตัวตนสองขั้นตอน · Pinnacle Express",
};

async function EnrollGate() {
  const user = await requireUser({ allowAal1: true });
  if (user.aal === "aal2") redirect(homePathFor(user.role));

  // Someone who already has a verified factor must verify it, not enrol another one.
  const supabase = await createClient();
  const { data } = await supabase.auth.mfa.listFactors();
  if (data?.totp.some((factor) => factor.status === "verified")) {
    redirect("/mfa/verify");
  }

  return (
    <>
      <MfaEnroll />
      <SignOutLink />
    </>
  );
}

export default function MfaEnrollPage() {
  return (
    <div className="flex flex-col gap-4">
      <h1 className="text-[28px] font-bold">ตั้งค่ายืนยันตัวตนสองขั้นตอน</h1>
      <Suspense fallback={<p className="text-muted-foreground">กำลังโหลด…</p>}>
        <EnrollGate />
      </Suspense>
    </div>
  );
}
