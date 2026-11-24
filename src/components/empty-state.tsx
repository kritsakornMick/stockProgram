import type { LucideIcon } from "lucide-react";
import type { ReactNode } from "react";

import { cn } from "@/lib/utils";

// One Thai line saying what goes here, an optional second line saying what to do, plus the action
// (DESIGN §6). The "error" tone is for a view that could not load: a red icon, never colour alone
// (the title says what went wrong).
export function EmptyState({
  icon: Icon,
  title,
  description,
  action,
  tone = "default",
  className,
}: {
  icon: LucideIcon;
  title: string;
  description?: string;
  action?: ReactNode;
  tone?: "default" | "error";
  className?: string;
}) {
  return (
    <div
      role={tone === "error" ? "alert" : undefined}
      className={cn(
        "flex flex-col items-center gap-3 rounded-xl border border-dashed border-border bg-card px-4 py-10 text-center md:py-12",
        className,
      )}
    >
      <span
        aria-hidden="true"
        className={cn(
          "flex size-14 items-center justify-center rounded-full",
          tone === "error"
            ? "bg-danger-soft text-danger"
            : "bg-muted text-muted-foreground",
        )}
      >
        <Icon className="size-7" />
      </span>
      <div className="flex max-w-md flex-col gap-1">
        <p className="text-base font-semibold text-foreground">{title}</p>
        {description ? (
          <p className="text-[14px] text-muted-foreground">{description}</p>
        ) : null}
      </div>
      {action ? (
        <div className="flex flex-wrap justify-center gap-2">{action}</div>
      ) : null}
    </div>
  );
}
