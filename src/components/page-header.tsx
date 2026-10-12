import { ChevronLeftIcon } from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";

import { cn } from "@/lib/utils";

export function PageHeader({
  title,
  description,
  actions,
  backHref,
  backLabel = "กลับ",
  className,
}: {
  title: string;
  description?: string;
  actions?: ReactNode;
  backHref?: string;
  backLabel?: string;
  className?: string;
}) {
  return (
    <header className={cn("mb-4 flex flex-col gap-3 md:mb-6", className)}>
      {backHref ? (
        <Link
          href={backHref}
          className="inline-flex min-h-11 w-fit items-center gap-1 text-base font-medium text-info hover:underline"
        >
          <ChevronLeftIcon className="size-5" aria-hidden="true" />
          {backLabel}
        </Link>
      ) : null}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h1 className="text-[28px] font-bold after:mt-2 after:block after:h-1 after:w-12 after:rounded-full after:bg-accent-line after:content-['']">
            {title}
          </h1>
          {description ? (
            <p className="mt-1 text-base text-muted-foreground">
              {description}
            </p>
          ) : null}
        </div>
        {actions ? (
          <div className="flex flex-wrap items-center gap-2">{actions}</div>
        ) : null}
      </div>
    </header>
  );
}
