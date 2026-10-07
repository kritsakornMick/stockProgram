"use client";

import { PrinterIcon } from "lucide-react";
import Link from "next/link";

import { Button } from "@/components/ui/button";
import { LABEL_PRESETS, type LabelPresetKey } from "@/features/labels/presets";
import { cn } from "@/lib/utils";

// Toolbar above the label preview: choose the paper, then print. Hidden when printing.
export function PrintToolbar({
  current,
  presetHref,
  count,
  backHref,
}: {
  current: LabelPresetKey;
  // Same page with another preset: a map from preset key to URL.
  presetHref: Record<LabelPresetKey, string>;
  count: number;
  backHref: string;
}) {
  return (
    <div className="no-print sticky top-0 z-10 flex flex-wrap items-center gap-3 border-b border-border bg-card p-3">
      <Link
        href={backHref}
        className="text-base font-medium text-info hover:underline"
      >
        กลับ
      </Link>
      <span className="text-base font-semibold" data-testid="label-count">
        {count.toLocaleString("th-TH")} ดวง
      </span>
      <nav aria-label="ขนาดฉลาก" className="flex flex-wrap gap-2">
        {Object.values(LABEL_PRESETS).map((preset) => (
          <Link
            key={preset.key}
            href={presetHref[preset.key]}
            aria-current={preset.key === current ? "page" : undefined}
            className={cn(
              "inline-flex h-11 items-center rounded-md border px-3 text-base font-medium",
              preset.key === current
                ? "border-foreground bg-primary text-primary-foreground"
                : "border-border bg-card hover:bg-muted",
            )}
          >
            {preset.title}
          </Link>
        ))}
      </nav>
      <Button type="button" onClick={() => window.print()} className="ml-auto">
        <PrinterIcon aria-hidden="true" />
        พิมพ์
      </Button>
    </div>
  );
}
