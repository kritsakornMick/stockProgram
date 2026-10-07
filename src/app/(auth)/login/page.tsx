import type { Metadata } from "next";
import { Suspense } from "react";

import { LoginForm } from "@/features/auth/components/login-form";

export const metadata: Metadata = {
  title: "เข้าสู่ระบบ · Pinnacle Express",
};

async function LoginNotice({
  searchParams,
}: {
  searchParams: PageProps<"/login">["searchParams"];
}) {
  const { error } = await searchParams;
  return (
    <LoginForm
      initialError={
        error === "no-access" ? "บัญชีนี้ไม่มีสิทธิ์เข้าใช้งาน" : undefined
      }
    />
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
