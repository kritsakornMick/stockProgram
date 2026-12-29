"use client";

import {
  CheckCircle2Icon,
  PackageOpenIcon,
  SaveIcon,
  Trash2Icon,
} from "lucide-react";
import Link from "next/link";
import { useCallback, useRef, useState, type FormEvent } from "react";

import { findByCodeAction, moveStockAction } from "@/actions/stock";
import {
  FormField,
  FormGrid,
  FormMessage,
  NativeSelect,
} from "@/components/form-controls";
import { ProductPicker } from "@/components/product-picker";
import { ProductThumb } from "@/components/product-thumb";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useHydrated } from "@/components/use-hydrated";
import { formatDateCe } from "@/lib/dates";
import { feedback } from "@/lib/feedback";
import {
  checkLines,
  lineAvailable,
  linePieces,
  type MoveLine,
} from "@/lib/move-lines";
import { newId } from "@/lib/new-id";
import { useOnline } from "@/lib/online";
import type { Category, PickedProduct } from "@/lib/queries";
import { bangkokDateString } from "@/lib/report-dates";
import { formatPieces, hasPacks, UNIT_LABELS, unitsOf } from "@/lib/units";
import { cn } from "@/lib/utils";

const WORDS = {
  in: {
    party: "รับจาก",
    partyHint: "เช่น ชื่อบริษัทที่ส่งของมา หรือเลขที่ใบส่งของ",
    save: "บันทึกรับเข้า",
    done: "รับเข้าแล้ว",
  },
  out: {
    party: "เบิกให้ / ใช้ทำอะไร",
    partyHint: "เช่น ชื่อผู้เบิก แผนก หรือชื่องาน",
    save: "บันทึกเบิกออก",
    done: "เบิกออกแล้ว",
  },
} as const;

function newLine(product: PickedProduct): MoveLine {
  return {
    id: newId(),
    product,
    unit: unitsOf(product)[0] ?? "piece",
    qty: "",
    expiry: "",
  };
}

// The receive screen and the take-out screen: pick or scan products, type the quantities, save them all
// as one document.
export function MoveForm({
  kind,
  categories,
  first,
}: {
  kind: "in" | "out";
  categories: Category[];
  // The product whose page the person came from.
  first: PickedProduct | null;
}) {
  const words = WORDS[kind];
  const hydrated = useHydrated();
  const online = useOnline();
  const [lines, setLines] = useState<MoveLine[]>(() =>
    first ? [newLine(first)] : [],
  );
  const [party, setParty] = useState("");
  const [note, setNote] = useState("");
  const [tried, setTried] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState<{ docNo: string; pieces: number } | null>(
    null,
  );
  const [busy, setBusy] = useState(false);
  // One key per document: pressing the button again after a lost connection cannot save it twice. It
  // changes when what is typed changes.
  const request = useRef<{ content: string; key: string } | null>(null);
  const today = bangkokDateString();
  const problems = checkLines(kind, lines, today);

  // A product that already has a row waiting for its number goes back to that row (somebody scanned it
  // twice); otherwise it gets a new row, for example for another expiry date.
  const add = useCallback(
    (product: PickedProduct) => {
      setSaved(null);
      setError(null);
      const waiting = lines.find(
        (line) => line.product.id === product.id && line.qty.trim() === "",
      );
      const line = waiting ?? newLine(product);
      if (!waiting) setLines((current) => [...current, line]);
      // Ready to type the quantity straight after choosing the product.
      window.setTimeout(
        () => document.getElementById(`qty-${line.id}`)?.focus(),
        50,
      );
    },
    [lines],
  );

  const scan = useCallback(
    async (code: string) => {
      const product = await findByCodeAction(code).catch(() => null);
      if (!product) {
        feedback("error");
        setError(`ไม่พบสินค้ารหัสหรือบาร์โค้ด ${code}`);
        return;
      }
      feedback("success");
      add(product);
    },
    [add],
  );

  function change(id: string, values: Partial<MoveLine>) {
    setLines((current) =>
      current.map((line) => (line.id === id ? { ...line, ...values } : line)),
    );
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy || lines.length === 0) return;
    setTried(true);
    if (problems.size > 0) {
      const id = lines.find((line) => problems.has(line.id))?.id;
      document.getElementById(`qty-${id}`)?.focus();
      return;
    }
    const content = {
      kind,
      party,
      note,
      lines: lines.map((line) => ({
        product_id: line.product.id,
        unit: line.unit,
        qty: Number(line.qty.replace(/,/g, "")),
        expiry: line.expiry || null,
      })),
    };
    const text = JSON.stringify(content);
    if (request.current?.content !== text) {
      request.current = { content: text, key: newId() };
    }
    setBusy(true);
    setError(null);
    try {
      const result = await moveStockAction({
        ...content,
        key: request.current.key,
      });
      if (!result.ok) {
        feedback("error");
        setError(result.error);
        return;
      }
      feedback("success");
      setSaved({
        docNo: result.docNo,
        pieces: lines.reduce((sum, line) => sum + (linePieces(line) ?? 0), 0),
      });
      setLines([]);
      setParty("");
      setNote("");
      setTried(false);
      request.current = null;
      window.scrollTo({ top: 0 });
    } catch {
      feedback("error");
      setError("เชื่อมต่อไม่สำเร็จ กรุณากดบันทึกอีกครั้ง (ระบบไม่บันทึกซ้ำ)");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex max-w-4xl flex-col gap-4">
      {saved ? (
        <div
          role="status"
          data-testid="saved"
          className="flex flex-wrap items-center gap-x-4 gap-y-1 rounded-xl bg-success-soft p-4 text-success-soft-foreground"
        >
          <span className="flex items-center gap-2 text-lg font-bold">
            <CheckCircle2Icon className="size-6" aria-hidden="true" />
            {words.done} {saved.pieces.toLocaleString("th-TH")} ชิ้น
          </span>
          <Link
            href={`/history/${saved.docNo}`}
            className="font-mono font-semibold underline"
          >
            {saved.docNo}
          </Link>
        </div>
      ) : null}

      <ProductPicker
        kind={kind}
        categories={categories}
        onPick={add}
        onScan={scan}
      />

      {error ? <FormMessage>{error}</FormMessage> : null}

      <form
        method="post"
        onSubmit={submit}
        className="flex flex-col gap-4"
        noValidate
      >
        {lines.length === 0 ? (
          <div className="flex flex-col items-center gap-2 rounded-xl border border-dashed border-border bg-card px-4 py-8 text-center text-muted-foreground">
            <PackageOpenIcon className="size-8" aria-hidden="true" />
            ยังไม่ได้เลือกสินค้า
          </div>
        ) : (
          <ol className="flex flex-col gap-3" data-testid="lines">
            {lines.map((line) => {
              const { product } = line;
              const units = unitsOf(product);
              const pieces = linePieces(line);
              const problem = problems.get(line.id);
              // A missing number is only pointed out after the first try to save.
              const shown =
                problem && (tried || line.qty.trim() !== "") ? problem : null;
              return (
                <li
                  key={line.id}
                  data-testid="line"
                  className={cn(
                    "rounded-xl border bg-card p-4",
                    shown ? "border-danger" : "border-border",
                  )}
                >
                  <div className="flex items-start gap-3">
                    <ProductThumb file={product.imageFile} />
                    <div className="min-w-0 flex-1">
                      <p className="font-semibold">{product.name}</p>
                      <p className="text-[14px] text-muted-foreground">
                        <span className="font-mono">{product.code}</span> ·{" "}
                        {kind === "out"
                          ? `เบิกได้ ${formatPieces(lineAvailable(line, today), product)}`
                          : `มีอยู่ ${formatPieces(product.qty, product)}`}
                      </p>
                    </div>
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      aria-label={`เอา ${product.name} ออก`}
                      onClick={() =>
                        setLines((current) =>
                          current.filter((item) => item.id !== line.id),
                        )
                      }
                    >
                      <Trash2Icon aria-hidden="true" />
                    </Button>
                  </div>
                  <div className="mt-3 flex flex-wrap items-end gap-3">
                    <FormField
                      label="จำนวน"
                      htmlFor={`qty-${line.id}`}
                      className="w-28"
                    >
                      <Input
                        id={`qty-${line.id}`}
                        inputMode="numeric"
                        value={line.qty}
                        onChange={(event) =>
                          change(line.id, { qty: event.target.value })
                        }
                        // Enter goes back to choosing products; only the button saves.
                        onKeyDown={(event) => {
                          if (event.key !== "Enter") return;
                          event.preventDefault();
                          document.getElementById("scan-input")?.focus();
                        }}
                        className="text-right text-lg font-semibold tabular-nums"
                        autoComplete="off"
                      />
                    </FormField>
                    {units.length > 1 ? (
                      <FormField
                        label="หน่วย"
                        htmlFor={`unit-${line.id}`}
                        className="w-28"
                      >
                        <NativeSelect
                          id={`unit-${line.id}`}
                          value={line.unit}
                          onChange={(event) =>
                            change(line.id, {
                              unit: event.target.value as MoveLine["unit"],
                            })
                          }
                        >
                          {units.map((unit) => (
                            <option key={unit} value={unit}>
                              {UNIT_LABELS[unit]}
                            </option>
                          ))}
                        </NativeSelect>
                      </FormField>
                    ) : (
                      <span className="flex h-11 items-center text-base">
                        ชิ้น
                      </span>
                    )}
                    {product.tracksExpiry ? (
                      <FormField
                        label="วันหมดอายุ"
                        htmlFor={`expiry-${line.id}`}
                        className="min-w-52"
                      >
                        {kind === "in" ? (
                          <Input
                            id={`expiry-${line.id}`}
                            type="date"
                            min="2000-01-01"
                            max="2100-12-31"
                            value={line.expiry}
                            onChange={(event) =>
                              change(line.id, { expiry: event.target.value })
                            }
                          />
                        ) : (
                          <NativeSelect
                            id={`expiry-${line.id}`}
                            value={line.expiry}
                            onChange={(event) =>
                              change(line.id, { expiry: event.target.value })
                            }
                          >
                            <option value="">หมดอายุก่อน ออกก่อน</option>
                            {product.balances.flatMap((balance) =>
                              balance.expiry
                                ? [
                                    <option
                                      key={balance.expiry}
                                      value={balance.expiry}
                                    >
                                      {formatDateCe(balance.expiry)}
                                      {balance.expiry < today
                                        ? " (หมดอายุแล้ว)"
                                        : ""}{" "}
                                      มี {balance.qty.toLocaleString("th-TH")}{" "}
                                      ชิ้น
                                    </option>,
                                  ]
                                : [],
                            )}
                          </NativeSelect>
                        )}
                      </FormField>
                    ) : null}
                    {pieces !== null && hasPacks(product) ? (
                      <span className="flex h-11 items-center text-base text-muted-foreground">
                        = {pieces.toLocaleString("th-TH")} ชิ้น
                      </span>
                    ) : null}
                  </div>
                  {shown ? (
                    <p
                      role="alert"
                      className="mt-2 text-sm font-semibold text-danger"
                    >
                      {shown}
                    </p>
                  ) : null}
                </li>
              );
            })}
          </ol>
        )}

        {lines.length > 0 ? (
          <div className="flex flex-col gap-4 rounded-xl border border-border bg-card p-4">
            <FormGrid>
              <FormField
                label={words.party}
                htmlFor="party"
                hint={words.partyHint}
              >
                <Input
                  id="party"
                  value={party}
                  maxLength={200}
                  onChange={(event) => setParty(event.target.value)}
                  autoComplete="off"
                />
              </FormField>
              <FormField label="หมายเหตุ" htmlFor="note">
                <Input
                  id="note"
                  value={note}
                  maxLength={500}
                  onChange={(event) => setNote(event.target.value)}
                  autoComplete="off"
                />
              </FormField>
            </FormGrid>
            <Button
              type="submit"
              size="lg"
              disabled={busy || !hydrated || !online}
              data-testid="save"
              className="self-start max-sm:w-full"
            >
              <SaveIcon aria-hidden="true" />
              {busy ? "กำลังบันทึก…" : `${words.save} (${lines.length} รายการ)`}
            </Button>
          </div>
        ) : null}
      </form>
    </div>
  );
}
