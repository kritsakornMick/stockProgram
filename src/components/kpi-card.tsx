import { cn } from "@/lib/utils";

// Big-number card (DESIGN §6, v2.1): the number is bronze (large text), red for a danger KPI. A "danger" KPI (overdue, low stock above zero) is a white card
// with a red number: no dark cards.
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
        "border-border bg-card text-card-foreground",
        className,
      )}
    >
      <span className={cn("text-[13px] font-medium", "text-muted-foreground")}>
        {label}
      </span>
      <span
        className={cn(
          "text-[28px] leading-tight font-bold tabular-nums md:text-[40px]",
          danger ? "text-danger" : "text-bronze",
        )}
      >
        {value}
      </span>
      {hint ? (
        <span className={cn("text-[13px]", "text-muted-foreground")}>
          {hint}
        </span>
      ) : null}
    </div>
  );
}
