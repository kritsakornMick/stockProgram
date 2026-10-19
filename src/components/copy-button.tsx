"use client";

import { CheckIcon, CopyIcon } from "lucide-react";
import { useState } from "react";

import { cn } from "@/lib/utils";

// A small icon button that copies a value (a tracking number, a document number). Its name says
// what it copies; after a click the icon turns into a check and a hidden status line says
// "คัดลอกแล้ว" for screen readers. 44px on a phone, compact inside desktop tables.
export function CopyButton({
  value,
  label,
  className,
}: {
  value: string;
  // What is copied, for the button name: "คัดลอก" + label.
  label: string;
  className?: string;
}) {
  const [copied, setCopied] = useState(false);

  async function copy() {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      // The value stays on screen, so it can still be selected by hand.
      setCopied(false);
    }
  }

  return (
    <>
      <button
        type="button"
        onClick={() => void copy()}
        aria-label={`คัดลอก${label}`}
        title={copied ? "คัดลอกแล้ว" : `คัดลอก${label}`}
        data-testid="copy-button"
        className={cn(
          "inline-flex size-11 shrink-0 items-center justify-center rounded-full text-muted-foreground outline-none hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring md:size-8",
          copied && "text-success",
          className,
        )}
      >
        {copied ? (
          <CheckIcon className="size-4" aria-hidden="true" />
        ) : (
          <CopyIcon className="size-4" aria-hidden="true" />
        )}
      </button>
      <span role="status" className="sr-only">
        {copied ? "คัดลอกแล้ว" : ""}
      </span>
    </>
  );
}
