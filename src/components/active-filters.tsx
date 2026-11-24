import { XIcon } from "lucide-react";
import Link from "next/link";

import { cn } from "@/lib/utils";

export type FilterChip = {
  key: string;
  label: string;
  // The same page without this filter; a chip without it cannot be removed (for example the
  // default date range, which always applies).
  removeHref?: string;
};

// The filters in use, as chips under the filter bar. A removable chip is a link to the same page
// without that filter. Each label is one text node, so a search word appears only once as a text of
// its own on the page (in the list itself).
export function ActiveFilters({
  chips,
  clearHref,
  className,
}: {
  chips: readonly FilterChip[];
  // Shown when two or more filters can be removed.
  clearHref?: string;
  className?: string;
}) {
  if (chips.length === 0) return null;
  const removable = chips.filter((chip) => chip.removeHref).length;
  return (
    <ul
      aria-label="ตัวกรองที่ใช้อยู่"
      className={cn("flex flex-wrap items-center gap-2", className)}
      data-testid="active-filters"
    >
      {chips.map((chip) => (
        <li key={chip.key} className="max-w-full">
          {chip.removeHref ? (
            <Link
              href={chip.removeHref}
              prefetch={false}
              aria-label={`ล้างตัวกรอง ${chip.label}`}
              title="ล้างตัวกรองนี้"
              className="inline-flex min-h-11 max-w-full items-center gap-1.5 rounded-full border border-primary/40 bg-primary-soft pr-2 pl-3 text-[13px] font-semibold text-primary-hover outline-none hover:border-primary focus-visible:ring-2 focus-visible:ring-ring md:min-h-8"
            >
              <span className="truncate">{chip.label}</span>
              <XIcon className="size-4 shrink-0" aria-hidden="true" />
            </Link>
          ) : (
            <span className="inline-flex min-h-11 max-w-full items-center rounded-full border border-border bg-card px-3 text-[13px] font-semibold text-foreground md:min-h-8">
              <span className="truncate">{chip.label}</span>
            </span>
          )}
        </li>
      ))}
      {clearHref && removable >= 2 ? (
        <li>
          <Link
            href={clearHref}
            prefetch={false}
            className="inline-flex min-h-11 items-center px-1 text-[13px] font-semibold text-primary-hover underline-offset-4 outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring md:min-h-8"
          >
            ล้างตัวกรองทั้งหมด
          </Link>
        </li>
      ) : null}
    </ul>
  );
}
