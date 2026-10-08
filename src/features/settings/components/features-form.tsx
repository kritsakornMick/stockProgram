"use client";

import { SaveIcon } from "lucide-react";
import { useActionState, useEffect } from "react";
import { toast } from "sonner";

import { ActionForm } from "@/components/action-form";
import { CheckboxField, FormMessage } from "@/components/form-controls";
import { SubmitButton } from "@/components/submit-button";
import { updateFeaturesAction } from "@/features/settings/actions";
import { FEATURE_DEFINITIONS, type Features } from "@/lib/features";

// "ฟีเจอร์ที่ใช้": switch a feature off and its menu items, fields, columns, KPI cards and report
// filters disappear everywhere. Existing data is kept.
export function FeaturesForm({ features }: { features: Features }) {
  const [state, formAction] = useActionState(updateFeaturesAction, null);

  useEffect(() => {
    if (state?.ok && state.message) toast.success(state.message);
  }, [state]);

  return (
    <ActionForm
      action={formAction}
      className="flex max-w-xl flex-col gap-4"
      noValidate
      data-testid="features-form"
    >
      <h2 className="text-[22px] font-semibold">ฟีเจอร์ที่ใช้</h2>
      {state?.ok === false && state.error ? (
        <FormMessage>
          {state.error}
          {state.detail ? ` (${state.detail})` : ""}
        </FormMessage>
      ) : null}
      {FEATURE_DEFINITIONS.map((definition) => (
        <CheckboxField
          key={definition.key}
          id={`feature-${definition.key}`}
          name={definition.key}
          label={definition.label}
          hint={definition.hint}
          defaultChecked={features[definition.key]}
        />
      ))}
      <div>
        <SubmitButton>
          <SaveIcon aria-hidden="true" />
          บันทึกฟีเจอร์ที่ใช้
        </SubmitButton>
      </div>
    </ActionForm>
  );
}
