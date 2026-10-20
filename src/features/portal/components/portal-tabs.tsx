"use client";

import {
  BoxesIcon,
  ClipboardListIcon,
  InboxIcon,
  ShoppingBagIcon,
  TruckIcon,
  Undo2Icon,
  type LucideIcon,
} from "lucide-react";
import Link from "next/link";
import { useEffect, useRef } from "react";

import { formatNumber } from "@/lib/dates";
import { cn } from "@/lib/utils";

export type PortalTabId =
  | "stock"
  | "received"
  | "shipments"
  | "shipment-lines"
  | "orders"
  | "returns"
  | "consumers";

const TABS: {
  id: PortalTabId;
  label: string;
  href: string;
  icon: LucideIcon;
}[] = [
  {
    id: "consumers",
    label: "ฐานข้อมูลผู้บริโภค",
    href: "/portal/consumers",
    icon: ClipboardListIcon,
  },
  {
    id: "stock",
    label: "สต็อกของฉัน",
    href: "/portal?tab=stock",
    icon: BoxesIcon,
  },
  {
    id: "received",
    label: "สินค้าที่รับเข้า",
    href: "/portal?tab=received",
    icon: InboxIcon,
  },
  {
    id: "shipments",
    label: "รายการส่งของ",
    href: "/portal?tab=shipments",
    icon: TruckIcon,
  },
  {
    id: "shipment-lines",
    label: "รายงานรับ-ส่งสินค้า",
    href: "/portal/shipment-lines",
    icon: ClipboardListIcon,
  },
  {
    id: "orders",
    label: "ออเดอร์",
    href: "/portal/orders",
    icon: ShoppingBagIcon,
  },
  {
    id: "returns",
    label: "รับคืน",
    href: "/portal/returns",
    icon: Undo2Icon,
  },
];

// The section tabs of the portal: one segmented bar with an icon per section, the current one in
// teal. On a phone the bar scrolls sideways instead of wrapping, and the current tab is scrolled
// into view. There is no tab for sales, value or service fees: a brand owner sees no money (owner
// decision 2026-10-14). The orders and returns tabs belong to the "orders" feature switch.
export function PortalTabs({
  active,
  showOrders,
  showConsumers = false,
  hrefs,
  counts,
  className,
}: {
  active: PortalTabId;
  showOrders: boolean;
  showConsumers?: boolean;
  // Links that keep the current filters (dates, search) when moving between the /portal tabs.
  hrefs?: Partial<Record<PortalTabId, string>>;
  // Counts that are already known without another query.
  counts?: Partial<Record<PortalTabId, number>>;
  className?: string;
}) {
  const scroller = useRef<HTMLDivElement>(null);
  const current = useRef<HTMLAnchorElement>(null);

  useEffect(() => {
    const box = scroller.current;
    const tab = current.current;
    if (!box || !tab || box.scrollWidth <= box.clientWidth) return;
    // Centre the current tab without moving the page vertically.
    box.scrollLeft = tab.offsetLeft - (box.clientWidth - tab.offsetWidth) / 2;
  }, [active]);

  const shown = TABS.filter(
    (tab) =>
      (tab.id !== "consumers" || showConsumers) &&
      (showOrders || (tab.id !== "orders" && tab.id !== "returns")),
  );
  return (
    <nav aria-label="หมวดข้อมูล" className={cn("-mx-4 md:mx-0", className)}>
      <div
        ref={scroller}
        className="[scrollbar-width:none] overflow-x-auto px-4 pb-1 md:px-0 [&::-webkit-scrollbar]:hidden"
      >
        <div className="inline-flex min-w-max items-center gap-1 rounded-full border border-border bg-card p-1 shadow-[0_1px_2px_rgb(26_26_26/0.06)]">
          {shown.map((tab) => {
            const Icon = tab.icon;
            const isActive = tab.id === active;
            const count = counts?.[tab.id];
            return (
              <Link
                key={tab.id}
                ref={isActive ? current : undefined}
                href={hrefs?.[tab.id] ?? tab.href}
                prefetch={false}
                aria-current={isActive ? "page" : undefined}
                data-testid={`portal-tab-${tab.id}`}
                className={cn(
                  "inline-flex min-h-11 items-center gap-2 rounded-full px-4 text-[15px] font-semibold whitespace-nowrap outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1",
                  isActive
                    ? "bg-primary text-primary-foreground"
                    : "text-foreground hover:bg-muted",
                )}
              >
                <Icon className="size-[18px] shrink-0" aria-hidden="true" />
                {tab.label}
                {count !== undefined ? (
                  <span
                    className={cn(
                      "inline-flex min-w-6 items-center justify-center rounded-full px-1.5 text-[13px] leading-6 tabular-nums",
                      isActive
                        ? "bg-primary-hover text-primary-foreground"
                        : "bg-muted text-muted-foreground",
                    )}
                  >
                    {formatNumber(count)}
                  </span>
                ) : null}
              </Link>
            );
          })}
        </div>
      </div>
    </nav>
  );
}
