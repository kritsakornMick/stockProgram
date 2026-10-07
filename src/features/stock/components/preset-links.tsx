import Link from "next/link";

import {
  PRESETS,
  PRESET_LABELS,
  resolvePreset,
  type ReportPreset,
} from "@/lib/report-dates";
import { cn } from "@/lib/utils";

// Quick date ranges: this week, last week, this month, last month, last 24 hours. Each one is a
// plain link that sets from / to in the URL, so it works without JavaScript.
export function PresetLinks({
  basePath,
  params,
  from,
  to,
  now,
}: {
  basePath: string;
  // The other filters to keep (tab, customer, activity ...).
  params: Record<string, string>;
  from: string;
  to: string;
  now: Date;
}) {
  return (
    <nav aria-label="ช่วงวันที่ที่ใช้บ่อย" className="flex flex-wrap gap-2">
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
              "inline-flex min-h-11 items-center rounded-md border px-3 text-base font-medium",
              active
                ? "border-foreground bg-primary text-primary-foreground"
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
