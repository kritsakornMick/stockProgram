import Link from "next/link";

import { cn } from "@/lib/utils";

export type HubTab = {
  id: string;
  label: string;
  href: string;
};

// The tab row of a hub page (the "เบิก/ขาย" hub: orders, issues, pack and ship; the "รับสินค้า"
// hub: receiving and returns). The selected tab is teal, like the portal tabs (DESIGN v2).
export function HubTabs({
  tabs,
  active,
  label,
}: {
  tabs: readonly HubTab[];
  active: string;
  label: string;
}) {
  return (
    <nav aria-label={label} className="mb-4 flex flex-wrap gap-2">
      {tabs.map((tab) => (
        <Link
          key={tab.id}
          href={tab.href}
          prefetch={false}
          aria-current={tab.id === active ? "page" : undefined}
          data-testid={`hub-tab-${tab.id}`}
          className={cn(
            "inline-flex min-h-11 items-center rounded-full border px-4 text-base font-semibold",
            tab.id === active
              ? "border-primary bg-primary text-primary-foreground"
              : "border-border bg-card hover:bg-muted",
          )}
        >
          {tab.label}
        </Link>
      ))}
    </nav>
  );
}

export const SALES_HUB_TABS: readonly HubTab[] = [
  { id: "orders", label: "ออเดอร์", href: "/orders" },
  { id: "issues", label: "ใบเบิก (ส่งเป็นชุด)", href: "/issues" },
  { id: "pack", label: "แพ็ก/ส่ง", href: "/pack" },
];

export const RECEIVING_HUB_TABS: readonly HubTab[] = [
  { id: "receive", label: "รับสินค้า", href: "/receiving/quick" },
  { id: "returns", label: "รับคืน", href: "/returns" },
];

export const STOCK_HUB_TABS: readonly HubTab[] = [
  { id: "stock", label: "สต็อกคงเหลือ", href: "/stock" },
  { id: "counts", label: "นับสต็อก", href: "/counts" },
];

export const BILLING_HUB_TABS: readonly HubTab[] = [
  { id: "invoices", label: "ใบแจ้งค่าบริการ", href: "/admin/billing" },
  { id: "rates", label: "อัตราค่าบริการ", href: "/admin/billing/rates" },
];
