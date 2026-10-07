"use client";

import Link from "next/link";

import { useFlashOnChange } from "@/lib/realtime/use-flash";
import { cn } from "@/lib/utils";

// Big-number card for live dashboards (DESIGN §6): optionally a link to the list behind the
// number, and a brief highlight when the number changes. A "danger" card (low stock, expired) is
// charcoal with an amber number.
export function LiveKpiCard({
  label,
  value,
  hint,
  href,
  danger = false,
  testId,
}: {
  label: string;
  value: string;
  hint?: string;
  href?: string;
  danger?: boolean;
  testId?: string;
}) {
  const flash = useFlashOnChange(value);
  const body = (
    <>
      <span
        className={cn(
          "text-[13px] font-medium",
          danger ? "text-sidebar-foreground" : "text-muted-foreground",
        )}
      >
        {label}
      </span>
      <span
        className={cn(
          "text-[40px] leading-tight font-bold tabular-nums",
          danger && "text-primary",
        )}
        data-testid={testId ? `${testId}-value` : undefined}
      >
        {value}
      </span>
      {hint ? (
        <span
          className={cn(
            "text-[13px]",
            danger ? "text-sidebar-foreground" : "text-muted-foreground",
          )}
        >
          {hint}
        </span>
      ) : null}
    </>
  );
  const className = cn(
    "flex flex-col gap-1 rounded-xl border p-4 transition-colors duration-150 md:p-5",
    danger
      ? "border-charcoal bg-charcoal text-background"
      : "border-border bg-card text-card-foreground",
    flash && !danger && "bg-primary-soft",
    flash && danger && "border-primary",
    href &&
      "outline-none hover:border-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2",
  );
  return href ? (
    <Link href={href} className={className} data-testid={testId}>
      {body}
    </Link>
  ) : (
    <div className={className} data-testid={testId}>
      {body}
    </div>
  );
}
