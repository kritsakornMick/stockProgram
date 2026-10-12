"use client";

import {
  CheckCircle2Icon,
  ClipboardCheckIcon,
  SendIcon,
  XCircleIcon,
} from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";

import { FormField, FormMessage } from "@/components/form-controls";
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
  approveStockCountAction,
  cancelStockCountAction,
  listUncountedAction,
  submitStockCountAction,
} from "@/features/counts/actions";
import type { CountStatus, UncountedRow } from "@/features/counts/types";
import { useRequestKey } from "@/features/stock/hooks";
import type { ActionError } from "@/lib/errors";
import { feedback } from "@/lib/feedback";

function ErrorLine({ error }: { error: ActionError | null }) {
  if (!error) return null;
  return (
    <FormMessage>
      {error.message}
      {error.detail ? ` (${error.detail})` : ""}
    </FormMessage>
  );
}

// "ส่งตรวจนับ": when stock rows in the scope were never counted, the database refuses with
// UNCOUNTED_LINES. The list of those rows is shown (no quantities), and the counter either goes
// back to count them or confirms that they hold nothing, which counts them as 0.
function SubmitCount({ countId }: { countId: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ActionError | null>(null);
  const [uncounted, setUncounted] = useState<UncountedRow[] | null>(null);
  const { keyFor, done } = useRequestKey();

  async function submit(confirm: boolean) {
    setBusy(true);
    setError(null);
    const result = await submitStockCountAction({
      countId,
      confirmUncountedZero: confirm,
      idempotencyKey: keyFor(`submit:${countId}:${confirm}`),
    });
    if (result.ok) {
      setBusy(false);
      done();
      feedback("success");
      toast.success("ส่งตรวจนับแล้ว รอผู้ดูแลระบบอนุมัติ");
      router.refresh();
      return;
    }
    if (result.error.code === "UNCOUNTED_LINES") {
      const list = await listUncountedAction({ countId });
      setBusy(false);
      feedback("warning");
      if (list.ok) {
        setUncounted(list.data);
        return;
      }
    } else {
      setBusy(false);
    }
    feedback("error");
    setError(result.error);
  }

  return (
    <div className="flex flex-col gap-3">
      <ErrorLine error={error} />
      {uncounted ? (
        <section
          className="flex flex-col gap-3 rounded-xl border border-warning bg-warning-soft p-4 text-warning-soft-foreground"
          data-testid="uncounted-panel"
        >
          <h2 className="text-lg font-semibold">
            ยังมีสต็อกในระบบที่ยังไม่ได้นับ{" "}
            {uncounted.length.toLocaleString("th-TH")} รายการ
          </h2>
          <ul
            className="flex flex-col gap-1 text-base"
            data-testid="uncounted-list"
          >
            {uncounted.slice(0, 50).map((row) => (
              <li key={`${row.productId}-${row.locationId}-${row.lotId ?? ""}`}>
                <span className="font-mono font-semibold">{row.sku}</span>{" "}
                {row.productName} · ตำแหน่ง{" "}
                <span className="font-mono">{row.locationCode}</span>
                {row.lotNo ? ` · ล็อต ${row.lotNo}` : ""}
              </li>
            ))}
          </ul>
          <p className="text-base">
            ถ้านับแล้วไม่มีของอยู่ตรงนั้นจริง กด &quot;ยืนยันว่าไม่มีของ&quot;
            ระบบจะนับเป็น 0 ถ้ายังไม่ได้นับ ให้กลับไปนับก่อน
          </p>
          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              variant="danger"
              disabled={busy}
              onClick={() => void submit(true)}
              data-testid="confirm-uncounted-zero"
            >
              ยืนยันว่าไม่มีของ นับเป็น 0 แล้วส่งตรวจนับ
            </Button>
            <Link
              href={`/counts/${countId}/scan`}
              className="inline-flex h-11 items-center rounded-full border border-border bg-secondary px-4 text-base font-semibold text-secondary-foreground"
            >
              กลับไปนับต่อ
            </Link>
          </div>
        </section>
      ) : (
        <Button
          type="button"
          variant="secondary"
          disabled={busy}
          onClick={() => void submit(false)}
          data-testid="count-submit"
        >
          <SendIcon aria-hidden="true" />
          {busy ? "กำลังส่ง…" : "ส่งตรวจนับ"}
        </Button>
      )}
    </div>
  );
}

// The final confirmation of an approval, with the totals the admin is about to apply.
function ApproveCount({
  countId,
  summary,
}: {
  countId: string;
  summary: {
    lines: number;
    zeroVarianceLines: number;
    accuracyPct: number | null;
    unitsOver: number;
    unitsShort: number;
  } | null;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ActionError | null>(null);
  const { keyFor, done } = useRequestKey();

  async function approve() {
    setBusy(true);
    setError(null);
    const result = await approveStockCountAction({
      countId,
      idempotencyKey: keyFor(`approve:${countId}`),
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
    toast.success("อนุมัติแล้ว ปรับสต็อกตามผลการนับเรียบร้อย");
    router.refresh();
  }

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger render={<Button data-testid="count-approve" />}>
        <CheckCircle2Icon aria-hidden="true" />
        อนุมัติและปรับสต็อก
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle className="text-lg font-semibold">
            อนุมัติผลการนับนี้?
          </DialogTitle>
          <DialogDescription className="text-base">
            ระบบจะปรับสต็อกเท่ากับผลต่างที่นับได้ (นับได้ − ยอดในระบบตอนนับ)
            ปรับแล้วย้อนกลับไม่ได้ ถ้าผิดต้องบันทึกรายการปรับยอดใหม่
          </DialogDescription>
        </DialogHeader>
        {summary ? (
          <dl
            className="grid grid-cols-2 gap-3 text-base"
            data-testid="approve-summary"
          >
            <div>
              <dt className="text-[13px] text-muted-foreground">
                รายการที่นับ
              </dt>
              <dd className="font-bold tabular-nums">
                {summary.lines.toLocaleString("th-TH")}
              </dd>
            </div>
            <div>
              <dt className="text-[13px] text-muted-foreground">ความแม่นยำ</dt>
              <dd className="font-bold tabular-nums">
                {summary.accuracyPct === null
                  ? "-"
                  : `${summary.accuracyPct.toLocaleString("th-TH")}%`}
              </dd>
            </div>
            <div>
              <dt className="text-[13px] text-muted-foreground">
                นับได้เกิน (ชิ้น)
              </dt>
              <dd className="font-bold tabular-nums">
                +{summary.unitsOver.toLocaleString("th-TH")}
              </dd>
            </div>
            <div>
              <dt className="text-[13px] text-muted-foreground">
                นับได้ขาด (ชิ้น)
              </dt>
              <dd className="font-bold tabular-nums">
                −{summary.unitsShort.toLocaleString("th-TH")}
              </dd>
            </div>
          </dl>
        ) : null}
        <ErrorLine error={error} />
        <DialogFooter className="flex-col gap-2 sm:flex-row sm:justify-end">
          <Button
            type="button"
            variant="secondary"
            onClick={() => setOpen(false)}
          >
            ยังไม่อนุมัติ
          </Button>
          <Button
            type="button"
            disabled={busy}
            onClick={() => void approve()}
            data-testid="approve-confirm"
          >
            {busy ? "กำลังอนุมัติ…" : "ยืนยันอนุมัติ"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function CancelCount({ countId }: { countId: string }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ActionError | null>(null);
  const { keyFor, done } = useRequestKey();

  async function cancel() {
    setBusy(true);
    setError(null);
    const request = { countId, reason: reason.trim() };
    const result = await cancelStockCountAction({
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
    toast.success("ยกเลิกใบนับสต็อกแล้ว");
    router.refresh();
  }

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger
        render={<Button variant="destructive" data-testid="count-cancel" />}
      >
        <XCircleIcon aria-hidden="true" />
        ยกเลิกใบนับ
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle className="text-lg font-semibold">
            ยกเลิกใบนับสต็อกนี้?
          </DialogTitle>
          <DialogDescription className="text-base">
            ยกเลิกแล้วจะไม่ปรับสต็อกเลย ผลที่นับไว้จะเก็บไว้เป็นประวัติ
          </DialogDescription>
        </DialogHeader>
        <form
          className="flex flex-col gap-4"
          noValidate
          onSubmit={(event) => {
            event.preventDefault();
            if (!busy) void cancel();
          }}
        >
          <ErrorLine error={error} />
          <FormField
            label="เหตุผลที่ยกเลิก"
            htmlFor="count-cancel-reason"
            required
            hint="อย่างน้อย 5 ตัวอักษร"
          >
            <Input
              id="count-cancel-reason"
              data-testid="count-cancel-reason"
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
              data-testid="count-cancel-confirm"
            >
              {busy ? "กำลังยกเลิก…" : "ยืนยันยกเลิกใบนับ"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

// The buttons of the count page, by status and role. The database checks the same rules again.
export function CountActions({
  countId,
  status,
  isAdmin,
  summary,
}: {
  countId: string;
  status: CountStatus;
  isAdmin: boolean;
  summary: {
    lines: number;
    zeroVarianceLines: number;
    accuracyPct: number | null;
    unitsOver: number;
    unitsShort: number;
  } | null;
}) {
  if (status === "approved" || status === "cancelled") return null;
  return (
    <div className="flex flex-col gap-3" data-testid="count-actions">
      {status === "open" ? (
        <>
          <div className="flex flex-wrap gap-2">
            <Link
              href={`/counts/${countId}/scan`}
              data-testid="count-go-scan"
              className="inline-flex h-11 items-center justify-center gap-2 rounded-full bg-primary px-4 text-base font-semibold text-primary-foreground hover:bg-primary-hover"
            >
              <ClipboardCheckIcon aria-hidden="true" />
              ไปหน้านับ
            </Link>
            {isAdmin ? <CancelCount countId={countId} /> : null}
          </div>
          <SubmitCount countId={countId} />
        </>
      ) : isAdmin ? (
        <div className="flex flex-wrap gap-2">
          <ApproveCount countId={countId} summary={summary} />
          <CancelCount countId={countId} />
        </div>
      ) : (
        <p className="rounded-md bg-muted p-3 text-base">
          ส่งตรวจนับแล้ว รอผู้ดูแลระบบอนุมัติ
        </p>
      )}
    </div>
  );
}
