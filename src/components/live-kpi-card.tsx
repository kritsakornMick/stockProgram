"use client";

import Link from "next/link";

import { useFlashOnChange } from "@/lib/realtime/use-flash";
import { cn } from "@/lib/utils";

// Big-number card for live dashboards (DESIGN §6): optionally a link to the list behind the
// number, and a brief highlight when the number changes. A "danger" card (low stock, expired) is a white
// card with a red number (DESIGN v2).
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
      <span className={cn("text-[13px] font-medium", "text-muted-foreground")}>
        {label}
      </span>
      <span
        className={cn(
          "text-[28px] leading-tight font-bold tabular-nums md:text-[40px]",
          danger ? "text-danger" : "text-bronze",
        )}
        data-testid={testId ? `${testId}-value` : undefined}
      >
        {value}
      </span>
      {hint ? (
        <span
          className={cn("text-[13px]", "text-muted-foreground")}
          data-testid={testId ? `${testId}-hint` : undefined}
        >
          {hint}
        </span>
      ) : null}
    </>
  );
  const className = cn(
    "flex flex-col gap-1 rounded-xl border p-4 transition-colors duration-150 md:p-5",
    "border-border bg-card text-card-foreground",
    flash && "bg-primary-soft",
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
