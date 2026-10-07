"use client";

import { Loader2Icon } from "lucide-react";
import type { ComponentProps, ReactNode } from "react";
import { useFormStatus } from "react-dom";

import { useActionFormPending } from "@/components/action-form";
import { useHydrated } from "@/components/use-hydrated";
import { useOnline } from "@/lib/realtime/online";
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
  // Every form that uses this button changes data on the server: none can be sent offline.
  const online = useOnline();
  const pending = formPending || actionFormPending;
  return (
    <Button
      type="submit"
      disabled={pending || disabled || !hydrated || !online}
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
