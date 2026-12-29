import type { LucideIcon } from "lucide-react";
import {
  CalendarClockIcon,
  CalendarX2Icon,
  CircleCheckIcon,
  CircleSlashIcon,
  PackageMinusIcon,
  PackagePlusIcon,
  SlidersHorizontalIcon,
  TriangleAlertIcon,
} from "lucide-react";

import { KIND_LABELS, type Kind } from "@/lib/kinds";
import { cn } from "@/lib/utils";

const TONES = {
  good: "bg-success-soft text-success-soft-foreground",
  bad: "bg-danger-soft text-danger-soft-foreground",
  warn: "bg-warning-soft text-warning-soft-foreground",
  info: "bg-info-soft text-info-soft-foreground",
  plain: "border border-border bg-muted text-foreground",
} as const;

// A small label: always an icon and a word, never colour alone.
function Badge({
  tone,
  icon: Icon,
  children,
}: {
  tone: keyof typeof TONES;
  icon: LucideIcon;
  children: string;
}) {
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1 rounded-sm px-2 py-0.5 text-[13px] font-semibold whitespace-nowrap",
        TONES[tone],
      )}
    >
      <Icon className="size-3.5 shrink-0" aria-hidden="true" />
      {children}
    </span>
  );
}

const KINDS = {
  in: { tone: "good", icon: PackagePlusIcon },
  out: { tone: "info", icon: PackageMinusIcon },
  adjust: { tone: "plain", icon: SlidersHorizontalIcon },
} as const;

export function KindBadge({ kind }: { kind: Kind }) {
  return <Badge {...KINDS[kind]}>{KIND_LABELS[kind]}</Badge>;
}

// Everything about a product's stock that needs attention, or "ปกติ" when all is well.
export function StockBadges({
  product,
}: {
  product: {
    isActive: boolean;
    qty: number;
    lowStockAt: number;
    expiredQty: number;
    expiresSoon: boolean;
  };
}) {
  const low = product.lowStockAt > 0 && product.qty <= product.lowStockAt;
  if (
    product.isActive &&
    product.qty > 0 &&
    !low &&
    product.expiredQty === 0 &&
    !product.expiresSoon
  ) {
    return (
      <Badge tone="good" icon={CircleCheckIcon}>
        ปกติ
      </Badge>
    );
  }
  return (
    <span className="inline-flex flex-wrap gap-1">
      {!product.isActive ? (
        <Badge tone="plain" icon={CircleSlashIcon}>
          ปิดใช้งาน
        </Badge>
      ) : null}
      {product.isActive && product.qty === 0 ? (
        <Badge tone="bad" icon={TriangleAlertIcon}>
          หมด
        </Badge>
      ) : low ? (
        <Badge tone="warn" icon={TriangleAlertIcon}>
          ใกล้หมด
        </Badge>
      ) : null}
      {product.expiredQty > 0 ? <ExpiredBadge /> : null}
      {product.expiredQty === 0 && product.expiresSoon ? (
        <ExpiresSoonBadge />
      ) : null}
    </span>
  );
}

export function ExpiredBadge() {
  return (
    <Badge tone="bad" icon={CalendarX2Icon}>
      หมดอายุแล้ว
    </Badge>
  );
}

export function ExpiresSoonBadge() {
  return (
    <Badge tone="warn" icon={CalendarClockIcon}>
      ใกล้หมดอายุ
    </Badge>
  );
}
