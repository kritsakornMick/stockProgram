"use client";

import {
  CheckCircle2Icon,
  PackageXIcon,
  SaveIcon,
  Undo2Icon,
  XCircleIcon,
} from "lucide-react";
import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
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
  cancelShipmentAction,
  setShipmentStatusAction,
  setShipmentTrackingAction,
} from "@/features/shipments/actions";
import {
  CarrierSelect,
  OTHER_CARRIER,
  carrierValue,
} from "@/features/shipments/components/carrier-fields";
import { TRACKING_PATTERN } from "@/features/shipments/schemas";
import {
  shipmentActions,
  type ShipmentStatus,
} from "@/features/shipments/status";
import { useRequestKey } from "@/features/stock/hooks";
import { isCarrierCode } from "@/lib/carriers";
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

// The carrier and the tracking number. The tracking box is focused when the page opens and
// Enter saves, so a barcode scanner (which types the code and presses Enter) fills it in one scan.
function TrackingForm({
  issueId,
  carrier,
  tracking,
}: {
  issueId: string;
  carrier: string | null;
  tracking: string | null;
}) {
  const router = useRouter();
  const known =
    carrier !== null && isCarrierCode(carrier) && carrier !== "OTHER";
  const [choice, setChoice] = useState(
    carrier === null ? "" : known ? carrier : OTHER_CARRIER,
  );
  const [otherName, setOtherName] = useState(
    carrier !== null && !known && carrier !== "OTHER" ? carrier : "",
  );
  const [number, setNumber] = useState(tracking ?? "");
  const [error, setError] = useState<ActionError | null>(null);
  const [busy, setBusy] = useState(false);
  const { keyFor, done } = useRequestKey();
  const input = useRef<HTMLInputElement>(null);

  async function submit() {
    const chosen = carrierValue(choice, otherName);
    const code = number.trim();
    if (!chosen) {
      setError({ code: "VALIDATION_FAILED", message: "กรุณาเลือกขนส่ง" });
      return;
    }
    if (!TRACKING_PATTERN.test(code)) {
      setError({
        code: "VALIDATION_FAILED",
        message: "เลขพัสดุใช้ได้เฉพาะตัวอักษร ตัวเลข และขีดกลาง (3-40 ตัว)",
      });
      input.current?.focus();
      return;
    }
    setBusy(true);
    setError(null);
    const request = { issueId, carrier: chosen, tracking: code };
    const result = await setShipmentTrackingAction({
      ...request,
      idempotencyKey: keyFor(JSON.stringify(request)),
    });
    setBusy(false);
    if (!result.ok) {
      feedback("error");
      setError(result.error);
      return;
    }
    done();
    feedback("success");
    toast.success("บันทึกเลขพัสดุแล้ว");
    router.refresh();
  }

  return (
    <form
      className="flex max-w-xl flex-col gap-4 rounded-xl border border-border bg-card p-4 md:p-5"
      noValidate
      data-testid="shipment-tracking-form"
      onSubmit={(event) => {
        event.preventDefault();
        if (!busy) void submit();
      }}
    >
      <h2 className="text-xl font-semibold">ขนส่งและเลขพัสดุ</h2>
      <ErrorLine error={error} />
      <CarrierSelect
        idPrefix="st"
        choice={choice}
        otherName={otherName}
        onChoice={setChoice}
        onOtherName={setOtherName}
      />
      <FormField
        label="เลขพัสดุ"
        htmlFor="st-tracking"
        required
        hint="สแกนบาร์โค้ดบนใบปะหน้าได้เลย เครื่องสแกนจะกด Enter ให้เอง"
      >
        <Input
          id="st-tracking"
          ref={input}
          data-testid="shipment-tracking-input"
          value={number}
          onChange={(event) => setNumber(event.target.value)}
          className="font-mono"
          autoComplete="off"
          autoCapitalize="characters"
          // The scan box is the point of this card: focus it when the page opens.
          autoFocus
        />
      </FormField>
      <div>
        <Button
          type="submit"
          disabled={busy}
          data-testid="shipment-tracking-save"
        >
          <SaveIcon aria-hidden="true" />
          {busy ? "กำลังบันทึก…" : "บันทึกเลขพัสดุ"}
        </Button>
      </div>
    </form>
  );
}

// One status button with a confirm dialog and (optionally) a reason of at least 5 characters.
function ReasonDialog({
  trigger,
  title,
  description,
  label,
  confirmText,
  busyText,
  testId,
  destructive = false,
  onConfirm,
}: {
  trigger: React.ReactNode;
  title: string;
  description: string;
  label: string;
  confirmText: string;
  busyText: string;
  testId: string;
  destructive?: boolean;
  onConfirm: (reason: string) => Promise<ActionError | null>;
}) {
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  const [error, setError] = useState<ActionError | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit() {
    setBusy(true);
    setError(null);
    const problem = await onConfirm(reason.trim());
    setBusy(false);
    if (problem) {
      setError(problem);
      return;
    }
    setOpen(false);
    setReason("");
  }

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger
        render={
          <Button
            variant={destructive ? "destructive" : "secondary"}
            data-testid={`${testId}-open`}
          />
        }
      >
        {trigger}
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle className="text-lg font-semibold">{title}</DialogTitle>
          <DialogDescription className="text-base">
            {description}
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
            label={label}
            htmlFor={`${testId}-reason`}
            required
            hint="อย่างน้อย 5 ตัวอักษร"
          >
            <Input
              id={`${testId}-reason`}
              data-testid={`${testId}-reason`}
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
              ปิด
            </Button>
            <Button
              type="submit"
              variant={destructive ? "danger" : "default"}
              disabled={busy || reason.trim().length < 5}
              data-testid={`${testId}-confirm`}
            >
              {busy ? busyText : confirmText}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

// The actions of the shipment page, by status (the database checks every transition again).
export function ShipmentActions({
  issueId,
  status,
  carrier,
  tracking,
  statusChangedToday,
}: {
  issueId: string;
  status: ShipmentStatus;
  carrier: string | null;
  tracking: string | null;
  // The status was set on today's Bangkok day: only then can it be undone.
  statusChangedToday: boolean;
}) {
  const router = useRouter();
  const allowed = shipmentActions(status, statusChangedToday);
  const [error, setError] = useState<ActionError | null>(null);
  const [busy, setBusy] = useState(false);
  const { keyFor, done } = useRequestKey();

  async function setStatus(
    next: "shipped" | "delivered" | "returned",
    note: string | null,
    message: string,
  ): Promise<ActionError | null> {
    const request = { issueId, status: next, note };
    const result = await setShipmentStatusAction({
      ...request,
      idempotencyKey: keyFor(JSON.stringify(request)),
    });
    if (!result.ok) {
      feedback("error");
      return result.error;
    }
    done();
    feedback("success");
    toast.success(message);
    router.refresh();
    return null;
  }

  async function quick(
    next: "shipped" | "delivered",
    message: string,
  ): Promise<void> {
    setBusy(true);
    setError(null);
    const problem = await setStatus(next, null, message);
    setBusy(false);
    if (problem) setError(problem);
  }

  async function cancel(reason: string): Promise<ActionError | null> {
    const request = { issueId, reason };
    const result = await cancelShipmentAction({
      ...request,
      idempotencyKey: keyFor(JSON.stringify(request)),
    });
    if (!result.ok) {
      feedback("error");
      return result.error;
    }
    done();
    feedback("success");
    toast.success("ยกเลิกรายการส่งแล้ว สินค้ากลับเข้าสต็อก");
    router.refresh();
    return null;
  }

  return (
    <div className="flex flex-col gap-4" data-testid="shipment-actions">
      <ErrorLine error={error} />
      {allowed.setTracking ? (
        <TrackingForm
          // a new key when the saved values change, so the form shows what the database has
          key={`${carrier ?? ""}|${tracking ?? ""}`}
          issueId={issueId}
          carrier={carrier}
          tracking={tracking}
        />
      ) : null}
      <div className="flex flex-wrap gap-2">
        {allowed.markDelivered ? (
          <Button
            type="button"
            onClick={() => quick("delivered", "บันทึกว่าถึงแล้ว")}
            disabled={busy}
            data-testid="shipment-delivered"
          >
            <CheckCircle2Icon aria-hidden="true" />
            ถึงแล้ว
          </Button>
        ) : null}
        {allowed.markReturned ? (
          <ReasonDialog
            testId="shipment-returned"
            trigger={
              <>
                <PackageXIcon aria-hidden="true" />
                ตีกลับ
              </>
            }
            title="บันทึกว่าพัสดุถูกตีกลับ?"
            description="ใส่เหตุผล เช่น ผู้รับไม่รับ หรือที่อยู่ไม่ถูกต้อง สินค้าที่ตีกลับไม่กลับเข้าสต็อกเอง ให้ไปที่ ปรับยอดสต็อก แล้วเลือกเหตุผล รับคืน"
            label="เหตุผลที่ตีกลับ"
            confirmText="ยืนยันตีกลับ"
            busyText="กำลังบันทึก…"
            onConfirm={(reason) =>
              setStatus("returned", reason, "บันทึกว่าตีกลับแล้ว")
            }
          />
        ) : null}
        {allowed.cancel ? (
          <ReasonDialog
            testId="shipment-cancel"
            destructive
            trigger={
              <>
                <XCircleIcon aria-hidden="true" />
                ยกเลิกรายการส่ง
              </>
            }
            title="ยกเลิกรายการส่งนี้?"
            description="ยกเลิกได้เฉพาะรายการที่ยัง รอส่ง สินค้าจะกลับเข้าสต็อก"
            label="เหตุผลที่ยกเลิก"
            confirmText="ยืนยันยกเลิก"
            busyText="กำลังยกเลิก…"
            onConfirm={cancel}
          />
        ) : null}
        {allowed.undo ? (
          <Button
            type="button"
            variant="secondary"
            onClick={() => quick("shipped", "ย้อนกลับเป็นส่งแล้ว")}
            disabled={busy}
            data-testid="shipment-undo"
          >
            <Undo2Icon aria-hidden="true" />
            ย้อนกลับเป็น ส่งแล้ว
          </Button>
        ) : null}
      </div>
      {allowed.undo ? (
        <p className="text-sm text-muted-foreground">
          ย้อนกลับได้ภายในวันเดียวกับที่บันทึกสถานะ (ตามเวลาประเทศไทย)
        </p>
      ) : null}
    </div>
  );
}
