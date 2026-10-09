"use client";

import { ChevronDownIcon } from "lucide-react";
import { useEffect, useRef, type ReactNode } from "react";

// Optional fields collapsed under "เพิ่มเติม" (DESIGN v2.7). It is a native <details>, so it opens
// and closes before the page is hydrated, and the fields inside are still part of the submitted
// form while it is closed. A field error inside it opens it, so the message is never hidden.
export function MoreFields({
  hasError = false,
  label = "เพิ่มเติม",
  children,
}: {
  hasError?: boolean;
  label?: string;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    if (hasError && ref.current) ref.current.open = true;
  }, [hasError]);

  return (
    <details
      ref={ref}
      data-testid="more-fields"
      className="group rounded-lg border border-border bg-card"
    >
      <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between rounded-lg px-4 text-base font-semibold outline-none focus-visible:ring-2 focus-visible:ring-ring [&::-webkit-details-marker]:hidden">
        {label}
        <ChevronDownIcon
          className="size-5 transition-transform group-open:rotate-180"
          aria-hidden="true"
        />
      </summary>
      <div className="flex flex-col gap-4 border-t border-border p-4">
        {children}
      </div>
    </details>
  );
}
