import type { Metadata } from "next";
import { Suspense } from "react";

import { DemoLoginButtons } from "@/features/auth/components/demo-login-buttons";
import { LoginForm } from "@/features/auth/components/login-form";
import { isDemoLoginEnabled } from "@/features/auth/demo-login";
import { serverEnv } from "@/lib/env.server";

export const metadata: Metadata = {
  title: "เข้าสู่ระบบ · Pinnacle Express",
};

async function LoginNotice({
  searchParams,
}: {
  searchParams: PageProps<"/login">["searchParams"];
}) {
  const { error } = await searchParams;
  // Read after the request data above, so the switch is evaluated per request and not frozen into
  // the prerendered shell at build time.
  const demoEnabled = isDemoLoginEnabled(serverEnv.DEMO_LOGIN_ENABLED);
  return (
    <>
      <LoginForm
        initialError={
          error === "no-access" ? "บัญชีนี้ไม่มีสิทธิ์เข้าใช้งาน" : undefined
        }
      />
      {demoEnabled ? <DemoLoginButtons /> : null}
    </>
  );
}

export default function LoginPage(props: PageProps<"/login">) {
  return (
    <div className="flex flex-col gap-4">
      <h1 className="text-[28px] font-bold">เข้าสู่ระบบ</h1>
      <Suspense fallback={<LoginForm />}>
        <LoginNotice searchParams={props.searchParams} />
      </Suspense>
    </div>
  );
}
