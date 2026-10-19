"use client";

import { RefreshCwIcon } from "lucide-react";

import type { LiveStatus as Status } from "@/lib/realtime/use-live-query";
import { cn } from "@/lib/utils";

const timeFormat = new Intl.DateTimeFormat("th-TH", {
  timeZone: "Asia/Bangkok",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hour12: false,
});

// The small dot in front of the time: green while the screen follows the database, grey while it
// connects, yellow while it reconnects, red when the last refresh failed. The states that need
// attention are also said in words (the badges below), so the dot is never the only signal.
const DOT: Record<Status, string> = {
  live: "bg-success",
  connecting: "bg-muted-foreground",
  reconnecting: "bg-warning",
};

// "อัปเดตล่าสุด HH:mm:ss" plus a Thai badge while the live connection is being rebuilt
// (docs/phase-3 B1). A number on screen is never presented as live while the connection is down:
// the badge says so until the screen has fetched again after reconnecting.
export function LiveStatus({
  status,
  lastUpdatedAt,
  failed = false,
  className,
}: {
  status: Status;
  lastUpdatedAt: Date | null;
  failed?: boolean;
  className?: string;
}) {
  return (
    <div
      className={cn(
        "flex flex-wrap items-center gap-x-3 gap-y-1 text-[13px] text-muted-foreground",
        className,
      )}
      data-testid="live-status"
      data-status={status}
    >
      {status === "reconnecting" ? (
        <span
          role="status"
          data-testid="live-reconnecting"
          className="inline-flex min-h-6 items-center gap-1 rounded-sm bg-warning-soft px-2 text-[13px] font-semibold text-warning-soft-foreground"
        >
          <RefreshCwIcon className="size-3.5 animate-spin" aria-hidden="true" />
          กำลังเชื่อมต่อใหม่…
        </span>
      ) : null}
      {failed ? (
        <span
          role="status"
          className="inline-flex min-h-6 items-center rounded-sm bg-danger-soft px-2 text-[13px] font-semibold text-danger-soft-foreground"
        >
          โหลดข้อมูลล่าสุดไม่สำเร็จ
        </span>
      ) : null}
      {lastUpdatedAt ? (
        <span
          data-testid="live-updated"
          className="inline-flex items-center gap-1.5 tabular-nums"
        >
          <span
            aria-hidden="true"
            className={cn(
              "size-2 shrink-0 rounded-full",
              failed ? "bg-danger" : DOT[status],
            )}
          />
          อัปเดตล่าสุด {timeFormat.format(lastUpdatedAt)}
        </span>
      ) : status === "connecting" && !failed ? (
        <span className="inline-flex items-center gap-1.5">
          <span
            aria-hidden="true"
            className="size-2 shrink-0 rounded-full bg-muted-foreground"
          />
          กำลังเชื่อมต่อ…
        </span>
      ) : null}
    </div>
  );
}
