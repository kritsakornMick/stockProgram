"use client";

import { ShieldCheckIcon } from "lucide-react";
import { useState, type FormEvent } from "react";

import { useHydrated } from "@/components/use-hydrated";
import { HardRedirect } from "@/components/hard-redirect";
import { FormField, FormMessage } from "@/components/form-controls";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { mfaCodeSchema } from "@/features/auth/schemas";
import { createClient } from "@/lib/supabase/client";

// Second step of sign-in: the 6-digit code from the authenticator app raises the session to aal2.
export function MfaVerify() {
  const [codeError, setCodeError] = useState<string>();
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const hydrated = useHydrated();

  async function verify(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const code = mfaCodeSchema.safeParse(
      new FormData(event.currentTarget).get("code"),
    );
    if (!code.success) {
      setCodeError(code.error.issues[0]?.message);
      return;
    }
    setCodeError(undefined);
    setError(undefined);
    setBusy(true);

    const supabase = createClient();
    const { data: factors } = await supabase.auth.mfa.listFactors();
    const factor = factors?.totp.find((item) => item.status === "verified");
    if (!factor) {
      setBusy(false);
      setError("ไม่พบการตั้งค่ายืนยันตัวตนสองขั้นตอนของบัญชีนี้");
      return;
    }

    const { error: verifyError } = await supabase.auth.mfa.challengeAndVerify({
      factorId: factor.id,
      code: code.data,
    });
    if (verifyError) {
      setBusy(false);
      setCodeError("รหัสไม่ถูกต้องหรือหมดอายุ กรุณาลองใหม่");
      return;
    }
    setDone(true);
  }

  if (done) return <HardRedirect to="/" />;

  return (
    <form
      method="post"
      onSubmit={verify}
      className="flex flex-col gap-4"
      noValidate
    >
      <p className="text-base">
        เปิดแอป Authenticator บนโทรศัพท์ แล้วกรอกรหัส 6 หลักของ Pinnacle Express
      </p>
      {error ? <FormMessage>{error}</FormMessage> : null}
      <FormField label="รหัส 6 หลัก" htmlFor="code" error={codeError}>
        <Input
          id="code"
          name="code"
          inputMode="numeric"
          autoComplete="one-time-code"
          maxLength={6}
          inputSize="lg"
          className="font-mono tracking-widest"
          aria-invalid={codeError ? true : undefined}
          autoFocus
        />
      </FormField>
      <Button type="submit" size="lg" disabled={busy || !hydrated}>
        <ShieldCheckIcon aria-hidden="true" />
        {busy ? "กำลังตรวจสอบ…" : "ยืนยัน"}
      </Button>
    </form>
  );
}
