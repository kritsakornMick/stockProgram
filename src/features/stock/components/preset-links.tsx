import Link from "next/link";

import {
  PRESETS,
  PRESET_LABELS,
  resolvePreset,
  type ReportPreset,
} from "@/lib/report-dates";
import { cn } from "@/lib/utils";

// Quick date ranges: this week, last week, this month, last month, last 24 hours. Each one is a
// plain link that sets from / to in the URL, so it works without JavaScript. "chips" is a row of
// pills (staff reports); "segmented" is one grouped control (the filter bar of the portal) that
// scrolls sideways on a phone instead of wrapping.
export function PresetLinks({
  basePath,
  params,
  from,
  to,
  now,
  variant = "chips",
}: {
  basePath: string;
  // The other filters to keep (tab, customer, activity ...).
  params: Record<string, string>;
  from: string;
  to: string;
  now: Date;
  variant?: "chips" | "segmented";
}) {
  const segmented = variant === "segmented";
  return (
    <nav
      aria-label="ช่วงวันที่ที่ใช้บ่อย"
      className={cn(
        segmented
          ? "inline-flex min-w-max items-center gap-1 rounded-full border border-border bg-muted p-1"
          : "flex flex-wrap gap-2",
      )}
    >
      {PRESETS.map((preset: ReportPreset) => {
        const range = resolvePreset(preset, now);
        const query = new URLSearchParams(params);
        query.set("from", range.from);
        query.set("to", range.to);
        const active = range.from === from && range.to === to;
        return (
          <Link
            key={preset}
            href={`${basePath}?${query}`}
            prefetch={false}
            aria-current={active ? "true" : undefined}
            className={cn(
              segmented
                ? "inline-flex min-h-11 items-center rounded-full px-3.5 text-[14px] font-semibold whitespace-nowrap outline-none focus-visible:ring-2 focus-visible:ring-ring md:min-h-9"
                : "inline-flex min-h-11 items-center rounded-full border px-3 text-base font-medium",
              segmented
                ? active
                  ? "bg-primary text-primary-foreground"
                  : "text-foreground hover:bg-card"
                : active
                  ? "border-primary bg-primary text-primary-foreground"
                  : "border-border bg-card hover:bg-muted",
            )}
          >
            {PRESET_LABELS[preset]}
          </Link>
        );
      })}
    </nav>
  );
}
