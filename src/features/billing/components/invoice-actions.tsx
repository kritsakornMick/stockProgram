"use client";

import {
  CheckCircle2Icon,
  PrinterIcon,
  RefreshCwIcon,
  XCircleIcon,
} from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";

import { FormField, FormMessage } from "@/components/form-controls";
import { LinkButton } from "@/components/link-button";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import {
  finalizeInvoiceAction,
  generateDraftAction,
  voidInvoiceAction,
} from "@/features/billing/actions";
import type { InvoiceStatus } from "@/features/billing/types";
import { useRequestKey } from "@/features/stock/hooks";
import type { ActionError } from "@/lib/errors";
import { feedback } from "@/lib/feedback";
import { formatAmount } from "@/lib/money";

function ErrorLine({ error }: { error: ActionError | null }) {
  if (!error) return null;
  return (
    <FormMessage>
      {error.message}
      {error.detail ? ` (${error.detail})` : ""}
    </FormMessage>
  );
}

function VoidInvoice({ invoiceId }: { invoiceId: string }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ActionError | null>(null);
  const { keyFor, done } = useRequestKey();

  async function submit() {
    setBusy(true);
    setError(null);
    const request = { invoiceId, reason: reason.trim() };
    const result = await voidInvoiceAction({
      ...request,
      idempotencyKey: keyFor(JSON.stringify(request)),
    });
    setBusy(false);
    if (!result.ok) {
      setError(result.error);
      return;
    }
    done();
    setOpen(false);
    toast.success("ยกเลิกใบแจ้งค่าบริการแล้ว สร้างฉบับร่างใหม่ของเดือนนี้ได้");
    router.refresh();
  }

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger
        render={<Button variant="destructive" data-testid="invoice-void" />}
      >
        <XCircleIcon aria-hidden="true" />
        ยกเลิกใบแจ้ง
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle className="text-lg font-semibold">
            ยกเลิกใบแจ้งค่าบริการนี้?
          </DialogTitle>
          <DialogDescription className="text-base">
            ใบแจ้งที่ยกเลิกยังเก็บไว้เป็นประวัติ (เลขที่ใบเดิมจะไม่ถูกใช้ซ้ำ)
            ลูกค้าจะไม่เห็นใบนี้อีก และสร้างฉบับร่างใหม่ของเดือนนี้ได้
          </DialogDescription>
        </DialogHeader>
        <form
          className="flex flex-col gap-4"
          noValidate
          onSubmit={(event) => {
            event.preventDefault();
            if (!busy) void submit();
          }}
        >
          <ErrorLine error={error} />
          <FormField
            label="เหตุผลที่ยกเลิก"
            htmlFor="void-reason"
            required
            hint="อย่างน้อย 5 ตัวอักษร"
          >
            <Input
              id="void-reason"
              data-testid="void-reason"
              value={reason}
              onChange={(event) => setReason(event.target.value)}
              autoComplete="off"
            />
          </FormField>
          <DialogFooter className="flex-col gap-2 sm:flex-row sm:justify-end">
            <Button
              type="button"
              variant="secondary"
              onClick={() => setOpen(false)}
            >
              ไม่ยกเลิก
            </Button>
            <Button
              type="submit"
              variant="danger"
              disabled={busy || reason.trim().length < 5}
              data-testid="void-confirm"
            >
              {busy ? "กำลังยกเลิก…" : "ยืนยันยกเลิกใบแจ้ง"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function FinalizeInvoice({
  invoiceId,
  total,
  customerCode,
  disabledReason,
}: {
  invoiceId: string;
  total: number;
  customerCode: string;
  disabledReason: string | null;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ActionError | null>(null);
  const { keyFor, done } = useRequestKey();

  async function finalize() {
    setBusy(true);
    setError(null);
    const result = await finalizeInvoiceAction({
      invoiceId,
      idempotencyKey: keyFor(`finalize:${invoiceId}`),
    });
    setBusy(false);
    if (!result.ok) {
      feedback("error");
      setError(result.error);
      return;
    }
    done();
    feedback("success");
    setOpen(false);
    toast.success(`ออกใบแจ้งค่าบริการแล้ว เลขที่ ${result.data.invoiceNo}`);
    router.refresh();
  }

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger
        render={
          <Button
            data-testid="invoice-finalize"
            disabled={disabledReason !== null}
          />
        }
      >
        <CheckCircle2Icon aria-hidden="true" />
        ออกใบแจ้งค่าบริการ
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle className="text-lg font-semibold">
            ออกใบแจ้งค่าบริการจริง?
          </DialogTitle>
          <DialogDescription className="text-base">
            ร้าน {customerCode} ยอดรวม {formatAmount(total)} บาท
            ออกแล้วแก้ไขไม่ได้ (ยกเลิกแล้วออกใหม่ได้) และลูกค้าจะเห็นใบนี้ในหน้า
            &quot;ค่าบริการ&quot;
          </DialogDescription>
        </DialogHeader>
        <ErrorLine error={error} />
        <DialogFooter className="flex-col gap-2 sm:flex-row sm:justify-end">
          <Button
            type="button"
            variant="secondary"
            onClick={() => setOpen(false)}
          >
            ยังไม่ออก
          </Button>
          <Button
            type="button"
            disabled={busy}
            onClick={() => void finalize()}
            data-testid="finalize-confirm"
          >
            {busy ? "กำลังออกใบแจ้ง…" : "ยืนยันออกใบแจ้ง"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// The buttons of the invoice page, by status. A draft can be computed again and finalized (the month
// must be over); a finalized invoice can be printed or voided.
export function InvoiceActions({
  invoiceId,
  customerId,
  periodMonth,
  status,
  isPreview,
  total,
  customerCode,
  monthClosed,
}: {
  invoiceId: string;
  customerId: string;
  periodMonth: string;
  status: InvoiceStatus;
  isPreview: boolean;
  total: number;
  customerCode: string;
  monthClosed: boolean;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ActionError | null>(null);
  const { keyFor, done } = useRequestKey();

  async function regenerate() {
    setBusy(true);
    setError(null);
    const result = await generateDraftAction({
      customerId,
      month: periodMonth.slice(0, 7),
      idempotencyKey: keyFor(`regen:${invoiceId}:${Date.now()}`),
    });
    setBusy(false);
    if (!result.ok) {
      feedback("error");
      setError(result.error);
      return;
    }
    done();
    toast.success("คำนวณฉบับร่างใหม่แล้ว");
    router.refresh();
  }

  const printHref = `/admin/billing/invoices/${invoiceId}/print`;
  return (
    <div className="flex flex-col gap-3" data-testid="invoice-actions">
      <ErrorLine error={error} />
      <div className="flex flex-wrap gap-2">
        {status === "draft" ? (
          <>
            <Button
              type="button"
              variant="secondary"
              disabled={busy}
              onClick={() => void regenerate()}
              data-testid="invoice-regenerate"
            >
              <RefreshCwIcon aria-hidden="true" />
              {busy ? "กำลังคำนวณ…" : "คำนวณใหม่"}
            </Button>
            <FinalizeInvoice
              invoiceId={invoiceId}
              total={total}
              customerCode={customerCode}
              disabledReason={monthClosed ? null : "เดือนยังไม่สิ้นสุด"}
            />
          </>
        ) : null}
        {status === "finalized" ? <VoidInvoice invoiceId={invoiceId} /> : null}
        <LinkButton
          href={printHref}
          variant="secondary"
          data-testid="invoice-print"
        >
          <PrinterIcon aria-hidden="true" />
          พิมพ์
        </LinkButton>
      </div>
      {status === "draft" && !monthClosed ? (
        <p
          className="text-base text-muted-foreground"
          data-testid="invoice-preview-note"
        >
          เดือนนี้ยังไม่สิ้นสุด จึงเป็นเพียงตัวอย่างระหว่างเดือน
          ออกใบแจ้งจริงได้หลังสิ้นเดือน
        </p>
      ) : null}
      {status === "draft" && monthClosed && isPreview ? (
        <p
          className="rounded-md bg-warning-soft p-3 text-base text-warning-soft-foreground"
          data-testid="invoice-stale-note"
        >
          ฉบับร่างนี้คำนวณก่อนสิ้นเดือน กด &quot;คำนวณใหม่&quot; ก่อนออกใบแจ้ง
        </p>
      ) : null}
    </div>
  );
}
