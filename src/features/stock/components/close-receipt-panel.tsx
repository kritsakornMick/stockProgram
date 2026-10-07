"use client";

import { LockIcon } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";

import { FormField, FormMessage } from "@/components/form-controls";
import { Button } from "@/components/ui/button";
import { useOnline } from "@/lib/realtime/online";
import { closeReceiptAction } from "@/features/stock/actions";
import { useRequestKey } from "@/features/stock/hooks";
import type { ReconciliationRow } from "@/features/stock/types";

const STATUS_TEXT: Record<ReconciliationRow["status"], string> = {
  ok: "ตรงกัน",
  short: "ขาด",
  over: "เกิน",
  unexpected: "ไม่อยู่ในรายการ Invoice",
  bbd_mismatch: "BBD ไม่ตรง",
};

// "ปิดใบรับ". When the received goods differ from the invoice the panel lists every difference
// and asks for a note (at least 5 characters). It is an inline panel, not a modal.
export function CloseReceiptPanel({
  receiptId,
  rows,
  hasExpected,
  hasLines,
}: {
  receiptId: string;
  rows: ReconciliationRow[];
  hasExpected: boolean;
  hasLines: boolean;
}) {
  const router = useRouter();
  const online = useOnline();
  const [open, setOpen] = useState(false);
  const [note, setNote] = useState("");
  const [error, setError] = useState<{ text: string; detail?: string } | null>(
    null,
  );
  const [busy, setBusy] = useState(false);
  const { keyFor, done } = useRequestKey();

  const differences = hasExpected
    ? rows.filter((row) => row.status !== "ok")
    : [];
  const needsNote = differences.length > 0;
  const noteOk = !needsNote || note.trim().length >= 5;

  async function close() {
    setBusy(true);
    setError(null);
    const payload = { receiptId, discrepancyNote: note.trim() || null };
    const result = await closeReceiptAction({
      ...payload,
      idempotencyKey: keyFor(JSON.stringify(payload)),
    });
    setBusy(false);
    if (!result.ok) {
      setError({ text: result.error.message, detail: result.error.detail });
      return;
    }
    done();
    toast.success("ปิดใบรับสินค้าแล้ว");
    router.refresh();
  }

  if (!open) {
    return (
      <Button type="button" onClick={() => setOpen(true)} disabled={!hasLines}>
        <LockIcon aria-hidden="true" />
        ปิดใบรับ
      </Button>
    );
  }

  return (
    <section
      className="flex flex-col gap-3 rounded-xl border border-border bg-card p-4"
      aria-label="ปิดใบรับ"
      data-testid="close-panel"
    >
      <h3 className="text-lg font-semibold">ปิดใบรับสินค้า</h3>
      {needsNote ? (
        <>
          <p className="text-base">
            จำนวนที่รับไม่ตรงกับ Invoice{" "}
            {differences.length.toLocaleString("th-TH")} รายการ
            ต้องอธิบายก่อนปิดใบรับ
          </p>
          <ul
            className="flex flex-col gap-1 text-base"
            data-testid="close-differences"
          >
            {differences.map((row) => (
              <li
                key={`${row.productId}-${row.lotNo ?? ""}-${row.status}`}
                className="rounded-md bg-warning-soft px-3 py-2 text-warning-soft-foreground"
              >
                <span className="font-mono font-semibold">{row.sku}</span>
                {row.lotNo ? ` ล็อต ${row.lotNo}` : ""} ·{" "}
                {STATUS_TEXT[row.status]}
                {row.difference !== null && row.difference !== 0
                  ? ` (${row.difference > 0 ? "+" : "−"}${Math.abs(row.difference).toLocaleString("th-TH")})`
                  : ""}
              </li>
            ))}
          </ul>
          <FormField
            label="หมายเหตุอธิบายความต่าง"
            htmlFor="close-note"
            required
            hint="อย่างน้อย 5 ตัวอักษร"
          >
            <textarea
              id="close-note"
              rows={3}
              className="w-full rounded-md border border-input bg-card p-3 text-base"
              value={note}
              onChange={(event) => setNote(event.target.value)}
            />
          </FormField>
        </>
      ) : (
        <p className="text-base">ปิดใบรับแล้วจะรับสินค้าเพิ่มในใบนี้ไม่ได้</p>
      )}
      {error ? (
        <FormMessage>
          {error.text}
          {error.detail ? ` (${error.detail})` : ""}
        </FormMessage>
      ) : null}
      <div className="flex flex-wrap gap-2">
        <Button
          type="button"
          variant="secondary"
          onClick={() => setOpen(false)}
        >
          ยกเลิก
        </Button>
        <Button
          type="button"
          onClick={close}
          disabled={busy || !noteOk || !online}
          data-testid="close-confirm"
        >
          {busy ? "กำลังปิด…" : "ยืนยันปิดใบรับ"}
        </Button>
      </div>
    </section>
  );
}
