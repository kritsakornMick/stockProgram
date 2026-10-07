"use client";

import { ActionForm } from "@/components/action-form";
import { LayersIcon, PlusIcon } from "lucide-react";
import { useActionState, useEffect, useState } from "react";
import { toast } from "sonner";

import {
  FormField,
  FormMessage,
  NativeSelect,
} from "@/components/form-controls";
import { SubmitButton } from "@/components/submit-button";
import { Input } from "@/components/ui/input";
import {
  addLocationAction,
  bulkAddLocationsAction,
} from "@/features/warehouses/actions";
import {
  MAX_BULK_LOCATIONS,
  locationCount,
} from "@/features/warehouses/location-codes";

export function AddLocationForm({ warehouseId }: { warehouseId: string }) {
  const [state, formAction] = useActionState(addLocationAction, null);
  const fieldErrors = state?.ok === false ? state.fieldErrors : undefined;

  useEffect(() => {
    if (state?.ok && state.message) toast.success(state.message);
  }, [state]);

  return (
    <ActionForm
      action={formAction}
      key={state?.ok ? "added" : "editing"}
      className="flex flex-col gap-3"
      noValidate
    >
      <input type="hidden" name="warehouseId" value={warehouseId} />
      {state?.ok === false && state.error ? (
        <FormMessage>{state.error}</FormMessage>
      ) : null}
      <div className="grid gap-3 sm:grid-cols-[1fr_12rem]">
        <FormField
          label="รหัสตำแหน่ง"
          htmlFor="location-code"
          error={fieldErrors?.code}
          hint="เช่น A-01-01"
        >
          <Input
            id="location-code"
            name="code"
            className="font-mono uppercase"
            autoComplete="off"
            aria-invalid={fieldErrors?.code ? true : undefined}
          />
        </FormField>
        <FormField
          label="ประเภท"
          htmlFor="location-kind"
          error={fieldErrors?.kind}
        >
          <NativeSelect id="location-kind" name="kind" defaultValue="storage">
            <option value="storage">จัดเก็บ</option>
            <option value="shipping">รอส่ง</option>
          </NativeSelect>
        </FormField>
      </div>
      <div>
        <SubmitButton variant="secondary">
          <PlusIcon aria-hidden="true" />
          เพิ่มตำแหน่ง
        </SubmitButton>
      </div>
    </ActionForm>
  );
}

type Range = {
  rowFrom: string;
  rowTo: string;
  levelFrom: string;
  levelTo: string;
};

function parsedCount(range: Range): number | null {
  const numbers = Object.values(range).map((value) =>
    /^[0-9]{1,2}$/.test(value.trim()) ? Number(value) : NaN,
  );
  if (numbers.some((value) => Number.isNaN(value))) return null;
  const [rowFrom, rowTo, levelFrom, levelTo] = numbers as [
    number,
    number,
    number,
    number,
  ];
  return locationCount({ rowFrom, rowTo, levelFrom, levelTo });
}

export function BulkLocationForm({ warehouseId }: { warehouseId: string }) {
  const [state, formAction] = useActionState(bulkAddLocationsAction, null);
  const [zone, setZone] = useState("A");
  const [range, setRange] = useState<Range>({
    rowFrom: "1",
    rowTo: "10",
    levelFrom: "1",
    levelTo: "5",
  });
  const fieldErrors = state?.ok === false ? state.fieldErrors : undefined;
  const count = parsedCount(range);
  const tooMany = count !== null && count > MAX_BULK_LOCATIONS;

  useEffect(() => {
    if (state?.ok && state.message) toast.success(state.message);
  }, [state]);

  function numberField(name: keyof Range, label: string) {
    return (
      <FormField
        label={label}
        htmlFor={`bulk-${name}`}
        error={fieldErrors?.[name]}
      >
        <Input
          id={`bulk-${name}`}
          name={name}
          inputMode="numeric"
          value={range[name]}
          onChange={(event) =>
            setRange((previous) => ({
              ...previous,
              [name]: event.target.value,
            }))
          }
          aria-invalid={fieldErrors?.[name] ? true : undefined}
        />
      </FormField>
    );
  }

  return (
    <ActionForm action={formAction} className="flex flex-col gap-3" noValidate>
      <input type="hidden" name="warehouseId" value={warehouseId} />
      {state?.ok === false && state.error ? (
        <FormMessage>{state.error}</FormMessage>
      ) : null}
      <FormField
        label="โซน"
        htmlFor="bulk-zone"
        error={fieldErrors?.zone}
        hint="เช่น A จะได้รหัสแบบ A-01-01"
      >
        <Input
          id="bulk-zone"
          name="zone"
          value={zone}
          onChange={(event) => setZone(event.target.value)}
          className="font-mono uppercase"
          autoComplete="off"
          aria-invalid={fieldErrors?.zone ? true : undefined}
        />
      </FormField>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        {numberField("rowFrom", "แถวเริ่มต้น")}
        {numberField("rowTo", "แถวสิ้นสุด")}
        {numberField("levelFrom", "ชั้นเริ่มต้น")}
        {numberField("levelTo", "ชั้นสิ้นสุด")}
      </div>
      <p
        data-testid="bulk-preview"
        role="status"
        className={
          tooMany
            ? "text-base font-semibold text-danger"
            : "text-base font-semibold"
        }
      >
        {count === null
          ? "กรอกตัวเลขแถวและชั้น (1-99) เพื่อดูจำนวนตำแหน่ง"
          : tooMany
            ? `จะสร้าง ${count.toLocaleString("th-TH")} ตำแหน่ง เกินที่สร้างได้ครั้งละ ${MAX_BULK_LOCATIONS.toLocaleString("th-TH")}`
            : `จะสร้าง ${count.toLocaleString("th-TH")} ตำแหน่ง`}
      </p>
      <div>
        <SubmitButton
          disabled={count === null || count < 1 || tooMany}
          pendingLabel="กำลังสร้างตำแหน่ง…"
        >
          <LayersIcon aria-hidden="true" />
          สร้างตำแหน่งทั้งหมด
        </SubmitButton>
      </div>
    </ActionForm>
  );
}
