import type { ReactNode } from "react";

import { cn } from "@/lib/utils";

// Frame of a scan screen (docs/DESIGN.md §5.2), designed for one thumb on a phone:
// a deep teal context bar (with a bronze chip), the scan input, a result band, content, and a fixed teal action.
// On a phone the action sticks above the bottom bar of the staff shell (--bottom-bar-h).
// The frame clips with overflow-clip, not overflow-hidden: overflow-hidden makes the frame a scroll
// container, and a sticky action then sticks inside the frame (over its last rows) instead of the page.
// No modals inside scan flows: use inline panels.
export function ScanLayout({
  context,
  chip,
  scanInput,
  result,
  action,
  children,
  className,
}: {
  context: string;
  chip?: ReactNode;
  scanInput: ReactNode;
  result?: ReactNode;
  action?: ReactNode;
  children?: ReactNode;
  className?: string;
}) {
  return (
    <div
      className={cn(
        "relative flex min-h-[28rem] flex-col overflow-clip rounded-xl border border-border bg-background",
        className,
      )}
    >
      <div className="flex items-center justify-between gap-3 bg-sidebar px-4 py-3 text-sidebar-foreground">
        <span className="truncate text-base font-semibold">{context}</span>
        {chip ? (
          <span className="shrink-0 rounded-sm bg-sidebar-primary px-2 py-1 font-mono text-[13px] font-semibold text-sidebar-primary-foreground">
            {chip}
          </span>
        ) : null}
      </div>
      <div className="flex flex-1 flex-col gap-3 p-4">
        {scanInput}
        {result}
        {children}
      </div>
      {action ? (
        <div className="sticky bottom-[var(--bottom-bar-h)] bg-background p-4 pt-2 lg:bottom-0">
          {action}
        </div>
      ) : null}
    </div>
  );
}

const BAND_TONES = {
  success: "bg-success text-success-foreground",
  danger: "bg-danger text-danger-foreground",
  warning: "bg-warning text-warning-foreground",
} as const;

// Full-width result of a scan: green success, red error, yellow warning, 20px+ text.
export function ResultBand({
  tone,
  children,
}: {
  tone: keyof typeof BAND_TONES;
  children: ReactNode;
}) {
  return (
    <div
      role={tone === "danger" ? "alert" : "status"}
      className={cn(
        "flex min-h-14 items-center rounded-md px-4 py-3 text-xl font-semibold",
        BAND_TONES[tone],
      )}
    >
      {children}
    </div>
  );
}
