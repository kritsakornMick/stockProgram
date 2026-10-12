"use client";

import { CheckIcon, CopyIcon } from "lucide-react";
import { useState } from "react";

import { Button } from "@/components/ui/button";

// Shows a link and a "คัดลอกลิงก์" button (the merchant sends the public tracking link to the buyer).
export function CopyLink({ value }: { value: string }) {
  const [copied, setCopied] = useState(false);

  async function copy() {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2500);
    } catch {
      // The link stays visible in the box, so it can still be selected by hand.
      setCopied(false);
    }
  }

  return (
    <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
      <input
        readOnly
        value={value}
        aria-label="ลิงก์ติดตามพัสดุ"
        data-testid="tracking-link"
        onFocus={(event) => event.currentTarget.select()}
        className="h-11 min-w-0 flex-1 rounded-md border border-input bg-card px-3 font-mono text-[14px]"
      />
      <Button
        type="button"
        variant="secondary"
        onClick={() => void copy()}
        data-testid="copy-link"
      >
        {copied ? (
          <CheckIcon aria-hidden="true" />
        ) : (
          <CopyIcon aria-hidden="true" />
        )}
        {copied ? "คัดลอกแล้ว" : "คัดลอกลิงก์"}
      </Button>
    </div>
  );
}
