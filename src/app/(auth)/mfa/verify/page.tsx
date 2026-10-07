import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { Suspense } from "react";

import { MfaVerify } from "@/features/auth/components/mfa-verify";
import { SignOutLink } from "@/features/auth/components/sign-out-link";
import { homePathFor } from "@/lib/access";
import { requireUser } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";

export const metadata: Metadata = {
  title: "ยืนยันตัวตน · Pinnacle Express",
};

async function VerifyGate() {
  const user = await requireUser({
    allowAal1: true,
    allowPasswordChange: true,
  });
  if (user.aal === "aal2") redirect(homePathFor(user.role));

  const supabase = await createClient();
  const { data } = await supabase.auth.mfa.listFactors();
  if (!data?.totp.some((factor) => factor.status === "verified")) {
    redirect("/mfa/enroll");
  }

  return (
    <>
      <MfaVerify />
      <SignOutLink />
    </>
  );
}

export default function MfaVerifyPage() {
  return (
    <div className="flex flex-col gap-4">
      <h1 className="text-[28px] font-bold">ยืนยันตัวตน</h1>
      <Suspense fallback={<p className="text-muted-foreground">กำลังโหลด…</p>}>
        <VerifyGate />
      </Suspense>
    </div>
  );
}
