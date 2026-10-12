import { CheckIcon, XIcon } from "lucide-react";

import { formatDateTime } from "@/lib/dates";
import type { OrderStatusValue } from "@/lib/order-sla";
import { cn } from "@/lib/utils";

export type TimelineInput = {
  status: OrderStatusValue;
  createdAt: string;
  pickingStartedAt: string | null;
  packedAt: string | null;
  shippedAt: string | null;
  cancelledAt: string | null;
};

type Step = {
  key: string;
  label: string;
  at: string | null;
  state: "done" | "current" | "todo" | "cancelled";
};

export function timelineSteps(input: TimelineInput): Step[] {
  if (input.status === "cancelled") {
    const steps: Step[] = [
      {
        key: "created",
        label: "สร้างออเดอร์",
        at: input.createdAt,
        state: "done",
      },
    ];
    if (input.pickingStartedAt) {
      steps.push({
        key: "picking",
        label: "กำลังเตรียมสินค้า",
        at: input.pickingStartedAt,
        state: "done",
      });
    }
    steps.push({
      key: "cancelled",
      label: "ยกเลิก",
      at: input.cancelledAt,
      state: "cancelled",
    });
    return steps;
  }
  const order: OrderStatusValue[] = ["pending", "picking", "packed", "shipped"];
  const index = order.indexOf(input.status);
  const state = (position: number): Step["state"] =>
    position < index
      ? "done"
      : position === index
        ? input.status === "shipped"
          ? "done"
          : "current"
        : "todo";
  return [
    {
      key: "created",
      label: "สร้างออเดอร์",
      at: input.createdAt,
      state: state(0),
    },
    {
      key: "picking",
      label: "กำลังเตรียมสินค้า",
      at: input.pickingStartedAt,
      state: state(1),
    },
    { key: "packed", label: "แพ็กแล้ว", at: input.packedAt, state: state(2) },
    { key: "shipped", label: "ส่งแล้ว", at: input.shippedAt, state: state(3) },
  ];
}

// The vertical timeline of an order (DESIGN §5.4, v2.1): finished steps are teal with a check, the
// current step is a bronze-ringed dot, the next ones are grey outlines, a cancelled order ends in
// red.
export function OrderTimeline({
  input,
  className,
}: {
  input: TimelineInput;
  className?: string;
}) {
  const steps = timelineSteps(input);
  return (
    <ol className={cn("flex flex-col", className)} data-testid="order-timeline">
      {steps.map((step, position) => (
        <li
          key={step.key}
          data-state={step.state}
          data-testid={`timeline-${step.key}`}
          className="relative flex gap-3 pb-5 last:pb-0"
        >
          {position < steps.length - 1 ? (
            <span
              aria-hidden="true"
              className="absolute top-8 bottom-0 left-4 w-0.5 -translate-x-1/2 bg-border"
            />
          ) : null}
          <span
            aria-hidden="true"
            className={cn(
              "z-10 flex size-8 shrink-0 items-center justify-center rounded-full border-2",
              step.state === "done" &&
                "border-primary bg-primary text-primary-foreground",
              step.state === "current" &&
                "border-bronze bg-bronze-soft text-bronze-strong",
              step.state === "todo" && "border-border bg-card",
              step.state === "cancelled" &&
                "border-danger bg-danger text-danger-foreground",
            )}
          >
            {step.state === "done" ? (
              <CheckIcon className="size-4" />
            ) : step.state === "current" ? (
              <span className="size-2.5 rounded-full bg-bronze-strong" />
            ) : step.state === "cancelled" ? (
              <XIcon className="size-4" />
            ) : null}
          </span>
          <span className="flex min-w-0 flex-col">
            <span
              className={cn(
                "text-base font-semibold",
                step.state === "todo" && "text-muted-foreground",
              )}
            >
              {step.label}
            </span>
            <span className="text-[14px] text-muted-foreground">
              {step.at ? formatDateTime(step.at) : "รอดำเนินการ"}
            </span>
          </span>
        </li>
      ))}
    </ol>
  );
}
