"use client";

import { CheckIcon, CopyIcon } from "lucide-react";
import { useState } from "react";

import { Button } from "@/components/ui/button";

// Shows a secret (a temporary password) once, with a copy button. The server never stores or
// logs it, so the page cannot show it again.
export function OneTimeSecret({
  label,
  value,
  note = "ส่งให้ผู้ใช้ทางช่องทางที่ปลอดภัย ระบบจะไม่แสดงอีก",
}: {
  label: string;
  value: string;
  note?: string;
}) {
  const [copied, setCopied] = useState(false);

  async function copy() {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  }

  return (
    <div className="flex flex-col gap-2 rounded-md border border-warning bg-warning-soft p-4">
      <p className="text-[13px] font-semibold text-warning-soft-foreground">
        {label}
      </p>
      <div className="flex flex-wrap items-center gap-3">
        <code
          data-testid="one-time-secret"
          className="rounded-sm bg-card px-3 py-2 font-mono text-lg break-all text-foreground"
        >
          {value}
        </code>
        <Button type="button" variant="secondary" onClick={copy}>
          {copied ? (
            <CheckIcon aria-hidden="true" />
          ) : (
            <CopyIcon aria-hidden="true" />
          )}
          {copied ? "คัดลอกแล้ว" : "คัดลอก"}
        </Button>
      </div>
      <p className="text-base font-medium text-warning-soft-foreground">
        {note}
      </p>
    </div>
  );
}
