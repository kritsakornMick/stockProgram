import Link from "next/link";

import { cn } from "@/lib/utils";

const ITEMS = [
  { id: "stock", label: "สต็อกของฉัน", href: "/portal?tab=stock" },
  { id: "received", label: "สินค้าที่รับเข้า", href: "/portal?tab=received" },
  { id: "shipments", label: "รายการส่งของ", href: "/portal?tab=shipments" },
  {
    id: "shipment-lines",
    label: "รายงานรับ-ส่งสินค้า",
    href: "/portal/shipment-lines",
  },
  { id: "orders", label: "ออเดอร์", href: "/portal/orders" },
  { id: "returns", label: "รับคืน", href: "/portal/returns" },
] as const;

// The tab row of the order pages of the portal. The stock tabs live on /portal itself; this row
// links back to them and marks the orders or returns tab as the current one. There is no tab for
// sales or service fees: a brand owner sees no money (owner decision 2026-10-14).
export function PortalNav({ active }: { active: "orders" | "returns" }) {
  return (
    <nav aria-label="หมวดข้อมูล" className="mb-4 flex flex-wrap gap-2">
      {ITEMS.map((item) => (
        <Link
          key={item.id}
          href={item.href}
          prefetch={false}
          aria-current={item.id === active ? "page" : undefined}
          data-testid={`portal-tab-${item.id}`}
          className={cn(
            "inline-flex min-h-11 items-center rounded-full border px-4 text-base font-semibold",
            item.id === active
              ? "border-primary bg-primary text-primary-foreground"
              : "border-border bg-card hover:bg-muted",
          )}
        >
          {item.label}
        </Link>
      ))}
    </nav>
  );
}
