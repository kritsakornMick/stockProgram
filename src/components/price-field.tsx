"use client";

import { FormField } from "@/components/form-controls";
import { StatusBadge } from "@/components/status-badge";
import { Input } from "@/components/ui/input";
import {
  formatAmount,
  isFreePrice,
  isValidPriceText,
  pricePerBase,
} from "@/lib/money";
import { cn } from "@/lib/utils";

export type PriceUomOption = { uom: string; qtyPerUnit: number };

// "ราคาขาย/หน่วย" with a unit switch (docs/phase-3b E5): per EA or per pack (CS). For a pack the
// field shows what it is per EA. A price of 0 shows the badge "ไม่คิดราคา (ตัวอย่าง/โปรโมชัน)".
export function PriceField({
  id,
  label = "ราคาขาย/หน่วย (บาท)",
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
  uom: string;
  baseUnit: string;
  options: PriceUomOption[];
  onChange: (value: string) => void;
  onUomChange: (uom: string) => void;
  hint?: string;
}) {
  const all: PriceUomOption[] = [{ uom: baseUnit, qtyPerUnit: 1 }, ...options];
  const selected = all.find((option) => option.uom === uom) ?? all[0];
  const text = value.trim();
  const invalid = text !== "" && !isValidPriceText(text);
  const perBase =
    selected && selected.qtyPerUnit > 1 && !invalid && text !== ""
      ? pricePerBase(text, selected.qtyPerUnit)
      : null;

  return (
    <FormField
      label={label}
      htmlFor={id}
      error={invalid ? "ราคาต้องเป็นตัวเลข ทศนิยมไม่เกิน 2 ตำแหน่ง" : undefined}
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
            aria-label="ราคาต่อหน่วยนับ"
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
            data-testid="price-per-base"
          >
            = {formatAmount(perBase)} บาท/{baseUnit}
          </span>
        ) : null}
        {isFreePrice(value) ? (
          <span data-testid="free-price-badge">
            <StatusBadge status="price.free" size="scan" />
          </span>
        ) : null}
      </div>
    </FormField>
  );
}
