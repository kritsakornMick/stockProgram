"use client";

import { FormField, NativeSelect } from "@/components/form-controls";
import { Input } from "@/components/ui/input";
import { CARRIERS } from "@/lib/carriers";

// The value of the carrier select that means "type the name": the shipment then stores the typed
// name (the carrier column is free text up to 60 characters).
export const OTHER_CARRIER = "OTHER";

// The carrier the database stores: a carrier code, or the typed name of another carrier.
export function carrierValue(choice: string, otherName: string): string {
  return choice === OTHER_CARRIER ? otherName.trim() : choice;
}

export function CarrierSelect({
  idPrefix,
  choice,
  otherName,
  onChoice,
  onOtherName,
  error,
  optional = false,
}: {
  idPrefix: string;
  choice: string;
  otherName: string;
  onChoice: (value: string) => void;
  onOtherName: (value: string) => void;
  error?: string;
  optional?: boolean;
}) {
  return (
    <>
      <FormField label="ขนส่ง" htmlFor={`${idPrefix}-carrier`} error={error}>
        <NativeSelect
          id={`${idPrefix}-carrier`}
          value={choice}
          onChange={(event) => onChoice(event.target.value)}
        >
          <option value="">
            {optional ? "ยังไม่เลือก (ใส่ภายหลัง)" : "เลือกขนส่ง"}
          </option>
          {CARRIERS.filter((carrier) => carrier.code !== OTHER_CARRIER).map(
            (carrier) => (
              <option key={carrier.code} value={carrier.code}>
                {carrier.label}
              </option>
            ),
          )}
          <option value={OTHER_CARRIER}>อื่นๆ (พิมพ์ชื่อ)</option>
        </NativeSelect>
      </FormField>
      {choice === OTHER_CARRIER ? (
        <FormField label="ชื่อขนส่ง" htmlFor={`${idPrefix}-carrier-other`}>
          <Input
            id={`${idPrefix}-carrier-other`}
            value={otherName}
            maxLength={60}
            onChange={(event) => onOtherName(event.target.value)}
            autoComplete="off"
          />
        </FormField>
      ) : null}
    </>
  );
}
