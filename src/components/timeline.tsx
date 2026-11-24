import { CheckIcon, XIcon } from "lucide-react";
import type { ReactNode } from "react";

import { cn } from "@/lib/utils";

export type TimelineState =
  "done" | "current" | "todo" | "cancelled" | "stopped";

export type TimelineStep = {
  key: string;
  label: string;
  // The time of the step, or a short Thai line about it.
  detail: ReactNode;
  state: TimelineState;
};

// A vertical status timeline (DESIGN §5.4, v2.1): finished steps are teal with a check, the current
// step is a bronze-ringed dot, the next ones are grey outlines; a step that went wrong (a returned
// parcel, a cancelled order) is red with a cross, a step that simply stopped (a cancelled
// shipment) is grey with a cross. Every state also has its own Thai label, so colour is never the
// only signal.
export function Timeline({
  steps,
  testId,
  stepTestIdPrefix = "timeline-",
  className,
}: {
  steps: readonly TimelineStep[];
  testId?: string;
  stepTestIdPrefix?: string;
  className?: string;
}) {
  return (
    <ol className={cn("flex flex-col", className)} data-testid={testId}>
      {steps.map((step, position) => (
        <li
          key={step.key}
          data-state={step.state}
          data-testid={`${stepTestIdPrefix}${step.key}`}
          aria-current={step.state === "current" ? "step" : undefined}
          className="relative flex gap-3 pb-5 last:pb-0"
        >
          {position < steps.length - 1 ? (
            <span
              aria-hidden="true"
              className={cn(
                "absolute top-8 bottom-0 left-4 w-0.5 -translate-x-1/2",
                step.state === "done" ? "bg-primary" : "bg-border",
              )}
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
              step.state === "stopped" &&
                "border-charcoal bg-muted text-charcoal",
            )}
          >
            {step.state === "done" ? (
              <CheckIcon className="size-4" />
            ) : step.state === "current" ? (
              <span className="size-2.5 rounded-full bg-bronze-strong" />
            ) : step.state === "cancelled" || step.state === "stopped" ? (
              <XIcon className="size-4" />
            ) : null}
          </span>
          <span className="flex min-w-0 flex-col pt-0.5">
            <span
              className={cn(
                "text-base leading-snug font-semibold",
                step.state === "todo" && "text-muted-foreground",
              )}
            >
              {step.label}
            </span>
            <span className="text-[14px] text-muted-foreground">
              {step.detail}
            </span>
          </span>
        </li>
      ))}
    </ol>
  );
}
