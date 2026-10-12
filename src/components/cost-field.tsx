"use client";

import { FormField } from "@/components/form-controls";
import { Input } from "@/components/ui/input";
import { describeCostPerBase, isValidCostText } from "@/lib/money";
import { cn } from "@/lib/utils";

export type CostUomOption = { uom: string; qtyPerUnit: number };

// "ต้นทุนต่อหน่วย" with a unit switch (docs/phase-3b B). The cost can be typed per base unit (EA) or
// per pack (CS); for a pack the field shows what it is per EA ("= 20.00 บาท/EA"). The text is
// sent as typed: the database converts a pack cost to a cost per EA, and the app never calculates
// with money.
export function CostField({
  id,
  label = "ต้นทุนต่อหน่วย (บาท)",
  value,
  uom,
  baseUnit,
  options,
  onChange,
  onUomChange,
  hint,
}: {
  id: string;
  label?: string;
  value: string;
  // The unit the cost is typed per; the base unit when it equals baseUnit.
  uom: string;
  baseUnit: string;
  // The pack sizes of the product (the base unit is added by this component).
  options: CostUomOption[];
  onChange: (value: string) => void;
  onUomChange: (uom: string) => void;
  hint?: string;
}) {
  const all: CostUomOption[] = [{ uom: baseUnit, qtyPerUnit: 1 }, ...options];
  const selected = all.find((option) => option.uom === uom) ?? all[0];
  const text = value.trim();
  const invalid = text !== "" && !isValidCostText(text);
  const perBase =
    selected && selected.qtyPerUnit > 1 && !invalid && text !== ""
      ? describeCostPerBase(text, selected.qtyPerUnit, baseUnit)
      : null;

  return (
    <FormField
      label={label}
      htmlFor={id}
      error={
        invalid ? "ต้นทุนต้องเป็นตัวเลข ทศนิยมไม่เกิน 4 ตำแหน่ง" : undefined
      }
      hint={hint}
    >
      <div className="flex flex-wrap items-center gap-2">
        <Input
          id={id}
          inputMode="decimal"
          inputSize="lg"
          className="w-40 text-right tabular-nums"
          value={value}
          onChange={(event) =>
            onChange(event.target.value.replace(/[^0-9.]/g, "").slice(0, 16))
          }
          autoComplete="off"
          aria-invalid={invalid}
        />
        {all.length > 1 ? (
          <div
            className="flex items-center gap-2"
            role="group"
            aria-label="ต้นทุนต่อหน่วยนับ"
          >
            {all.map((option) => (
              <button
                key={option.uom}
                type="button"
                aria-pressed={selected?.uom === option.uom}
                onClick={() => onUomChange(option.uom)}
                className={cn(
                  "min-h-12 rounded-full border px-4 text-base font-semibold",
                  selected?.uom === option.uom
                    ? "border-primary bg-primary text-primary-foreground"
                    : "border-border bg-card",
                )}
              >
                ต่อ {option.uom}
              </button>
            ))}
          </div>
        ) : null}
        {perBase ? (
          <span
            className="text-base font-semibold tabular-nums"
            data-testid="cost-per-base"
          >
            {perBase}
          </span>
        ) : null}
      </div>
    </FormField>
  );
}
