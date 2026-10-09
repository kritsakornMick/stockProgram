"use client";

import { ActionForm } from "@/components/action-form";
import { SaveIcon, UserPlusIcon } from "lucide-react";
import { useActionState, useEffect, useState } from "react";
import { toast } from "sonner";

import {
  FormField,
  FormGrid,
  FormMessage,
  NativeSelect,
} from "@/components/form-controls";
import { LinkButton } from "@/components/link-button";
import { OneTimeSecret } from "@/components/one-time-secret";
import { SubmitButton } from "@/components/submit-button";
import { Input } from "@/components/ui/input";
import { createUserAction, updateUserAction } from "@/features/users/actions";
import type { CustomerOption } from "@/features/customers/queries";
import type { AppRole } from "@/lib/access";

type Defaults = {
  id?: string;
  email?: string;
  fullName?: string;
  role?: AppRole;
  customerId?: string | null;
};

const ROLE_OPTIONS: { value: AppRole; label: string }[] = [
  { value: "staff", label: "พนักงานคลัง" },
  { value: "admin", label: "ผู้ดูแลระบบ" },
  { value: "customer", label: "เจ้าของสินค้า (ร้านค้า)" },
];

export function UserForm({
  mode,
  customers,
  defaults = {},
}: {
  mode: "create" | "edit";
  customers: CustomerOption[];
  defaults?: Defaults;
}) {
  const [state, formAction] = useActionState(
    mode === "create" ? createUserAction : updateUserAction,
    null,
  );
  const [role, setRole] = useState<AppRole>(defaults.role ?? "staff");
  const fieldErrors = state?.ok === false ? state.fieldErrors : undefined;

  useEffect(() => {
    if (mode === "edit" && state?.ok && state.message) {
      toast.success(state.message);
    }
  }, [mode, state]);

  if (mode === "create" && state?.ok && state.data?.tempPassword) {
    return (
      <div className="flex flex-col gap-4">
        <FormMessage tone="success">
          สร้างผู้ใช้ {state.data.email} เรียบร้อย
        </FormMessage>
        <OneTimeSecret
          label="รหัสผ่านชั่วคราว"
          value={state.data.tempPassword}
        />
        <p className="text-base text-muted-foreground">
          ผู้ใช้ต้องตั้งรหัสผ่านใหม่ตอนเข้าสู่ระบบครั้งแรก
        </p>
        <div className="flex flex-wrap gap-2">
          <LinkButton href="/admin/users/new" variant="secondary">
            <UserPlusIcon aria-hidden="true" />
            สร้างผู้ใช้อีกคน
          </LinkButton>
          <LinkButton href="/admin/users" variant="ghost">
            กลับไปรายชื่อผู้ใช้
          </LinkButton>
        </div>
      </div>
    );
  }

  return (
    <ActionForm
      action={formAction}
      className="flex max-w-3xl flex-col gap-4"
      noValidate
    >
      {state?.ok === false && state.error ? (
        <FormMessage>{state.error}</FormMessage>
      ) : null}
      {defaults.id ? (
        <input type="hidden" name="id" value={defaults.id} />
      ) : null}

      <FormGrid>
        {mode === "create" ? (
          <FormField
            label="อีเมล"
            htmlFor="email"
            required
            error={fieldErrors?.email}
          >
            <Input
              id="email"
              name="email"
              type="email"
              inputMode="email"
              autoComplete="off"
              aria-invalid={fieldErrors?.email ? true : undefined}
            />
          </FormField>
        ) : (
          <FormField label="อีเมล" htmlFor="email-readonly">
            <Input
              id="email-readonly"
              value={defaults.email ?? ""}
              disabled
              readOnly
            />
          </FormField>
        )}

        <FormField
          label="ชื่อ-นามสกุล"
          htmlFor="fullName"
          required
          error={fieldErrors?.fullName}
        >
          <Input
            id="fullName"
            name="fullName"
            defaultValue={defaults.fullName ?? ""}
            autoComplete="off"
            aria-invalid={fieldErrors?.fullName ? true : undefined}
          />
        </FormField>

        <FormField
          label="บทบาท"
          htmlFor="role"
          required
          error={fieldErrors?.role}
        >
          <NativeSelect
            id="role"
            name="role"
            value={role}
            onChange={(event) => setRole(event.target.value as AppRole)}
          >
            {ROLE_OPTIONS.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </NativeSelect>
        </FormField>

        {role === "customer" ? (
          <FormField
            label="เจ้าของสินค้า"
            htmlFor="customerId"
            required
            error={fieldErrors?.customerId}
          >
            <NativeSelect
              id="customerId"
              name="customerId"
              defaultValue={defaults.customerId ?? ""}
              aria-invalid={fieldErrors?.customerId ? true : undefined}
            >
              <option value="">เลือกเจ้าของสินค้า</option>
              {customers.map((customer) => (
                <option key={customer.id} value={customer.id}>
                  {customer.code} · {customer.name}
                </option>
              ))}
            </NativeSelect>
          </FormField>
        ) : null}
      </FormGrid>

      <div className="flex flex-wrap gap-2">
        <SubmitButton>
          {mode === "create" ? (
            <UserPlusIcon aria-hidden="true" />
          ) : (
            <SaveIcon aria-hidden="true" />
          )}
          {mode === "create" ? "สร้างผู้ใช้" : "บันทึก"}
        </SubmitButton>
        <LinkButton href="/admin/users" variant="secondary">
          ยกเลิก
        </LinkButton>
      </div>
    </ActionForm>
  );
}
