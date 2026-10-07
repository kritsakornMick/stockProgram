"use client";

import { LockIcon } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";

import { FormField, FormMessage } from "@/components/form-controls";
import { Button } from "@/components/ui/button";
import { useOnline } from "@/lib/realtime/online";
import { Input } from "@/components/ui/input";
import { closeIssueAction } from "@/features/stock/actions";
import { useRequestKey } from "@/features/stock/hooks";

// "ปิดใบเบิก": the delivery date and the delivery document number are required here, and may have
// been filled in later than when the issue was created.
export function CloseIssuePanel({
  issueId,
  initialDate,
  initialDoc,
  hasLines,
}: {
  issueId: string;
  initialDate: string | null;
  initialDoc: string | null;
  hasLines: boolean;
}) {
  const router = useRouter();
  const online = useOnline();
  const [open, setOpen] = useState(false);
  const [date, setDate] = useState(initialDate ?? "");
  const [doc, setDoc] = useState(initialDoc ?? "");
  const [error, setError] = useState<{ text: string; detail?: string } | null>(
    null,
  );
  const [busy, setBusy] = useState(false);
  const { keyFor, done } = useRequestKey();

  async function close() {
    setBusy(true);
    setError(null);
    const payload = {
      issueId,
      deliveredDate: date || null,
      deliveryDocNo: doc.trim() || null,
    };
    const result = await closeIssueAction({
      ...payload,
      idempotencyKey: keyFor(JSON.stringify(payload)),
    });
    setBusy(false);
    if (!result.ok) {
      setError({ text: result.error.message, detail: result.error.detail });
      return;
    }
    done();
    toast.success("ปิดใบเบิกแล้ว");
    router.refresh();
  }

  if (!open) {
    return (
      <Button type="button" onClick={() => setOpen(true)} disabled={!hasLines}>
        <LockIcon aria-hidden="true" />
        ปิดใบเบิก
      </Button>
    );
  }

  return (
    <section
      className="flex max-w-xl flex-col gap-3 rounded-xl border border-border bg-card p-4"
      aria-label="ปิดใบเบิก"
      data-testid="close-issue-panel"
    >
      <h3 className="text-lg font-semibold">ปิดใบเบิก/ส่งสินค้าออก</h3>
      <FormField
        label="เลขที่เอกสารการส่ง (Delivery Doc)"
        htmlFor="close-doc"
        required
      >
        <Input
          id="close-doc"
          value={doc}
          onChange={(event) => setDoc(event.target.value)}
          autoComplete="off"
        />
      </FormField>
      <FormField label="วันที่ส่ง" htmlFor="close-date" required>
        <Input
          id="close-date"
          type="date"
          value={date}
          onChange={(event) => setDate(event.target.value)}
        />
      </FormField>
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
          disabled={busy || !online}
          data-testid="close-issue-confirm"
        >
          {busy ? "กำลังปิด…" : "ยืนยันปิดใบเบิก"}
        </Button>
      </div>
    </section>
  );
}
