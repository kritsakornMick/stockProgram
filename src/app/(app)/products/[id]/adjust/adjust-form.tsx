"use client";

import { PlusIcon, SaveIcon } from "lucide-react";
import { useRouter } from "next/navigation";
import { useRef, useState, type FormEvent } from "react";
import { toast } from "sonner";

import { adjustStockAction } from "@/actions/stock";
import { FormField, FormMessage } from "@/components/form-controls";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useHydrated } from "@/components/use-hydrated";
import { formatDateCe } from "@/lib/dates";
import { newId } from "@/lib/new-id";
import type { Balance, ProductRow } from "@/lib/queries";
import {
  formatPieces,
  splitPieces,
  UNIT_LABELS,
  unitSize,
  unitsOf,
  type Unit,
} from "@/lib/units";

type Row = {
  id: string;
  expiry: string | null;
  // A date the person added: goods that were found but are not in the system.
  added: boolean;
  expected: number;
  counted: Record<Unit, string>;
};

const EMPTY = { carton: "", pack: "", piece: "" };

function addedRow(): Row {
  return {
    id: newId(),
    expiry: null,
    added: true,
    expected: 0,
    counted: EMPTY,
  };
}

export function AdjustForm({
  product,
  balances,
}: {
  product: ProductRow;
  balances: Balance[];
}) {
  const router = useRouter();
  const hydrated = useHydrated();
  const units = unitsOf(product);
  const [rows, setRows] = useState<Row[]>(() => {
    if (product.tracksExpiry && balances.length === 0) return [addedRow()];
    const list = balances.length > 0 ? balances : [{ expiry: null, qty: 0 }];
    return list.map((balance) => {
      const split = splitPieces(balance.qty, product);
      return {
        id: balance.expiry ?? "all",
        expiry: balance.expiry,
        added: false,
        expected: balance.qty,
        counted: {
          carton: String(split.carton),
          pack: String(split.pack),
          piece: String(split.piece),
        },
      };
    });
  });
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const request = useRef<{ content: string; key: string } | null>(null);

  // Everything typed in the unit boxes as pieces; null when a box holds something else.
  function total(row: Row): number | null {
    let pieces = 0;
    for (const unit of units) {
      const text = row.counted[unit].replace(/,/g, "").trim() || "0";
      if (!/^\d{1,8}$/.test(text)) return null;
      pieces += Number(text) * (unitSize(unit, product) as number);
    }
    return pieces;
  }

  function change(id: string, values: Partial<Row>) {
    setRows((current) =>
      current.map((row) => (row.id === id ? { ...row, ...values } : row)),
    );
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    const lines = [];
    for (const row of rows) {
      const counted = total(row);
      if (counted === null) {
        setError("จำนวนที่นับได้ต้องเป็นตัวเลข");
        return;
      }
      if (row.added && !row.expiry) {
        setError("กรุณาใส่วันหมดอายุของแถวที่เพิ่ม");
        return;
      }
      if (counted === row.expected) continue;
      lines.push({
        product_id: product.id,
        expiry: row.expiry,
        expected: row.expected,
        counted,
      });
    }
    if (new Set(rows.map((row) => row.expiry)).size !== rows.length) {
      setError("มีวันหมดอายุซ้ำกัน กรุณารวมเป็นแถวเดียว");
      return;
    }
    if (lines.length === 0) {
      setError("ยอดที่นับตรงกับในระบบอยู่แล้ว ไม่มีอะไรต้องปรับ");
      return;
    }
    if (note.trim() === "") {
      setError("กรุณาใส่เหตุผลที่ปรับยอด");
      return;
    }
    const content = { note, lines };
    const text = JSON.stringify(content);
    if (request.current?.content !== text) {
      request.current = { content: text, key: newId() };
    }
    setBusy(true);
    setError(null);
    try {
      const result = await adjustStockAction({
        ...content,
        key: request.current.key,
      });
      if (!result.ok) {
        setError(result.error);
        return;
      }
      toast.success(`ปรับยอดแล้ว ${result.docNo}`);
      router.push(`/products/${product.id}`);
    } catch {
      setError("เชื่อมต่อไม่สำเร็จ กรุณากดบันทึกอีกครั้ง (ระบบไม่บันทึกซ้ำ)");
    } finally {
      setBusy(false);
    }
  }

  return (
    <form
      method="post"
      onSubmit={submit}
      className="flex max-w-3xl flex-col gap-4"
      noValidate
    >
      {error ? <FormMessage>{error}</FormMessage> : null}
      {rows.map((row) => {
        const counted = total(row);
        const diff = counted === null ? 0 : counted - row.expected;
        return (
          <fieldset
            key={row.id}
            data-testid="count-row"
            className="rounded-xl border border-border bg-card p-4"
          >
            <legend className="px-1 font-semibold">
              {row.added
                ? "วันหมดอายุที่ยังไม่มีในระบบ"
                : row.expiry
                  ? `หมดอายุ ${formatDateCe(row.expiry)}`
                  : "จำนวนที่นับได้จริง"}
            </legend>
            <div className="flex flex-wrap items-end gap-3">
              {row.added ? (
                <FormField label="วันหมดอายุ" htmlFor={`date-${row.id}`}>
                  <Input
                    id={`date-${row.id}`}
                    type="date"
                    value={row.expiry ?? ""}
                    onChange={(event) =>
                      change(row.id, { expiry: event.target.value || null })
                    }
                  />
                </FormField>
              ) : null}
              {units.map((unit) => (
                <FormField
                  key={unit}
                  label={UNIT_LABELS[unit]}
                  htmlFor={`${unit}-${row.id}`}
                  className="w-28"
                >
                  <Input
                    id={`${unit}-${row.id}`}
                    inputMode="numeric"
                    value={row.counted[unit]}
                    onChange={(event) =>
                      change(row.id, {
                        counted: { ...row.counted, [unit]: event.target.value },
                      })
                    }
                    className="text-right text-lg font-semibold tabular-nums"
                    autoComplete="off"
                  />
                </FormField>
              ))}
              <p className="flex min-h-11 flex-col justify-center text-[14px] text-muted-foreground">
                <span>ในระบบมี {formatPieces(row.expected, product)}</span>
                {diff !== 0 ? (
                  <strong className={diff > 0 ? "text-success" : "text-danger"}>
                    จะ{diff > 0 ? "เพิ่ม" : "ลด"}{" "}
                    {Math.abs(diff).toLocaleString("th-TH")} ชิ้น
                  </strong>
                ) : null}
              </p>
            </div>
          </fieldset>
        );
      })}
      {product.tracksExpiry ? (
        <Button
          type="button"
          variant="secondary"
          className="self-start"
          onClick={() => setRows((current) => [...current, addedRow()])}
        >
          <PlusIcon aria-hidden="true" />
          เพิ่มวันหมดอายุอื่น
        </Button>
      ) : null}
      <FormField label="เหตุผล" htmlFor="note" required>
        <Input
          id="note"
          value={note}
          maxLength={500}
          placeholder="เช่น นับสต็อกประจำเดือน, กล่องแตก 2 ชิ้น"
          onChange={(event) => setNote(event.target.value)}
          autoComplete="off"
        />
      </FormField>
      <div>
        <Button type="submit" size="lg" disabled={busy || !hydrated}>
          <SaveIcon aria-hidden="true" />
          {busy ? "กำลังบันทึก…" : "บันทึกการปรับยอด"}
        </Button>
      </div>
    </form>
  );
}
