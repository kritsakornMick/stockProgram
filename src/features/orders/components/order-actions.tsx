"use client";

import { HandIcon, PackageIcon, Undo2Icon, XCircleIcon } from "lucide-react";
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
  cancelOrderAction,
  markPackedAction,
  unpickItemAction,
} from "@/features/orders/actions";
import { ShipForm } from "@/features/orders/components/ship-form";
import { useRequestKey } from "@/features/stock/hooks";
import type { ActionError } from "@/lib/errors";
import { feedback } from "@/lib/feedback";
import type { OrderStatusValue } from "@/lib/order-sla";

function ErrorLine({ error }: { error: ActionError | null }) {
  if (!error) return null;
  return (
    <FormMessage>
      {error.message}
      {error.detail ? ` (${error.detail})` : ""}
    </FormMessage>
  );
}

// "ยกเลิกออเดอร์": a reason of at least 5 characters, then a final red button. Picked units go back
// into the RECEIVING location of the warehouse.
function CancelOrder({
  orderId,
  picked,
}: {
  orderId: string;
  picked: boolean;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  const [error, setError] = useState<ActionError | null>(null);
  const [busy, setBusy] = useState(false);
  const { keyFor, done } = useRequestKey();

  async function submit() {
    setBusy(true);
    setError(null);
    const request = { orderId, reason: reason.trim() };
    const result = await cancelOrderAction({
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
    toast.success("ยกเลิกออเดอร์แล้ว");
    router.refresh();
  }

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger
        render={<Button variant="destructive" data-testid="order-cancel" />}
      >
        <XCircleIcon aria-hidden="true" />
        ยกเลิกออเดอร์
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle className="text-lg font-semibold">
            ยกเลิกออเดอร์นี้?
          </DialogTitle>
          <DialogDescription className="text-base">
            {picked
              ? "สินค้าที่หยิบไปแล้วจะกลับเข้าตำแหน่ง RECEIVING ของคลัง แล้วค่อยย้ายเข้าชั้นวางภายหลัง"
              : "ยกเลิกแล้วจะปล่อยสินค้าที่จองไว้กลับไปขายได้"}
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
            htmlFor="cancel-reason"
            required
            hint="อย่างน้อย 5 ตัวอักษร"
          >
            <Input
              id="cancel-reason"
              data-testid="cancel-reason"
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
              data-testid="cancel-confirm"
            >
              {busy ? "กำลังยกเลิก…" : "ยืนยันยกเลิกออเดอร์"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

// The actions of the order page, by status. The order page itself follows the database, so the
// buttons always match the current status.
export function OrderActions({
  orderId,
  status,
  complete,
  hasPicks,
}: {
  orderId: string;
  status: OrderStatusValue;
  // Every line is fully picked.
  complete: boolean;
  hasPicks: boolean;
}) {
  const router = useRouter();
  const [error, setError] = useState<ActionError | null>(null);
  const [busy, setBusy] = useState(false);
  const { keyFor, done } = useRequestKey();

  async function pack() {
    setBusy(true);
    setError(null);
    const result = await markPackedAction({
      orderId,
      idempotencyKey: keyFor(`pack:${orderId}`),
    });
    setBusy(false);
    if (!result.ok) {
      feedback("error");
      setError(result.error);
      return;
    }
    done();
    feedback("success");
    toast.success("แพ็กออเดอร์แล้ว");
    router.refresh();
  }

  if (status === "shipped" || status === "cancelled") {
    return status === "shipped" ? (
      <div className="flex flex-wrap gap-2">
        <LinkButton
          href={`/returns/new?order=${orderId}`}
          variant="secondary"
          data-testid="order-return"
        >
          <Undo2Icon aria-hidden="true" />
          รับคืนสินค้าของออเดอร์นี้
        </LinkButton>
      </div>
    ) : null;
  }

  return (
    <div className="flex flex-col gap-4" data-testid="order-actions">
      <ErrorLine error={error} />
      {status === "packed" ? (
        <section className="flex max-w-md flex-col gap-3 rounded-xl border border-border bg-card p-4">
          <h2 className="text-xl font-semibold">จัดส่ง</h2>
          <ShipForm
            orderId={orderId}
            onShipped={() => {
              toast.success("บันทึกการจัดส่งแล้ว");
              router.refresh();
            }}
          />
        </section>
      ) : (
        <div className="flex flex-wrap gap-2">
          <LinkButton href={`/orders/${orderId}/pick`} data-testid="order-pick">
            <HandIcon aria-hidden="true" />
            {status === "pending" ? "เริ่มหยิบ" : "หยิบต่อ"}
          </LinkButton>
          {status === "picking" ? (
            <Button
              type="button"
              variant="secondary"
              disabled={!complete || busy}
              onClick={() => void pack()}
              data-testid="order-pack"
            >
              <PackageIcon aria-hidden="true" />
              {busy ? "กำลังบันทึก…" : "แพ็กแล้ว"}
            </Button>
          ) : null}
        </div>
      )}
      {status === "packed" ? null : (
        <p className="text-sm text-muted-foreground">
          {status === "picking" && !complete
            ? "ต้องหยิบครบทุกรายการก่อนจึงจะแพ็กได้"
            : null}
        </p>
      )}
      <div>
        <CancelOrder orderId={orderId} picked={hasPicks} />
      </div>
    </div>
  );
}

// Puts one pick back at its original location (only while the order is picking).
export function UnpickButton({ pickId }: { pickId: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ActionError | null>(null);
  const { keyFor, done } = useRequestKey();

  async function unpick() {
    setBusy(true);
    setError(null);
    const result = await unpickItemAction({
      pickId,
      idempotencyKey: keyFor(`unpick:${pickId}`),
    });
    setBusy(false);
    if (!result.ok) {
      feedback("error");
      setError(result.error);
      return;
    }
    done();
    feedback("success");
    router.refresh();
  }

  return (
    <span className="flex flex-col items-end gap-1">
      <Button
        type="button"
        variant="secondary"
        size="sm"
        disabled={busy}
        onClick={() => void unpick()}
        data-testid="unpick"
      >
        <Undo2Icon aria-hidden="true" />
        {busy ? "กำลังคืน…" : "คืนที่เดิม"}
      </Button>
      {error ? (
        <span role="alert" className="text-[13px] font-medium text-danger">
          {error.message}
        </span>
      ) : null}
    </span>
  );
}
