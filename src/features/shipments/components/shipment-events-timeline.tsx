import { Timeline } from "@/components/timeline";
import type { ShipmentStatus } from "@/features/shipments/status";
import {
  eventTimelineSteps,
  type ShipmentEventView,
} from "@/features/shipments/timeline";
import { carrierLabel } from "@/lib/carriers";
import { formatDateTime } from "@/lib/dates";

// The history of a shipment as a timeline, from its events (staff detail page and customer
// portal). The shared Timeline component draws it.
export function ShipmentEventsTimeline({
  events,
  status,
  withSource = false,
  testId = "shipment-timeline",
}: {
  events: readonly ShipmentEventView[];
  status: ShipmentStatus;
  withSource?: boolean;
  testId?: string;
}) {
  const steps = eventTimelineSteps(events, status, {
    carrierName: (code) => carrierLabel(code),
    withSource,
  });
  return (
    <Timeline
      testId={testId}
      steps={steps.map((step) => ({
        key: step.key,
        label: step.label,
        state: step.state,
        detail: (
          <>
            {step.at ? (
              <span className="block tabular-nums">
                {formatDateTime(step.at)}
              </span>
            ) : null}
            {step.lines.map((line) => (
              <span key={line} className="block break-words">
                {line}
              </span>
            ))}
          </>
        ),
      }))}
    />
  );
}
