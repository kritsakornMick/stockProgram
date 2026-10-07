"use client";

import { Loader2Icon } from "lucide-react";
import type { ComponentProps, ReactNode } from "react";
import { useFormStatus } from "react-dom";

import { useActionFormPending } from "@/components/action-form";
import { useHydrated } from "@/components/use-hydrated";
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
  // useFormStatus covers <form action={serverAction}> (sign out); ActionForm covers the rest.
  const { pending: formPending } = useFormStatus();
  const actionFormPending = useActionFormPending();
  const hydrated = useHydrated();
  const pending = formPending || actionFormPending;
  return (
    <Button
      type="submit"
      disabled={pending || disabled || !hydrated}
      {...props}
    >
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
