"use client";

import { useState } from "react";

import { useFeatures } from "@/components/features-provider";
import {
  explicitTrackingValues,
  initialTrackingState,
  setTrackingFlag,
  type CustomerTrackingDefaults,
  type ExplicitTracking,
  type TrackingState,
} from "@/features/products/tracking-defaults";

// The tracking boxes of a NEW product. They show what the chosen customer's defaults give (then
// the app setting for serials); choosing another customer shows that customer's defaults. Only
// a box the user changed is sent, so the database fills the rest (docs: A4c).
export function useTrackingBoxes(
  customer: CustomerTrackingDefaults | null,
  customerId: string,
  serialDefault: boolean,
) {
  const features = useFeatures();
  const [state, setState] = useState<TrackingState>(() =>
    initialTrackingState(customer, serialDefault, features),
  );
  const [forCustomer, setForCustomer] = useState(customerId);
  // Another customer: show that customer's defaults and forget earlier changes. Adjusting state
  // while rendering is React's documented way to reset state when an input changes.
  if (forCustomer !== customerId) {
    setForCustomer(customerId);
    setState(initialTrackingState(customer, serialDefault, features));
  }
  return {
    state,
    explicit: explicitTrackingValues(state),
    set: (field: "lots" | "expiry" | "serial", checked: boolean) =>
      setState((current) => setTrackingFlag(current, field, checked)),
  };
}

// Hidden inputs for the boxes the user changed (form submit).
export function ExplicitTrackingInputs({
  explicit,
}: {
  explicit: ExplicitTracking;
}) {
  return (
    <>
      {Object.entries(explicit).map(([name, value]) => (
        <input key={name} type="hidden" name={name} value={value} />
      ))}
    </>
  );
}

function Box({
  id,
  label,
  hint,
  checked,
  disabled,
  onChange,
}: {
  id: string;
  label: string;
  hint: string;
  checked: boolean;
  disabled?: boolean;
  onChange: (checked: boolean) => void;
}) {
  return (
    <div className="flex flex-col gap-1">
      <label
        htmlFor={id}
        className="flex min-h-12 items-center gap-3 text-base font-semibold"
      >
        <input
          id={id}
          type="checkbox"
          className="size-6 accent-foreground"
          checked={checked}
          disabled={disabled}
          onChange={(event) => onChange(event.target.checked)}
        />
        {label}
      </label>
      <p className="text-sm text-muted-foreground">{hint}</p>
    </div>
  );
}

export function TrackingBoxes({
  state,
  onChange,
  idPrefix = "track",
  customerChosen,
}: {
  state: TrackingState;
  onChange: (field: "lots" | "expiry" | "serial", checked: boolean) => void;
  idPrefix?: string;
  customerChosen: boolean;
}) {
  const features = useFeatures();
  return (
    <div className="flex flex-col gap-2" data-testid="tracking-boxes">
      <p className="text-sm text-muted-foreground">
        {customerChosen
          ? "ค่าที่ติ๊กไว้มาจากค่าเริ่มต้นของเจ้าของสินค้า แก้ได้ถ้าสินค้านี้ต่างออกไป"
          : "เลือกเจ้าของสินค้าก่อน ระบบจะแสดงค่าเริ่มต้นของเจ้าของสินค้านั้น"}
      </p>
      {features.lots ? (
        <>
          <Box
            id={`${idPrefix}-lots`}
            label="ติดตามล็อต"
            hint="เก็บเลขล็อตการผลิตของสินค้า"
            checked={state.flags.lots}
            onChange={(checked) => onChange("lots", checked)}
          />
          <Box
            id={`${idPrefix}-expiry`}
            label="ติดตามวันหมดอายุ (BBD)"
            hint="เก็บวันหมดอายุของแต่ละล็อต (ถ้าติ๊ก ระบบจะติดตามล็อตให้ด้วย)"
            checked={state.flags.expiry}
            onChange={(checked) => onChange("expiry", checked)}
          />
        </>
      ) : null}
      {features.serials ? (
        <Box
          id={`${idPrefix}-serial`}
          label="ติดตามเลขประจำเครื่อง (Serial)"
          hint="ต้องสแกน/ใส่ Serial ทุกชิ้นตอนรับเข้าและตอนหยิบ"
          checked={state.flags.serial}
          onChange={(checked) => onChange("serial", checked)}
        />
      ) : null}
    </div>
  );
}
