"use client";

import {
  createContext,
  useContext,
  useTransition,
  type ComponentProps,
  type FormEvent,
} from "react";

// React 19 clears every field of a <form action={...}> once the action finishes, which would wipe
// what the user typed when the server answers with a validation error. ActionForm submits through
// onSubmit instead, so the fields keep their values; on success the page decides what to reset
// (a `key` change, a redirect, a toast).
const PendingContext = createContext(false);

export function useActionFormPending(): boolean {
  return useContext(PendingContext);
}

export function ActionForm({
  action,
  children,
  ...props
}: Omit<ComponentProps<"form">, "action" | "onSubmit"> & {
  action: (formData: FormData) => void;
}) {
  const [pending, startTransition] = useTransition();

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    const submitter = (event.nativeEvent as SubmitEvent).submitter;
    const formData = new FormData(
      event.currentTarget,
      submitter instanceof HTMLElement ? submitter : null,
    );
    // The transition stays pending until the server action (dispatched inside it) finishes.
    startTransition(() => {
      action(formData);
    });
  }

  return (
    <PendingContext value={pending}>
      {/* method=post: if the form is ever submitted natively, fields never reach the URL. */}
      <form method="post" {...props} onSubmit={onSubmit}>
        {children}
      </form>
    </PendingContext>
  );
}
