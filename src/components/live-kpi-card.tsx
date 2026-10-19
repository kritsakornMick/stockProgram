"use client";

import { ChevronRightIcon, type LucideIcon } from "lucide-react";
import Link from "next/link";

import { useFlashOnChange } from "@/lib/realtime/use-flash";
import { cn } from "@/lib/utils";

export type KpiTone = "default" | "warning" | "danger";

const ICON_TONE: Record<KpiTone, string> = {
  default: "bg-primary-soft text-primary-hover",
  warning: "bg-warning text-warning-foreground",
  danger: "bg-danger-soft text-danger",
};

// Big-number card for live dashboards (DESIGN §6): optionally an icon, a link to the list behind
// the number, and a brief highlight when the number changes. The number is bronze; a "danger" card
// (low stock, expired) is a white card with a red number (DESIGN v2). A "warning" card (something
// to check soon, such as lots near their best-before date) gets the soft yellow warning fill; its
// icon and hint say why in words, so the colour is never the only signal.
export function LiveKpiCard({
  label,
  value,
  hint,
  href,
  danger = false,
  tone,
  icon: Icon,
  prefetch,
  testId,
}: {
  label: string;
  value: string;
  hint?: string;
  href?: string;
  danger?: boolean;
  tone?: KpiTone;
  icon?: LucideIcon;
  prefetch?: boolean;
  testId?: string;
}) {
  const flash = useFlashOnChange(value);
  const resolved: KpiTone = tone ?? (danger ? "danger" : "default");
  const body = (
    <>
      <span className="flex items-start justify-between gap-2">
        <span className="pt-0.5 text-[13px] leading-snug font-semibold text-muted-foreground">
          {label}
        </span>
        {Icon ? (
          <span
            aria-hidden="true"
            className={cn(
              "flex size-8 shrink-0 items-center justify-center rounded-lg md:size-9",
              ICON_TONE[resolved],
            )}
          >
            <Icon className="size-4 md:size-5" />
          </span>
        ) : href ? (
          <ChevronRightIcon
            aria-hidden="true"
            className="size-5 shrink-0 text-muted-foreground"
          />
        ) : null}
      </span>
      <span
        className={cn(
          "text-[28px] leading-tight font-bold tabular-nums md:text-[40px]",
          resolved === "danger"
            ? "text-danger"
            : resolved === "warning"
              ? "text-warning-soft-foreground"
              : "text-bronze",
        )}
        data-testid={testId ? `${testId}-value` : undefined}
      >
        {value}
      </span>
      {hint ? (
        <span
          className={cn(
            "mt-auto text-[13px] leading-snug",
            resolved === "warning"
              ? "text-warning-soft-foreground"
              : "text-muted-foreground",
          )}
          data-testid={testId ? `${testId}-hint` : undefined}
        >
          {hint}
        </span>
      ) : null}
    </>
  );
  const className = cn(
    "flex h-full flex-col gap-1 rounded-xl border p-4 transition-colors duration-150 md:p-5",
    resolved === "warning"
      ? "border-warning bg-warning-soft text-card-foreground"
      : "border-border bg-card text-card-foreground",
    flash && "bg-primary-soft",
    href &&
      "outline-none hover:border-primary focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2",
  );
  return href ? (
    <Link
      href={href}
      prefetch={prefetch}
      className={className}
      data-testid={testId}
    >
      {body}
    </Link>
  ) : (
    <div className={className} data-testid={testId}>
      {body}
    </div>
  );
}
