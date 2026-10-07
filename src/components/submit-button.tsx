"use client";

import { Loader2Icon } from "lucide-react";
import type { ComponentProps, ReactNode } from "react";
import { useFormStatus } from "react-dom";

import { Button } from "@/components/ui/button";

// Submit button for forms driven by server actions: disabled while the action runs, which
// together with the idempotency key protects against double submits (docs/STANDARDS.md §6).
export function SubmitButton({
  children,
  pendingLabel = "กำลังบันทึก…",
  disabled,
  ...props
}: Omit<ComponentProps<typeof Button>, "type"> & {
  children: ReactNode;
  pendingLabel?: string;
}) {
  const { pending } = useFormStatus();
  return (
    <Button type="submit" disabled={pending || disabled} {...props}>
      {pending ? (
        <>
          <Loader2Icon className="animate-spin" aria-hidden="true" />
          {pendingLabel}
        </>
      ) : (
        children
      )}
    </Button>
  );
}
