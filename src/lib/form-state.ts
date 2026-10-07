import type { z } from "zod";

import type { ActionError } from "@/lib/errors";

// State returned by server actions used with useActionState: a form-level error, field-level
// Thai errors keyed by field name, or success. Never carries raw database errors.
export type FormState =
  | null
  | {
      ok: false;
      error?: string;
      fieldErrors?: Record<string, string>;
      // Extra lines shown under the error (for example the SKUs of an import conflict).
      detail?: string;
    }
  // data carries values the page shows once (for example a temporary password).
  | { ok: true; message?: string; data?: Record<string, string> };

// First message per field. Nested paths are joined with dots ("sizes.0.qty").
export function fieldErrorsFrom(error: z.ZodError): Record<string, string> {
  const errors: Record<string, string> = {};
  for (const issue of error.issues) {
    const key = issue.path.join(".") || "_form";
    if (!(key in errors)) errors[key] = issue.message;
  }
  return errors;
}

// Reads a FormData into a plain object of strings, so zod parses it. Checkboxes arrive as "on"
// and are handled by the schema (see booleanField in schemas).
export function formDataToObject(formData: FormData): Record<string, unknown> {
  const result: Record<string, unknown> = {};
  for (const [key, value] of formData.entries()) {
    if (typeof value === "string") result[key] = value;
  }
  return result;
}

// Turns an ActionError into the form-level failure state.
export function failureFrom(error: ActionError): FormState {
  return { ok: false, error: error.message, detail: error.detail };
}
