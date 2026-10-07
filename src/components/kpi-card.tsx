import { cn } from "@/lib/utils";

// Big-number card (DESIGN §6). A "danger" KPI (overdue, low stock above zero) is a charcoal
// card with an amber number.
export function KpiCard({
  label,
  value,
  hint,
  danger = false,
  className,
}: {
  label: string;
  value: string;
  hint?: string;
  danger?: boolean;
  className?: string;
}) {
  return (
    <div
      className={cn(
        "flex flex-col gap-1 rounded-xl border p-4 md:p-5",
        danger
          ? "border-charcoal bg-charcoal text-background"
          : "border-border bg-card text-card-foreground",
        className,
      )}
    >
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
    </div>
  );
}
