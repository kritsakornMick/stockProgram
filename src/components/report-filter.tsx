import { SearchIcon } from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { hrefWith } from "@/lib/params";
import { PRESET_LABELS, resolvePreset } from "@/lib/report-dates";
import { cn } from "@/lib/utils";

const SHOWN = ["this-week", "last-week", "this-month", "last-month"] as const;

// The dates of the history and of the summary, with four ready-made ranges.
export function ReportFilter({
  path,
  params,
  from,
  to,
  children,
}: {
  path: string;
  // The other filters: kept when a ready-made range is chosen.
  params: Record<string, string | number | null | undefined>;
  from: string;
  to: string;
  children?: ReactNode;
}) {
  return (
    <div className="mb-4 flex flex-col gap-3 rounded-xl border border-border bg-card p-4">
      <nav aria-label="ช่วงวันที่" className="flex flex-wrap gap-2">
        {SHOWN.map((preset) => {
          const range = resolvePreset(preset);
          const active = range.from === from && range.to === to;
          return (
            <Link
              key={preset}
              href={hrefWith(path, { ...params, ...range })}
              aria-current={active ? "true" : undefined}
              className={cn(
                "inline-flex min-h-10 items-center rounded-full border px-3 text-[14px] font-semibold",
                active
                  ? "border-primary bg-primary-soft text-primary-hover"
                  : "border-border hover:bg-muted",
              )}
            >
              {PRESET_LABELS[preset]}
            </Link>
          );
        })}
      </nav>
      <form className="flex flex-wrap items-end gap-3">
        <label className="flex flex-col gap-1 text-[14px] font-semibold">
          ตั้งแต่วันที่
          <Input type="date" name="from" defaultValue={from} required />
        </label>
        <label className="flex flex-col gap-1 text-[14px] font-semibold">
          ถึงวันที่
          <Input type="date" name="to" defaultValue={to} required />
        </label>
        {children}
        <Button type="submit" variant="secondary">
          <SearchIcon aria-hidden="true" />
          แสดง
        </Button>
      </form>
    </div>
  );
}
