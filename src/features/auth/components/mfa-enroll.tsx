"use client";

import { ShieldCheckIcon, SmartphoneIcon } from "lucide-react";
import { useState, type FormEvent } from "react";

import { useHydrated } from "@/components/use-hydrated";
import { HardRedirect } from "@/components/hard-redirect";
import { FormField, FormMessage } from "@/components/form-controls";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { mfaCodeSchema } from "@/features/auth/schemas";
import { createClient } from "@/lib/supabase/client";

type Enrollment = { factorId: string; qrCode: string; secret: string };

// Enrols an authenticator app (TOTP). The QR code and the secret come from Supabase's
// mfa.enroll(); the factor only counts once a 6-digit code has been verified.
export function MfaEnroll() {
  const [enrollment, setEnrollment] = useState<Enrollment | null>(null);
  const [error, setError] = useState<string>();
  const [codeError, setCodeError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const hydrated = useHydrated();

  async function start() {
    setBusy(true);
    setError(undefined);
    const supabase = createClient();

    // A half-finished earlier attempt leaves an unverified factor behind; remove it first.
    const { data: factors } = await supabase.auth.mfa.listFactors();
    for (const factor of factors?.all ?? []) {
      if (factor.status === "unverified") {
        await supabase.auth.mfa.unenroll({ factorId: factor.id });
      }
    }

    const { data, error: enrollError } = await supabase.auth.mfa.enroll({
      factorType: "totp",
      friendlyName: "Authenticator",
    });
    setBusy(false);
    if (enrollError || !data) {
      setError("ตั้งค่าไม่สำเร็จ กรุณาลองใหม่อีกครั้ง");
      return;
    }
    setEnrollment({
      factorId: data.id,
      qrCode: data.totp.qr_code,
      secret: data.totp.secret,
    });
  }

  async function verify(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!enrollment || busy) return;
    const code = mfaCodeSchema.safeParse(
      new FormData(event.currentTarget).get("code"),
    );
    if (!code.success) {
      setCodeError(code.error.issues[0]?.message);
      return;
    }
    setCodeError(undefined);
    setBusy(true);
    const supabase = createClient();
    const { error: verifyError } = await supabase.auth.mfa.challengeAndVerify({
      factorId: enrollment.factorId,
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

  if (!enrollment) {
    return (
      <div className="flex flex-col gap-4">
        <p className="text-base">
          บัญชีผู้ดูแลระบบต้องยืนยันตัวตนสองขั้นตอน ติดตั้งแอป Google
          Authenticator หรือ Microsoft Authenticator บนโทรศัพท์ของคุณ
          แล้วกดปุ่มด้านล่างเพื่อเริ่มตั้งค่า
        </p>
        {error ? <FormMessage>{error}</FormMessage> : null}
        <Button size="lg" onClick={start} disabled={busy || !hydrated}>
          <SmartphoneIcon aria-hidden="true" />
          {busy ? "กำลังเตรียม…" : "เริ่มตั้งค่า"}
        </Button>
      </div>
    );
  }

  return (
    <form
      method="post"
      onSubmit={verify}
      className="flex flex-col gap-4"
      noValidate
    >
      <ol className="flex list-decimal flex-col gap-1 pl-5 text-base">
        <li>เปิดแอป Authenticator แล้วสแกน QR code นี้</li>
        <li>กรอกรหัส 6 หลักที่แอปแสดง แล้วกดยืนยัน</li>
      </ol>
      <div className="flex justify-center rounded-md border border-border bg-white p-2">
        {/* A data: URL from Supabase: nothing to optimise, so a plain img is the right element. */}
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src={enrollment.qrCode}
          alt="QR code สำหรับแอป Authenticator"
          width={200}
          height={200}
        />
      </div>
      <p className="text-sm text-muted-foreground">
        สแกนไม่ได้? กรอกรหัสนี้ในแอปแทน:{" "}
        <span
          data-testid="mfa-secret"
          className="font-mono text-base break-all text-foreground"
        >
          {enrollment.secret}
        </span>
      </p>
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
        {busy ? "กำลังตรวจสอบ…" : "ยืนยันและเข้าใช้งาน"}
      </Button>
    </form>
  );
}
