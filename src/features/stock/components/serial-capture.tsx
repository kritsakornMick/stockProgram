"use client";

import { XIcon } from "lucide-react";
import { useState } from "react";

import { FormField } from "@/components/form-controls";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { addSerial, addSerialLines } from "@/features/stock/serial-list";
import { feedback } from "@/lib/feedback";

// Serial numbers for goods coming in: scan (or type + Enter) the manufacturer's serial of each
// piece into the list, or tick "ให้ระบบสร้าง Serial ให้" and print labels afterwards. A serial that
// is already in the list turns red and is not added twice. Used by the invoice receipt screen and
// by quick receive, so both behave the same. The database has the last word (SERIAL_EXISTS ...).
export function SerialCapture({
  idPrefix,
  expected,
  serials,
  onSerialsChange,
  generate,
  onGenerateChange,
}: {
  idPrefix: string;
  // How many serials the quantity needs (pieces).
  expected: number;
  serials: string[];
  onSerialsChange: (serials: string[]) => void;
  generate: boolean;
  onGenerateChange: (generate: boolean) => void;
}) {
  const [problem, setProblem] = useState<string | null>(null);

  function add(raw: string) {
    const result = addSerial(serials, raw);
    if (result.ok) {
      setProblem(null);
      feedback("success");
      onSerialsChange(result.serials);
      return;
    }
    if (result.reason === "empty") return;
    feedback("error");
    setProblem(
      result.reason === "duplicate"
        ? `Serial ${raw.trim()} สแกนไปแล้ว ไม่เพิ่มซ้ำ`
        : result.reason === "too_long"
          ? "Serial ยาวเกิน 100 ตัวอักษร"
          : "Serial มากเกินไปในครั้งเดียว (สูงสุด 1,000)",
    );
  }

  function addPasted(text: string) {
    const merged = addSerialLines(serials, text);
    onSerialsChange(merged.serials);
    if (merged.duplicates.length > 0) {
      feedback("error");
      setProblem(`Serial ซ้ำ ไม่เพิ่ม: ${merged.duplicates.join(", ")}`);
    } else {
      setProblem(null);
      feedback("success");
    }
  }

  const count = serials.length;
  const matches = count === expected;

  return (
    <div className="flex flex-col gap-2" data-testid="serial-capture">
      <label className="flex min-h-12 items-center gap-3 text-base">
        <input
          type="checkbox"
          className="size-6 accent-foreground"
          checked={generate}
          onChange={(event) => {
            setProblem(null);
            onGenerateChange(event.target.checked);
          }}
        />
        ให้ระบบสร้าง Serial ให้ (พิมพ์ฉลากภายหลัง)
      </label>
      {generate ? null : (
        <>
          <FormField
            label="Serial จากผู้ผลิต (สแกนทีละชิ้น แล้วกด Enter)"
            htmlFor={`${idPrefix}-serial-scan`}
          >
            <Input
              id={`${idPrefix}-serial-scan`}
              data-testid="serial-scan"
              className="h-14 font-mono text-lg"
              autoComplete="off"
              autoCapitalize="off"
              autoCorrect="off"
              spellCheck={false}
              enterKeyHint="go"
              onKeyDown={(event) => {
                if (event.key !== "Enter") return;
                event.preventDefault();
                const input = event.currentTarget;
                const value = input.value;
                input.value = "";
                add(value);
              }}
              onPaste={(event) => {
                const text = event.clipboardData.getData("text");
                if (!/[\r\n]/.test(text)) return;
                event.preventDefault();
                addPasted(text);
              }}
            />
          </FormField>
          {problem ? (
            <p
              role="alert"
              data-testid="serial-problem"
              className="rounded-md bg-danger-soft p-3 text-base font-medium text-danger-soft-foreground"
            >
              {problem}
            </p>
          ) : null}
          <p
            className={
              matches
                ? "text-base font-semibold text-success"
                : "text-base font-semibold"
            }
            data-testid="serial-count"
          >
            Serial ตอนนี้ {count.toLocaleString("th-TH")} จาก{" "}
            {expected.toLocaleString("th-TH")} ชิ้น
          </p>
          {count > 0 ? (
            <ul
              className="flex max-h-48 flex-col gap-1 overflow-y-auto"
              aria-label="Serial ที่สแกนแล้ว"
              data-testid="serial-list"
            >
              {serials.map((serial) => (
                <li
                  key={serial}
                  className="flex items-center justify-between gap-2 rounded-md border border-border bg-card px-3 py-1 font-mono text-base"
                >
                  <span className="truncate">{serial}</span>
                  <Button
                    type="button"
                    variant="ghost"
                    aria-label={`เอา ${serial} ออก`}
                    onClick={() => {
                      setProblem(null);
                      onSerialsChange(serials.filter((s) => s !== serial));
                    }}
                  >
                    <XIcon aria-hidden="true" />
                    เอาออก
                  </Button>
                </li>
              ))}
            </ul>
          ) : null}
        </>
      )}
    </div>
  );
}
