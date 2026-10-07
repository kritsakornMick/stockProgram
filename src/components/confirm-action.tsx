"use client";

import { ActionForm } from "@/components/action-form";
import { useActionState, useState, type ReactNode } from "react";
import { toast } from "sonner";

import { FormMessage } from "@/components/form-controls";
import { SubmitButton } from "@/components/submit-button";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import type { FormState } from "@/lib/form-state";

type ServerAction = (
  previous: FormState,
  formData: FormData,
) => Promise<FormState>;

// A button that asks for confirmation in a dialog before running a server action (deactivate,
// reset password, ...). The final button is solid red when `danger` is set (DESIGN §6). Not for
// use inside scan flows. `fields` become hidden inputs, e.g. the record id.
export function ConfirmAction({
  triggerLabel,
  triggerIcon,
  triggerVariant = "destructive",
  title,
  description,
  confirmLabel,
  danger = false,
  action,
  fields,
  onSuccess,
}: {
  triggerLabel: string;
  triggerIcon?: ReactNode;
  triggerVariant?: "destructive" | "secondary";
  title: string;
  description: string;
  confirmLabel: string;
  danger?: boolean;
  action: ServerAction;
  fields: Record<string, string>;
  // Receives the action's data (for example a temporary password) after success.
  onSuccess?: (data: Record<string, string> | undefined) => void;
}) {
  const [open, setOpen] = useState(false);
  // Side effects of a successful action run inside the action wrapper (not in an effect).
  const [state, formAction] = useActionState(
    async (previous: FormState, formData: FormData): Promise<FormState> => {
      const result = await action(previous, formData);
      if (result?.ok) {
        setOpen(false);
        if (result.message) toast.success(result.message);
        onSuccess?.(result.data);
      }
      return result;
    },
    null,
  );

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger render={<Button variant={triggerVariant} />}>
        {triggerIcon}
        {triggerLabel}
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle className="text-lg font-semibold">{title}</DialogTitle>
          <DialogDescription className="text-base">
            {description}
          </DialogDescription>
        </DialogHeader>
        <ActionForm action={formAction} className="flex flex-col gap-4">
          {Object.entries(fields).map(([name, value]) => (
            <input key={name} type="hidden" name={name} value={value} />
          ))}
          {state?.ok === false && state.error ? (
            <FormMessage>{state.error}</FormMessage>
          ) : null}
          <DialogFooter className="flex-col gap-2 sm:flex-row sm:justify-end">
            <Button
              type="button"
              variant="secondary"
              onClick={() => setOpen(false)}
            >
              ยกเลิก
            </Button>
            <SubmitButton variant={danger ? "danger" : "default"}>
              {confirmLabel}
            </SubmitButton>
          </DialogFooter>
        </ActionForm>
      </DialogContent>
    </Dialog>
  );
}
