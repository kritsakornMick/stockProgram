import { Timeline } from "@/components/timeline";
import { formatDateTime } from "@/lib/dates";
import type { OrderStatusValue } from "@/lib/order-sla";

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

// The vertical timeline of an order (DESIGN §5.4, v2.1), drawn by the shared Timeline: finished
// steps are teal with a check, the current step is a bronze-ringed dot, the next ones are grey
// outlines, a cancelled order ends in red.
export function OrderTimeline({
  input,
  className,
}: {
  input: TimelineInput;
  className?: string;
}) {
  return (
    <Timeline
      testId="order-timeline"
      className={className}
      steps={timelineSteps(input).map((step) => ({
        key: step.key,
        label: step.label,
        state: step.state,
        detail: step.at ? formatDateTime(step.at) : "รอดำเนินการ",
      }))}
    />
  );
}
