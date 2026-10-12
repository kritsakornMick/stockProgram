import { STATUS_MAP, type StatusKey, type StatusTone } from "@/lib/status";
import { cn } from "@/lib/utils";

const TONE_CLASSES: Record<StatusTone, string> = {
  neutral: "bg-muted text-charcoal border-border",
  active: "bg-primary text-primary-foreground border-transparent",
  charcoal: "bg-charcoal text-background border-transparent",
  success: "bg-success text-success-foreground border-transparent",
  "success-soft":
    "bg-success-soft text-success-soft-foreground border-transparent",
  "danger-soft":
    "bg-danger-soft text-danger-soft-foreground border-transparent",
  danger: "bg-danger text-danger-foreground border-transparent",
  "warning-soft":
    "bg-warning-soft text-warning-soft-foreground border-transparent",
  "info-soft": "bg-info-soft text-info-soft-foreground border-transparent",
};

// One badge for every status: icon + Thai label + colour, never colour alone (DESIGN §2).
// 24px tall (28px on scan pages), 3px radius.
export function StatusBadge({
  status,
  size = "default",
  className,
}: {
  status: StatusKey;
  size?: "default" | "scan";
  className?: string;
}) {
  const { label, tone, icon: Icon } = STATUS_MAP[status];
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1 rounded-sm border px-2 text-[13px] leading-none font-semibold whitespace-nowrap",
        size === "scan" ? "h-7" : "h-6",
        TONE_CLASSES[tone],
        className,
      )}
    >
      <Icon className="size-3.5 shrink-0" aria-hidden="true" />
      {label}
    </span>
  );
}
